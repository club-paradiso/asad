// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { collect, wordsText } from "../../../public/tinyasr/engine.mjs";
import { TinyPack, TinySpeech, acceptable } from "./provider";
import { packFor, verified } from "./assets";
import { Publisher, type Channel, type Publication } from "../publisher";
import { Booth } from "../memory";

afterEach(() => vi.useRealTimers());

function fixture() {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn() };
  const pack = new TinyPack("ko-KR", worker as unknown as Worker);
  const speech = new TinySpeech(pack);
  const final = vi.fn(),
    partial = vi.fn(),
    failed = vi.fn();
  speech.onStable(final);
  speech.onPartial(partial);
  speech.onError(failed);
  return { speech, pack, worker, final, partial, failed };
}
it("does not publish partial or replaced text as a commit", () => {
  const state = { words: [], partial: "" };
  collect(state, [{ type: "partial", open: [{ text: "가" }], tail: [{ text: "요", join: true }] }]);
  expect(state.partial).toBe("가요");
  expect(wordsText(state.words)).toBe("");
  collect(state, [
    { type: "commit", words: [{ text: "가요" }] },
    { type: "replace", words: [{ text: "안" }, { text: "가요." }] },
  ]);
  expect(wordsText(state.words)).toBe("안 가요.");
});
it("streams 50ms frames, seals after the pause and ignores a late worker across restarts", async () => {
  const { speech, worker, final, partial } = fixture();
  await speech.connect();
  for (let i = 0; i < 9; i++) speech.sendAudio(new Int16Array(800).fill(3000).buffer);
  for (let i = 0; i < 9; i++) speech.sendAudio(new ArrayBuffer(1600));
  expect(worker.postMessage.mock.calls.some(([m]) => m.action === "finish")).toBe(false);
  speech.sendAudio(new ArrayBuffer(1600));
  expect(worker.postMessage.mock.calls.at(-1)?.[0].action).toBe("finish");
  const id = worker.postMessage.mock.calls[0][0].id;
  worker.onmessage({ data: { id, partial: "다섯 명" } });
  expect(partial).toHaveBeenCalledOnce();
  expect(final).not.toHaveBeenCalled();
  worker.onmessage({ data: { id, final: "다섯 명입니다." } });
  await speech.disconnect();
  await speech.connect();
  worker.onmessage({ data: { id, final: "오래된 문장" } });
  expect(final).toHaveBeenCalledExactlyOnceWith("다섯 명입니다.");
  await speech.disconnect();
});
it("bounds stalled audio and closes without switching to a remote service", async () => {
  const { speech, worker, failed } = fixture();
  await speech.connect();
  for (let i = 0; i < 600; i++) speech.sendAudio(new Int16Array(800).fill(3000).buffer);
  expect(failed).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
  await speech.disconnect();
  await expect(speech.connect()).rejects.toThrow();
});
it("holds silence, corrupted assets, wrong scripts and unsupported language packs", async () => {
  for (const bad of ["!!!", "오늘\uFFFD", "가".repeat(20), "こんにちはおはようございます", "<tag>"])
    expect(acceptable(bad, "ko-KR")).toBe(false);
  expect(packFor("zh-TW")).toBeUndefined();
  expect(packFor("constructor")).toBeUndefined();
  expect(await verified("ko.tzf.gz", new ArrayBuffer(8))).toBe(false);
  expect(await verified("tinyasr.wasm", new ArrayBuffer(885977))).toBe(false);
});
it("keeps echo input private until the entire segment is available", async () => {
  const { pack, worker } = fixture();
  const mic = new TinySpeech(pack, true);
  await mic.connect();
  for (let i = 0; i < 8; i++) mic.sendAudio(new Int16Array(800).fill(1200).buffer);
  expect(worker.postMessage).not.toHaveBeenCalled();
  for (let i = 0; i < 10; i++) mic.sendAudio(new ArrayBuffer(1600));
  expect(worker.postMessage.mock.calls[0][0].buffered.length).toBeGreaterThan(6400);
  await mic.disconnect();
});

const text = "마을에서 기다리고 있습니다.";
function room(localPreview = true, review = true, manual = false) {
  vi.useFakeTimers();
  const forward = vi.fn(async (value: string) =>
    value === text ? "I am waiting in the village." : "I have already left.",
  );
  const send = vi.fn(async () => {});
  let last: Publication;
  const channel: Channel = {
    forward,
    reverse: async () => text,
    dispose() {},
    localPreview: localPreview ? true : undefined,
  };
  const booth = new Booth();
  if (manual) booth.human.add("en-US");
  const p = new Publisher(
    { room: "", host: "" },
    new Map([["en-US", channel]]),
    0,
    (v) => {
      last = v;
    },
    "ko-KR",
    send,
    review,
    true,
    [],
    booth,
  );
  return { p, forward, send, status: () => last };
}
it("uses an exact speculative result only after the final and still waits for approval", async () => {
  const { p, forward, send, status } = room();
  p.preview(text);
  await vi.advanceTimersByTimeAsync(310);
  expect(forward).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(status()).toBeUndefined();
  p.addSpeech(text);
  await vi.advanceTimersByTimeAsync(1);
  expect(forward).toHaveBeenCalledOnce();
  expect(status().draft?.original).toBe(text);
  expect(send).not.toHaveBeenCalled();
  p.close();
});
it("discards changed text, does not reuse the wrong prediction and stops on close", async () => {
  const { p, forward, send, status } = room();
  p.preview(text);
  await vi.advanceTimersByTimeAsync(310);
  p.addSpeech("이미 떠났습니다.");
  await vi.advanceTimersByTimeAsync(1);
  expect(forward).toHaveBeenCalledTimes(2);
  expect(status().draft?.translations["en-US"]).toBe("I have already left.");
  expect(send).not.toHaveBeenCalled();
  p.close();
});
it.each([
  [false, true, false],
  [true, false, false],
  [true, true, true],
])("never speculates on network, automatic or assigned lanes", async (local, review, manual) => {
  const { p, forward } = room(local, review, manual);
  p.preview(text);
  await vi.advanceTimersByTimeAsync(500);
  expect(forward).not.toHaveBeenCalled();
  p.close();
});
it("aborts previews on microphone stop and never reuses them for typed text", async () => {
  const { p, forward } = room();
  p.preview(text);
  await vi.advanceTimersByTimeAsync(310);
  p.cancelPreview();
  p.add(text);
  await vi.advanceTimersByTimeAsync(10);
  expect(forward).toHaveBeenCalledTimes(2);
  p.close();
});
it("clears stale interim text after a rejected segment or a reset", async () => {
  const { speech, worker, partial, final } = fixture();
  await speech.connect();
  speech.sendAudio(new Int16Array(800).fill(2500).buffer);
  const id = worker.postMessage.mock.calls[0][0].id;
  worker.onmessage({ data: { id, partial: "비공개 내용" } });
  worker.onmessage({ data: { id, final: "!" } });
  expect(partial).toHaveBeenLastCalledWith("");
  worker.onmessage({ data: { id, partial: "재시도" } });
  worker.onmessage({ data: { id, ack: "reset" } });
  expect(partial).toHaveBeenLastCalledWith("");
  expect(final).not.toHaveBeenCalled();
  expect(acceptable("안녕하세요반갑습니다", "ja-JP")).toBe(false);
  expect(acceptable("今日はいい天気ですね。", "ja-JP")).toBe(true);
  await speech.disconnect();
});
it("previews neither negations nor amounts and keeps risky changes for review", async () => {
  const { p, forward, send, status } = room();
  for (const phrase of ["내일은 문을 열지 않습니다.", "어린이 한 명당 2000원입니다."]) {
    p.preview(phrase);
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(forward).not.toHaveBeenCalled();
  p.addSpeech("어린이 한 명당 2000원입니다.");
  await vi.advanceTimersByTimeAsync(10);
  expect(status().draft).toBeDefined();
  expect(status().comparisons?.length).toBeGreaterThan(0);
  expect(send).not.toHaveBeenCalled();
  p.close();
});
