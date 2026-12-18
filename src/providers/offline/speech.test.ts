import { describe, expect, it, vi } from "vitest";
import { LocalSpeechProvider } from "./speech";
import { localRuntime } from "./runtime";

vi.mock("./runtime", async (original) => ({
  turboLanguage: (await original<typeof import("./runtime")>()).turboLanguage,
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
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "mn-MN" });
    const stable = vi.fn();
    provider.onStable(stable);
    await provider.connect();
    for (let i = 0; i < 25; i++) provider.sendAudio(frame(3200));
    for (let i = 0; i < 28; i++) provider.sendAudio(frame(0));
    await vi.waitFor(() => expect(stable).toHaveBeenCalledOnce());
    expect(localRuntime.run).toHaveBeenCalledWith("speechTurbo", expect.any(Float32Array), expect.any(AbortSignal), { language: "mn" });
    await provider.disconnect();
  });

  it("refuses a language outside Turbo's eight instead of guessing", async () => {
    const provider = new LocalSpeechProvider({ model: "speechTurbo", language: "th-TH" });
    await expect(provider.connect()).rejects.toThrow(/몽골어/);
  });
});
