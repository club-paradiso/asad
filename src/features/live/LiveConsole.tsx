"use client";

/**
 * The interpreter console.
 *
 * Layout is a grid pinned to the viewport, with the English stream taking
 * everything left over. That ordering is the product: English dominant, Korean
 * available, context reachable, one control at the thumb.
 *
 *   ┌──────────────────────────────────────────┐  44px   status
 *   │                                          │
 *   │            ENGLISH  (1fr)                │         the thing you say
 *   │                                          │
 *   ├──────────────────────────────────────────┤  ≤22%   Korean, checkable
 *   ├──────────────────────────────────────────┤  auto   context rail, when
 *   │                                          │         it has a cue
 *   └──────────────────────────────────────────┘  auto   FREEZE
 *
 * Every row except the English earns its height or is not rendered: the
 * context rail is absent until there is something to put in it, and the
 * notice row above the English exists only during a demo or while the
 * on-device backup is still coming up.
 *
 * On an iPhone in landscape the whole thing is about 390px tall, which is why
 * the Korean row is capped as a percentage, the context rail scrolls
 * horizontally rather than wrapping, and the chrome sheds padding below 480px.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionSettings, StoredSession } from "@/types";
import { isWorshipContext } from "@/interpreter/context/context-mode";
import { activeChunk } from "@/interpreter/engine/chunks";
import type { EngineSnapshot } from "@/interpreter/engine/session";
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useHotkeys } from "@/hooks/useHotkeys";
import { useWakeLock } from "@/hooks/useWakeLock";
import type { SttProviderId } from "@/providers/stt";
import { saveSession } from "@/lib/storage";
import { downloadSession } from "@/lib/export";
import { Button } from "@/components/ui/primitives";
import type { LiveSession } from "./useLiveSession";
import { ConsoleTopBar } from "./ConsoleTopBar";
import { LiveAudience } from "@/features/audience/Host";
import { ControlBar } from "./ControlBar";
import { ContextRail } from "./ContextRail";
import { TargetStream } from "./TargetStream";
import { SourceStream } from "./SourceStream";
import { SettingsSheet } from "./SettingsSheet";
import { Teleprompter } from "./Teleprompter";
import { DemoRibbon } from "./DemoRibbon";
import { LiveRescueOverlay } from "./LiveRescueOverlay";
import { aiStateFrom } from "./AiStatus";
import type { PrepSheet } from "@/types";
import type { ReceiverSnapshot } from "@/remote-mic/receiver";
import { RemoteMicStrip, remoteMicProblem } from "@/features/remote-mic/RemoteMicStrip";

const FONT_SCALE_RANGE = { min: 0.7, max: 1.9 } as const;

export function LiveConsole({
  settings,
  onSettingsChange,
  prep,
  source,
  session,
  onEnd,
  remoteMic,
}: {
  settings: SessionSettings;
  onSettingsChange: (settings: SessionSettings) => void;
  prep: PrepSheet;
  source: SttProviderId;
  session: LiveSession;
  onEnd: (session: StoredSession | null) => void;
  /** Present when the input is the paired iPhone. */
  remoteMic?: ReceiverSnapshot;
}) {
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [frozen, setFrozen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const {
    snapshot,
    phase,
    error,
    fault,
    demoBeat,
    startedAt,
    lastProvider,
    offlineSession,
    activeSpeech,
    browserTranslatorStatus,
    inputHealth,
    inputLabel,
    start,
    resume,
    stop,
    correct,
  } = session;

  // NO DISCLOSURE FETCH HERE, deliberately.
  //
  // It used to live in this component, and by the time it resolved the session
  // had already started — the microphone was open and the first Korean had
  // reached a cloud provider before the interpreter was told it would. A
  // dialog that appears after the data has left is not consent.
  //
  // The gate is on the start screen now, where it runs BEFORE the tap that
  // opens anything, and where the interpreter's acknowledgement is itself the
  // user gesture that starts the session. See `useCloudConsent`.

  const wakeLock = useWakeLock(phase === "running");

  useEffect(() => {
    if (phase !== "running" || !startedAt) return;
    const timer = setInterval(() => setElapsed(Date.now() - startedAt), 1000);
    return () => clearInterval(timer);
  }, [phase, startedAt]);

  const active = useMemo(() => activeChunk(snapshot.chunks), [snapshot.chunks]);

  const autoScroll = useAutoScroll<HTMLDivElement>({
    // Scrolling is keyed to the active chunk, so it moves once per stabilised
    // thought unit rather than once per token.
    activeKey: active?.id ?? "none",
    follow: !frozen,
  });

  const toggleFreeze = useCallback(() => {
    setFrozen((value) => {
      const next = !value;
      // Releasing the freeze returns to the live position smoothly rather than
      // snapping — a jump costs the interpreter their place.
      if (!next) window.setTimeout(() => autoScroll.returnToLive(), 20);
      return next;
    });
  }, [autoScroll]);

  const adjustFontScale = useCallback(
    (delta: number) => {
      const next = Math.min(
        FONT_SCALE_RANGE.max,
        Math.max(FONT_SCALE_RANGE.min, Number((settings.fontScale + delta).toFixed(2))),
      );
      onSettingsChange({ ...settings, fontScale: next });
    },
    [settings, onSettingsChange],
  );

  const buildStoredSession = useCallback(
    (sourceSnapshot: EngineSnapshot = snapshot): StoredSession => ({
      id: `session-${startedAt ?? Date.now()}`,
      startedAt: startedAt ?? Date.now(),
      endedAt: Date.now(),
      // What the session actually RAN as, not what was asked for. A stored
      // session labelled "auto" would tell a later reader nothing.
      context: sourceSnapshot.context.resolved,
      sourceLanguage: settings.sourceLanguage,
      targetLanguage: settings.targetLanguage,
      title: prep.title,
      speaker: prep.speaker,
      segments: sourceSnapshot.segments,
      chunks: sourceSnapshot.chunks.filter((c) => c.state !== "anticipated"),
      scripture: sourceSnapshot.scripture,
      glossary: sourceSnapshot.glossary,
      culturalNotes: sourceSnapshot.culturalNotes,
      entities: sourceSnapshot.entities,
      corrections: sourceSnapshot.corrections,
    }),
    [snapshot, settings.sourceLanguage, settings.targetLanguage, prep, startedAt],
  );

  const handleEnd = useCallback(async () => {
    const finalSnapshot = await stop();
    const stored = buildStoredSession(finalSnapshot);
    // Nothing is written unless the interpreter asked for it.
    if (settings.saveHistory) saveSession(stored);
    onEnd(settings.saveHistory ? stored : null);
  }, [stop, buildStoredSession, settings.saveHistory, onEnd]);

  useHotkeys(
    useMemo(
      () => ({
        space: toggleFreeze,
        f: () => {
          setFrozen(false);
          autoScroll.returnToLive();
        },
        t: () =>
          onSettingsChange({
            ...settings,
            view: settings.view === "teleprompter" ? "console" : "teleprompter",
          }),
        k: () => onSettingsChange({ ...settings, showSource: !settings.showSource }),
        g: () => onSettingsChange({ ...settings, showGlossary: !settings.showGlossary }),
        b: () => onSettingsChange({ ...settings, showScripture: !settings.showScripture }),
        "+": () => adjustFontScale(0.1),
        "=": () => adjustFontScale(0.1),
        "-": () => adjustFontScale(-0.1),
        escape: () => setSettingsOpen(false),
      }),
      [toggleFreeze, autoScroll, settings, onSettingsChange, adjustFontScale],
    ),
    !settingsOpen && (!audienceOpen || offlineSession),
  );

  const teleprompter = settings.view === "teleprompter";
  // Rescue is worship-shaped help — Scripture, theological register, the
  // bridge back into a sermon. It follows the RESOLVED context rather than a
  // mode chosen before anyone spoke, so it appears when it is relevant and
  // stays out of the way when it is not.
  const rescueAvailable =
    isWorshipContext(snapshot.context.resolved) && source !== "demo" && phase === "running";

  return (
    <div
      data-surface="live"
      className="relative grid h-[100dvh] w-full grid-rows-[auto_auto_1fr_auto_auto_auto] overflow-hidden bg-[var(--bg)]"
      style={
        {
          "--font-scale": settings.fontScale,
          paddingLeft: "var(--safe-left)",
          paddingRight: "var(--safe-right)",
          paddingTop: "var(--safe-top)",
        } as React.CSSProperties
      }
    >
      <ConsoleTopBar
        connection={snapshot.connection}
        health={snapshot.health}
        elapsedMs={elapsed}
        aiState={aiStateFrom({
          llmHealth: snapshot.health.llm,
          lastProvider,
          offline: offlineSession,
          started: phase === "running",
        })}
        fault={fault}
        input={inputHealth}
        context={snapshot.context}
        sourceLanguage={settings.sourceLanguage}
        targetLanguage={settings.targetLanguage}
        onContextChange={(context) => onSettingsChange({ ...settings, context })}
        scripted={source === "demo"}
        onOpenSettings={() => setSettingsOpen(true)}
        onEnd={() => void handleEnd()}
      />

      {source === "demo" && demoBeat ? (
        <DemoRibbon beat={demoBeat} />
      ) : remoteMic && remoteMicProblem(remoteMic) ? (
        <RemoteMicStrip remote={remoteMic} />
      ) : browserTranslatorStatus === "preparing" ? (
        // The download percentage is gone. The session has already started by
        // the time this row can appear, interpretation never waits on the
        // pack, and there is nothing the interpreter can do with a number —
        // what they can use is knowing the offline backup is not ready yet.
        <div
          role="status"
          className="border-b border-[var(--line)] bg-[var(--bg-raised)] px-3 py-1.5 text-center text-[0.7rem] text-[var(--fg-muted)]"
        >
          Offline backup is still starting up
        </div>
      ) : (
        <div />
      )}

      {/* --- English: the dominant region ---------------------------------- */}
      {/* `min-w-0` on every row: a grid item defaults to `min-width: auto`,
          which lets a long Korean segment push the row wider than the column
          instead of wrapping — the text then runs off the right edge. */}
      <main className="relative min-h-0 min-w-0">
        {teleprompter ? (
          <Teleprompter
            chunks={snapshot.chunks}
            segments={snapshot.segments}
            partial={snapshot.partial}
            showKorean={settings.showSource}
          />
        ) : (
          <TargetStream
            chunks={snapshot.chunks}
            activeId={active?.id}
            language={settings.targetLanguage}
            containerRef={autoScroll.containerRef}
            activeRef={autoScroll.activeRef}
            // Short enough to take in without reading. The interpreter is
            // waiting for the speaker, not for an explanation of the product.
            emptyMessage={
              phase === "starting"
                ? "Connecting…"
                : phase === "recovering"
                  ? "Reconnecting…"
                  : phase === "interrupted"
                    ? "Paused."
                    : phase === "idle" && source !== "demo"
                      ? "Not listening."
                      : "Waiting for the speaker."
            }
          />
        )}

        {rescueAvailable && !settingsOpen && (
          <LiveRescueOverlay
            snapshot={snapshot}
            prep={prep}
            startedAt={startedAt}
            sourceLanguage={settings.sourceLanguage}
            targetLanguage={settings.targetLanguage}
          />
        )}

        {frozen && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 flex justify-center pt-2"
          >
            <span className="rounded-full border border-[var(--accent)] bg-[var(--bg)] px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-widest text-[var(--accent)]">
              Frozen
            </span>
          </div>
        )}

        {/* One bar, three different situations, and the difference is the
            whole point: a dropped socket recovers itself and says so, a denied
            microphone waits for the person who can grant it, and a failure
            before anything was heard sends you back to Start. In none of them
            is what is already on screen thrown away. */}
        {(error || fault) && (
          <div
            role="status"
            className="absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger)_50%,transparent)] bg-[var(--bg-overlay)] px-3 py-2 shadow-lg"
          >
            <p className="min-w-48 flex-1 text-xs leading-relaxed text-[var(--danger)]">
              {fault?.message ?? error}
              {fault?.recovering && " Reconnecting — the transcript is kept."}
            </p>
            {phase === "interrupted" && (
              <Button size="md" tone="primary" onClick={() => void resume()}>
                Resume
              </Button>
            )}
            {phase === "idle" && (
              <Button
                size="md"
                tone="primary"
                onClick={() => {
                  session.dismissError();
                  void start();
                }}
              >
                Try again
              </Button>
            )}
            {phase !== "idle" && phase !== "interrupted" && !fault?.recovering && (
              <Button size="md" tone="quiet" onClick={session.dismissError}>
                Dismiss
              </Button>
            )}
          </div>
        )}
      </main>

      {/* --- Korean: secondary, capped ------------------------------------- */}
      {settings.showSource && !teleprompter && (
        // Capped as a fraction of the viewport, and capped harder on a short
        // one: on an iPhone in landscape the Korean must not eat the English.
        <section className="max-h-[17dvh] min-h-0 min-w-0 border-t border-[var(--line)] bg-[var(--bg)] tall:max-h-[22dvh]">
          <SourceStream
            segments={snapshot.segments}
            partial={snapshot.partial}
            language={settings.sourceLanguage}
            frozen={frozen}
          />
        </section>
      )}

      {/* --- Context rail --------------------------------------------------- */}
      {!teleprompter && (
        <ContextRail
          scripture={snapshot.scripture}
          glossary={snapshot.glossary}
          culturalNotes={snapshot.culturalNotes}
          showScripture={settings.showScripture}
          showGlossary={settings.showGlossary}
        />
      )}

      <ControlBar
        frozen={frozen}
        onToggleFreeze={toggleFreeze}
        atLive={autoScroll.atLive}
        onReturnToLive={() => {
          setFrozen(false);
          autoScroll.returnToLive();
        }}
      >
        {!offlineSession && (
          <LiveAudience source={settings.sourceLanguage} segments={snapshot.segments} onOpen={setAudienceOpen} />
        )}
      </ControlBar>

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettingsChange={onSettingsChange}
        corrections={snapshot.corrections}
        onCorrect={correct}
        onExport={() => downloadSession(buildStoredSession(), "markdown")}
        onFontScale={adjustFontScale}
        wakeLockHeld={wakeLock.held}
        wakeLockSupported={wakeLock.supported}
        degradedReason={snapshot.degradedReason}
        inputHealth={inputHealth}
        inputLabel={inputLabel}
        source={activeSpeech ?? source}
      />
    </div>
  );
}
