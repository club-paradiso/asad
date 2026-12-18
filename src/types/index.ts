/**
 * Core domain types for tong-yuck.
 *
 * These describe the *interpretation session* — the shared vocabulary used by
 * the engine, the providers and the console UI. Anything that crosses the
 * network boundary additionally has a Zod schema in `src/lib/schema.ts`.
 */

// ---------------------------------------------------------------------------
// Modes and settings
// ---------------------------------------------------------------------------

/**
 * What the user may say about the setting. `auto` is the default and the
 * normal state: ASAD infers the context from the speech itself, and the
 * override exists for the times someone already knows better.
 *
 * This replaced a hard choice between "Sermon Mode" and "General Mode" that
 * had to be made before a word was spoken and could not be revised.
 */
export type ContextMode =
  | "auto"
  | "worship"
  | "lecture"
  | "meeting"
  | "conversation"
  | "event";

/**
 * What the system decided, and what every consumer downstream reads. `generic`
 * is the honest answer when the evidence does not support specialising —
 * never a failure state, just an unspecialised one.
 */
export type ResolvedContext =
  | "worship"
  | "lecture"
  | "meeting"
  | "conversation"
  | "event"
  | "generic";

/**
 * How far behind the speaker the interpreter is choosing to run. This is the
 * single most important live control: it drives transcript stabilisation, when
 * the LLM is triggered, how aggressive anticipation is, and how quickly an
 * English chunk becomes temporally locked.
 */
export type LagProfile = "fast" | "balanced" | "safe";

/** How the console is laid out. */
export type ConsoleView = "console" | "teleprompter";

/** Confidence bands. Deliberately coarse — no numeric percentages on screen. */
export type Confidence = "high" | "medium" | "low";

/** Health of the live pipeline as a whole. */
export type ConnectionState =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "degraded"
  | "offline"
  | "error";

// ---------------------------------------------------------------------------
// Korean side
// ---------------------------------------------------------------------------

/** A finalised piece of recognised Korean speech. */
export interface TranscriptSegment {
  id: string;
  text: string;
  /** ms since session start. */
  at: number;
  /** True when this segment replaced an earlier one via user correction. */
  corrected?: boolean;
  /** The text this segment replaced, when `corrected`. */
  originalText?: string;
}

/** Live, still-unstable recognition output. */
export interface PartialTranscript {
  text: string;
  at: number;
}

// ---------------------------------------------------------------------------
// English side
// ---------------------------------------------------------------------------

/**
 * Temporal state of an English chunk.
 *
 * - `anticipated` — a predicted continuation. Never presented as confirmed.
 * - `current`     — supported by stable Korean, still editable.
 * - `committed`   — the interpreter has probably already said it out loud, so
 *                   it is locked and must not be silently rewritten.
 */
export type ChunkState = "anticipated" | "current" | "committed";

/**
 * One interpreter-ready English thought unit — roughly a breath group.
 * Short by design: this is language to *say*, not prose to read.
 */
export interface InterpretationChunk {
  id: string;
  text: string;
  state: ChunkState;
  confidence: Confidence;
  /** ms since session start when the chunk was first produced. */
  at: number;
  /** id of the Korean segment that produced it, when known. */
  sourceSegmentId?: string;
  /** Set when this chunk discreetly corrects an already-committed chunk. */
  correctsChunkId?: string;
  /** Short interpreter-facing hint, e.g. a wordplay adaptation marker. */
  note?: string;
  /** True when the chunk is an adapted rendering rather than a literal one. */
  adapted?: boolean;
  /**
   * The logical turn (one flushed Korean unit) this chunk answers. Carries no
   * content; it is the key an asynchronous result must match before it may
   * touch the chunk.
   */
  turnId?: number;
  /**
   * True while the chunk is fast on-device English that the contextual lane
   * may still replace. The temporal state is unchanged: a provisional chunk
   * is `current` until it commits, and once committed it is as immutable as
   * any other.
   */
  provisional?: boolean;
}

// ---------------------------------------------------------------------------
// Context support
// ---------------------------------------------------------------------------

export interface BibleReference {
  /** Canonical English book name, e.g. "1 Peter". */
  book: string;
  chapter: number;
  verse?: number;
  verseEnd?: number;
  /** Rendered reference, e.g. "1 Peter 2:9". */
  display: string;
  /** The Korean spoken form that produced it, e.g. "베드로전서 2장 9절". */
  koreanRaw?: string;
  confidence: Confidence;
  /** Verse text, only ever present when a provider legally supplied it. */
  text?: string;
  /** Translation the text came from, e.g. "WEB". */
  translation?: string;
  /**
   * Provenance of a model-returned reference. True when the local detector
   * heard it or the session already knew it; false marks a claim the system
   * records without endorsing. Locally detected references leave this unset.
   */
  verified?: boolean;
}

export interface GlossaryItem {
  korean: string;
  english: string;
  /** Why this rendering, or when to prefer an alternative. */
  note?: string;
  /** Alternative renderings the interpreter may prefer in context. */
  alternatives?: string[];
  /** Where the entry came from — prep sheet, built-in lexicon, church-interpreter glossary pack, or live model. */
  source?: "prep" | "lexicon" | "glossary-pack" | "live";
  /**
   * True for discourse/register markers rather than terminology. These inform
   * the model's sense of register but are filtered off the live rail, where
   * screen space belongs to terms the interpreter might actually need.
   */
  register?: boolean;
}

export type CulturalNoteKind =
  | "wordplay"
  | "idiom"
  | "cultural"
  | "honorific"
  | "hanja"
  | "humour";

export interface CulturalNote {
  kind: CulturalNoteKind;
  /** The Korean trigger, e.g. 길. */
  korean: string;
  /** One short line the interpreter can absorb at a glance. */
  note: string;
  /** A ready-to-say English adaptation, when one exists. */
  suggestion?: string;
}

export type EntityKind = "person" | "place" | "organisation" | "work" | "other";

export interface EntityResolution {
  korean: string;
  /** Preferred spoken English form / romanisation. */
  english: string;
  kind: EntityKind;
  note?: string;
}

// ---------------------------------------------------------------------------
// Model output
// ---------------------------------------------------------------------------

/**
 * Structured interpretation output. The model is never asked for prose — it
 * fills this shape, and malformed output is rejected rather than parsed.
 */
export interface InterpreterOutput {
  safeChunks: Array<Omit<InterpretationChunk, "id" | "state" | "at">>;
  anticipatedChunks?: Array<Omit<InterpretationChunk, "id" | "state" | "at">>;
  bibleReferences?: BibleReference[];
  glossary?: GlossaryItem[];
  culturalNotes?: CulturalNote[];
  entities?: EntityResolution[];
  confidence: Confidence;
  /**
   * The model's read of the SETTING this speech belongs to. One signal among
   * six in the context resolver, and free: it rides a response the turn was
   * already paying for.
   */
  context?: ResolvedContext;
  /** Optional compressed topic label used to keep rolling context small. */
  topic?: string;
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

/** Optional information the interpreter can preload. Never mandatory. */
export interface PrepSheet {
  speaker?: string;
  title?: string;
  organisation?: string;
  scripture?: string;
  notes?: string;
  outline?: string;
  glossary: GlossaryItem[];
  entities: EntityResolution[];
}

export const emptyPrepSheet = (): PrepSheet => ({ glossary: [], entities: [] });

/** Generated pre-session briefing. */
export interface PrepBrief {
  overview: string;
  likelyStructure: string[];
  keyTerms: GlossaryItem[];
  scripture: BibleReference[];
  properNouns: EntityResolution[];
  difficultPoints: string[];
  anticipatedPhrases: Array<{ korean: string; english: string }>;
  pronunciation: Array<{ korean: string; english: string }>;
}

export interface SessionSettings {
  /** The user's context hint. `auto` unless they deliberately overrode it. */
  context: ContextMode;
  /** BCP-47 tag of the spoken language. */
  sourceLanguage: string;
  /** BCP-47 tag of the language the interpreter is producing. */
  targetLanguage: string;
  lag: LagProfile;
  view: ConsoleView;
  /** Whether the source-language transcript pane is shown. */
  showSource: boolean;
  showGlossary: boolean;
  showScripture: boolean;
  fontScale: number;
  /** Session transcripts are only ever stored when the user opts in. */
  saveHistory: boolean;
  /**
   * Ask the browser to noise-suppress a raw-audio capture. Off by default: a
   * mixer feed is already clean, and suppression tuned for laptops removes the
   * quiet consonants Korean recognition depends on. Ignored by the browser's
   * own recogniser, which owns its microphone.
   */
  noiseSuppression: boolean;
  translationEngine: "auto" | "cloud" | "local";
  /** `local` is Korean Whisper tiny; `turbo` is multilingual Whisper large-v3-turbo on WebGPU. */
  speechEngine: "auto" | "browser" | "local" | "turbo";
  offlineMode: boolean;
}

export const defaultSettings = (): SessionSettings => ({
  context: "auto",
  sourceLanguage: "ko-KR",
  targetLanguage: "en-US",
  lag: "balanced",
  view: "console",
  showSource: true,
  showGlossary: true,
  showScripture: true,
  fontScale: 1,
  saveHistory: false,
  noiseSuppression: false,
  translationEngine: "auto",
  speechEngine: "auto",
  offlineMode: false,
});

/** A user-issued correction, remembered for the rest of the session. */
export interface CorrectionRecord {
  from: string;
  to: string;
  at: number;
  /** Preferred English rendering / romanisation, when supplied. */
  english?: string;
}

/** The complete state of a live or finished session. */
export interface SessionState {
  id: string;
  startedAt: number;
  endedAt?: number;
  settings: SessionSettings;
  prep: PrepSheet;
  segments: TranscriptSegment[];
  partial: PartialTranscript | null;
  chunks: InterpretationChunk[];
  scripture: BibleReference[];
  glossary: GlossaryItem[];
  culturalNotes: CulturalNote[];
  entities: EntityResolution[];
  corrections: CorrectionRecord[];
  topic?: string;
  connection: ConnectionState;
  /** Subsystem-level health, so one failure never blanks the console. */
  health: SubsystemHealth;
}

export interface SubsystemHealth {
  stt: "ok" | "degraded" | "down";
  llm: "ok" | "degraded" | "down";
  bible: "ok" | "degraded" | "down";
}

/** Trimmed session shape used for persistence and export. */
export interface StoredSession {
  id: string;
  startedAt: number;
  endedAt?: number;
  /** The context the session actually ran in, not the one that was asked for. */
  context: ResolvedContext;
  sourceLanguage: string;
  targetLanguage: string;
  title?: string;
  speaker?: string;
  segments: TranscriptSegment[];
  chunks: InterpretationChunk[];
  scripture: BibleReference[];
  glossary: GlossaryItem[];
  culturalNotes: CulturalNote[];
  entities: EntityResolution[];
  corrections: CorrectionRecord[];
}
