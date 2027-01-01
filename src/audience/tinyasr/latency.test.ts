// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { Publisher, type Channel, type Publication } from "../publisher";
import { Booth } from "../memory";
import { Timings } from "./metrics";
import { TinyPack, TinySpeech } from "./provider";
afterEach(() => vi.useRealTimers());

it("records only finite allowlisted measurements, with bounded quantiles and full counts", () => {
  const t = new Timings();
  t.add("stream", 100);
  expect(t.snapshot()).toEqual({ stats: {}, streamRtf: null });
  t.enabled = true;
  t.add("audioMs", 1000);
  t.add("stream", 200);
  t.add("stream", NaN);
  t.add("stream", -3);
  t.add("secret" as "stream", 42);
  for (let i = 1; i <= 1024; i++) t.add("workerQueue", i);
  const r = t.snapshot();
  expect(r.streamRtf).toBe(0.2);
  expect(r.stats.workerQueue).toMatchObject({ n: 1024, max: 1024, p50: 768.5, p95: 999 });
  expect(JSON.stringify(r)).not.toContain("secret");
  t.clear();
  expect(t.snapshot().stats).toEqual({});
});

it.each([false, true])(
  "uses only explicit worker options and ignores late numeric replies (%s)",
  async (enabled) => {
    const meter = new Timings();
    meter.enabled = enabled;
    const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn() };
    const pack = new TinyPack("ko-KR", worker as unknown as Worker, meter);
    const speech = new TinySpeech(
      pack,
      false,
      undefined,
      enabled ? { lowCpu: true, adaptivePause: true } : {},
    );
    await speech.connect();
    const quiet = () => speech.sendAudio(new ArrayBuffer(1600));
    for (let i = 0; i < 25; i++) quiet();
    for (let i = 0; i < 24; i++) speech.sendAudio(new Int16Array(800).fill(1800).buffer);
    for (let i = 0; i < 8; i++) quiet();
    const first = worker.postMessage.mock.calls[0][0];
    expect(first.lowCpu).toBe(enabled);
    expect(first.at !== undefined).toBe(enabled);
    expect(worker.postMessage.mock.calls.at(-1)?.[0].action).toBe(enabled ? "finish" : "frame");
    const data = {
      id: first.id,
      ack: "frame",
      stats: { wait: 42, stream: 10, n: 800, transcript: "private" },
    };
    worker.onmessage({ data });
    expect(meter.snapshot().stats.workerQueue?.n ?? 0).toBe(Number(enabled));
    expect(JSON.stringify(meter.snapshot())).not.toContain("private");
    await speech.disconnect();
    const previous = meter.snapshot();
    worker.onmessage({ data });
    expect(meter.snapshot()).toEqual(previous);
  },
);

const text = "마을에서 기다리고 있습니다.";
function setup(repeat = true) {
  vi.useFakeTimers();
  const meter = new Timings();
  meter.enabled = true;
  const send = vi.fn(async () => {});
  const booth = new Booth();
  const forward = vi.fn(async () => "I am waiting in the village.");
  const lane: Channel = { localPreview: true, forward, reverse: async () => text, dispose() {} };
  const channels = new Map([["en-US", lane]]);
  let last: Publication;
  const p = new Publisher(
    { room: "", host: "" },
    channels,
    0,
    (s) => {
      last = s;
    },
    "ko-KR",
    send,
    true,
    true,
    [],
    booth,
    "general",
    false,
    meter,
    repeat,
  );
  async function draft(value = text) {
    p.addSpeech(value);
    await vi.advanceTimersByTimeAsync(10);
    const line = last.draft!;
    expect(line).toBeDefined();
    p.rendered(line);
    return line;
  }
  return { p, forward, send, booth, channels, lane, meter, draft };
}
it("rechecks a repeated local final and requires a fresh approval ticket", async () => {
  const { p, draft, forward, send, meter } = setup();
  const one = await draft();
  p.decide(one, one.translations);
  await vi.advanceTimersByTimeAsync(1);
  const two = await draft();
  expect(forward).toHaveBeenCalledOnce();
  expect(meter.snapshot().stats.repeatReused.n).toBe(1);
  expect(meter.snapshot().stats.safety.n).toBe(2);
  expect(two.ticket).not.toBe(one.ticket);
  p.decide(one, one.translations);
  expect(send).toHaveBeenCalledOnce();
  p.decide(two, two.translations);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(meter.snapshot())).not.toContain(text);
  p.close();
});
it.each(["disabled", "edit", "skip", "risk", "source", "lane", "terms", "correct"])(
  "cannot reuse a stale or ineligible draft (%s)",
  async (kind) => {
    const { p, draft, forward, send, channels, lane, booth } = setup(kind !== "disabled");
    const value = kind === "risk" ? "마을에서 기다리지 않습니다." : text;
    const one = await draft(value);
    p.decide(
      one,
      kind === "skip" ? undefined : kind === "edit" ? { "en-US": "I am waiting." } : one.translations,
    );
    await vi.advanceTimersByTimeAsync(1);
    if (kind === "lane") channels.set("en-US", { ...lane });
    if (kind === "terms") booth.entries.push({ original: "마을", translations: { "en-US": "village" } });
    if (kind === "correct") {
      p.correct(one.seq, "I am waiting.", "en-US");
      await vi.advanceTimersByTimeAsync(1);
    }
    const before = send.mock.calls.length;
    await draft(kind === "source" ? value + "!" : value);
    expect(forward).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(before);
    p.close();
  },
);
