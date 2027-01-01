"use client";

/**
 * The launcher.
 *
 * ONE QUESTION, ASKED ONCE: which language into which language. Everything
 * else the console used to demand before a word was spoken — sermon or
 * general, which recogniser, how far behind to run — is either inferred, or
 * decided for you and revisable later.
 *
 * "Sermon Mode" and "General Mode" are gone. They were a fork the product
 * carried in eleven places, made before anyone had spoken, and unrevisable
 * afterwards. The context is now inferred from the speech itself and is
 * visible in the console as a chip an interpreter can override in one tap.
 *
 * TWO CONSTRAINTS MEET HERE, and they look like they conflict:
 *
 *  1. `start()` must run inside the button's own click handler. The Web Speech
 *     API is permission-sensitive on Safari/iOS: deferring
 *     `SpeechRecognition.start()` to a mounted component effect loses the
 *     transient user activation from the tap, and recognition silently never
 *     begins.
 *
 *  2. Nothing may reach a cloud provider before the privacy disclosure has
 *     been acknowledged. The console used to fetch that disclosure after
 *     starting, so the microphone opened and the first words of the sermon
 *     were sent before the interpreter was told they would be.
 *
 * They reconcile by resolving consent BEFORE the tap rather than after it.
 * The disclosure is settled here, on the launcher, while the interpreter is
 * still choosing a language pair — and when it is outstanding, the
 * interpreter's "I understand" IS the user gesture that starts the session.
 * Both constraints hold, and neither is traded away.
 */
import { DeskTitle } from "@/components/brand/DeskTitle";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ContextMode, ResolvedContext, StoredSession } from "@/types";
import { loadSettings, prepStore, settingsStore } from "@/lib/storage";
import { useLocalStore } from "@/lib/local-store";
import { useCapability } from "@/hooks/useCapability";
import {
  STT_PROVIDER_INFO,
  WebSpeechProvider,
  sttLanguageSupport,
  type CounterSttProvider,
  type SttProviderId,
} from "@/providers/stt";
import { Button } from "@/components/ui/primitives";
import { openSession, readSessionState } from "@/lib/session-client";
import type { AppConfig } from "@/app/api/config/route";
import { BRAND } from "@/lib/brand";
import { LauncherBar } from "@/components/brand/LauncherBar";
import { useReadingSize } from "@/components/brand/ReadingSize";
import styles from "./StartScreen.module.css";
import {
  findLanguage,
  languageName,
  liveLanguagePairProblem,
  type LanguagePairProblem,
} from "@/lib/languages";
import { CONTEXT_LABEL_KO } from "@/interpreter/context/context-mode";
import { HomeLink } from "@/components/HomeLink";
import { useOnline } from "@/hooks/useOnline";
import { OfflineSettings, useOfflineRuntime } from "./OfflineSettings";
import { isKoEn, localRuntime, turboLanguage, turboReleaseQualityBlocked, TURBO_QUALITY_MESSAGE } from "@/providers/offline/runtime";
import { LiveConsole } from "./LiveConsole";
import { LanguagePair } from "./LanguagePair";
import {
  REMOTE_MIC_DISCONNECTED,
  REMOTE_MIC_NOT_CONNECTED,
  useLiveSession,
} from "./useLiveSession";
import { useBoothAudioInput } from "./useBoothAudioInput";
import { isBoothPreflightAcknowledged } from "./booth-preflight-ack";
import { describeAudioInput } from "./audio-input-kind";
import { preferredSttSource } from "./sourcePreference";
import { sttDisclosureFor, useCloudConsent } from "./useCloudConsent";
import { PrivacyDisclosure } from "./PrivacyDisclosure";
import { Readiness, type ReadinessRow } from "./Readiness";
import { SessionSummary } from "@/features/sessions/SessionSummary";
import { useRemoteMicReceiver } from "@/features/remote-mic/useRemoteMicReceiver";
import { useStreamLevel } from "@/features/remote-mic/useStreamLevel";
import {
  RemoteMicPanel,
  remotePreflight,
  type RemotePreflight,
} from "@/features/remote-mic/RemoteMicPanel";

/** Sentinel for "no stream was present when the session was interrupted". */
const NO_STREAM = {} as MediaStream;

/** Auto-resume applies only to interruptions caused by the phone going away. */
export function shouldAutoResumeRemote(faultMessage: string | undefined): boolean {
  return faultMessage === REMOTE_MIC_NOT_CONNECTED || faultMessage === REMOTE_MIC_DISCONNECTED;
}

/** Where a raw-audio session listens. Continuity iPhones are a `device`. */
type AudioMode = "device" | "remote";

/** Recognisers that accept explicit raw audio — the only ones a remote stream can feed. */
const RAW_AUDIO_SOURCES: ReadonlySet<SttProviderId> = new Set(["deepgram", "openai"]);

type Screen = "start" | "live" | "review";

/**
 * Korean labels for the launcher.
 *
 * They live here rather than in the shared modules on purpose: those are
 * shared with the live console, which stays in the TARGET language because its
 * CONTENT is the target language. The interpreter reading the console is
 * looking for the next line they have to say; a Korean word in that chrome is
 * a word in the wrong language sitting next to the one thing they are reading
 * at speed.
 *
 * The launcher is the opposite — nothing is being read aloud yet, the reader
 * is Korean, and the old screen mixed the two in a way that belonged to
 * neither. So: chrome follows the reader, content follows the work.
 *
 * Provider names stay Latin. "Deepgram" is a proper noun and transliterating
 * it helps nobody.
 */
const SOURCE_LABEL_KO: Partial<Record<SttProviderId, string>> = {
  demo: "데모",
  webspeech: "브라우저",
};

const PAIR_PROBLEM_KO: Record<LanguagePairProblem, string> = {
  "unknown-source": "선택한 언어는 음성 입력을 지원하지 않습니다.",
  "unknown-target": "이 언어는 통역 결과 언어로 지원되지 않습니다.",
  "same-language": "같은 언어끼리는 통역할 수 없습니다. 한쪽을 바꿔주세요.",
};

/** Which recogniser family a launcher source id corresponds to. */
const RECOGNISER: Partial<Record<SttProviderId, CounterSttProvider>> = {
  webspeech: "webspeech",
  deepgram: "deepgram",
  openai: "openai",
};

export function StartScreen() {
  const [screen, setScreen] = useState<Screen>("start");
  const [settings, updateSettings] = useLocalStore(settingsStore);
  const [prep] = useLocalStore(prepStore);
  const online = useOnline();
  const reading = useReadingSize();
  const local = useOfflineRuntime();
  const offlineMode = settings.offlineMode || !online;
  const offlineReady = local.shell && local.translation.status === "ready" && local.speech.status === "ready";
  useEffect(() => { void localRuntime.prepare(["translation", "speech"], false); }, []);
  // Turbo is ~566 MB on the GPU. Restore it only for someone who chose it.
  const turboSelected = settings.speechEngine === "turbo";
  useEffect(() => { if (turboSelected) void localRuntime.prepare(["speechTurbo"], false); }, [turboSelected]);
  const localSpeechModel = turboSelected ? "speechTurbo" as const : "speech" as const;
  const [sourceOverride, setSourceOverride] = useState<SttProviderId | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [finished, setFinished] = useState<StoredSession | null>(null);
  const [reviewSource, setReviewSource] = useState<SttProviderId | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [boothPreflightVerified, setBoothPreflightVerified] = useState(false);

  /** Private-deployment gate, when one is configured. */
  const [gate, setGate] = useState<{ gated: boolean; authorised: boolean } | null>(null);
  const [accessKey, setAccessKey] = useState("");
  const [gateError, setGateError] = useState<string | null>(null);

  const browserSttAvailable = useCapability(() => WebSpeechProvider.isSupported());

  // Ask the server once what it can actually do, so the launcher never offers
  // a cloud provider that will fail the moment the interpreter presses Start.
  useEffect(() => {
    if (offlineMode || navigator.onLine === false || loadSettings().offlineMode) return;
    let cancelled = false;
    fetch("/api/config")
      .then((response) => (response.ok ? response.json() : null))
      .then((value: AppConfig | null) => {
        if (cancelled || !value) return;
        setConfig(value);
      })
      .catch(() => {});
    void readSessionState().then((state) => {
      if (!cancelled) setGate(state);
    });
    return () => {
      cancelled = true;
    };
  }, [offlineMode]);

  const configuredSource = useMemo<SttProviderId>(
    () =>
      preferredSttSource({
        browserSttAvailable,
        cloudAvailable: config?.stt.cloudAvailable ?? false,
        configured: config?.stt.configured as SttProviderId | undefined,
      }),
    [browserSttAvailable, config],
  );

  const source = offlineMode ? "offline"
    : sourceOverride === "demo" ? "demo"
    : settings.speechEngine === "local" || settings.speechEngine === "turbo" ? "offline"
    : settings.speechEngine === "browser" ? "webspeech"
    : sourceOverride ?? configuredSource;
  const [audioMode, setAudioMode] = useState<AudioMode>("device");
  const [remoteSourceConfirmed, setRemoteSourceConfirmed] = useState(false);
  const remoteMode = audioMode === "remote" && source !== "demo" && source !== "offline";
  const rawAudioSource = RAW_AUDIO_SOURCES.has(source);
  const remote = useRemoteMicReceiver();
  // The actual received level, measured only while the launcher shows it.
  const remoteLevel = useStreamLevel(remote.state.stream, screen === "start" && remoteMode);
  const remoteCheck = remotePreflight(remote.state, remoteLevel, remoteSourceConfirmed);
  const canChooseAudioInput = source !== "demo" && source !== "webspeech" && !remoteMode;
  const audioInputs = useBoothAudioInput(canChooseAudioInput);
  const audioDeviceId = audioInputs.deviceId;
  const selectedAudioLabel = audioInputs.selectedLabel;

  // The demo is an authored Korean sermon with authored English. Offering it on
  // any other pair would show an interpreter a translation of a language they
  // did not choose, so the pair is pinned while the demo is selected.
  const sourceLanguage = source === "demo" ? "ko-KR" : settings.sourceLanguage;
  const targetLanguage = source === "demo" ? "en-US" : settings.targetLanguage;
  const pairProblem = liveLanguagePairProblem(sourceLanguage, targetLanguage);

  useEffect(() => {
    const refresh = () =>
      setBoothPreflightVerified(
        settings.context === "worship" &&
          canChooseAudioInput &&
          audioInputs.selectionAvailable &&
          isBoothPreflightAcknowledged(audioDeviceId || undefined),
      );

    refresh();
    // The acknowledgement is intentionally short-lived. Re-check while the
    // launcher is left open so a four-hour-old sound check cannot remain green
    // forever just because nobody navigated away.
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [settings.context, canChooseAudioInput, audioDeviceId, audioInputs.selectionAvailable]);

  const session = useLiveSession({
    context: settings.context,
    sourceLanguage,
    targetLanguage,
    lag: settings.lag,
    prep,
    source,
    audioDeviceId: canChooseAudioInput ? audioDeviceId || undefined : undefined,
    audioSource: remoteMode ? "remote" : "device",
    remoteStream: remote.currentStream,
    noiseSuppression: settings.noiseSuppression,
    translationEngine: settings.translationEngine,
    offlineMode,
    localSpeechModel,
  });

  // The phone came back after the session gave up waiting for it (a long
  // pause, or more than the bounded automatic retries). Someone tapped Start
  // on the phone, which is intent enough: pick the session back up.
  //
  // Only for an interruption the PHONE caused, and only once a NEW stream has
  // arrived since: a recogniser failure with the phone still connected must
  // stay interrupted, or this would undo the supervisor's bounded retries.
  const remoteStream = remote.state.stream;
  const remoteConnected = remote.state.phase === "connected";
  const sessionPhase = session.phase;
  const faultMessage = session.fault?.message;
  const resumeSession = session.resume;
  const streamAtInterruption = useRef<MediaStream | null>(null);
  useEffect(() => {
    if (sessionPhase !== "interrupted") streamAtInterruption.current = null;
  }, [sessionPhase]);
  useEffect(() => {
    if (!remoteMode || screen !== "live" || sessionPhase !== "interrupted") return;
    if (!shouldAutoResumeRemote(faultMessage)) return;
    if (streamAtInterruption.current === null) {
      // Remember what was there when it gave up; resume only for a newer one.
      streamAtInterruption.current = remoteStream ?? NO_STREAM;
      return;
    }
    if (!remoteConnected || !remoteStream || remoteStream === streamAtInterruption.current) return;
    streamAtInterruption.current = remoteStream;
    const timer = window.setTimeout(() => void resumeSession(), 300);
    return () => window.clearTimeout(timer);
  }, [remoteMode, screen, sessionPhase, faultMessage, remoteConnected, remoteStream, resumeSession]);

  // Resolved here, before the tap, so pressing Start can never outrun it.
  const consent = useCloudConsent(source, offlineMode, settings.translationEngine === "local");

  const sources = useMemo(() => {
    const list: SttProviderId[] = ["demo"];
    if (browserSttAvailable) list.push("webspeech");
    if (config?.stt.cloudAvailable) list.push(config.stt.configured as SttProviderId);
    return [...new Set(list)];
  }, [browserSttAvailable, config]);

  const rows = useMemo(
    () =>
      readinessRows({
        config,
        context: settings.context === "auto" ? undefined : settings.context,
        source,
        sourceLanguage,
        targetLanguage,
        consent: consent.phase,
        offlineMode,
        localSpeechModel,
        localTranslationReady: local.translation.status === "ready" && isKoEn(sourceLanguage, targetLanguage),
        audioInputLabel: selectedAudioLabel,
        audioInputSupported: audioInputs.supported,
        audioInputAvailable: audioInputs.selectionAvailable,
        boothPreflightVerified,
        remote: remoteMode ? remoteCheck : undefined,
      }),
    [
      config,
      settings.context,
      source,
      localSpeechModel,
      sourceLanguage,
      targetLanguage,
      consent.phase,
      offlineMode,
      local.translation.status,
      selectedAudioLabel,
      audioInputs.supported,
      audioInputs.selectionAvailable,
      boothPreflightVerified,
      remoteMode,
      remoteCheck,
    ],
  );

  if (screen === "live") {
    return (
      <LiveConsole
        settings={{ ...settings, sourceLanguage, targetLanguage }}
        onSettingsChange={updateSettings}
        prep={prep}
        source={source}
        session={session}
        remoteMic={remoteMode ? remote.state : undefined}
        onEnd={(stored) => {
          setFinished(stored);
          setScreen(stored ? "review" : "start");
        }}
      />
    );
  }

  if (screen === "review" && finished) {
    return <SessionSummary session={finished} onClose={() => setScreen("start")} />;
  }

  /* --- Private deployment gate ------------------------------------------ */
  if (!offlineMode && gate?.gated && !gate.authorised) {
    return (
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-sm flex-col justify-center gap-5 px-5 py-10">
        <header>
          <h1 className="break-all text-xl font-semibold tracking-tight">{BRAND.name}</h1>
          <p className="mt-1.5 text-sm text-[var(--fg-muted)]">
            This deployment is private. Enter its access key to continue.
          </p>
        </header>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setGateError(null);
            void openSession(accessKey).then((ok) => {
              if (ok) setGate({ gated: true, authorised: true });
              else setGateError("That key was not accepted.");
            });
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--fg-dim)]">
              Access key
            </span>
            <input
              type="password"
              value={accessKey}
              autoComplete="current-password"
              onChange={(event) => setAccessKey(event.target.value)}
              className="min-h-11 rounded-md border border-[var(--line-strong)] bg-[var(--bg-raised)] px-3 text-sm outline-none focus-visible:border-[var(--accent)]"
            />
          </label>
          {gateError && (
            <p role="alert" className="text-xs text-[var(--danger)]">
              {gateError}
            </p>
          )}
          <Button tone="primary" size="lg" type="submit">
            Continue
          </Button>
        </form>
      </div>
    );
  }

  const blocked = rows.some((row) => row.level === "blocked");
  const setupReady =
    !pairProblem &&
    !blocked &&
    (!offlineMode || offlineReady) &&
    (source !== "offline" || local[localSpeechModel].status === "ready") &&
    (settings.translationEngine !== "local" || local.translation.status === "ready" && isKoEn(sourceLanguage, targetLanguage)) &&
    !(canChooseAudioInput && !audioInputs.selectionAvailable) &&
    // A paired phone is not proof of audio: samples must actually be arriving.
    !(remoteMode && (!rawAudioSource || !remoteCheck.canStart));

  const remoteSttNotice = (
    <>
      <p>
        {source === "webspeech"
          ? "브라우저 음성 인식은 이 맥의 마이크만 들을 수 있어서 휴대폰 원격 마이크의 소리를 받아쓸 수 없습니다."
          : "선택한 인식 방식은 원격 마이크 소리를 받을 수 없습니다."}{" "}
        원격 마이크에는 오디오를 직접 받는 음성 인식(Deepgram 또는 OpenAI)이 필요합니다.
      </p>
      {config?.stt.cloudAvailable && RAW_AUDIO_SOURCES.has(config.stt.configured as SttProviderId) ? (
        <button
          type="button"
          onClick={() => setSourceOverride(config.stt.configured as SttProviderId)}
          className="mt-2 min-h-11 rounded-md border border-[var(--line-strong)] px-3 text-xs font-semibold text-[var(--fg)]"
        >
          {STT_PROVIDER_INFO[config.stt.configured as SttProviderId].label}(으)로 전환
        </button>
      ) : (
        <p className="mt-1">
          이 배포에는 그런 음성 인식이 설정되어 있지 않습니다. 배포 관리자에게 설정을 요청하세요. 지금은 휴대폰 연결과 소리 점검까지만 할 수 있습니다.
        </p>
      )}
    </>
  );

  /**
   * Start the session.
   *
   * Called synchronously from a click handler — the button's, or the
   * disclosure's acceptance button. Both are user gestures, which is what keeps
   * Safari's recogniser permission alive.
   */
  const beginSession = () => {
    // Belt and braces around the invariant: nothing starts while consent is
    // unresolved, or on a pair that cannot work.
    if (!setupReady) return;
    if (consent.phase === "needed") {
      setReviewSource(source);
      return;
    }
    if (!consent.mayStart) return;
    setScreen("live");
    void session.start();
  };

  return (
    <div lang="ko" data-surface="launcher" data-large-text={reading.large} className={styles.screen}>
      <LauncherBar reading={reading.control} />
      <div className={styles.shell}>
        <main className={styles.layout}>
          <div className={styles.workspace}>
            <div className={styles.intro}>
              <DeskTitle desk="live"><h1>발표 통역하기</h1></DeskTitle>
              <p>발표를 들으며 번역 자막을 읽어요.</p>
            </div>
            <section className={`gu-panel ${styles.primaryPanel}`} aria-label="통역 언어 선택">
              <fieldset disabled={source === "demo"} className="min-w-0">
                <LanguagePair
                  source={sourceLanguage}
                  target={targetLanguage}
                  onSourceChange={(value) =>
                    updateSettings({ ...settings, sourceLanguage: value })
                  }
                  onTargetChange={(value) =>
                    updateSettings({ ...settings, targetLanguage: value })
                  }
                  onSwap={
                    source === "demo"
                      ? undefined
                      : () =>
                          updateSettings({
                            ...settings,
                            sourceLanguage: targetLanguage,
                            targetLanguage: sourceLanguage,
                          })
                  }
                />
              </fieldset>
              {/* --- Where the audio comes from -------------------------------- */}
              {source !== "demo" && source !== "offline" && (
                <fieldset className={styles.audioSection}>
                  <legend>마이크</legend>
                  <div role="radiogroup" aria-label="오디오 입력 방식" className={styles.audioChoices}>
                    <AudioModeOption
                      checked={audioMode === "device"}
                      onSelect={() => setAudioMode("device")}
                      title="이 기기의 마이크"
                      detail="내장 또는 USB"
                    />
                    <AudioModeOption
                      checked={audioMode === "remote"}
                      onSelect={() => setAudioMode("remote")}
                      title="휴대폰 마이크 연결"
                      detail="QR로 연결"
                    />
                  </div>
                  {remoteMode && (
                    <RemoteMicPanel
                      remote={remote}
                      level={remoteLevel}
                      preflight={remoteCheck}
                      onSourceConfirmedChange={setRemoteSourceConfirmed}
                      sttCompatible={rawAudioSource}
                      sttNotice={remoteSttNotice}
                      worship={settings.context === "worship" || settings.context === "auto"}
                    />
                  )}
                </fieldset>
              )}

              {source === "offline" && !isKoEn(sourceLanguage, targetLanguage) && (
                <button type="button" className="min-h-12 text-[var(--accent)] font-semibold underline"
                  onClick={() => updateSettings({ ...settings, sourceLanguage: "ko-KR", targetLanguage: "en-US" })}>
                  기기 통역에 맞게 한국어 → 영어로 변경
                </button>
              )}
              {offlineMode && !offlineReady && (
                <p role="status" className="mt-3">
                  {online ? "오프라인 통역 파일을 준비해 주세요." : "인터넷 연결이 끊겼어요. 준비된 질문과 답은 바로 쓸 수 있어요."}
                  <HomeLink className="flex min-h-11 items-center font-semibold text-[var(--accent)] underline" href="/#express">한 화면으로 대화하기</HomeLink>
                </p>
              )}
              {blocked && rows.filter((row) => row.level === "blocked").map((row) => (
                <p key={row.label} role="alert" className="mt-3 text-sm font-medium text-[var(--danger)]">{row.detail || row.value}</p>
              ))}
              {!setupReady && !blocked && !(offlineMode && !offlineReady) && (
                <p role="alert" className="mt-3 text-sm text-[var(--danger)]">고급 설정에서 마이크와 오프라인 통역 준비 상태를 확인하세요.</p>
              )}
              {source === "demo" && (
                <p className={styles.consentFootnote}>데모는 마이크 없이 한국어 예시를 영어로 보여줘요.
                  {sourceOverride === "demo" && configuredSource !== "demo" && (
                    <button type="button" className="ml-2 min-h-11 underline" onClick={() => setSourceOverride(null)}>실시간 통역으로 돌아가기</button>
                  )}
                </p>
              )}

              <Button
                tone="primary"
                size="lg"
                disabled={!setupReady || (!consent.mayStart && consent.phase !== "needed")}
                onClick={beginSession}
                className={`gu-action ${styles.startButton}`}
              >
                {consent.phase === "checking"
                  ? "개인정보 설정 확인 중…"
                  : consent.phase === "needed"
                    ? "개인정보 확인하고 시작"
                    : source === "demo"
                      ? "데모 실행"
                      : "통역 보조 시작"}
              </Button>
              {source !== "demo" && <p className={styles.consentFootnote}>시작하면 마이크를 켜요. 이름과 숫자는 한 번 더 확인하세요.</p>}
            </section>
            <section className={styles.settingsPanel} aria-label="추가 설정">
              {!offlineMode && online && (
                <Link href="/audience/host" prefetch={false}
                  className="block py-3 font-semibold text-[var(--accent)]">
                  청중에게 자막 보내기 · 다국어 QR →
                </Link>
              )}
              <details className={styles.advanced}>
                <summary>자막 크기와 원문 표시</summary>
                <div className={styles.captionControls}>
                  <p style={{ fontSize: `${1.25 * settings.fontScale}rem` }}>이렇게 자막이 보여요.</p>
                  <label>
                    <span>자막 크기 {Math.round(settings.fontScale * 100)}%</span>
                    <input type="range" min="70" max="190" step="10" value={Math.round(settings.fontScale * 100)}
                      aria-label="자막 크기" aria-valuetext={Math.round(settings.fontScale * 100) + "%"}
                      onChange={(event) => updateSettings({ ...settings, fontScale: Number(event.target.value) / 100 })} />
                  </label>
                  <button type="button" onClick={() => updateSettings({ ...settings, fontScale: 1 })}>기본 크기</button>
                  {settings.view === "console" && <label>
                    <input type="checkbox" checked={settings.showSource}
                      onChange={(event) => updateSettings({ ...settings, showSource: event.target.checked })} />
                    원문도 함께 보기
                  </label>}
                </div>
              </details>

              <details
                open={advanced}
                onToggle={(event) => setAdvanced((event.target as HTMLDetailsElement).open)}
                className={styles.advanced}
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 py-3 text-sm font-medium marker:content-none">
                  <span>
                    <span className="font-semibold text-[var(--accent)]">고급 설정</span>
                    <span className="ml-2 text-sm text-[var(--fg-muted)]">
                      오프라인 통역 · 마이크 · 자료
                    </span>
                  </span>
                  <svg aria-hidden viewBox="0 0 20 20" className="size-4 shrink-0 text-[var(--accent)]" fill="none">
                    <path
                      d="m7.5 4.5 5.5 5.5-5.5 5.5"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </summary>
                <div className="flex flex-col gap-4 border-t border-[var(--line)] px-4 py-3.5">
                  {/* --- Optional hints, never prerequisites ----------------------- */}
                  <div className={styles.quickSettings}>
                    <HintSelect
                      label="상황"
                      value={settings.context}
                      onChange={(value) => updateSettings({ ...settings, context: value })}
                      options={(Object.keys(CONTEXT_LABEL_KO) as ContextMode[]).map((mode) => ({
                        value: mode,
                        label: mode === "auto" ? `상황: ${CONTEXT_LABEL_KO.auto}` : CONTEXT_LABEL_KO[mode],
                      }))}
                      title="보통은 자동으로 두세요. ASAD가 말에서 상황을 알아서 읽습니다."
                    />

                    <Link
                      href="/prep"
                      className="inline-flex min-h-11 items-center rounded-lg border border-[var(--line)] bg-[var(--bg-raised)] px-3 text-sm text-[var(--fg-muted)] hover:border-[var(--line-strong)] hover:text-[var(--fg)]"
                    >
                      용어·준비
                      {prep.speaker || prep.title ? (
                        <span className="ml-1.5 text-[var(--accent)]">·</span>
                      ) : null}
                    </Link>

                    {canChooseAudioInput && audioInputs.supported && (
                      <select
                        aria-label="오디오 입력 장치"
                        value={audioDeviceId}
                        onChange={(event) => audioInputs.setDeviceId(event.target.value)}
                        className="min-h-11 max-w-[16rem] rounded-lg border border-[var(--line)] bg-[var(--bg-raised)] px-3 text-sm text-[var(--fg-muted)] outline-none focus-visible:border-[var(--accent)]"
                      >
                        {audioDeviceId && !audioInputs.selectionAvailable ? (
                          <option value={audioDeviceId} disabled>
                            이전에 선택한 입력 · 연결 끊김
                          </option>
                        ) : null}
                        <option value="">오디오: 시스템 기본값</option>
                        {audioInputs.devices
                          .filter((device) => device.deviceId !== "default")
                          .map((device) => (
                            <option key={device.deviceId} value={device.deviceId}>
                              {device.label}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>

                  <OfflineSettings
                    settings={settings}
                    onChange={(next) => {
                      if (next.speechEngine !== settings.speechEngine) setSourceOverride(null);
                      updateSettings(next);
                    }}
                  />
                  {!offlineMode && settings.speechEngine === "auto" && <HintSelect
                    label="인식"
                    value={source}
                    onChange={(value) => setSourceOverride(value)}
                    options={sources.map((id) => ({
                      value: id,
                      label: `인식: ${SOURCE_LABEL_KO[id] ?? STT_PROVIDER_INFO[id].label}`,
                    }))}
                    title="음성 인식을 어디서 할지 고릅니다."
                  />}
                  <HintSelect
                    label="지연"
                    value={settings.lag}
                    onChange={(value) => updateSettings({ ...settings, lag: value })}
                    options={[
                      { value: "fast", label: "지연: 빠르게 (~1초)" },
                      { value: "balanced", label: "지연: 기본 (~2–3초)" },
                      { value: "safe", label: "지연: 안전하게 (~4–6초)" },
                    ]}
                    title="화자보다 얼마나 뒤에서 따라갈지 정합니다."
                  />
                  <Link
                    href="/sessions"
                    className="text-sm text-[var(--fg-muted)] underline-offset-4 hover:text-[var(--fg)] hover:underline"
                  >
                    지난 세션 보기
                  </Link>
                </div>
              </details>
            </section>

            <details className={styles.advanced}>
              <summary>연결 상태와 마이크 점검</summary>
              <Readiness rows={rows} demo={source === "demo"} />
              <Link href="/booth-preflight" className="block p-4 text-[var(--accent)]">마이크 및 음향 점검</Link>
              <p className="p-4 text-sm">Space 멈춤 · T 프롬프터 · K 원문 · G 용어 · +/− 글자 크기</p>
            </details>
          </div>
        </main>

        {/* Shown BEFORE anything opens. Accepting is the user gesture that
          starts the session, so consent and Safari's permission model are
          satisfied by the same tap. */}
        {setupReady && consent.phase === "needed" && reviewSource === source && (
          <PrivacyDisclosure
            onCancel={() => setReviewSource(null)}
            providers={consent.providers}
            onAccept={() => {
              setReviewSource(null);
              consent.grant();
              // Not `beginSession()`: `consent` is the value captured by this
              // render, where the phase is still "needed", so the guard inside
              // it would refuse. Acknowledging IS the gesture, so start here.
              setScreen("live");
              void session.start();
            }}
            onUseLocalOnly={() => {
              setReviewSource(null);
              consent.decline();
              setSourceOverride("demo");
            }}
          />
        )}
      </div>
    </div>
  );
}

function AudioModeOption({
  checked,
  onSelect,
  title,
  detail,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={checked ? styles.audioOptionSelected : styles.audioOption}
    >
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-xs text-[var(--fg-muted)]">{detail}</span>
    </button>
  );
}

/** A secondary control: one select, labelled in place, no surrounding card. */
function HintSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  title,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  title?: string;
}) {
  return (
    <select
      aria-label={label}
      title={title}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
      className="min-h-11 rounded-lg border border-[var(--line)] bg-[var(--bg-raised)] px-3 text-sm text-[var(--fg-muted)] outline-none hover:border-[var(--line-strong)] hover:text-[var(--fg)] focus-visible:border-[var(--accent)]"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * The readiness answers.
 *
 * Exported for tests: "the launcher never tells an interpreter to set an
 * environment variable", and "an unsupported language pair is refused before
 * the microphone opens", are product rules worth asserting rather than
 * remembering.
 */
export function readinessRows(input: {
  config: AppConfig | null;
  context?: ResolvedContext;
  source: SttProviderId;
  sourceLanguage?: string;
  targetLanguage?: string;
  consent?: string;
  offlineMode?: boolean;
  /** Which on-device model the `offline` source runs. */
  localSpeechModel?: "speech" | "speechTurbo";
  localTranslationReady?: boolean;
  audioInputLabel?: string;
  audioInputSupported?: boolean;
  audioInputAvailable?: boolean;
  boothPreflightVerified?: boolean;
  /** Set when the input is the paired phone rather than a local device. */
  remote?: RemotePreflight;
}): ReadinessRow[] {
  const { config, source } = input;
  const demo = source === "demo";
  const info = STT_PROVIDER_INFO[source];
  const sourceLanguage = input.sourceLanguage ?? "ko-KR";
  const targetLanguage = input.targetLanguage ?? "en-US";

  const turbo = input.localSpeechModel === "speechTurbo";
  const language = languageRow({ demo, source, sourceLanguage, targetLanguage, turbo, offlineMode: input.offlineMode });

  const audio: ReadinessRow = input.remote && !demo
    ? remoteAudioRow(input.remote, RAW_AUDIO_SOURCES.has(source), input.context === "worship")
    : demo
    ? { label: "입력", value: "녹음된 한국어 설교", level: "ready" }
    : source === "webspeech"
      ? {
          label: "입력",
          value: "시스템 기본 마이크",
          level: "limited",
          detail:
            "입력 장치는 브라우저 음성 인식이 고릅니다. 교회 믹서를 써야 한다면 예배 전에 시스템 입력을 먼저 지정해 두세요.",
        }
      : input.audioInputSupported === false
        ? {
            label: "입력",
            value: "이 브라우저는 오디오 입력 목록을 읽지 못합니다",
            level: "limited",
          }
        : input.audioInputAvailable === false
          ? {
              label: "입력",
              value: "이전에 선택한 오디오 입력의 연결이 끊겼습니다",
              level: "blocked",
              detail: "입력을 다시 연결하거나 시스템 기본값 또는 다른 입력을 선택하세요.",
            }
          : input.context === "worship" &&
              input.audioInputLabel &&
              describeAudioInput(input.audioInputLabel).suitability === "bad"
            ? {
                // The one mistake a volunteer cannot see from the meter: the
                // laptop microphone shows a healthy level — of the room. Name
                // the device for what it is, before the session rather than in
                // the session summary.
                label: "입력",
                value: `${input.audioInputLabel} · 콘솔 피드가 아닙니다`,
                level: "limited",
                detail: `${describeAudioInput(input.audioInputLabel).note} 부스에서는 콘솔이 연결된 USB 어댑터나 외장 입력을 고르세요.`,
              }
          : input.context === "worship" && input.boothPreflightVerified !== true
            ? {
                label: "입력",
                value: `${input.audioInputLabel ?? "시스템 기본값"} · 사전 점검 안 됨`,
                level: "limited",
                detail:
                  "부스 사전 점검으로 프로그램 피드와 mix-minus가 쓸 만한지 확인하세요. 지금 바로 부스를 돌려야 한다면 그대로 시작해도 됩니다.",
              }
            : {
                label: "입력",
                value: input.audioInputLabel ?? "시스템 기본값",
                level: "ready",
                detail:
                  "부스에서는 실내 마이크보다 교회 믹서나 USB 오디오 인터페이스 피드를 쓰는 편이 낫습니다.",
              };

  const recognition: ReadinessRow = source === "offline"
    ? turbo
      ? { label: "인식", value: "기기 내 다국어 음성 인식", level: "limited", detail: "음성을 밖으로 보내지 않아요. 짧은 음성 단위로 한 문장씩 표시합니다." }
      : { label: "인식", value: "기기 내 한국어 인식", level: "limited", detail: "짧은 음성 단위로 한 문장씩 표시합니다." }
    : demo
    ? { label: "인식", value: "녹음에 포함되어 있습니다", level: "ready" }
    : source === "webspeech"
      ? {
          label: "인식",
          value: "브라우저가 인식을 관리합니다",
          // Genuinely a limitation, and one that bites mid-service: Safari's
          // recogniser stops on a long silence and has to be restarted.
          level: "limited",
          detail:
            "브라우저 제공자의 서버로 음성이 전송될 수 있습니다. 크롬에서 가장 정확하고, 사파리는 일부만 지원하며 오래 조용하면 멈출 수 있습니다.",
        }
      : { label: "인식", value: `${info.label} 스트리밍`, level: "ready" };

  // The line that used to name environment variables. It now describes what
  // the interpreter will see on screen.
  const interpretation: ReadinessRow = input.offlineMode
    ? { label: "AI", value: input.localTranslationReady ? "기기 내 번역" : "기기 내 번역 준비 필요", level: "limited" }
    : !config
    ? { label: "AI", value: "확인 중…", level: "limited" }
    : !config.llm.modelAvailable
      ? {
          label: "AI",
          value: "규칙 기반만 사용",
          level: "limited",
          detail:
            "성경 구절 · 용어 · 말놀이는 그대로 짚어줍니다. 다만 통역 문장은 번역이 아니라 규칙으로 만들어집니다.",
        }
      : !config.llm.sustainsLiveSermon
        ? {
            label: "AI",
            value: "온라인 번역",
            level: "limited",
            detail:
              "긴 발표 중에 번역이 멈추면 고급 설정에서 미리 받아 둔 기기 번역을 선택하세요.",
          }
        : { label: "AI", value: "온라인 번역", level: "ready" };

  const disclosure = [
    ...sttDisclosureFor(source),
    ...(config?.llm.freeTierDisclosure ?? []),
  ];
  const disclosureAcknowledged =
    input.consent === "granted" || input.consent === "clear";

  const privacy: ReadinessRow = demo || input.offlineMode
    ? { label: "개인정보", value: "이 기기 밖으로 나가지 않습니다", level: "ready" }
    : !config || input.consent === "checking"
      ? { label: "개인정보", value: "확인 중…", level: "limited" }
      : disclosure.length > 0 && !disclosureAcknowledged
        ? {
            label: "개인정보",
            value: "시작 전에 확인이 필요합니다",
            level: "limited",
            detail: `음성과 말한 내용이 ${disclosure
              .map((p) => p.label)
              .join(", ")}(으)로 전송될 수 있습니다. 시작 전에 제공자별 처리 정책을 다시 한 번 확인합니다.`,
          }
        : disclosure.length > 0
          ? {
              label: "개인정보",
              value: "외부 제공자 정책 확인됨",
              level: "limited",
              detail: `음성과 말한 내용이 ${disclosure
                .map((p) => p.label)
                .join(", ")}(으)로 전송됩니다. ${disclosure.map((p) => p.note).join(" ")}`,
            }
          : { label: "개인정보", value: "외부 전송 없음", level: "ready" };

  return [language, audio, recognition, interpretation, privacy];
}

/**
 * The input row for a paired phone. Blocked until audio samples are actually
 * arriving — pairing alone is never treated as a working input — and limited
 * in a worship context, because a phone is a room microphone, not a feed.
 */
function remoteAudioRow(remote: RemotePreflight, rawAudio: boolean, worship: boolean): ReadinessRow {
  if (!rawAudio) {
    return {
      label: "입력",
      value: "원격 마이크 · 선택한 인식 방식과 함께 쓸 수 없음",
      level: "blocked",
      detail: "원격 마이크 소리는 Deepgram이나 OpenAI 같은, 오디오를 직접 받는 음성 인식만 받아쓸 수 있습니다.",
    };
  }
  if (!remote.paired) {
    return {
      label: "입력",
      value: "원격 마이크 · 휴대폰이 연결되지 않음",
      level: "blocked",
      detail: "「휴대폰 연결」로 QR 페어링을 마친 뒤 시작하세요.",
    };
  }
  if (!remote.samples) {
    return {
      label: "입력",
      value: "원격 마이크 · 소리가 아직 들어오지 않음",
      level: "blocked",
      detail: "휴대폰에서 「마이크 시작」이 눌려 있는지, 음소거가 아닌지 확인하세요.",
    };
  }
  if (worship) {
    return {
      label: "입력",
      value: remote.verified ? "원격 마이크(휴대폰) · 실내 마이크" : "원격 마이크(휴대폰) · 점검 미완료",
      level: "limited",
      detail:
        "휴대폰은 콘솔 피드가 아니라 방 안의 소리를 듣습니다. 통역사 목소리와 회중 소음이 섞이지 않는 위치인지 원격 마이크 점검에서 확인하세요.",
    };
  }
  return remote.verified
    ? { label: "입력", value: "원격 마이크(휴대폰)", level: "ready" }
    : {
        label: "입력",
        value: "원격 마이크(휴대폰) · 점검 미완료",
        level: "limited",
        detail: "레벨이 「쓸 만한 신호」까지 올라가는지와 올바른 소리인지 확인하세요.",
      };
}

/**
 * Whether the chosen pair can actually be served, and by what.
 *
 * The whole point of this row is that it answers BEFORE the microphone opens.
 * An unsupported pair, a language no configured recogniser covers, and a
 * recogniser that will lose the script variant are three different answers and
 * the interpreter can act on each of them differently.
 */
function languageRow(input: {
  demo: boolean;
  source: SttProviderId;
  sourceLanguage: string;
  targetLanguage: string;
  turbo?: boolean;
  offlineMode?: boolean;
}): ReadinessRow {
  const pair = `${languageName(input.sourceLanguage)} → ${languageName(input.targetLanguage)}`;
  const problem = liveLanguagePairProblem(input.sourceLanguage, input.targetLanguage);
  if (problem) {
    return { label: "언어", value: pair, level: "blocked", detail: PAIR_PROBLEM_KO[problem] };
  }

  if (input.demo) {
    return { label: "언어", value: "한국어 → English (데모 고정)", level: "ready" };
  }

  // Turbo recognises the counter's eight languages. Without internet the
  // translation is still the on-device Korean → English pack, so offline mode
  // keeps that pair; online, translation runs as it always has.
  if (input.source === "offline" && input.turbo && !input.offlineMode && turboReleaseQualityBlocked(input.sourceLanguage)) {
    return { label: "언어", value: pair, level: "blocked", detail: TURBO_QUALITY_MESSAGE };
  }
  if (input.source === "offline" && input.turbo && !input.offlineMode) return turboLanguage(input.sourceLanguage)
    ? { label: "언어", value: pair, level: "ready" }
    : { label: "언어", value: pair, level: "blocked", detail: "선택한 언어는 기기 내 음성 인식을 지원하지 않아요." };
  if (input.source === "offline") return isKoEn(input.sourceLanguage, input.targetLanguage)
    ? { label: "언어", value: pair, level: "ready" }
    : { label: "언어", value: pair, level: "blocked", detail: "기기 내 인식은 한국어 → 영어 통역을 지원합니다." };
  const recogniser = RECOGNISER[input.source];
  const support = recogniser ? sttLanguageSupport(recogniser, input.sourceLanguage) : "unsupported";

  if (support === "unsupported") {
    return {
      label: "언어",
      value: pair,
      level: "blocked",
      detail: `선택한 인식 방식은 ${languageName(input.sourceLanguage)} 음성을 처리하지 못합니다. 고급 설정에서 인식 방식을 바꾸거나 다른 입력 언어를 고르세요.`,
    };
  }

  if (support === "variant-lossy") {
    const definition = findLanguage(input.sourceLanguage);
    return {
      label: "언어",
      value: `${pair} · 표기 주의`,
      level: "limited",
      detail: `선택한 인식 방식은 ${definition?.base ?? ""} 기본 언어만 받습니다. 소리는 인식되지만 원문 표기가 ${definition?.endonym ?? ""} 쪽 표기와 다를 수 있습니다.`,
    };
  }

  if (support === "experimental") {
    return {
      label: "언어",
      value: `${pair} · 실험적`,
      level: "limited",
      detail: "이 언어의 인식 품질은 아직 검증되지 않았습니다. 이름과 숫자는 한 번 더 확인하세요.",
    };
  }

  return { label: "언어", value: pair, level: "ready" };
}
