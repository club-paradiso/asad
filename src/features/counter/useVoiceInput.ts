"use client";

/** React binding for the one-utterance Counter speech controller. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useCapability } from "@/hooks/useCapability";
import {
  counterVoiceOffered,
  ensureMicrophonePermission,
  prefetchSttCredentials,
} from "@/providers/stt";
import type { CounterProfileId } from "@/counter/profiles";
import { remoteConsentCopy } from "./remote-consent";
import { currentRoute, restoreCounterModels } from "@/providers/offline/asr-router";
import { localRuntime, turboReleaseQualityBlocked } from "@/providers/offline/runtime";
import {
  CounterSpeechController,
  type CounterVoiceFailure,
  type CounterVoicePhase,
} from "./counter-speech";

export function useVoiceInput(
  lang: string,
  counterCode?: string,
  counterToken?: string,
  profileId?: CounterProfileId,
) {
  const deviceCanListen = useCapability(() => CounterSpeechController.isPotentiallyAvailable());
  // Decided from the capability table, not from a failed attempt. A language
  // no recogniser covers should never be offered a microphone in the first
  // place — the visitor would tap it, watch it fail, and learn nothing.
  const local = useSyncExternalStore(localRuntime.subscribe, localRuntime.snapshot, localRuntime.serverSnapshot);
  const qualityBlocked = local.speechTurbo.status === "ready" && turboReleaseQualityBlocked(lang);
  const languageCanBeHeard = useMemo(() => counterVoiceOffered(lang) && !qualityBlocked, [lang, qualityBlocked]);
  const supported = deviceCanListen && languageCanBeHeard;
  const [phase, setPhase] = useState<CounterVoicePhase>("idle");
  const [partial, setPartial] = useState("");
  const [failure, setFailure] = useState<CounterVoiceFailure | null>(null);
  const [usedFallback, setUsedFallback] = useState(false);
  const controller = useRef<CounterSpeechController | null>(null);
  const consentFor = useRef<string | null>(null);
  const preparing = useRef(false);
  const cancelledWhilePreparing = useRef(false);
  const lastPartial = useRef("");

  // A staff device that already downloaded on-device Whisper loads it here,
  // so the first turn does not wait for a 566 MB graph. Without a cached
  // model this returns at once and downloads nothing.
  useEffect(() => {
    void restoreCounterModels(lang);
  }, [lang]);

  const prewarm = useCallback(() => {
    if (consentFor.current !== lang || currentRoute(lang).kind !== "consent") return;
    if (!counterCode || !counterToken || !languageCanBeHeard) return;
    void prefetchSttCredentials(lang, { code: counterCode, token: counterToken });
  }, [counterCode, counterToken, lang, languageCanBeHeard]);

  const start = useCallback(async (): Promise<string> => {
    if (controller.current || preparing.current) return "";
    if (!languageCanBeHeard) {
      setFailure("unsupported-language");
      setPhase("unavailable");
      return "";
    }
    preparing.current = true;
    cancelledWhilePreparing.current = false;
    setFailure(null);
    setUsedFallback(false);
    setPartial("");
    setPhase("connecting");
    lastPartial.current = "";

    try {
      await restoreCounterModels(lang);
      if (cancelledWhilePreparing.current) { setPhase("idle"); return ""; }
      const route = currentRoute(lang);
      if (route.kind === "text") {
        setFailure(route.reason === "quality" ? "unsupported-language" : "unavailable");
        setPhase("idle");
        return "";
      }
      if (route.kind === "consent" && consentFor.current !== lang) {
        if (!window.confirm(remoteConsentCopy(lang))) {
          setPhase("idle");
          return "";
        }
        consentFor.current = lang;
      }
      // Normally Counter setup has already completed this permission handshake.
      // Keep it here as a one-tap fallback for direct links, expired browser
      // grants, and browsers that cannot be preflighted reliably. The recording
      // action continues automatically after the native permission sheet closes.
      const permission = await ensureMicrophonePermission();
      if (cancelledWhilePreparing.current) {
        setPhase("idle");
        return "";
      }
      if (permission === "denied") {
        setFailure("permission");
        setPhase("idle");
        return "";
      }

      const next = new CounterSpeechController(
        lang,
        {
          onPhase: setPhase,
          onPartial: (text) => {
            // Keep a private in-memory copy even after the controller clears the
            // live preview on completion. If the provider dies after recognising
            // useful speech, the editable composer can recover that text instead
            // of making the visitor repeat the entire turn.
            if (text.trim()) lastPartial.current = text;
            setPartial(text);
          },
          onFallback: () => setUsedFallback(true),
        },
        undefined,
        counterCode,
        counterToken,
        { profileId, localOnly: route.kind === "local", remoteConsent: route.kind === "consent" && consentFor.current === lang },
      );
      controller.current = next;

      const result = await next.listen();
      setFailure(result.failure ?? null);
      setUsedFallback(result.usedFallback);

      if (result.text.trim()) return result.text;

      // Permission denial and an explicit stop are intentional hard stops.
      // For provider/no-speech failures, however, a partial transcript is still
      // valuable because Composer always hands voice text back for review before
      // it can be sent. Recovering it improves UX without pretending it is final.
      if (
        result.failure !== "permission" &&
        result.failure !== "stopped" &&
        lastPartial.current.trim()
      ) {
        return lastPartial.current.trim();
      }

      return "";
    } finally {
      controller.current = null;
      preparing.current = false;
      cancelledWhilePreparing.current = false;
      // Prepare the next one-shot credential in the background. Providers with
      // an explicit expiry can keep it ready longer; opaque credentials retain
      // the conservative short window in the STT module.
      prewarm();
    }
  }, [counterCode, counterToken, lang, languageCanBeHeard, prewarm, profileId]);

  const stop = useCallback(() => {
    if (controller.current) {
      controller.current.stop();
      return;
    }
    if (preparing.current) {
      cancelledWhilePreparing.current = true;
      setPhase("finishing");
    }
  }, []);

  useEffect(() => {
    consentFor.current = null;
    return () => {
      cancelledWhilePreparing.current = true;
      controller.current?.dispose();
      controller.current = null;
    };
    // A participant language/capability change must also terminate the old
    // recogniser so the next tap cannot continue with stale STT credentials.
  }, [counterCode, counterToken, lang, prewarm]);

  return {
    supported: supported && phase !== "unavailable",
    /** True when the language itself has no recogniser, not the device. */
    languageUnsupported: deviceCanListen && !languageCanBeHeard,
    phase,
    /** True only once the recogniser really is ready to hear speech. */
    listening: phase === "listening",
    /** Includes permission/provider preparation so a second tap can cancel. */
    active: phase === "connecting" || phase === "listening",
    partial,
    failure,
    usedFallback,
    start,
    stop,
    dismissError: useCallback(() => setFailure(null), []),
  };
}
