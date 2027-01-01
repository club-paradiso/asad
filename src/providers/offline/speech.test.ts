import { describe, expect, it, vi } from "vitest";
import { LocalSpeechProvider } from "./speech";
import { localRuntime } from "./runtime";

vi.mock("./runtime", async (original) => ({
  ...(await original<typeof import("./runtime")>()),
  localRuntime: {
    snapshot: () => ({ speech: { status: "ready" }, speechTurbo: { status: "ready" } }),
    prepare: vi.fn(async () => {}),
    run: vi.fn(async () => ({ text: "회의는 취소하지 않았습니다.", reply: {} })),
    record: vi.fn(),
  },
}));

const frame = (value: number) => {
  const bytes = new ArrayBuffer(640);
  const view = new DataView(bytes);
  for (let i = 0; i < 320; i++) view.setInt16(i * 2, value, true);
  return bytes;
};

describe("chunked local speech", () => {
  it("ignores silence and seals voiced input after a pause", async () => {
    const provider = new LocalSpeechProvider();
    const stable = vi.fn();
    provider.onStable(stable);
    await provider.connect();
    const silence = frame(0);
    const voice = frame(3200);
    for (let i = 0; i < 100; i++) provider.sendAudio(silence);
    expect(localRuntime.run).not.toHaveBeenCalled();
    for (let i = 0; i < 25; i++) provider.sendAudio(voice);
    for (let i = 0; i < 28; i++) provider.sendAudio(silence);
    await vi.waitFor(() => expect(stable).toHaveBeenCalledExactlyOnceWith("회의는 취소하지 않았습니다."));
    for (let i = 0; i < 100; i++) provider.sendAudio(silence);
    expect(localRuntime.run).toHaveBeenCalledTimes(1);
    await provider.disconnect();
  });

  it("sends Turbo the speaker's language, never an auto-detect", async () => {
    vi.mocked(localRuntime.run).mockClear();
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "ru-RU" });
    const stable = vi.fn();
    provider.onStable(stable);
    await provider.connect();
    for (let i = 0; i < 25; i++) provider.sendAudio(frame(3200));
    for (let i = 0; i < 28; i++) provider.sendAudio(frame(0));
    await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
    expect(localRuntime.run).toHaveBeenCalledWith(
      "speechTurbo",
      expect.any(Float32Array),
      expect.any(AbortSignal),
      { language: "ru" },
    );
    await provider.disconnect();
  });

  it("refuses unqualified Mongolian Turbo before loading or recording", async () => {
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "mn-MN" });
    await expect(provider.connect()).rejects.toThrow(/정확도 검증/);
  });

  it("does not reuse Mandarin results for Traditional Chinese", async () => {
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "zh-TW" });
    await expect(provider.connect()).rejects.toThrow(/정확도 검증/);
  });

  it("refuses a language outside Turbo's eight instead of guessing", async () => {
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "th-TH" });
    await expect(provider.connect()).rejects.toThrow(/지원하지 않아요/);
  });
});

describe("audience local capture", () => {
  const push = (p: LocalSpeechProvider, value: number, n: number) => {
    const f = frame(value);
    for (let i = 0; i < n; i++) p.sendAudio(f);
  };
  const say = (p: LocalSpeechProvider) => {
    push(p, 300, 25);
    push(p, 0, 25);
  };
  it("previews only on demand and never promotes an interim result", async () => {
    const provider = new LocalSpeechProvider({ audience: { profile: "preview", onPressure: vi.fn() } });
    const partial = vi.fn(),
      stable = vi.fn();
    provider.onPartial(partial);
    provider.onStable(stable);
    await provider.connect();
    push(provider, 3200, 104);
    await vi.waitFor(() => expect(partial).toHaveBeenCalledOnce());
    expect(stable).not.toHaveBeenCalled();
    push(provider, 0, 25);
    await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
    await provider.disconnect();
  });
  it("retains quiet speech in order under pressure, reports bounded loss and recovers", async () => {
    const onPressure = vi.fn(),
      stable = vi.fn();
    const p = new LocalSpeechProvider({ audience: { profile: "economy", onPressure } });
    await p.connect();
    p.onStable(stable);
    vi.mocked(localRuntime.run).mockRejectedValueOnce(new Error("transient"));
    for (let i = 0; i < 16; i++) say(p);
    expect(onPressure).toHaveBeenLastCalledWith(12, 3);
    await vi.waitFor(() => expect(stable).toHaveBeenCalledTimes(13));
    expect(onPressure).toHaveBeenLastCalledWith(0, 3);
    say(p);
    await vi.waitFor(() => expect(stable).toHaveBeenCalledTimes(14));
    await p.disconnect();
  });
  it("clears queued audio and late results on disconnect", async () => {
    const p = new LocalSpeechProvider({ audience: { profile: "economy", onPressure: vi.fn() } });
    const stable = vi.fn();
    p.onStable(stable);
    await p.connect();
    say(p);
    say(p);
    await p.disconnect();
    await p.connect();
    await Promise.resolve();
    expect(stable).not.toHaveBeenCalled();
    await p.disconnect();
  });
});
it("keeps a weak onset, normalizes quiet capture and suppresses noise and degenerate output", async () => {
  const onPressure = vi.fn(),
    stable = vi.fn();
  const p = new LocalSpeechProvider({ audience: { profile: "economy", onPressure } });
  await p.connect();
  p.onStable(stable);
  const feed = (v: number, count: number) => {
    const x = frame(v);
    for (let i = 0; i < count; i++) p.sendAudio(x);
  };
  const run = vi.mocked(localRuntime.run);
  run.mockClear();
  feed(5, 80);
  expect(run).not.toHaveBeenCalled();
  feed(70, 36);
  feed(0, 30);
  await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
  const input = run.mock.calls[0][1] as Float32Array;
  expect(input[0]).toBeGreaterThan(0);
  expect(input[4000]).toBeGreaterThan(0.02);
  run.mockResolvedValueOnce({
    text: "가".repeat(20),
    reply: {} as Awaited<ReturnType<typeof localRuntime.run>>["reply"],
  });
  feed(90, 36);
  feed(0, 30);
  await vi.waitFor(() => expect(onPressure).toHaveBeenLastCalledWith(0, 1));
  expect(stable).toHaveBeenCalledOnce();
  await p.disconnect();
});

it("uses only the explicitly selected decoder and aborts it on disconnect", async () => {
  const stable = vi.fn(),
    onPressure = vi.fn();
  const browser = vi.mocked(localRuntime.run);
  browser.mockClear();
  let cancel: AbortSignal | undefined;
  const recognize = vi.fn(async (_: Float32Array, signal: AbortSignal) => {
    cancel = signal;
    return "공개 전 확인합니다.";
  });
  const p = new LocalSpeechProvider({ audience: { profile: "preview", onPressure, recognize } });
  p.onStable(stable);
  await p.connect();
  for (let i = 0; i < 125; i++) p.sendAudio(frame(1200));
  expect(recognize).not.toHaveBeenCalled();
  for (let i = 0; i < 30; i++) p.sendAudio(frame(0));
  await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
  expect(browser).not.toHaveBeenCalled();
  await p.disconnect();
  expect(cancel?.aborted).toBe(true);
});
it("stops on a failed CPU decoder without forwarding audio to any other engine", async () => {
  const fail = vi.fn();
  const browser = vi.mocked(localRuntime.run);
  browser.mockClear();
  const recognize = vi.fn(async () => {
    throw new Error("offline");
  });
  const p = new LocalSpeechProvider({ audience: { profile: "economy", onPressure: vi.fn(), recognize } });
  p.onError(fail);
  await p.connect();
  for (let i = 0; i < 32; i++) p.sendAudio(frame(1500));
  for (let i = 0; i < 30; i++) p.sendAudio(frame(0));
  await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce());
  expect(recognize).toHaveBeenCalledOnce();
  expect(browser).not.toHaveBeenCalled();
  await p.disconnect();
});

it("lets economy start a final while an equivalent preview would still occupy the worker", async () => {
  const run = vi.mocked(localRuntime.run);
  const speak = async (profile: "preview" | "economy") => {
    const p = new LocalSpeechProvider({ audience: { profile, onPressure: vi.fn() } });
    const stable = vi.fn();
    p.onStable(stable);
    await p.connect();
    run.mockClear();
    let release!: () => void;
    run.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ text: "개별 인식 결과입니다.", reply: { id: 2 } });
    }));
    for (let i = 0; i < 48; i++) p.sendAudio(new Int16Array(800).fill(3400).buffer);
    expect(run).toHaveBeenCalledTimes(profile === "preview" ? 1 : 0);
    for (let i = 0; i < 10; i++) p.sendAudio(new Int16Array(800).buffer);
    expect(run).toHaveBeenCalledOnce();
    expect((run.mock.calls[0][1] as Float32Array).length).toBe(profile === "preview" ? 32000 : 46400);
    expect(stable).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledTimes(profile === "preview" ? 2 : 1);
    await p.disconnect();
  };
  await speak("preview");
  await speak("economy");
});
