"use client";

/**
 * React binding for the interpretation engine.
 *
 * Owns the things the engine deliberately does not: the speech provider, the
 * microphone, the clock interval, and the network calls. The engine itself
 * stays a pure state machine so it can be tested without a browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BibleReference,
  ConnectionState,
  ContextMode,
  LagProfile,
  PrepSheet,
  SessionSettings,
} from "@/types";
import { emptyPrepSheet } from "@/types";
import type { InterpretRequest } from "@/lib/schema";
import {
  InterpretationEngine,
  type ContextualTurnInfo,
  type EngineSnapshot,
  type InterpretResult,
  type ProvisionalLane,
  type TurnTiming,
} from "@/interpreter/engine/session";
import { buildSttHints } from "@/interpreter/glossary/stt-hints";
import { contextFromMode } from "@/interpreter/context/context-mode";
import { languageName, translatorPair } from "@/lib/languages";
import { interpretLocally } from "@/providers/llm/mock";
import {
  beginBrowserTranslatorPreparation,
  translateWithBrowserTranslator,
  type BrowserTranslatorSession,
  type BrowserTranslatorStatus,
} from "@/providers/llm/browser-translator";
import type { ClientLatencyStage } from "@/lib/schema";
import {
  MicrophoneCapture,
  STT_PROVIDER_INFO,
  createSpeechProvider,
  fetchSttCredentials,
  speechFailureKind,
  type SpeechProvider,
  type SttProviderId,
  type SttStatus,
} from "@/providers/stt";
import type { DemoBeat, DemoScript } from "@/demo/types";
import { demoScriptFor } from "@/demo/sermon-script";
import { isEnglishTranslation, isKoEn, localRuntime, turboLanguage, turboReleaseQualityBlocked, TURBO_QUALITY_MESSAGE } from "@/providers/offline/runtime";
import { translateLocally } from "@/providers/offline/translation";
import { guardedFetch } from "@/lib/session-client";
import { ClientLatencyQueue } from "./client-latency";
import {
  TransportSupervisor,
  type SessionFailureKind,
  type SessionFault,
  type TransportPhase,
} from "./transport-supervisor";
import {
  abortableSleep,
  BROWSER_TRANSLATOR_MODEL,
  BROWSER_TRANSLATOR_PROVIDER,
  createCloudLane,
  type CloudLane,
} from "./cloud-lane";
import {
  BROWSER_MANAGED_INPUT_HEALTH,
  InputHealthMonitor,
  NO_INPUT_HEALTH,
  sameInputHealth,
  type InputHealth,
} from "./input-health";

/** How often the engine's clock advances. 100ms keeps trigger jitter below one tenth of a second. */
const TICK_MS = 100;
/** Give recognisers a moment to emit their final result after capture is sealed. */
const FINAL_STT_SETTLE_MS = 160;
/** Do not let End hang indefinitely on a free model or bad venue network. */
const FINAL_INFLIGHT_WAIT_MS = 2200;
const FINAL_FLUSH_WAIT_MS = 2800;
/** Provisional render times kept for turns whose contextual result is still out. */
const MAX_PROVISIONAL_RENDER_MARKS = 64;
/**
 * How often the input-health reading is re-published to React. The monitor
 * sees every frame; the console only needs to know when the answer changes,
 * and twice a second is quick enough to notice an unplugged feed.
 */
const INPUT_HEALTH_POLL_MS = 500;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A chunk update whose React commit time is still to be measured. Ids and clocks only. */
interface RenderMarker {
  stage: ClientLatencyStage;
  stableAt: number;
  turnId: number;
  provider?: string;
  model?: string;
}

export type SessionPhase =
  | "idle"
  | "starting"
  | "running"
  /** Transport dropped; reopening it automatically. Session state is intact. */
  | "recovering"
  /**
   * Stopped for a reason only a human can clear — a denied microphone, a
   * removed device. Session state is intact and `resume()` picks it back up.
   */
  | "interrupted"
  | "ended";

/** How the supervisor's transport phase reads to the console. */
const PHASE_FOR: Record<TransportPhase, SessionPhase | null> = {
  idle: null,
  opening: "starting",
  open: "running",
  recovering: "recovering",
  interrupted: "interrupted",
  // Nothing was ever heard, so Start is the right affordance, not Resume.
  "failed-to-start": "idle",
  closed: null,
};

export interface LiveSessionOptions {
  /** The user's context hint. `auto` unless they deliberately overrode it. */
  context: ContextMode;
  /** BCP-47 tag of the spoken language. */
  sourceLanguage: string;
  /** BCP-47 tag of the language being produced. */
  targetLanguage: string;
  lag: LagProfile;
  prep?: PrepSheet;
  /** `demo` needs no key and no microphone. */
  source: SttProviderId;
  /** Preferred physical booth input for providers that accept raw audio. */
  audioDeviceId?: string;
  /**
   * Where raw audio comes from. `remote` is the paired iPhone over WebRTC:
   * its stream goes into the same `MicrophoneCapture`, and the MacBook's own
   * microphone is never opened as a substitute.
   */
  audioSource?: "device" | "remote";
  /** The paired phone's stream, read on every (re)open. Null when not connected. */
  remoteStream?: () => MediaStream | null;
  /** Browser noise suppression on a raw-audio capture. Default off. */
  noiseSuppression?: boolean;
  /** Optional isolated interpretation endpoint for specialized modes. */
  interpretEndpoint?: string;
  /** Demo playback rate; 1 is real time. */
  demoSpeed?: number;
  translationEngine?: SessionSettings["translationEngine"];
  offlineMode?: boolean;
  /** On-device model for the `offline` source. Default: Korean Whisper tiny. */
  localSpeechModel?: "speech" | "speechTurbo";
  /** Look up Scripture text. Skipped entirely in demo mode. */
  resolveScripture?: boolean;
}

const emptySnapshot = (context: ContextMode = "auto"): EngineSnapshot => ({
  segments: [],
  partial: null,
  chunks: [],
  scripture: [],
  glossary: [],
  culturalNotes: [],
  entities: [],
  corrections: [],
  context: { mode: context, inferred: "generic", resolved: contextFromMode(context, "generic"), confidence: context === "auto" ? 0 : 1, warmingUp: context === "auto" },
  connection: "idle",
  health: { stt: "ok", llm: "ok", bible: "ok" },
  thinking: false,
});

export function useLiveSession(options: LiveSessionOptions) {
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(() => emptySnapshot(options.context));
  const [phase, setPhase] = useState<SessionPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [fault, setFault] = useState<SessionFault | null>(null);
  const [demoBeat, setDemoBeat] = useState<DemoBeat | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  /**
   * Which provider answered the most recent turn. The console shows this only
   * when it is the deterministic local interpreter, because that is the case
   * where the English is not a translation and has to be read differently.
   */
  const offlineSessionRef = useRef(false);
  const startedOnRemoteRef = useRef(false);
  const releaseLocalRef = useRef<(() => void) | null>(null);
  const [offlineSession, setOfflineSession] = useState(false);
  const [activeSpeech, setActiveSpeech] = useState<SttProviderId | undefined>(undefined);
  const [lastProvider, setLastProvider] = useState<string | undefined>(undefined);
  const [browserTranslatorStatus, setBrowserTranslatorStatus] =
    useState<BrowserTranslatorStatus>("unsupported");
  /**
   * What the capture path is actually hearing, and from which device. Levels
   * and labels only — never audio. `none` until a raw capture opens;
   * `browser-managed` for a recogniser that owns its own microphone.
   */
  const [inputHealth, setInputHealth] = useState<InputHealth>(NO_INPUT_HEALTH);
  const [inputLabel, setInputLabel] = useState("");

  const engineRef = useRef<InterpretationEngine | null>(null);
  const providerRef = useRef<SpeechProvider | null>(null);
  const micRef = useRef<MicrophoneCapture | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const browserTranslatorRef = useRef<BrowserTranslatorSession | null>(null);
  const browserTranslatorPreparationRef = useRef<Promise<BrowserTranslatorSession | null> | null>(
    null,
  );
  const mountedRef = useRef(true);
  /** The last message the speech provider itself reported, if any. */
  const providerErrorRef = useRef<string | null>(null);
  const clientLatencyRef = useRef(new ClientLatencyQueue());
  const pendingRenderLatencyRef = useRef<RenderMarker[]>([]);
  /** When each turn's provisional English reached the screen, by turn id. */
  const provisionalRenderedAtRef = useRef(new Map<number, number>());

  const supervisorRef = useRef<TransportSupervisor | null>(null);
  const inputMonitorRef = useRef(new InputHealthMonitor());
  const inputPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /**
   * The scripted demo only exists for Korean → English. Its beats are authored
   * Korean with authored English; running it on another pair would show an
   * interpreter a translation that is not of the language they selected.
   *
   * `auto` gets the sermon script rather than the neutral one, because the
   * sermon is the richer demonstration — Scripture, terminology and wordplay
   * all fire — and because watching the context chip move from "Auto" to
   * "Auto · Worship" while it plays IS the feature.
   */
  const script: DemoScript = useMemo(
    () =>
      demoScriptFor(
        options.context === "auto" || options.context === "worship" ? "sermon" : "general",
      ),
    [options.context],
  );

  // Live-updating ref so the engine's callbacks always see current settings
  // without tearing down the session when a toggle changes. Seeded at mount so
  // `start()` reads the right values on the very first run, then synchronised
  // in an effect rather than during render.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  useEffect(() => {
    if (pendingRenderLatencyRef.current.length === 0) return;
    const renderedAt = Date.now();
    const markers = pendingRenderLatencyRef.current.splice(0);
    for (const marker of markers) {
      clientLatencyRef.current.add(marker.stage, renderedAt - marker.stableAt, marker.provider, marker.model);
      if (marker.stage === "stable_to_provisional_render") {
        const marks = provisionalRenderedAtRef.current;
        marks.set(marker.turnId, renderedAt);
        if (marks.size > MAX_PROVISIONAL_RENDER_MARKS) {
          const oldest = marks.keys().next().value;
          if (oldest !== undefined) marks.delete(oldest);
        }
      }
    }
  }, [snapshot.chunks]);

  const flushClientTelemetry = useCallback(() => {
    if (optionsRef.current.source === "demo" || offlineSessionRef.current || navigator.onLine === false) return;
    const samples = clientLatencyRef.current.batch();
    if (samples.length === 0) return;
    const ids = samples.map((sample) => sample.id);
    void guardedFetch("/api/telemetry/live", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ samples }),
    }).then((response) => {
      if (response.ok) clientLatencyRef.current.acknowledge(ids);
    }).catch(() => {});
  }, []);

  /**
   * Begin Chrome's local ko→en translator while the Start click still carries
   * user activation. If a model pack has to download, the console exposes that
   * state; interpretation never waits on the download mid-sentence.
   */
  const prepareBrowserTranslator = useCallback(() => {
    if (browserTranslatorRef.current) {
      setBrowserTranslatorStatus("ready");
      return;
    }
    if (browserTranslatorPreparationRef.current) return;

    // Never guessed from the base subtag. Chrome distinguishes zh-Hans from
    // zh-Hant, and asking for "zh" when the interpreter chose Traditional is
    // the same script-variant failure the recogniser layer has.
    const pair = translatorPair(
      optionsRef.current.sourceLanguage,
      optionsRef.current.targetLanguage,
    );
    if (!pair) {
      setBrowserTranslatorStatus("unsupported");
      return;
    }

    // No download-progress callback: the console does not render a
    // percentage, and interpretation never waits on the pack, so observing it
    // only re-rendered the live surface while a background download ticked.
    const preparation = beginBrowserTranslatorPreparation(pair);
    if (!preparation.supported) {
      setBrowserTranslatorStatus("unsupported");
      return;
    }

    setBrowserTranslatorStatus("preparing");
    browserTranslatorPreparationRef.current = preparation.session;
    void preparation.session
      .then((translator) => {
        if (!mountedRef.current) {
          translator?.destroy();
          return;
        }
        if (translator) {
          browserTranslatorRef.current = translator;
          setBrowserTranslatorStatus("ready");
        } else {
          setBrowserTranslatorStatus("failed");
        }
      })
      .finally(() => {
        browserTranslatorPreparationRef.current = null;
      });
  }, []);

  /**
   * The contextual lane. Demo mode never touches the network; everything else
   * goes through the cloud lane, whose retry, quota-bypass and fallback rules
   * live in `cloud-lane.ts`.
   */
  const cloudLaneRef = useRef<CloudLane | null>(null);
  /** Built lazily from Start's event handler, never during render. */
  const cloudLane = useCallback((): CloudLane => {
    cloudLaneRef.current ??= createCloudLane({
      endpoint: optionsRef.current.interpretEndpoint,
      fetchImpl: (input, init) => guardedFetch(input, init),
      browserTranslator: () => browserTranslatorRef.current,
      ...(optionsRef.current.interpretEndpoint ? {} : {
        localReady: (request: InterpretRequest) => isKoEn(request.source, request.target) &&
          localRuntime.snapshot().translation.status === "ready",
        localTranslation: (request: InterpretRequest, signal: AbortSignal) => translateLocally(request.pending, signal),
        mode: () => offlineSessionRef.current || navigator.onLine === false
          ? "local" as const : optionsRef.current.translationEngine ?? "auto",
      }),
      local: (request) =>
        interpretLocally({
          pending: request.pending,
          context: request.context,
          allowAnticipation: request.allowAnticipation,
        }),
      telemetry: clientLatencyRef.current,
      onProvider: (provider) => {
        setLastProvider(provider);
        if (!optionsRef.current.interpretEndpoint) localRuntime.setRoute("translationRoute", provider);
      },
    });
    return cloudLaneRef.current;
  }, []);

  const interpret = useCallback(
    async (
      request: InterpretRequest,
      signal: AbortSignal,
      turn: ContextualTurnInfo,
    ): Promise<InterpretResult> => {
      if (optionsRef.current.source === "demo") {
        // Simulated model latency, so demo mode shows the real rhythm of the
        // console rather than an impossibly instant one.
        await abortableSleep(420, signal);
        setLastProvider("local");
        return {
          output: interpretLocally({
            pending: request.pending,
            context: request.context,
            scriptId: script.id,
            allowAnticipation: request.allowAnticipation,
          }),
          provider: "local",
          model: "deterministic",
        };
      }
      return cloudLane().interpret(request, signal, turn);
    },
    [cloudLane, script.id],
  );

  /**
   * The provisional lane: Chrome's on-device translator, and only when it is
   * genuinely ready. `isReady` is answered from the ref synchronously, so a
   * language pack that is still downloading simply means cloud-first for that
   * turn. Demo mode has no fast lane; its scripted English is already instant.
   */
  const provisionalLane = useMemo<ProvisionalLane>(
    () => ({
      isReady: () => optionsRef.current.source !== "demo" && !offlineSessionRef.current &&
        optionsRef.current.translationEngine !== "local" && optionsRef.current.translationEngine !== "cloud" &&
        navigator.onLine !== false && browserTranslatorRef.current !== null,
      translate: async (text, signal) => {
        const translator = browserTranslatorRef.current;
        if (!translator) return null;
        const output = await translateWithBrowserTranslator(translator, text, signal);
        const { sourceLanguage, targetLanguage } = optionsRef.current;
        if (output && isKoEn(sourceLanguage, targetLanguage) &&
            !isEnglishTranslation(text, output.safeChunks.map((chunk) => chunk.text).join(" "))) return null;
        return output;
      },
      provider: BROWSER_TRANSLATOR_PROVIDER,
      model: BROWSER_TRANSLATOR_MODEL,
    }),
    [],
  );

  /**
   * Turn timings into transcript-free samples. Ids, clocks and labels only.
   *
   * `stable_to_safe` / `stable_to_render` keep their meaning — when the turn's
   * FINAL English reached state / screen. When the contextual lane leaves the
   * provisional line standing, that final English was the provisional one, so
   * the sample points at the provisional clock rather than at the moment the
   * cloud got round to agreeing.
   */
  const recordTurnTiming = useCallback((timing: TurnTiming) => {
    const queue = clientLatencyRef.current;
    const { stableAt, provider, model, turnId } = timing;

    if (timing.lane === "provisional") {
      if (!timing.hasSafe) return;
      queue.add("stable_to_provisional", timing.safeAt - stableAt, provider, model);
      pendingRenderLatencyRef.current.push({ stage: "stable_to_provisional_render", stableAt, turnId, provider, model });
      return;
    }

    if (timing.clientDispatchedAt !== undefined) {
      queue.add("stable_to_client_dispatch", timing.clientDispatchedAt - stableAt, provider, model);
    }

    switch (timing.outcome) {
      case "applied":
        if (timing.hasSafe) {
          queue.add("stable_to_safe", timing.safeAt - stableAt, provider, model);
          pendingRenderLatencyRef.current.push({ stage: "stable_to_render", stableAt, turnId, provider, model });
        }
        break;
      case "refined":
        queue.add("stable_to_safe", timing.safeAt - stableAt, provider, model);
        pendingRenderLatencyRef.current.push({ stage: "stable_to_render", stableAt, turnId, provider, model });
        if (timing.provisionalAppliedAt !== undefined) {
          queue.add("provisional_to_refinement", timing.safeAt - timing.provisionalAppliedAt, provider, model);
        }
        break;
      case "kept":
      case "discarded": {
        // The provisional line is the final line.
        if (timing.provisionalAppliedAt !== undefined) {
          queue.add("stable_to_safe", timing.provisionalAppliedAt - stableAt, BROWSER_TRANSLATOR_PROVIDER, BROWSER_TRANSLATOR_MODEL);
          const renderedAt = provisionalRenderedAtRef.current.get(turnId);
          if (renderedAt !== undefined) {
            queue.add("stable_to_render", renderedAt - stableAt, BROWSER_TRANSLATOR_PROVIDER, BROWSER_TRANSLATOR_MODEL);
            provisionalRenderedAtRef.current.delete(turnId);
          }
        }
        if (timing.outcome === "discarded") {
          queue.add("refinement_discarded_committed", timing.safeAt - stableAt, provider, model);
        }
        break;
      }
      case "stale":
        queue.add("contextual_result_stale", timing.safeAt - stableAt, provider, model);
        break;
      default:
        break;
    }

    if (timing.hasAnticipated) {
      queue.add("stable_to_anticipated", timing.safeAt - stableAt, provider, model);
    }
  }, []);

  const resolveBible = useCallback(async (reference: BibleReference) => {
    if (offlineSessionRef.current || navigator.onLine === false) return reference;
    const response = await fetch(`/api/bible?ref=${encodeURIComponent(reference.display)}`);
    if (!response.ok) return reference;
    const data = (await response.json()) as { reference?: BibleReference };
    return data.reference ?? reference;
  }, []);

  const teardown = useCallback(async () => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    if (inputPollRef.current) clearInterval(inputPollRef.current);
    inputPollRef.current = null;
    inputMonitorRef.current.reset();
    if (mountedRef.current) {
      setInputHealth(NO_INPUT_HEALTH);
      setInputLabel("");
    }
    // Invalidate ownership before the first await. A track-ended callback can
    // race with AudioWorklet startup; the startup tail uses the ref identity
    // as its cancellation check and must see teardown synchronously.
    const mic = micRef.current;
    micRef.current = null;
    const provider = providerRef.current;
    providerRef.current = null;
    await mic?.stop().catch(() => {});
    await provider?.disconnect().catch(() => {});
  }, []);

  const stop = useCallback(async (): Promise<EngineSnapshot> => {
    const engine = engineRef.current;
    // Ending is explicit and final: no scheduled reconnection may outlive it.
    await supervisorRef.current?.close();
    supervisorRef.current = null;
    setFault(null);

    // Seal STT first while the engine is still alive. Browser/cloud recognisers
    // may emit one last stable transcript as capture closes; stopping the engine
    // first used to throw that final sentence away.
    await teardown();
    releaseLocalRef.current?.();
    releaseLocalRef.current = null;
    if (!engine) {
      const finalSnapshot = emptySnapshot(optionsRef.current.context);
      setSnapshot(finalSnapshot);
      setPhase("ended");
      flushClientTelemetry();
      return finalSnapshot;
    }

    await sleep(FINAL_STT_SETTLE_MS);

    // Let a turn that was already in flight finish if it is close. A hard cap
    // keeps End responsive on poor venue Wi-Fi and free-provider stalls.
    const waitUntil = Date.now() + FINAL_INFLIGHT_WAIT_MS;
    while (engine.snapshot().thinking && Date.now() < waitUntil) {
      await sleep(80);
    }

    if (!engine.snapshot().thinking) {
      await Promise.race([engine.flushPending(), sleep(FINAL_FLUSH_WAIT_MS)]);
    }

    engine.stop();
    const finalSnapshot = engine.snapshot();
    setSnapshot(finalSnapshot);
    setPhase("ended");
    flushClientTelemetry();
    return finalSnapshot;
  }, [flushClientTelemetry, teardown]);

  /**
   * Open the recogniser and the microphone for an engine that is already
   * running.
   *
   * Split out of `start()` so recovery can reopen the transport WITHOUT
   * building a new engine. That distinction is the whole of the session
   * lifecycle work: a dropped socket costs the audio path, not the session's
   * transcript, glossary, settled names or Scripture list.
   */
  const openTransport = useCallback(
    async (engine: InterpretationEngine, supervisor: TransportSupervisor) => {
      const current = optionsRef.current;
      const source = offlineSessionRef.current ? "offline" : current.source;
      if (source === "offline" && startedOnRemoteRef.current) {
        throw new TransportError("unsupported", "Offline recognition needs a local microphone. End this session and choose a device input.");
      }
      const turbo = current.localSpeechModel === "speechTurbo";
      if (source === "offline" && turbo && turboReleaseQualityBlocked(current.sourceLanguage)) {
        throw new TransportError("unsupported", TURBO_QUALITY_MESSAGE);
      }
      if (source === "offline" && turbo && !offlineSessionRef.current && !turboLanguage(current.sourceLanguage)) {
        throw new TransportError("unsupported", "On-device Whisper recognises Korean, English, Chinese, Russian, Vietnamese, Indonesian and Hindi.");
      }
      if (source === "offline" && (!turbo || offlineSessionRef.current) && !isKoEn(current.sourceLanguage, current.targetLanguage)) {
        throw new TransportError("unsupported", "Local interpretation supports Korean speech and English output.");
      }

      // The recogniser gets only the highest-value terms. In a worship context
      // this includes community-glossary terms that occur in today's prep, and
      // in every live session it includes the TARGET-language forms of those
      // same terms — the speaker will say "Putnam" and "conversion rate" inside
      // Korean sentences, and a Korean-only vocabulary tells the recogniser the
      // opposite.
      const hints = buildSttHints(
        contextFromMode(current.context, engine.snapshot().context.inferred),
        current.prep,
        { includeGuestForms: true },
      );

      const credentials =
        source === "demo" || source === "webspeech" || source === "offline"
          ? undefined
          : ((await fetchSttCredentials(
              current.sourceLanguage,
              undefined,
              "live",
              undefined,
              current.targetLanguage,
            )) ?? undefined);

      // Never silently replace a real microphone with the scripted demo. That
      // looked like a successful session while listening to nothing the speaker
      // actually said. The launcher normally prevents this state; if deployment
      // configuration changes underneath an open page, fail visibly instead.
      if (source !== "demo" && source !== "webspeech" && source !== "offline" && !credentials) {
        throw new TransportError(
          "unsupported",
          `${STT_PROVIDER_INFO[current.source]?.label ?? current.source} speech recognition is not set up on this deployment. Go back and choose Browser input.`,
        );
      }

      if (offlineSessionRef.current && source !== "offline") return false;
      const effectiveSource: SttProviderId = credentials?.provider ?? source;
      const remote = current.audioSource === "remote";

      // A remote microphone is raw audio, and only a raw-audio recogniser can
      // hear it. The browser recogniser opens its own (local) microphone and
      // the demo hears nothing — either would look like a working session
      // while ignoring the phone entirely. Refuse instead of substituting.
      if (remote && effectiveSource !== "deepgram" && effectiveSource !== "openai") {
        throw new TransportError(
          "unsupported",
          REMOTE_MIC_NEEDS_RAW_STT,
        );
      }

      if (effectiveSource !== source) {
        // Not a fault, but not silent either: the interpreter agreed to send
        // audio to one provider and it is going to a different one.
        setError(
          `Speech recognition switched to ${STT_PROVIDER_INFO[effectiveSource]?.label ?? effectiveSource} — the input you chose is not available here. Voice is sent to that provider instead.`,
        );
      } else if (credentials?.scriptFidelity === "variant-lossy") {
        // The recogniser takes the base language only, so the script the
        // interpreter chose is not the script that will come back. Said once,
        // plainly, rather than discovered from the transcript.
        setError(
          `This recogniser transcribes ${languageName(current.sourceLanguage)} using the base language only, so the written form may not match the script you chose.`,
        );
      }

      const provider = createSpeechProvider({
        provider: effectiveSource,
        language: current.sourceLanguage,
        localModel: current.localSpeechModel,
        // A live session is by definition bilingual, and the language the
        // interpreter is producing is the one the speaker is most likely to
        // drop into mid-sentence. Recognisers that can use that are told; the
        // rest are unaffected.
        guestLanguage: current.targetLanguage,
        hints,
        credentials,
        demo: {
          script,
          speed: current.demoSpeed,
          onBeat: (beat) => setDemoBeat(beat),
          onComplete: () => {
            engineRef.current?.setConnection("idle");
          },
        },
      });
      providerRef.current = provider;

      provider.onPartial((text) => engineRef.current?.handlePartial(text));
      provider.onStable((text) => engineRef.current?.handleStable(text));
      provider.onError((err) => {
        providerErrorRef.current = err.message;
        setError(err.message);
      });
      provider.onStatus((status, detail) => {
        engineRef.current?.setConnection(mapStatus(status));
        engineRef.current?.setHealth(
          "stt",
          status === "error" ? "down" : status === "reconnecting" ? "degraded" : "ok",
        );

        // A recogniser reporting a terminal error is no longer listening. What
        // happens next depends entirely on WHY — and the provider knows, so it
        // hands its own error CODE over as `detail`. Classifying the human
        // sentence instead is how "Microphone access was refused" came to be
        // treated as a lost audio device.
        if (status === "error") {
          const message =
            providerErrorRef.current ?? "Speech recognition stopped unexpectedly.";
          supervisor.report(speechFailureKind(detail), message);
        }
      });

      // Resolve the phone's stream BEFORE opening the recogniser, so a missing
      // phone fails fast and never leaves a billed socket open with no audio.
      const remoteStream = remote ? liveRemoteStream(current.remoteStream?.()) : null;
      if (remote && !remoteStream) {
        // `transport`, not `device`: after a brief phone reconnect the stream
        // reappears on its own, and the supervisor's bounded retries pick it
        // up without anyone having to press Resume.
        throw new TransportError("transport", REMOTE_MIC_NOT_CONNECTED);
      }

      try {
        await provider.connect();
      } finally {
        if (providerRef.current !== provider) await provider.disconnect();
      }
      if (providerRef.current !== provider) return false;
      setActiveSpeech(effectiveSource);
      if (!current.interpretEndpoint && effectiveSource !== "demo") localRuntime.setRoute("speechRoute", effectiveSource);

      if (provider.needsAudio) {
        if (!MicrophoneCapture.isSupported()) {
          throw new TransportError("unsupported", "This browser cannot capture microphone audio.");
        }
        const monitor = inputMonitorRef.current;
        const mic = new MicrophoneCapture({
          // With `stream` set, MicrophoneCapture never calls getUserMedia and
          // never stops tracks it does not own: the remote receiver keeps them.
          ...(remoteStream
            ? { stream: remoteStream }
            : { deviceId: current.audioDeviceId || undefined }),
          noiseSuppression: current.noiseSuppression === true,
          onFrame: (frame) => provider.sendAudio(frame),
          // Numbers about the frames already being sent — not a second stream.
          onLevel: (level) => monitor.observe(level),
          onError: (err) => setError(err.message),
          onEnded: () => {
            if (remote) {
              supervisor.report("transport", REMOTE_MIC_DISCONNECTED);
              return;
            }
            supervisor.report(
              "device",
              current.audioDeviceId
                ? "The selected audio input disconnected. Reconnect it or choose System default, then tap Resume."
                : "The audio input disconnected. Check the input device, then tap Resume.",
            );
          },
        });
        micRef.current = mic;
        await mic.start();
        // A track can theoretically end while AudioWorklet setup is still
        // finishing. In that case terminal teardown has already detached this
        // mic; never let the tail of this call resurrect the session.
        if (micRef.current !== mic) return false;

        monitor.start();
        setInputLabel(remote ? REMOTE_MIC_INPUT_LABEL : (mic.trackInfo()?.label ?? ""));
        setInputHealth(monitor.snapshot());
        if (inputPollRef.current) clearInterval(inputPollRef.current);
        inputPollRef.current = setInterval(() => {
          const next = monitor.snapshot();
          setInputHealth((previous) => (sameInputHealth(previous, next) ? previous : next));
        }, INPUT_HEALTH_POLL_MS);
      } else {
        // The browser recogniser opens its own microphone; ASAD never sees the
        // samples, so it cannot honestly report a level. Say so rather than
        // showing a meter that measures nothing.
        setInputLabel("");
        setInputHealth(current.source === "demo" ? NO_INPUT_HEALTH : BROWSER_MANAGED_INPUT_HEALTH);
      }

      tickRef.current = setInterval(() => engineRef.current?.tick(), TICK_MS);
      return true;
    },
    [script],
  );

  /**
   * Pick the session back up after an interruption a person has now cleared.
   *
   * Unlike `start()` this keeps the existing engine, so the transcript, the
   * settled names, the glossary and the Scripture list all survive. `start()`
   * remains the way to begin a NEW session.
   */
  const resume = useCallback(async () => {
    providerErrorRef.current = null;
    setError(null);
    await supervisorRef.current?.resume();
  }, []);

  const start = useCallback(async () => {
    if (phase === "running" || phase === "starting" || phase === "recovering") return;

    const current = optionsRef.current;
    // Reset cached cloud lane so selecting another endpoint between sessions works.
    cloudLaneRef.current = null;
    // This function is called synchronously from the launcher's Start click.
    // Kick off Translator.create() before the first await so Chrome can use the
    // user's activation to download/instantiate the local language pack.
    const offline = !current.interpretEndpoint && current.source !== "demo" && (current.offlineMode || navigator.onLine === false);
    offlineSessionRef.current = offline;
    startedOnRemoteRef.current = current.audioSource === "remote";
    setOfflineSession(offline);
    setActiveSpeech(undefined);
    if (!current.interpretEndpoint && current.source !== "demo") {
      releaseLocalRef.current?.();
      releaseLocalRef.current = localRuntime.retain();
    }
    if (!offline && current.source !== "demo" &&
        (!current.translationEngine || current.translationEngine === "auto")) prepareBrowserTranslator();

    setError(null);
    setFault(null);
    providerErrorRef.current = null;
    setPhase("starting");
    setDemoBeat(null);
    setLastProvider(undefined);
    setSnapshot(emptySnapshot(current.context));
    pendingRenderLatencyRef.current = [];
    provisionalRenderedAtRef.current.clear();

    const engine = new InterpretationEngine({
      context: current.context,
      source: current.sourceLanguage,
      target: current.targetLanguage,
      lag: current.lag,
      prep: current.prep ?? emptyPrepSheet(),
      interpret,
      provisional: provisionalLane,
      resolveBible:
        current.source !== "demo" && current.resolveScripture !== false ? resolveBible : undefined,
      onTurnTiming: (timing) => {
        if (current.source === "demo") return;
        recordTurnTiming(timing);
      },
      onChange: setSnapshot,
    });
    engineRef.current = engine;
    engine.start();
    setStartedAt(Date.now());

    supervisorRef.current?.dispose();
    const supervisor: TransportSupervisor = new TransportSupervisor({
      open: () => openTransport(engine, supervisor),
      close: teardown,
      classify: describeStartFailure,
      onState: ({ phase: transportPhase, fault: nextFault }) => {
        if (engineRef.current !== engine) return;
        const mapped = PHASE_FOR[transportPhase];
        if (mapped) setPhase(mapped);
        setFault(nextFault);
        if (transportPhase === "failed-to-start") {
          releaseLocalRef.current?.();
          releaseLocalRef.current = null;
        }
        if (nextFault) {
          setError(nextFault.message);
          engine.setConnection(nextFault.recovering ? "reconnecting" : "error");
          engine.setHealth(
            "stt",
            nextFault.recovering ? "degraded" : "down",
            nextFault.message,
          );
        } else if (transportPhase === "open") {
          engine.setHealth("stt", "ok");
        }
      },
    });
    supervisorRef.current = supervisor;
    await supervisor.start();
  }, [
    phase,
    interpret,
    openTransport,
    prepareBrowserTranslator,
    provisionalLane,
    recordTurnTiming,
    resolveBible,
    teardown,
  ]);

  useEffect(() => {
    const onOffline = () => {
      if (optionsRef.current.source === "demo" || optionsRef.current.interpretEndpoint ||
          !supervisorRef.current || offlineSessionRef.current) return;
      offlineSessionRef.current = true;
      setOfflineSession(true);
      engineRef.current?.refreshTranslationRoute();
      supervisorRef.current.report("transport", "Connection lost. Switching to on-device speech recognition.");
    };
    const onVisibility = () => {
      if (document.hidden && providerRef.current?.id === "offline") {
        supervisorRef.current?.report("device", "Local microphone paused when ASAD went into the background. Tap Resume to continue.");
      }
    };
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Push setting changes into the running engine rather than restarting it.
  useEffect(() => {
    engineRef.current?.setContextMode(options.context);
  }, [options.context]);

  useEffect(() => {
    engineRef.current?.setLanguages(options.sourceLanguage, options.targetLanguage);
  }, [options.sourceLanguage, options.targetLanguage]);

  useEffect(() => {
    engineRef.current?.setLag(options.lag);
  }, [options.lag]);

  useEffect(() => {
    if (options.prep) engineRef.current?.setPrep(options.prep);
  }, [options.prep]);

  useEffect(() => {
    // Set on the way IN as well as cleared on the way out.
    //
    // It was only ever cleared, and that is a bug with teeth under React's
    // StrictMode, which mounts, unmounts and remounts: the cleanup ran once,
    // `mountedRef` stayed false for the rest of the page's life, and the
    // on-device translator was destroyed the moment it finished preparing —
    // so the fast lane silently never existed and every turn waited on the
    // cloud.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      supervisorRef.current?.dispose();
      supervisorRef.current = null;
      releaseLocalRef.current?.();
      releaseLocalRef.current = null;
      browserTranslatorRef.current?.destroy();
      browserTranslatorRef.current = null;
      browserTranslatorPreparationRef.current = null;
      flushClientTelemetry();
      void teardown();
    };
  }, [flushClientTelemetry, teardown]);

  const correct = useCallback((from: string, to: string, english?: string) => {
    engineRef.current?.correct(from, to, english);
  }, []);

  return {
    snapshot,
    phase,
    error,
    fault,
    demoBeat,
    lastProvider,
    offlineSession,
    activeSpeech,
    browserTranslatorStatus,
    inputHealth,
    inputLabel,
    startedAt,
    script,
    start,
    resume,
    stop,
    correct,
    dismissError: useCallback(() => {
      providerErrorRef.current = null;
      setError(null);
    }, []),
    /** Transcript-free lane counters, for diagnostics and the soak harness. */
    laneStats: useCallback(() => engineRef.current?.laneStats(), []),
  };
}

export type LiveSession = ReturnType<typeof useLiveSession>;

export type { SessionFailureKind, SessionFault };

export const REMOTE_MIC_INPUT_LABEL = "Remote microphone (iPhone · ASAD pairing)";
export const REMOTE_MIC_NEEDS_RAW_STT =
  "The remote iPhone microphone needs a raw-audio recogniser (Deepgram or OpenAI). The browser recogniser can only hear this Mac's own microphone, so the session was not started.";
export const REMOTE_MIC_NOT_CONNECTED =
  "The remote iPhone microphone is not connected. Reconnect it from the launcher (or tap Start Microphone on the iPhone), then tap Resume.";
export const REMOTE_MIC_DISCONNECTED =
  "The remote iPhone microphone disconnected. Waiting for it to reconnect — the transcript is kept.";

/** The remote stream, only if it still carries a live audio track. */
export function liveRemoteStream(stream: MediaStream | null | undefined): MediaStream | null {
  if (!stream) return null;
  return stream.getAudioTracks().some((track) => track.readyState === "live") ? stream : null;
}

/** A start/recovery failure carrying its own classification. */
export class TransportError extends Error {
  constructor(
    readonly kind: SessionFailureKind,
    message: string,
  ) {
    super(message);
    this.name = "TransportError";
  }
}

/** Turn anything thrown by `openTransport` into a classified, sayable fault. */
export function describeStartFailure(error: unknown): { kind: SessionFailureKind; message: string } {
  if (error instanceof TransportError) return { kind: error.kind, message: error.message };
  if (error instanceof Error) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return {
        kind: "permission",
        message: "Microphone permission was denied. Grant access, then tap Resume.",
      };
    }
    if (error.name === "OverconstrainedError" || error.name === "NotFoundError") {
      return {
        kind: "device",
        message:
          "The selected audio input is unavailable. Reconnect it or choose System default, then tap Resume.",
      };
    }
    if (error.name === "NotReadableError" || error.name === "AbortError") {
      return {
        kind: "device",
        message: "The audio input could not be opened — another application may be using it.",
      };
    }
    // A recogniser that rejected `connect()` carries its own code.
    const code = (error as Error & { code?: string }).code;
    return { kind: speechFailureKind(code), message: error.message };
  }
  return { kind: "transport", message: "Could not start the session." };
}

const mapStatus = (status: SttStatus): ConnectionState => {
  switch (status) {
    case "connecting":
      return "connecting";
    case "listening":
      return "live";
    case "reconnecting":
      return "reconnecting";
    case "error":
      return "error";
    case "closed":
      return "idle";
    default:
      return "idle";
  }
};
