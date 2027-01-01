// Host-only bounded numeric aggregates. No payloads, clock origins, text or room keys.
const fields = [
  "prepare",
  "captureStart",
  "frameGap",
  "resample",
  "preprocess",
  "vad",
  "endpoint",
  "workerQueue",
  "stream",
  "finalDecode",
  "echo",
  "finishRoundTrip",
  "queueDepth",
  "audioMs",
  "translateWait",
  "forward",
  "safety",
  "reverse",
  "reviewRender",
  "reviewWait",
  "approve",
  "publishRoundTrip",
  "rejected",
  "reset",
  "previewStarted",
  "previewReused",
  "previewDiscarded",
  "repeatReused",
  "wasmBytes",
] as const;
type Field = (typeof fields)[number];
export class Timings {
  enabled = false;
  setEnabled(value: boolean) {
    this.enabled = value;
  }
  private samples = new Map<Field, { n: number; sum: number; max: number; recent: number[] }>();
  clear() {
    this.samples.clear();
  }
  add(field: Field, value: number) {
    if (!this.enabled || !Number.isFinite(value) || value < 0 || !fields.includes(field)) return;
    const entry = this.samples.get(field) ?? { n: 0, sum: 0, max: 0, recent: [] as number[] };
    entry.recent[entry.n++ % 512] = value;
    entry.sum += value;
    entry.max = Math.max(entry.max, value);
    this.samples.set(field, entry);
  }
  snapshot() {
    const stats = Object.fromEntries(
      Array.from(this.samples, ([field, { n, sum, max, recent }]) => {
        const a = [...recent].sort((a, b) => a - b);
        const p = (q: number) => a[Math.ceil(a.length * q) - 1];
        return [
          field,
          {
            n,
            sum,
            max,
            p50: (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2,
            p90: p(0.9),
            p95: p(0.95),
            p99: p(0.99),
          },
        ];
      }),
    );
    return { stats, streamRtf: stats.audioMs?.sum ? (stats.stream?.sum ?? 0) / stats.audioMs.sum : null };
  }
}
