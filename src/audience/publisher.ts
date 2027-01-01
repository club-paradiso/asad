import type { Timings } from "./tinyasr/metrics";
import { guidance, type Mode } from "./modes";
import { SessionContext, type Cue } from "./context";
import { Booth } from "./memory";
import { follow, prepared, type Position, type ScriptRow } from "./script";
import { AudienceError, HISTORY, send, type Caption, type Keys } from "./protocol";
import { hasConversationMismatch } from "@/counter/integrity";
import { inspect, warnings, type Comparison } from "./verify";
import { knownPhrase } from "@/counter/phrase-match";
import type { TranscriptSegment } from "@/types";

export type Translate = (text: string, signal: AbortSignal) => Promise<string>;
export type Channel = {
  manual?: boolean;
  desktop?: boolean;
  reviewedOpus?: Translate;
  /** Only a verified in-browser OPUS pack may see private hypotheses. */
  localPreview?: true;
  forward: Translate;
  reverse: Translate;
  reserve?: Channel;
  dispose(): void;
};
type Work = {
  queued?: number;
  seq: number;
  original: string;
  revision: number;
  approved?: boolean;
  human?: boolean;
  fixed?: Record<string, string>;
};
export type Publication = {
  lines: Caption[];
  pending: number;
  draft?: Caption & { ticket: number };
  issue: string;
  position?: Position;
  cues?: Cue[];
  comparisons?: Comparison[];
};

export async function translate(
  first: Translate,
  text: string,
  source: string,
  target: string,
  reserve?: Translate,
) {
  const initial = await attempt(first, text, source, target);
  return !initial && reserve ? attempt(reserve, text, source, target) : initial;
}
async function attempt(translateText: Translate, text: string, source: string, target: string) {
  const prepared = knownPhrase(text, source, target);
  if (prepared) return prepared;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<string>((_, reject) => {
      timer = setTimeout(() => {
        stop.abort();
        reject(new Error("timeout"));
      }, 15000);
    });
    const result = (await Promise.race([translateText(text, stop.signal), timeout])).trim();
    if (!result || result === text || result.length > 1200) return "";
    // OPUS sometimes translates the original of a document as its source.
    if (
      source === "ko-KR" &&
      target === "en-US" &&
      /원본/.test(text) &&
      /\bsource\b/i.test(result) &&
      !/\boriginal\b/i.test(result)
    )
      return "";
    // Withhold suspicious machine output from captions and auto-speech.
    // Operators can explicitly replace it after checking the source.
    return hasConversationMismatch(text, result, source, target) ? "" : result;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

// Only stable source segments enter the publication queue. Speculation
// stays in the local pack and cannot create a caption or update history.
export class Publisher {
  private position?: Position;
  private context = new SessionContext();
  private cues: Cue[] = [];
  private comparisons: Comparison[] = [];
  private checking?: AbortController;
  private queue: Work[] = [];
  private draft?: Caption & { ticket: number };
  private lines: Caption[] = [];
  private sequence = 0;
  private count: number;
  private tracked = new Map<string, { seq: number; text: string }>();
  private ticket = 0;
  private running = false;
  private closed = false;
  private issue = "";
  private retry?: ReturnType<typeof setTimeout>;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private prediction?: { source: string; channel: Channel; stop: AbortController; result: Promise<string> };
  private tried = false;
  // Only retain the previous approved draft in this publisher, never persist or transmit it as metadata.
  private repeat?: { line: Caption; channel: Channel };
  private eligible(channel: Channel, text: string) {
    return (
      this.repeatLocal &&
      this.review &&
      !this.fastDraft &&
      this.mode === "general" &&
      this.source === "ko-KR" &&
      this.channels.size === 1 &&
      channel.localPreview &&
      !channel.reserve &&
      !channel.desktop &&
      !channel.manual &&
      !this.booth.human.size &&
      !this.booth.entries.length &&
      !this.rows.length &&
      !warnings(text).length &&
      !/\p{N}/u.test(text)
    );
  }
  private draftAt?: number;
  private renderedAt?: number;
  rendered(line: Caption) {
    if (this.draft !== line || this.draftAt === undefined || this.renderedAt !== undefined) return;
    this.renderedAt = performance.now();
    this.meter?.add("reviewRender", this.renderedAt - this.draftAt);
  }

  constructor(
    private keys: Keys,
    private channels: Map<string, Channel>,
    baseline: number,
    private update: (publication: Publication) => void,
    private source: string,
    private transmit = (line: Caption) => send({ ...keys, action: "publish", line }),
    private review = false,
    private selective = false,
    private rows: ScriptRow[] = [],
    private booth = new Booth(),
    private mode: Mode = "general",
    private fastDraft = false,
    private meter?: Timings,
    private repeatLocal = false,
  ) {
    this.count = baseline;
  }

  private report() {
    if (!this.closed)
      this.update({
        lines: this.lines,
        pending: this.queue.length,
        position: this.position,
        cues: this.cues,
        comparisons: this.draft ? this.comparisons : [],
        issue: this.issue,
        draft: this.draft,
      });
  }

  ingest(segments: TranscriptSegment[]) {
    // Deliberately never replay text from before the consent boundary.
    for (const segment of segments.slice(this.count)) {
      const seq = this.add(segment.text);
      if (seq) this.tracked.set(segment.id, { seq, text: segment.text });
    }
    this.count = Math.max(this.count, segments.length);
    for (const segment of segments.slice(-HISTORY)) {
      const old = this.tracked.get(segment.id);
      if (!old || old.text === segment.text) continue;
      old.text = segment.text;
      this.correct(old.seq, segment.text);
    }
    for (const [id, line] of this.tracked) if (line.seq <= this.sequence - HISTORY) this.tracked.delete(id);
  }

  // A speculation is never a Work, never touches history and never invokes
  // desktop, network, reverse or reserve translation. At most once per segment.
  preview(value: string) {
    clearTimeout(this.previewTimer);
    const text = value.trim();
    if (this.prediction && this.prediction.source !== text) {
      this.meter?.add("previewDiscarded", 1);
      this.prediction.stop.abort();
      this.prediction = undefined;
    }
    const channel = this.channels.get("en-US");
    if (
      !this.review ||
      this.fastDraft ||
      this.mode !== "general" ||
      this.source !== "ko-KR" ||
      this.closed ||
      this.tried ||
      this.running ||
      this.queue.length ||
      !channel?.localPreview ||
      channel.manual ||
      channel.desktop ||
      this.booth.human.has("en-US") ||
      this.rows.length ||
      this.booth.entries.length ||
      text.length < 6 ||
      text.length > 500 ||
      warnings(text).length
    )
      return;
    this.previewTimer = setTimeout(() => {
      if (
        this.closed ||
        this.running ||
        this.queue.length ||
        this.tried ||
        this.booth.human.has("en-US") ||
        this.channels.get("en-US") !== channel
      )
        return;
      this.tried = true;
      this.meter?.add("previewStarted", 1);
      const stop = new AbortController();
      const result = attempt(
        (s, limit) => channel.forward(s, AbortSignal.any([stop.signal, limit])),
        text,
        this.source,
        "en-US",
      );
      this.prediction = { source: text, channel, stop, result };
    }, 300);
  }
  cancelPreview() {
    clearTimeout(this.previewTimer);
    if (this.prediction) this.meter?.add("previewDiscarded", 1);
    this.prediction?.stop.abort();
    this.prediction = undefined;
    this.tried = false;
  }
  addSpeech(text: string) {
    clearTimeout(this.previewTimer);
    // drain starts synchronously, so only the first translation of this exact
    // final can take the prediction. Queued or edited lines always start clean.
    if (this.running || this.queue.length || this.prediction?.source !== text.trim()) this.cancelPreview();
    const seq = this.enqueue(text);
    this.cancelPreview();
    return seq;
  }
  add(text: string) {
    this.cancelPreview();
    return this.enqueue(text);
  }
  private enqueue(text: string): number | undefined {
    if (this.closed || !text.trim()) return;
    if (this.queue.length >= 48 || text.trim().length > 500) {
      this.issue = "전송하지 못한 문장이 있어요. 대기열과 길이를 확인하고 500자 이내로 직접 보내세요.";
      this.report();
      return;
    }
    const seq = ++this.sequence;
    this.queue.push({
      seq,
      queued: this.meter?.enabled ? performance.now() : undefined,
      original: text.trim(),
      revision: 1,
    });
    this.report();
    void this.drain();
    return seq;
  }

  correct(seq: number, text: string, language?: string) {
    this.cancelPreview();
    this.repeat = undefined;
    const line = this.lines.find((item) => item.seq === seq);
    const pending = this.queue.find((item) => item.seq === seq);
    const current = pending ?? line;
    if (this.closed || !current || !text.trim() || text.length > (language ? 1200 : 500)) return;
    const revision = current.revision + 1;
    const item: Work =
      language && line
        ? {
            seq,
            revision,
            original: line.original,
            approved: this.mode !== "medical",
            fixed: { ...line.translations, [language]: text.trim() },
          }
        : { seq, revision, original: text.trim() };
    if (pending && pending === this.queue[0]) this.checking?.abort();
    if (this.draft?.seq === seq) this.draft = undefined;
    if (pending) this.queue[this.queue.indexOf(pending)] = item;
    else this.queue.push(item);
    this.report();
    void this.drain();
  }

  // Compare object identity as well as sequence. An old approval must not
  // release a replacement generated after a Live correction.
  decide(draft: Caption, translations?: Record<string, string>) {
    if (this.closed || draft !== this.draft) return;
    const decision = this.meter?.enabled ? performance.now() : undefined;
    if (decision !== undefined && this.renderedAt !== undefined)
      this.meter?.add("reviewWait", decision - this.renderedAt);
    const work = this.queue[0];
    this.repeat = undefined;
    const channel = this.channels.get("en-US");
    if (
      translations &&
      channel &&
      this.eligible(channel, work.original) &&
      work.revision === 1 &&
      !this.comparisons.length &&
      draft.translations["en-US"] &&
      translations["en-US"] === draft.translations["en-US"]
    ) {
      this.repeat = { line: draft, channel };
    }
    if (translations) {
      work.fixed = { ...translations };
      work.approved = true;
    } else {
      this.queue.shift();
      this.cues = [];
      // New drafts are private and have no public sequence number yet.
      // Discarding a correction keeps the old published line intact.
      if (!this.lines.some((line) => line.seq === work.seq)) {
        this.sequence--;
        for (const pending of this.queue) if (pending.seq > work.seq) pending.seq--;
        for (const [id, item] of this.tracked) {
          if (item.seq === work.seq) this.tracked.delete(id);
          else if (item.seq > work.seq) item.seq--;
        }
      }
    }
    this.draft = undefined;
    this.report();
    if (translations && decision !== undefined) this.meter?.add("approve", performance.now() - decision);
    void this.drain();
  }

  private async forward(
    channel: Channel,
    text: string,
    lang: string,
    signal: AbortSignal,
    reserve?: Translate,
  ) {
    const previous = this.repeat;
    this.repeat = undefined;
    if (
      lang === "en-US" &&
      previous?.channel === channel &&
      previous.line.original === text &&
      this.eligible(channel, text) &&
      !this.prediction &&
      !signal.aborted
    ) {
      this.meter?.add("repeatReused", 1);
      // Reapply attempt() integrity checks. drain() still runs inspect and creates a new ticket.
      return translate(async () => previous.line.translations[lang], text, this.source, lang);
    }
    const cached = this.prediction;
    if (
      lang === "en-US" &&
      cached &&
      cached.channel === channel &&
      cached.source === text &&
      channel.localPreview &&
      this.review &&
      !channel.manual &&
      !channel.desktop
    ) {
      this.prediction = undefined;
      const stop = () => cached.stop.abort();
      signal.addEventListener("abort", stop, { once: true });
      const value = await cached.result;
      signal.removeEventListener("abort", stop);
      if (this.closed || signal.aborted) return "";
      if (value) {
        this.meter?.add("previewReused", 1);
        return value;
      }
    }
    // Never use experimental decoding in selective/automatic or specialized sessions.
    if (
      this.fastDraft &&
      this.review &&
      this.mode === "general" &&
      this.source === "ko-KR" &&
      lang === "en-US" &&
      channel.reviewedOpus &&
      !channel.manual &&
      !channel.desktop
    ) {
      const quick = await attempt(
        (value, stop) => channel.reviewedOpus!(value, AbortSignal.any([stop, signal])),
        text,
        this.source,
        lang,
      );
      if (signal.aborted || this.closed) return "";
      if (quick) return quick;
    }
    return translate(channel.forward, text, this.source, lang, reserve);
  }

  private async drain() {
    if (this.running || this.closed || this.retry || this.draft) return;
    this.running = true;
    try {
      while (!this.closed && this.queue.length) {
        const work = this.queue[0];
        if (!work.fixed) {
          const cursor = this.position?.next ?? 0;
          const spot = follow(this.rows, work.original, cursor);
          if (this.rows.length && work.revision === 1) this.position = spot;
          // A single job per language, independent of audience size. Retain
          // the result across transport retries. A failed language stays blank.
          const assigned = new Set(this.booth.human);
          work.human = assigned.size > 0;
          this.comparisons = [];
          const checked = new AbortController();
          const fallback = new Set<string>();
          this.checking = checked;
          const began = this.meter?.enabled ? performance.now() : undefined;
          if (began !== undefined && work.queued !== undefined)
            this.meter?.add("translateWait", began - work.queued);
          const pairs = await Promise.all(
            Array.from(
              this.channels,
              async ([lang, channel]) =>
                [
                  lang,
                  prepared(this.rows, spot, lang) ||
                    this.booth.exact(work.original, lang) ||
                    (assigned.has(lang)
                      ? ""
                      : await this.forward(
                          channel,
                          work.original,
                          lang,
                          checked.signal,
                          channel.reserve
                            ? (value, signal) => {
                                fallback.add(lang);
                                return channel.reserve!.forward(value, signal);
                              }
                            : undefined,
                        )),
                ] as const,
            ),
          );
          if (this.closed || this.queue[0] !== work) continue;
          const safety = began === undefined ? undefined : performance.now();
          if (safety !== undefined && began !== undefined) this.meter?.add("forward", safety - began);
          work.fixed = Object.fromEntries(pairs.filter(([, value]) => value));
          if (this.selective || this.review) {
            this.comparisons = (
              await Promise.all(
                pairs
                  .filter(([lang]) => !assigned.has(lang))
                  .map(([lang, value]) =>
                    inspect(
                      this.channels.get(lang)!,
                      work.original,
                      value,
                      this.source,
                      lang,
                      checked.signal,
                      fallback.has(lang),
                      this.meter,
                    ),
                  ),
              )
            ).filter((c) => c.reasons.length > 0);
          }
          if (safety !== undefined) this.meter?.add("safety", performance.now() - safety);
          this.checking = undefined;
        }
        if (this.closed || this.queue[0] !== work) continue;
        const { seq, revision, original } = work;
        const line = { seq, revision, original, translations: work.fixed };
        this.cues = this.context.cues(original, seq, work.fixed);
        if (
          (work.human ||
            guidance(this.mode, original).hold ||
            this.review ||
            this.booth.hints(original).length > 0 ||
            (this.selective &&
              (this.cues.some((c) => c.conflict) ||
                warnings(original).length > 0 ||
                this.comparisons.length > 0 ||
                Object.keys(work.fixed).length < this.channels.size))) &&
          !work.approved
        ) {
          // Repeated identical phrases can reuse an unpublished sequence
          // after a skip. Never reuse the previous form's private edits.
          this.draftAt = this.meter?.enabled ? performance.now() : undefined;
          this.renderedAt = undefined;
          this.draft = { ...line, ticket: ++this.ticket };
          this.report();
          return;
        }
        try {
          const sent = this.meter?.enabled ? performance.now() : undefined;
          await this.transmit(line);
          if (sent !== undefined) this.meter?.add("publishRoundTrip", performance.now() - sent);
        } catch (error) {
          if (this.closed) return;
          if (
            error instanceof AudienceError &&
            error.status === 409 &&
            seq <= (this.lines.at(-1)?.seq ?? 0)
          ) {
            this.queue.shift();
            this.issue = "최근 자막 범위를 벗어나 교정할 수 없어요.";
            this.report();
            continue;
          }
          this.issue = "자막 전송 지연 · 자동 재시도 중";
          this.report();
          this.retry = setTimeout(() => {
            this.retry = undefined;
            void this.drain();
          }, 2500);
          return;
        }
        if (this.closed) return;
        if (this.queue[0] === work) this.queue.shift();
        this.context.remember(line);
        this.lines = [line, ...this.lines.filter((l) => l.seq !== seq)]
          .sort((a, b) => b.seq - a.seq)
          .slice(0, HISTORY);
        if (this.issue.startsWith("자막 전송 지연")) this.issue = "";
        this.report();
      }
    } finally {
      this.running = false;
    }
  }
  close() {
    this.cancelPreview();
    this.closed = true;
    this.repeat = undefined;
    this.checking?.abort();
    this.comparisons = [];
    clearTimeout(this.retry);
    this.draft = undefined;
    this.queue = [];
    this.tracked.clear();
    this.context.clear();
    this.cues = [];
  }
}
