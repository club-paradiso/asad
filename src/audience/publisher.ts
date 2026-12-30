import { AudienceError, HISTORY, send, type Caption, type Keys } from "./protocol";
import { hasConversationMismatch } from "@/counter/integrity";
import type { TranscriptSegment } from "@/types";

export type Translate = (text: string, signal: AbortSignal) => Promise<string>;
export type Channel = { forward: Translate; reverse: Translate; dispose(): void };
type Work = { seq: number; original: string; revision: number; fixed?: Record<string, string> };
export type Publication = { lines: Caption[]; pending: number; issue: string };

export async function translate(translateText: Translate, text: string, source: string, target: string) {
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
    // Withhold suspicious machine output from captions and auto-speech.
    // Operators can explicitly replace it after checking the source.
    return hasConversationMismatch(text, result, source, target) ? "" : result;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

// Only stable source segments cross this boundary. Neither Live's predicted
// continuations nor its private cues, prep notes or audio are inputs here.
export class Publisher {
  private queue: Work[] = [];
  private lines: Caption[] = [];
  private sequence = 0;
  private count: number;
  private tracked = new Map<string, { seq: number; text: string }>();
  private running = false;
  private closed = false;
  private issue = "";
  private retry?: ReturnType<typeof setTimeout>;

  constructor(
    private keys: Keys,
    private channels: Map<string, Channel>,
    baseline: number,
    private update: (publication: Publication) => void,
    private source: string,
    private transmit = (line: Caption) => send({ ...keys, action: "publish", line }),
  ) {
    this.count = baseline;
  }

  private report() {
    if (!this.closed) this.update({ lines: this.lines, pending: this.queue.length, issue: this.issue });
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

  add(text: string): number | undefined {
    if (this.closed || !text.trim()) return;
    if (this.queue.length >= 48 || text.trim().length > 500) {
      this.issue = "전송하지 못한 문장이 있어요. 대기열과 길이를 확인하고 500자 이내로 직접 보내세요.";
      this.report();
      return;
    }
    const seq = ++this.sequence;
    this.queue.push({ seq, original: text.trim(), revision: 1 });
    this.report();
    void this.drain();
    return seq;
  }

  correct(seq: number, text: string, language?: string) {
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
            fixed: { ...line.translations, [language]: text.trim() },
          }
        : { seq, revision, original: text.trim() };
    if (pending) this.queue[this.queue.indexOf(pending)] = item;
    else this.queue.push(item);
    this.report();
    void this.drain();
  }

  private async drain() {
    if (this.running || this.closed || this.retry) return;
    this.running = true;
    try {
      while (!this.closed && this.queue.length) {
        const work = this.queue[0];
        if (!work.fixed) {
          // A single job per language, independent of audience size. Retain
          // the result across transport retries. A failed language stays blank.
          const pairs = await Promise.all(
            Array.from(
              this.channels,
              async ([lang, channel]) =>
                [lang, await translate(channel.forward, work.original, this.source, lang)] as const,
            ),
          );
          work.fixed = Object.fromEntries(pairs.filter(([, value]) => value));
        }
        if (this.closed || this.queue[0] !== work) continue;
        const { seq, revision, original } = work;
        const line = { seq, revision, original, translations: work.fixed };
        try {
          await this.transmit(line);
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
    this.closed = true;
    clearTimeout(this.retry);
    this.queue = [];
    this.tracked.clear();
  }
}
