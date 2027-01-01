/**
 * The interpretation engine.
 *
 * Framework-agnostic state machine sitting between the recogniser and the
 * console. It owns the whole live pipeline:
 *
 *   partial/stable events → stabiliser → local detection → logical turn
 *     ├─ provisional lane: on-device English, rendered at once (when ready)
 *     └─ contextual lane: rolling context → cloud call → legal refinement
 *     → chunk store (temporal locking) → subscribers
 *
 * Two lanes, one truth. Every flushed Korean unit becomes a logical turn with
 * a monotonically increasing id. The fast lane may render provisional English
 * for that turn immediately; the contextual lane may later replace it — but
 * only while every provisional chunk of that turn is still editable, only for
 * the same turn, and only within the session generation that started it.
 * Committed chunks are never touched by either lane.
 *
 * Everything here is deliberately outside React: it is driven by a clock and
 * by provider callbacks, it must keep running while the UI is frozen, and it
 * needs to be testable without rendering anything.
 */
import type {
  BibleReference,
  ConnectionState,
  CorrectionRecord,
  CulturalNote,
  EntityResolution,
  GlossaryItem,
  ContextMode,
  InterpretationChunk,
  InterpreterOutput,
  LagProfile,
  ResolvedContext,
  PartialTranscript,
  PrepSheet,
  SubsystemHealth,
  TranscriptSegment,
} from "@/types";
import { emptyPrepSheet } from "@/types";
import type { InterpretRequest } from "@/lib/schema";
import { analyseCodeSwitch, isAlreadyTargetLanguage } from "@/lib/code-switch";
import { chunkTranslation } from "@/lib/chunk-text";
import { detectScriptureReferences } from "../scripture/detect";
import { verifyReferences } from "../scripture/format";
import {
  liveGlossary,
  mergeGlossary,
  promptGlossary,
  worshipTermHits,
} from "../glossary/matcher";
import {
  enforceTerminology,
  settledForms,
  type SettledForm,
  type TerminologyFix,
} from "../glossary/consistency";
import { ContextResolver, type ContextState } from "../context/context-mode";
import { detectCultural, dedupeNotes } from "../cultural/detect";
import { buildRollingContext } from "../context/rolling";
import {
  applyCorrection,
  applyCorrectionsToText,
  emptyMemory,
  memoryFromPrep,
  rememberKnowledge,
  type SessionMemory,
} from "../context/memory";
import {
  clearAnticipated,
  commitAll,
  commitDueChunks,
  insertTurnChunks,
  refineProvisionalChunks,
  refinementLegality,
  setAnticipatedChunks,
  trimChunks,
} from "./chunks";
import { lagConfig } from "./lag";
import {
  createTurn,
  emptyLaneStats,
  enqueueContextual,
  MAX_TURN_RECORDS,
  settleProvisional,
  unitText,
  unitTurnIds,
  type ContextualState,
  type ContextualUnit,
  type LaneStats,
  type LogicalTurn,
} from "./turns";
import {
  drain,
  emptyStabiliser,
  flushReason,
  isDuplicateStable,
  pushStable,
  restorePending,
  shouldAnticipate,
  touch,
  type FlushBoundary,
  type StabiliserState,
} from "./stabiliser";

export interface EngineSnapshot {
  segments: TranscriptSegment[];
  partial: PartialTranscript | null;
  chunks: InterpretationChunk[];
  scripture: BibleReference[];
  glossary: GlossaryItem[];
  culturalNotes: CulturalNote[];
  entities: EntityResolution[];
  corrections: CorrectionRecord[];
  topic?: string;
  /** What the session is currently interpreting as, and how sure it is. */
  context: ContextState;
  connection: ConnectionState;
  health: SubsystemHealth;
  /** Set when a subsystem is running in a reduced mode. */
  degradedReason?: string;
  /** True while an interpretation call is in flight. */
  thinking: boolean;
}

export interface InterpretResult {
  output: InterpreterOutput;
  degraded?: boolean;
  reason?: string;
  /** Browser clock time immediately before the first fetch for this turn. */
  clientDispatchedAt?: number;
  provider?: string;
  model?: string;
}

/** What the contextual lane did with a result, once it was allowed to act. */
export type ContextualOutcome =
  | "applied"
  | "refined"
  | "kept"
  | "discarded"
  | "stale";

export interface TurnTiming {
  /** Logical turn the timing belongs to. An id, never content. */
  turnId: number;
  lane: "provisional" | "contextual";
  stableAt: number;
  clientDispatchedAt?: number;
  safeAt: number;
  provider?: string;
  model?: string;
  hasSafe: boolean;
  hasAnticipated: boolean;
  /** Contextual lane only. */
  outcome?: ContextualOutcome;
  /** Engine clock when the fast lane's English reached state, if it did. */
  provisionalAppliedAt?: number;
}

/** What the engine tells the contextual caller about the turn it is carrying. */
export interface ContextualTurnInfo {
  turnIds: number[];
  /**
   * Resolves true once every turn in the request has provisional English on
   * screen, false as soon as any of them will not get it. A caller whose
   * cloud path fails waits on this instead of paying for a second on-device
   * translation of the same Korean — and never waits on a lane that is off.
   */
  provisionalSettled: () => Promise<boolean>;
}

/**
 * The fast lane. Only a genuine, already-ready on-device translator belongs
 * here: a deterministic helper is not translation, and a language pack that
 * is still downloading is not ready.
 */
export interface ProvisionalLane {
  /** Answered synchronously at flush time; never awaits a download. */
  isReady(): boolean;
  translate(text: string, signal: AbortSignal): Promise<InterpreterOutput | null>;
  provider?: string;
  model?: string;
}

export interface EngineOptions {
  /** The user's context hint. `auto` unless they deliberately overrode it. */
  context?: ContextMode;
  /** BCP-47 tags for the pair being interpreted. */
  source?: string;
  target?: string;
  lag: LagProfile;
  prep?: PrepSheet;
  /** Performs one contextual interpretation call. Injected so tests need no network. */
  interpret: (
    request: InterpretRequest,
    signal: AbortSignal,
    turn: ContextualTurnInfo,
  ) => Promise<InterpretResult>;
  /** Fast on-device lane. Absent, or not ready, means cloud-first behaviour. */
  provisional?: ProvisionalLane;
  /** Optional Scripture text resolution. Omitted in demo/offline. */
  resolveBible?: (reference: BibleReference) => Promise<BibleReference>;
  /** Browser-only latency hook. Carries times and provider labels, never text. */
  onTurnTiming?: (timing: TurnTiming) => void;
  onChange: (snapshot: EngineSnapshot) => void;
  /** Injectable clock — tests drive time directly. */
  now?: () => number;
}

/**
 * A fast lane that has not answered by now is not fast. The turn's contextual
 * request is already running and will carry the Korean instead.
 */
export const PROVISIONAL_TIMEOUT_MS = 2_500;

/**
 * How a unit that was already spoken in the target language is labelled.
 *
 * Not a translation and not a model: the speaker said it, we are showing it.
 * Naming it honestly matters because the console and the telemetry both read
 * the provider label to decide how much the English on screen is worth.
 */
export const PASSTHROUGH_PROVIDER = "source-passthrough";
export const PASSTHROUGH_MODEL = "verbatim";

/**
 * How many Scripture hints one turn may carry. Matches the cap in
 * `interpretRequestSchema.detected.scripture`, so a hint is never silently
 * rejected by the API's own validation.
 */
const SCRIPTURE_HINT_LIMIT = 4;

/** A stable result with none of this is punctuation, not a line of transcript. */
const TRANSCRIPT_CONTENT = /[\p{L}\p{N}]/u;

let segmentCounter = 0;
const nextSegmentId = () => `s${(segmentCounter += 1).toString(36)}`;
/** Test seam. */
export const __resetSegmentIds = () => {
  segmentCounter = 0;
};

export class InterpretationEngine {
  private lag: LagProfile;
  private prep: PrepSheet;
  private source: string;
  private target: string;
  /**
   * Context is resolved here rather than chosen on a launcher. The resolver
   * owns the evidence and the hysteresis; the engine only feeds it and reads
   * the answer.
   */
  private readonly context: ContextResolver;
  /** Settled proper-noun forms, recomputed whenever memory changes. */
  private forms: SettledForm[] = [];

  private segments: TranscriptSegment[] = [];
  private partial: PartialTranscript | null = null;
  private chunks: InterpretationChunk[] = [];
  private scripture: BibleReference[] = [];
  private culturalNotes: CulturalNote[] = [];
  private memory: SessionMemory = emptyMemory();
  private stabiliser: StabiliserState = emptyStabiliser();
  /** Oldest stable event represented by pending text, preserved across a failed turn. */
  private pendingOriginAt: number | null = null;

  private connection: ConnectionState = "idle";
  private health: SubsystemHealth = { stt: "ok", llm: "ok", bible: "ok" };
  private degradedReason: string | undefined;

  private startedAt = 0;
  private stopped = false;
  /**
   * Bumped by start(), stop() and mode changes. A result created under an
   * older generation is dropped no matter which lane it came from.
   */
  private generation = 0;
  private turnCounter = 0;
  private turns: LogicalTurn[] = [];
  private cloudInFlight: AbortController | null = null;
  /** Turns waiting behind the in-flight cloud request. At most one unit. */
  private pendingUnit: ContextualUnit | null = null;
  private provisionalInFlight: { controller: AbortController; turn: LogicalTurn; startedAt: number } | null = null;
  private stats: LaneStats = emptyLaneStats();
  /**
   * How the previous unit ended. Anything but `sentence` means the speaker's
   * thought was still open when the clock forced the call, so the next unit
   * continues English the interpreter has probably already started saying.
   */
  private lastBoundary: FlushBoundary | null = null;

  constructor(private readonly options: EngineOptions) {
    this.lag = options.lag;
    this.prep = options.prep ?? emptyPrepSheet();
    this.source = options.source ?? "ko-KR";
    this.target = options.target ?? "en-US";
    this.memory = memoryFromPrep(this.prep);
    this.context = new ContextResolver({ mode: options.context ?? "auto", prep: this.prep });
    this.refreshForms();
  }

  /** The resolved context every downstream consumer reads. */
  private get resolvedContext(): ResolvedContext {
    return this.context.state().resolved;
  }

  private get clock(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  /** ms since the session began — the timeline every timestamp uses. */
  private elapsed(): number {
    return Math.max(0, this.clock - this.startedAt);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  start(): void {
    // Anything still running belongs to a previous life of this instance.
    this.invalidateOutstanding({ restore: false });
    this.startedAt = this.clock;
    this.stopped = false;
    this.lastBoundary = null;
    this.pendingOriginAt = null;
    this.stabiliser = { ...emptyStabiliser(), lastEventAt: 0 };
    this.setConnection("connecting");
  }

  /**
   * Flush whatever finalised Korean is still waiting without requiring another
   * clock tick. Used during graceful shutdown after the recogniser has been
   * sealed, so the final spoken thought is not lost merely because End was
   * pressed before the normal stabilisation timer fired.
   */
  async flushPending(): Promise<void> {
    if (this.stopped || !this.canFlush() || !this.stabiliser.pending.trim()) return;
    await this.flush("quiet");
  }

  stop(): void {
    this.stopped = true;
    this.invalidateOutstanding({ restore: false });
    // Anything still editable is now final — the session is over.
    this.chunks = commitAll(clearAnticipated(this.chunks));
    this.setConnection("idle");
  }

  /**
   * The USER changing the context hint. That changes the contract every
   * in-flight request was built on, so outstanding results are invalidated and
   * their source speech is put back to be interpreted under the new context
   * rather than lost.
   *
   * Automatic resolution deliberately does NOT do this — see `observeContext`.
   */
  setContextMode(mode: ContextMode): void {
    const before = this.resolvedContext;
    this.context.setMode(mode);
    if (this.resolvedContext !== before) this.invalidateOutstanding({ restore: !this.stopped });
    this.emit();
  }

  /** The language pair. Changing it mid-session is a new contract, like context. */
  setLanguages(source: string, target: string): void {
    if (source === this.source && target === this.target) return;
    this.source = source;
    this.target = target;
    this.invalidateOutstanding({ restore: !this.stopped });
    this.emit();
  }

  /**
   * Fold evidence into the context resolver.
   *
   * A change here NEVER invalidates in-flight work. Automatic resolution is a
   * gradual refinement, and throwing away a request that is about to answer —
   * to re-ask it with a slightly different domain paragraph — would cost the
   * interpreter a real sentence to buy a marginally better one. The new
   * context applies from the next turn, which is the next ~5 seconds.
   */
  private observeContext(observation: Parameters<ContextResolver["observe"]>[0]): void {
    if (this.context.observe(observation)) this.emit();
  }

  /** Requeue uncovered turns when the active network policy changes. */
  refreshTranslationRoute(): void {
    this.invalidateOutstanding({ restore: !this.stopped });
  }

  /** Transcript-free lane counters, for diagnostics and the soak harness. */
  laneStats(): LaneStats {
    return { ...this.stats };
  }

  /**
   * Abort every outstanding lane result and advance the generation so a
   * result that slips past the abort is still recognised as foreign.
   */
  private invalidateOutstanding(options: { restore: boolean }): void {
    this.generation += 1;
    const orphaned: LogicalTurn[] = [];

    if (this.provisionalInFlight) {
      const { controller, turn } = this.provisionalInFlight;
      this.provisionalInFlight = null;
      controller.abort();
      settleProvisional(turn, "stale");
      this.stats.provisionalStale += 1;
      if (turn.contextual === "inflight" || turn.contextual === "queued") orphaned.push(turn);
    }
    if (this.cloudInFlight) {
      this.cloudInFlight.abort();
      this.cloudInFlight = null;
      this.stats.contextualStale += 1;
    }
    for (const turn of this.turns) {
      if (turn.contextual === "inflight" || turn.contextual === "queued") {
        turn.contextual = "stale";
        if (!orphaned.includes(turn)) orphaned.push(turn);
      }
    }
    this.pendingUnit = null;

    if (!options.restore) return;
    // Only Korean with no English on screen is worth re-interpreting.
    const uncovered = orphaned.filter((t) => t.provisional !== "applied");
    for (const turn of [...uncovered].reverse()) {
      this.stabiliser = restorePending(this.stabiliser, turn.text, this.clock);
      this.pendingOriginAt = Math.min(this.pendingOriginAt ?? turn.stableAt, turn.stableAt);
    }
  }

  setLag(lag: LagProfile): void {
    this.lag = lag;
    this.emit();
  }

  setPrep(prep: PrepSheet): void {
    this.prep = prep;
    this.context.setPrep(prep);
    // Prep decisions merge in without discarding what the session has learned.
    const seeded = memoryFromPrep(prep);
    this.memory = {
      ...this.memory,
      glossary: mergeGlossary(seeded.glossary, this.memory.glossary),
      entities: [
        ...seeded.entities,
        ...this.memory.entities.filter(
          (e) => !seeded.entities.some((s) => s.korean === e.korean),
        ),
      ],
      topic: this.memory.topic ?? seeded.topic,
    };
    this.refreshForms();
    this.emit();
  }

  setConnection(connection: ConnectionState): void {
    this.connection = connection;
    this.emit();
  }

  setHealth(
    part: keyof SubsystemHealth,
    status: SubsystemHealth[keyof SubsystemHealth],
    reason?: string,
  ): void {
    if (this.health[part] === status && (!reason || reason === this.degradedReason)) return;
    this.health = { ...this.health, [part]: status };
    this.degradedReason = status === "ok" ? undefined : reason ?? this.degradedReason;
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Recogniser input
  // -------------------------------------------------------------------------

  handlePartial(text: string): void {
    if (this.stopped) return;
    const corrected = applyCorrectionsToText(text.trim(), this.memory.corrections);
    this.partial = corrected ? { text: corrected, at: this.elapsed() } : null;
    this.stabiliser = touch(this.stabiliser, this.clock);
    this.emit();
  }

  handleStable(text: string): void {
    if (this.stopped) return;
    const corrected = applyCorrectionsToText(text.trim(), this.memory.corrections);
    if (!corrected) return;

    const stableAt = this.clock;
    const previous = this.segments[this.segments.length - 1];
    if (previous && isDuplicateStable(previous, corrected, this.elapsed())) {
      // The recogniser said the same sentence twice within two seconds. That is
      // a replay, not the speaker; interpreting it again would put the same
      // English on screen twice and the interpreter would say it twice.
      this.stats.duplicateStableDropped += 1;
      this.partial = null;
      this.stabiliser = touch(this.stabiliser, stableAt);
      this.emit();
      return;
    }
    if (previous && !TRANSCRIPT_CONTENT.test(corrected)) {
      // Recognisers finalise trailing punctuation as a result of its own —
      // WebKit adds the full stop a beat after the words. On its own that is
      // not a line of transcript, and the Korean pane shows only a handful of
      // lines: rendering "." as one of them costs a real sentence its place.
      // It still reaches the stabiliser below, where the terminal mark is a
      // sentence boundary worth acting on.
      this.segments = [
        ...this.segments.slice(0, -1),
        { ...previous, text: `${previous.text}${corrected}` },
      ];
    } else {
      this.segments = [
        ...this.segments,
        { id: nextSegmentId(), text: corrected, at: Math.max(0, stableAt - this.startedAt) },
      ];
    }
    this.partial = null;
    if (!this.stabiliser.pending.trim() && this.pendingOriginAt === null) {
      this.pendingOriginAt = stableAt;
    }
    this.stabiliser = pushStable(this.stabiliser, corrected, stableAt);

    // Local detection is instant and does not wait for the model.
    this.absorbLocalDetection(corrected);
    this.emit();
  }

  /**
   * Drive the clock. Called on an interval by the host; every time-dependent
   * transition happens here so the engine has exactly one source of "now".
   */
  tick(): void {
    if (this.stopped) return;

    const config = lagConfig(this.lag);
    const before = this.chunks;
    this.chunks = commitDueChunks(this.chunks, this.elapsed(), config.commitDwellMs);

    // A fast lane that has stalled must not hold the pipeline. The timeout is
    // decided here, on the engine clock, and is final: the slot is freed and
    // the turn marked failed whether or not the translator ever answers. The
    // contextual request already running carries the turn.
    const provisional = this.provisionalInFlight;
    if (provisional && this.clock - provisional.startedAt >= PROVISIONAL_TIMEOUT_MS) {
      this.provisionalInFlight = null;
      settleProvisional(provisional.turn, "failed");
      this.stats.provisionalFailed += 1;
      provisional.controller.abort();
    }

    const reason = flushReason(this.stabiliser, config, this.clock);
    if (reason && this.canFlush()) {
      void this.flush(reason);
      return;
    }

    if (this.chunks !== before) this.emit();
  }

  /**
   * Whether the stabiliser may hand over its next unit.
   *
   * With a ready fast lane the cloud may be busy — the unit still gets
   * provisional English now and joins the coalesced contextual unit. Without
   * one, the engine stays single-flight exactly as before: the stabiliser
   * buffer is the queue, and it holds one growing unit rather than a list.
   */
  private canFlush(): boolean {
    if (this.options.provisional?.isReady()) return this.provisionalInFlight === null;
    // Without a fast lane the engine stays single-flight: the stabiliser buffer
    // IS the queue, and it holds one growing unit rather than a list.
    //
    // Letting turns be cut and coalesced here instead was tried and measured
    // (`npm run bench:live -- --simulate-cloud`, 10 simulated minutes). It buys
    // one tick — the stabiliser preserves `pendingSince`, so the held unit
    // flushes on the very next tick once the socket frees, not on a fresh
    // trigger — and it costs tail latency, because the oldest turn in a
    // coalesced unit waits for the newest. p50 was unchanged at ~5.7s and the
    // maximum went from 17.2s to 29.7s. The idea was wrong; the note is here so
    // it is not re-derived.
    return this.cloudInFlight === null && this.pendingUnit === null;
  }


  // -------------------------------------------------------------------------
  // Interpretation
  // -------------------------------------------------------------------------

  private async flush(reason: FlushBoundary): Promise<void> {
    const stableAt = this.pendingOriginAt ?? this.stabiliser.pendingSince ?? this.clock;
    const { text: pending, state } = drain(this.stabiliser);
    this.stabiliser = state;
    this.pendingOriginAt = null;
    if (!pending) return;

    // Deterministic, synchronous, and done once per unit rather than per token:
    // which scripts this unit is actually written in.
    const codeSwitch = analyseCodeSwitch(pending, { source: this.source, target: this.target });
    if (codeSwitch.decidable && codeSwitch.guestTerms.length > 0) {
      this.stats.codeSwitchedTurns += 1;
    }
    // Counted separately because they mean opposite things to an operator
    // reading /diagnostics: one says the pair cannot be read from script at
    // all, the other says a third writing system turned up in a session that
    // expected two.
    if (!codeSwitch.decidable) this.stats.undecidablePairTurns += 1;
    if (codeSwitch.unexpectedScript) this.stats.unexpectedScriptTurns += 1;

    // The speaker delivered a whole sentence in the language we are producing —
    // a quotation, a title, an English aside. Translating English into English
    // is slower AND worse, so the fast lane for this unit is simply showing it.
    const passthrough = isAlreadyTargetLanguage(pending, {
      source: this.source,
      target: this.target,
    }, codeSwitch);

    const lane = this.options.provisional;
    const laneReady = !passthrough && !!lane && lane.isReady();
    const turn = createTurn({
      id: (this.turnCounter += 1),
      text: pending,
      stableAt,
      boundary: reason,
      continuesPrevious: this.lastBoundary !== null && this.lastBoundary !== "sentence",
      provisional: passthrough || laneReady ? "pending" : "off",
    });
    this.turns.push(turn);
    if (this.turns.length > MAX_TURN_RECORDS) this.turns.splice(0, this.turns.length - MAX_TURN_RECORDS);
    this.stats.turns += 1;

    // Recorded before any await: a failed turn still cut the Korean where it
    // cut it, and the unit restored by `restorePending` is the same open
    // thought the next call has to finish.
    this.lastBoundary = reason;

    // Applied before the contextual request is even built, so the interpreter
    // has the words on screen in the same tick the recogniser settled them.
    if (passthrough) this.applyPassthrough(turn, pending);

    const provisionalWork = laneReady && lane ? this.runProvisional(lane, turn) : Promise.resolve();
    const contextualWork = this.scheduleContextual(turn);
    await Promise.all([provisionalWork, contextualWork]);
  }

  // --- Lane A: provisional ----------------------------------------------------

  private async runProvisional(lane: ProvisionalLane, turn: LogicalTurn): Promise<void> {
    const controller = new AbortController();
    this.provisionalInFlight = { controller, turn, startedAt: this.clock };
    this.stats.maxProvisionalInFlight = Math.max(this.stats.maxProvisionalInFlight, 1);
    this.emit();

    // Timeout, stop, restart and mode change all decide the turn's fate before
    // the translator answers, and they say so in the turn record. A result
    // that arrives after that is simply dropped; it was already counted.
    const decided = () => turn.provisional !== "pending";

    try {
      const output = await lane.translate(turn.text, controller.signal);
      if (decided()) return;
      if (!output || output.safeChunks.length === 0) {
        settleProvisional(turn, "failed");
        this.stats.provisionalFailed += 1;
        return;
      }
      if (turn.contextual === "applied" || turn.contextual === "refined") {
        // The cloud beat the on-device path. Its English is already on screen
        // and is the better rendering; a second copy would be noise.
        settleProvisional(turn, "superseded");
        this.stats.provisionalSuperseded += 1;
        return;
      }
      this.applyProvisional(lane, turn, output);
    } catch {
      if (decided()) return;
      settleProvisional(turn, "failed");
      this.stats.provisionalFailed += 1;
    } finally {
      if (this.provisionalInFlight?.controller === controller) this.provisionalInFlight = null;
      this.emit();
    }
  }

  /**
   * Provisional English is rendered and nothing else. The fast lane has no
   * sermon contract, so it is never allowed to teach the rolling memory:
   * glossary, entities, Scripture and topic come from the contextual lane.
   */
  private applyProvisional(lane: ProvisionalLane, turn: LogicalTurn, output: InterpreterOutput): void {
    const now = this.elapsed();
    const drafts = this.settleTerminology(
      output.safeChunks.map((d) => ({ text: d.text, confidence: d.confidence })),
    );
    const { chunks, added } = insertTurnChunks(this.chunks, drafts, [turn.id], now, { provisional: true });
    this.chunks = trimChunks(chunks);
    turn.provisionalAppliedAt = this.clock;
    settleProvisional(turn, "applied");
    this.stats.provisionalApplied += 1;
    this.options.onTurnTiming?.({
      turnId: turn.id,
      lane: "provisional",
      stableAt: turn.stableAt,
      safeAt: this.clock,
      provider: lane.provider,
      model: lane.model,
      hasSafe: added.length > 0,
      hasAnticipated: false,
    });
  }

  /**
   * Render a unit that was already spoken in the target language.
   *
   * The fast lane's whole job is to put *something usable* on screen before the
   * cloud answers. When the speaker has just said an entire English sentence,
   * the fastest correct rendering of it is the sentence — and it costs no
   * model, no socket and no language pack, so it works on every browser rather
   * than only on desktop Chrome.
   *
   * It goes in as a PROVISIONAL chunk, not a committed one, for the same reason
   * every other fast-lane result does: the contextual lane may still tidy
   * punctuation or fold it into the surrounding thought, and it is allowed to
   * do that right up until the interpreter has probably said it.
   */
  private applyPassthrough(turn: LogicalTurn, text: string): void {
    const now = this.elapsed();
    const drafts = this.settleTerminology(
      chunkTranslation(text).map((chunk) => ({ text: chunk, confidence: "high" as const })),
    );
    if (drafts.length === 0) {
      settleProvisional(turn, "failed");
      this.stats.provisionalFailed += 1;
      return;
    }
    const { chunks, added } = insertTurnChunks(this.chunks, drafts, [turn.id], now, {
      provisional: true,
    });
    this.chunks = trimChunks(chunks);
    turn.provisionalAppliedAt = this.clock;
    settleProvisional(turn, "applied");
    this.stats.provisionalApplied += 1;
    this.stats.provisionalPassthrough += 1;
    this.options.onTurnTiming?.({
      turnId: turn.id,
      lane: "provisional",
      stableAt: turn.stableAt,
      safeAt: this.clock,
      provider: PASSTHROUGH_PROVIDER,
      model: PASSTHROUGH_MODEL,
      hasSafe: added.length > 0,
      hasAnticipated: false,
    });
  }

  // --- Lane B: contextual -----------------------------------------------------

  private scheduleContextual(turn: LogicalTurn): Promise<void> {
    // Either the socket is busy, or turns are already waiting for it. The
    // second case only became reachable once flushing stopped being gated on
    // the cloud, and joining the queue is the whole point: a turn must never
    // overtake the speech that came before it.
    if (this.cloudInFlight) {
      const { unit, dropped } = enqueueContextual(this.pendingUnit, turn);
      turn.contextual = "queued";
      this.stats.coalescedTurns += 1;
      this.stats.maxPendingTurns = Math.max(this.stats.maxPendingTurns, unit.turns.length);
      for (const old of dropped) {
        old.contextual = "skipped";
        this.stats.coalesceOverflowDrops += 1;
        // A skipped turn with no English at all goes back to the stabiliser
        // rather than vanishing. It will flush again as a new turn.
        if (old.provisional !== "applied") {
          this.stabiliser = restorePending(this.stabiliser, old.text, this.clock);
          this.pendingOriginAt = Math.min(this.pendingOriginAt ?? old.stableAt, old.stableAt);
        }
      }
      this.pendingUnit = unit;
      return Promise.resolve();
    }
    return this.dispatchContextual({ turns: [turn] });
  }

  private async dispatchContextual(unit: ContextualUnit): Promise<void> {
    // A single contextual output cannot be split safely once a neighbouring
    // provisional turn has committed. In a mixed queue spend the existing
    // request only on turns that still lack a rendering. Settled turns stay
    // visible and remain available as history. A pending fast turn may still
    // win the race and is eligible for normal refinement.
    const missing = unit.turns.filter((t) => t.provisional !== "applied");
    if (missing.length && missing.length < unit.turns.length) {
      for (const t of unit.turns) if (t.provisional === "applied") t.contextual = "kept";
      unit = { turns: missing };
    }
    // A still-running last turn must not commit while we are trying to
    // recover an earlier failure. Queue it behind this request; single-flight
    // provisional processing means there can be at most one such tail.
    const tail = unit.turns.at(-1);
    if (unit.turns.length > 1 && tail?.provisional === "pending" && !this.pendingUnit) {
      this.pendingUnit = { turns: [tail] };
      unit = { turns: unit.turns.slice(0, -1) };
    }
    const turnIds = unitTurnIds(unit);
    const first = unit.turns[0];
    const last = unit.turns[unit.turns.length - 1];
    const pending = unitText(unit);

    const config = lagConfig(this.lag);
    const partial = this.partial?.text ?? "";
    const allowAnticipation = shouldAnticipate(config, last.boundary, partial);
    const detectedScripture = this.scriptureHints(pending);

    // The model is asked for this unit's English; its own provisional rendering
    // must not be offered back to it as delivered context.
    const contextChunks = this.chunks.filter(
      (c) => !(c.provisional && c.turnId !== undefined && turnIds.includes(c.turnId)),
    );

    const request: InterpretRequest = {
      context: this.resolvedContext,
      source: this.source,
      target: this.target,
      lag: this.lag,
      pending,
      partial: allowAnticipation ? partial : undefined,
      history: buildRollingContext({
        segments: this.segments,
        chunks: contextChunks,
        memory: this.memory,
        context: this.resolvedContext,
        prep: this.prep,
      }),
      detected: {
        scripture: detectedScripture,
        // The model's copy, not the rail's: discourse markers stay in.
        glossary: promptGlossary(pending, this.resolvedContext, this.memory.glossary),
        culturalNotes: detectCultural(pending, this.memory.entities),
      },
      boundary: last.boundary,
      continuesPrevious: first.continuesPrevious,
      allowAnticipation,
    };

    const controller = new AbortController();
    const generation = this.generation;
    this.cloudInFlight = controller;
    for (const turn of unit.turns) turn.contextual = "inflight";
    this.stats.contextualDispatched += 1;
    this.stats.maxCloudInFlight = Math.max(this.stats.maxCloudInFlight, 1);
    this.emit();

    const isStale = () =>
      this.stopped || controller.signal.aborted || generation !== this.generation;

    try {
      const result = await this.options.interpret(request, controller.signal, {
        turnIds,
        provisionalSettled: () =>
          Promise.all(unit.turns.map((t) => t.provisionalSettled)).then((states) =>
            states.every((state) => state === "applied"),
          ),
      });
      if (isStale()) {
        this.recordStale(unit, result);
        return;
      }
      this.applyContextual(unit, result, allowAnticipation);
      this.setHealth("llm", result.degraded ? "degraded" : "ok", result.reason);
      void this.enrichScripture();
    } catch (error) {
      if (isStale()) {
        this.recordStale(unit);
        return;
      }
      for (const turn of unit.turns) turn.contextual = "failed";
      this.stats.contextualFailed += 1;
      // Do not discard a thought merely because the network or free model had
      // a bad turn. New stable speech may have arrived while this request was
      // running, so restore the failed unit in front of that newer text —
      // but only the Korean that has no English on screen at all.
      const uncovered = unit.turns.filter((t) => t.provisional !== "applied");
      for (const turn of [...uncovered].reverse()) {
        this.stabiliser = restorePending(this.stabiliser, turn.text, this.clock);
        this.pendingOriginAt = Math.min(this.pendingOriginAt ?? turn.stableAt, turn.stableAt);
      }
      this.setHealth(
        "llm",
        "down",
        error instanceof Error ? error.message : "Interpretation is unavailable.",
      );
    } finally {
      if (this.cloudInFlight === controller) this.cloudInFlight = null;
      this.emit();
      // The bound is one request in flight: the next coalesced unit goes now.
      if (!this.stopped && generation === this.generation && this.pendingUnit) {
        const next = this.pendingUnit;
        this.pendingUnit = null;
        void this.dispatchContextual(next);
      }
    }
  }

  /** Already counted by `invalidateOutstanding`; this only reports the timing. */
  private recordStale(unit: ContextualUnit, result?: InterpretResult): void {
    for (const turn of unit.turns) turn.contextual = "stale";
    const last = unit.turns[unit.turns.length - 1];
    this.options.onTurnTiming?.({
      turnId: last.id,
      lane: "contextual",
      stableAt: unit.turns[0].stableAt,
      clientDispatchedAt: result?.clientDispatchedAt,
      safeAt: this.clock,
      provider: result?.provider,
      model: result?.model,
      hasSafe: false,
      hasAnticipated: false,
      outcome: "stale",
    });
  }

  /**
   * Decide what a contextual result may still do, then do exactly that.
   *
   *   refine    every provisional chunk of these turns is still editable →
   *             replace them in place.
   *   locked    the interpreter may have said the provisional line → drop the
   *             rewrite; keep the knowledge.
   *   fresh     no provisional English exists → append, as the engine always
   *             has; older-turn results slot in ahead of newer editable turns.
   *
   * Knowledge (glossary, entities, Scripture, topic, cultural notes) is
   * absorbed in every non-stale case: it is the trusted source for memory
   * whether or not its chunks were allowed on screen.
   */
  private applyContextual(unit: ContextualUnit, result: InterpretResult, allowAnticipation: boolean): void {
    const output = result.output;
    const turnIds = unitTurnIds(unit);
    const now = this.elapsed();
    const legality = refinementLegality(this.chunks, turnIds);
    const newest = turnIds.includes(this.turnCounter);
    const drafts = this.settleTerminology(output.safeChunks);

    let chunks = this.chunks;
    let outcome: ContextualOutcome;
    let state: ContextualState;
    let hasSafe = false;

    if (legality === "fresh") {
      const added = insertTurnChunks(chunks, drafts, turnIds, now);
      chunks = added.chunks;
      hasSafe = added.added.length > 0;
      outcome = "applied";
      state = "applied";
      this.stats.contextualApplied += 1;
    } else if (legality === "refine") {
      const refined = refineProvisionalChunks(chunks, turnIds, drafts, now);
      chunks = refined.chunks;
      hasSafe = drafts.length > 0;
      outcome = refined.changed ? "refined" : "kept";
      state = refined.changed ? "refined" : "kept";
      if (refined.changed) this.stats.contextualRefined += 1;
      else this.stats.contextualKept += 1;
    } else {
      // Locked. If the cloud had nothing to say the provisional simply stands;
      // if it had a rewrite, that rewrite arrived after the line was spoken.
      if (drafts.length > 0) {
        outcome = "discarded";
        state = "discarded";
        this.stats.contextualDiscardedCommitted += 1;
      } else {
        outcome = "kept";
        state = "kept";
        this.stats.contextualKept += 1;
      }
    }

    // A prediction only makes sense off the newest turn; anything older has
    // already been followed by real Korean. Predictions are never kept next to
    // a locked line the interpreter has moved past.
    const predict =
      newest && legality !== "locked" && allowAnticipation && (output.anticipatedChunks?.length ?? 0) > 0;
    if (predict) {
      chunks = setAnticipatedChunks(chunks, this.settleTerminology(output.anticipatedChunks!), now);
    } else if (newest || legality === "fresh") {
      chunks = clearAnticipated(chunks);
    }

    this.chunks = trimChunks(chunks);
    for (const turn of unit.turns) turn.contextual = state;
    this.absorbContextualKnowledge(output);

    this.options.onTurnTiming?.({
      turnId: unit.turns[unit.turns.length - 1].id,
      lane: "contextual",
      stableAt: unit.turns[0].stableAt,
      clientDispatchedAt: result.clientDispatchedAt,
      safeAt: this.clock,
      provider: result.provider,
      model: result.model,
      hasSafe,
      hasAnticipated: predict,
      outcome,
      provisionalAppliedAt: unit.turns[0].provisionalAppliedAt,
    });
  }

  private absorbContextualKnowledge(output: InterpreterOutput): void {
    if (output.bibleReferences?.length) {
      // Model-returned references are claims, not facts: anything the local
      // detector never heard (and the session does not already know) is still
      // stored — delivered text is never rewritten — but flagged, so the rail
      // and diagnostics can show it as unverified instead of presenting an
      // invention as Scripture. This is the runtime half of "모르면 새로 쓰지
      // 않는다"; the prompt half stays where it was.
      const checked = verifyReferences(output.bibleReferences, this.scripture);
      this.absorbScripture(checked);
    }
    if (output.culturalNotes?.length) {
      this.culturalNotes = dedupeNotes([...output.culturalNotes, ...this.culturalNotes]).slice(0, 12);
    }
    this.memory = rememberKnowledge(this.memory, {
      glossary: output.glossary,
      entities: output.entities,
      scripture: output.bibleReferences?.map((r) => r.display),
      topic: output.topic,
    });
    this.refreshForms();
    // The model's own read of the setting, carried back on a response the turn
    // had already paid for. This is the whole of the "model" signal family:
    // context inference never costs an extra call.
    if (output.context) this.observeContext({ modelHint: output.context });
  }

  /** Detection that runs locally, the instant source speech stabilises. */
  private absorbLocalDetection(text: string): void {
    const refs = detectScriptureReferences(text).map(({ index: _index, ...ref }) => ref);
    if (refs.length) this.absorbScripture(refs);

    const notes = detectCultural(text, this.memory.entities);
    if (notes.length) {
      this.culturalNotes = dedupeNotes([...notes, ...this.culturalNotes]).slice(0, 12);
    }

    const terms = liveGlossary(text, this.resolvedContext, this.memory.glossary);
    if (terms.length) {
      this.memory = rememberKnowledge(this.memory, { glossary: terms });
      this.refreshForms();
    }

    // Two of the resolver's six signal families, computed from work this
    // method was doing anyway: the structural one (Scripture the detector
    // resolved) and the terminology one (how densely domain vocabulary lands).
    this.observeContext({
      text,
      scriptureHits: refs.length,
      worshipTermHits: worshipTermHits(text),
    });
  }

  /**
   * Recompute the settled proper-noun forms.
   *
   * Cheap and bounded — memory holds at most a couple of dozen entities — and
   * it runs only when memory actually changed, never per chunk.
   */
  private refreshForms(): void {
    this.forms = settledForms({
      corrections: this.memory.corrections,
      entities: this.memory.entities,
      glossary: this.memory.glossary,
    });
  }

  /**
   * Last stop before produced text reaches the screen: a near-variant of an
   * already-settled name is rewritten to the settled form.
   *
   * The prompt asks for this and the rolling context supplies the forms; this
   * is what makes it true rather than likely. Deliberately applied to BOTH
   * lanes — the on-device translator has no glossary at all, so it is the lane
   * most likely to spell a name a new way.
   */
  private settleTerminology<T extends { text: string }>(drafts: T[]): T[] {
    if (this.forms.length === 0) return drafts;
    const fixes: TerminologyFix[] = [];
    const settled = drafts.map((draft) => {
      const result = enforceTerminology(draft.text, this.forms);
      if (result.fixes.length === 0) return draft;
      fixes.push(...result.fixes);
      return { ...draft, text: result.text };
    });
    if (fixes.length > 0) this.stats.terminologyFixes += fixes.length;
    return settled;
  }

  /**
   * Scripture hints for one interpretation turn.
   *
   * Two things the model needs and previously never received:
   *
   *  1. **Verse text for a reference detected in this segment.** The prompt
   *     renders `text` and `SERMON_DELTA` says "Reference only, never wording,
   *     unless the verse text was supplied to you" — but the request was built
   *     from a fresh `detectScriptureReferences` call, which never carries
   *     text. The branch was unreachable, so a verse resolved through
   *     `/api/bible` sat on the interpreter's screen while the model was still
   *     forbidden to render it.
   *
   *  2. **The passage currently being read.** A preacher names the reference
   *     once and then reads the verse; from the next segment on, nothing in the
   *     Korean matches the detector, and the hint disappeared exactly when it
   *     became useful. The most recently resolved passage is carried forward.
   *
   * Only one passage is carried. Verse text is not free — this runs ~11 times
   * a minute for the length of a service — and the passage in play is the one
   * being read.
   */
  private scriptureHints(pending: string): BibleReference[] {
    const detected = detectScriptureReferences(pending).map(({ index: _index, ...ref }) => ref);

    const withText = detected.map((ref) => {
      const resolved = this.scripture.find((r) => r.display === ref.display && r.text);
      return resolved
        ? { ...ref, text: resolved.text, translation: resolved.translation }
        : ref;
    });

    const carried = this.scripture
      .filter((r) => r.text && !withText.some((d) => d.display === r.display))
      .slice(-1);

    return [...withText, ...carried].slice(0, SCRIPTURE_HINT_LIMIT);
  }

  private absorbScripture(refs: BibleReference[]): void {
    const merged = [...this.scripture];
    for (const ref of refs) {
      const at = merged.findIndex((r) => r.display === ref.display);
      if (at === -1) merged.push(ref);
      else if (!merged[at].text && ref.text) merged[at] = ref;
    }
    this.scripture = merged.slice(-8);
    this.memory = rememberKnowledge(this.memory, { scripture: refs.map((r) => r.display) });
  }

  /** Fill in verse text for any reference that does not have it yet. */
  private async enrichScripture(): Promise<void> {
    const resolve = this.options.resolveBible;
    if (!resolve) return;
    const pending = this.scripture.filter((r) => !r.text && r.verse !== undefined);
    if (pending.length === 0) return;

    for (const reference of pending.slice(-2)) {
      try {
        const resolved = await resolve(reference);
        if (this.stopped) return;
        if (resolved.text) {
          this.absorbScripture([resolved]);
          this.setHealth("bible", "ok");
          this.emit();
        }
      } catch {
        // A missing verse is a non-event: the reference is already on screen.
        this.setHealth(
          "bible",
          "degraded",
          "Scripture lookup failed — showing references only.",
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // Interpreter corrections
  // -------------------------------------------------------------------------

  /**
   * The interpreter overrules the recogniser. This is absolute and permanent
   * for the rest of the session: past transcript is rewritten, and every
   * future recognition of the wrong form is corrected before anything sees it.
   */
  correct(from: string, to: string, english?: string): void {
    const record: CorrectionRecord = { from, to, at: this.elapsed(), english };
    this.memory = applyCorrection(this.memory, record);
    this.refreshForms();

    this.segments = this.segments.map((segment) =>
      segment.text.includes(from)
        ? {
            ...segment,
            text: segment.text.split(from).join(to),
            corrected: true,
            originalText: segment.originalText ?? segment.text,
          }
        : segment,
    );

    this.emit();
  }

  // -------------------------------------------------------------------------
  // Snapshot
  // -------------------------------------------------------------------------

  snapshot(): EngineSnapshot {
    return {
      segments: this.segments,
      partial: this.partial,
      chunks: this.chunks,
      scripture: this.scripture,
      glossary: this.memory.glossary,
      culturalNotes: this.culturalNotes,
      entities: this.memory.entities,
      corrections: this.memory.corrections,
      topic: this.memory.topic,
      context: this.context.state(),
      connection: this.connection,
      health: this.health,
      degradedReason: this.degradedReason,
      thinking: this.cloudInFlight !== null || this.provisionalInFlight !== null,
    };
  }

  private emit(): void {
    this.options.onChange(this.snapshot());
  }
}
