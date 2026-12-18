/**
 * Counter Mode domain types.
 *
 * A counter session is two people at a desk who do not share a language. It is
 * deliberately a different model from the live interpretation session: discrete
 * turn-taking messages rather than a continuous stabilised stream, and no
 * temporal locking, because nothing here is "already being said out loud".
 */
import type { HumanReviewFlag } from "@/learning/types";

export type Participant = "host" | "guest";

/** Delivery state of one utterance. */
export type MessageStatus = "pending" | "done" | "failed";

/** How the text was produced. Quick phrases never touch a model. */
export type MessageSource = "voice" | "text" | "quick-phrase" | "confirm";

export type CounterMessageAction = "simplify" | "retry";

export type CriticalValueKind =
  | "integer"
  | "decimal"
  | "money"
  | "date"
  | "time"
  | "phone"
  | "identifier"
  /**
   * A Korean residence status such as E-7 or D-10.
   *
   * Its own kind because the generic extractors could only see the digit: to
   * them E-7 and F-7 are the same value, so a translation that changed the
   * letter — which changes which visa someone holds — passed as verified.
   */
  | "status-code"
  /** A length of time with its unit: 15 days is not 15 weeks. */
  | "duration"
  | "name";

export interface CriticalValue {
  kind: CriticalValueKind;
  text: string;
  /** Deterministic comparison key; never shown directly to users. */
  normalized: string;
}

/**
 * `negation` is not a value; it is the presence or absence of one.
 *
 * It sits here because dropping it is the single most damaging thing a
 * translation can do at this desk. "I did not report the change" and "I
 * reported the change" differ by one word and by whether someone is in
 * violation, and every numeric check in this file passes either way.
 */
export type IntegrityIssueKind = CriticalValueKind | "negation";

export interface IntegrityIssue {
  kind: IntegrityIssueKind;
  sourceText: string;
  targetText?: string;
  reason: "missing" | "changed" | "added";
}

export interface TranslationIntegrity {
  /**
   * `verified` means only that no automatic check objected. It never means a
   * person reviewed the translation.
   */
  status: "verified" | "mismatch";
  /** Structured-value findings (numbers, dates, codes, negation, names). */
  issues: IntegrityIssue[];
  /** Administrative meaning checks; absent on turns stored before they existed. */
  semantic?: import("./admin/semantic").SemanticIntegrity;
  /** One verdict across all automatic checks, including what could not be checked. */
  assessment?: import("./admin/assess").IntegrityAssessment;
}

/**
 * A staff member's explicit decision about one turn.
 *
 * The only place in the system where a human judgement is recorded. Nothing
 * else may imply that a person reviewed a translation.
 */
export interface StaffReview {
  decision: "confirmed" | "rejected";
  /** For an ambiguity: the procedure the staff member confirmed with the visitor. */
  conceptId?: string;
  at: number;
}

/**
 * A span in the translated text worth reading back aloud.
 *
 * Numbers, times and names are the items that actually go wrong at a counter —
 * "3시" heard as "13시" costs someone their appointment — so they are marked
 * for confirmation rather than trusted.
 */
export interface RiskSpan {
  text: string;
  kind:
    | "number"
    | "time"
    | "date"
    | "money"
    | "name"
    | "phone"
    | "identifier"
    | "status-code";
}

export interface CounterMessage {
  id: string;
  /** Monotonic within a session; the polling cursor. */
  seq: number;
  from: Participant;
  source: MessageSource;
  /** The exact text was translated from the phrase book. */
  prepared?: boolean;
  /**
   * Client-generated idempotency key. It lets a dropped POST be retried without
   * displaying the same utterance twice. It is random and carries no user data.
   */
  clientRequestId?: string;
  originalText: string;
  originalLang: string;
  translatedText: string;
  targetLang: string;
  at: number;
  status: MessageStatus;
  confidence?: "high" | "medium" | "low";
  /** Short note from the model, e.g. an ambiguity worth resolving. */
  note?: string;
  /** Spans the sender should read back to confirm. */
  risks?: RiskSpan[];
  /** Set when this message is a rephrasing of an earlier one. */
  rephraseOf?: string;
  /** Explicit translation action replacing the old generic rephrase affordance. */
  action?: CounterMessageAction;
  actionOf?: string;
  /** Values extracted from the source for deterministic read-back. */
  criticalValues?: CriticalValue[];
  /** Semantic comparison between source and translated critical values. */
  integrity?: TranslationIntegrity;
  /** Session-scoped cues requiring a human to inspect this turn. Never a person-level risk label. */
  reviewFlags?: HumanReviewFlag[];
  /**
   * Administrative Meaning Layer output — terminology, ambiguities, suggested
   * clarification. Staff-only. Separate from, and never merged into,
   * `translatedText`.
   */
  analysis?: import("./admin/types").AdministrativeAnalysis;
  /** Explicit staff decision; staff-only. */
  staffReview?: StaffReview;
  /** This message is the sender's corrected version of an earlier own message. */
  correctionOf?: string;
  /** This staff message asks the clarification suggested for that message. */
  clarifies?: string;
  /** Present when translation failed, so the UI can say why. */
  error?: string;
}

export type SessionState = "waiting" | "active" | "ended";

export interface CounterSession {
  /** Short human-readable code, e.g. "TY-4821". */
  code: string;
  /** Hashed participant capabilities. Never returned by `toView`. */
  hostTokenHash: string;
  guestTokenHash?: string;
  createdAt: number;
  lastActivityAt: number;
  state: SessionState;
  /** The staff member's working language. */
  hostLang: string;
  /** Chosen by the visitor when they join; null until then. */
  guestLang: string | null;
  guestJoinedAt?: number;
  messages: CounterMessage[];
  nextSeq: number;
  /** Optional label shown to the visitor, e.g. "접수 창구 2". */
  deskLabel?: string;
  /** Lightweight translation vocabulary context, never a legal/medical decision mode. */
  profileId: import("./profiles").CounterProfileId;
}

/** What a client is allowed to see. Never exposes internals. */
export interface SessionView {
  code: string;
  state: SessionState;
  hostLang: string;
  guestLang: string | null;
  deskLabel?: string;
  profileId: import("./profiles").CounterProfileId;
  messages: CounterMessage[];
  /** Cursor to pass on the next poll. */
  seq: number;
  guestPresent: boolean;
}

export const toView = (
  session: CounterSession,
  since = 0,
  viewer: Participant = "host",
): SessionView => ({
  code: session.code,
  state: session.state,
  hostLang: session.hostLang,
  guestLang: session.guestLang,
  deskLabel: session.deskLabel,
  profileId: session.profileId ?? "general",
  messages: session.messages
    .filter((m) => m.seq > since)
    .map((message) => toParticipantMessage(message, viewer)),
  seq: session.nextSeq - 1,
  guestPresent: session.guestJoinedAt !== undefined,
});

/** Human-review metadata and administrative analysis are staff-only and must not leak to a visitor device. */
export function toParticipantMessage(
  message: CounterMessage,
  viewer: Participant,
): CounterMessage {
  if (viewer === "host") return message;
  if (
    message.reviewFlags === undefined &&
    message.analysis === undefined &&
    message.staffReview === undefined
  ) {
    return message;
  }
  const {
    reviewFlags: _reviewFlags,
    analysis: _analysis,
    staffReview: _staffReview,
    ...publicMessage
  } = message;
  return publicMessage;
}
