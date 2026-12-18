import { afterEach, describe, expect, it, vi } from "vitest";
import { ListenSession } from "./listen-session";

function delayedDevice() {
  let ready!: (value: string) => void;
  const availability = new Promise<string>((resolve) => { ready = resolve; });
  const local = { translate: vi.fn().mockResolvedValue("곧 도착합니다."), destroy: vi.fn() };
  const factory = { availability: () => availability, create: vi.fn().mockResolvedValue(local) };
  vi.stubGlobal("Translator", factory);
  const network = vi.fn().mockResolvedValue(Response.json({ translation: "곧 도착합니다." }));
  vi.stubGlobal("fetch", network);
  const ui = { inputDetected: vi.fn(), result: vi.fn(), warning: vi.fn(), partial: vi.fn(), status: vi.fn(), failed: vi.fn() };
  const session = new ListenSession("en-US", "ko-KR", ui);
  return { ready, network, local, session, ui, factory };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("device-first listening", () => {
  it("holds the first utterance for the installed translator", async () => {
    const { session, network, local, ready, ui } = delayedDevice();
    session.submit("We will arrive soon.");
    await Promise.resolve();
    expect(network).not.toHaveBeenCalled();
    ready("available");
    await vi.waitFor(() => expect(ui.result).toHaveBeenCalledWith(expect.objectContaining({ via: "기기 내 번역" })));
    expect(network).not.toHaveBeenCalled();
    session.stop();
    await Promise.resolve();
    expect(local.destroy).toHaveBeenCalledOnce();
  });

  it("bounds a hung availability probe and only then uses the disclosed fallback", async () => {
    vi.useFakeTimers();
    const { session, network, ui } = delayedDevice();
    session.submit("We will arrive soon.");
    await vi.advanceTimersByTimeAsync(1999);
    expect(network).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(network).toHaveBeenCalledOnce();
    expect(ui.result).toHaveBeenCalledOnce();
    session.stop();
  });

  it("never sends an expired turn when a confirmed pack takes too long to open", async () => {
    vi.useFakeTimers();
    const { session, network, ready, ui, factory, local } = delayedDevice();
    factory.create.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(local), 12002)));
    session.submit("We will arrive soon.");
    ready("available");
    await vi.advanceTimersByTimeAsync(12001);
    expect(ui.warning).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(network).not.toHaveBeenCalled();
    expect(ui.result).not.toHaveBeenCalled();
    session.stop();
  });

  it("stops while checking language support", async () => {
    const { session, network, ready, factory, ui } = delayedDevice();
    session.submit("We will arrive soon.");
    session.stop();
    ready("available");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(network).not.toHaveBeenCalled();
    expect(factory.create).not.toHaveBeenCalled();
    expect(ui.result).not.toHaveBeenCalled();
  });

  it("only contacts the provider after confirming there is no installed pack", async () => {
    const { session, network, ready, factory, ui } = delayedDevice();
    session.submit("We will arrive soon.");
    expect(network).not.toHaveBeenCalled();
    ready("downloadable");
    await vi.waitFor(() => expect(ui.result).toHaveBeenCalledWith(expect.objectContaining({ via: "OpenRouter" })));
    expect(network).toHaveBeenCalledOnce();
    expect(factory.create).not.toHaveBeenCalled();
    session.stop();
  });
});

describe("downloaded listening pack", () => {
  it("never uploads a sentence on success, unsafe output or model failure", async () => {
    const { ui, network } = delayedDevice();
    const translate = vi.fn()
      .mockResolvedValueOnce("5분 뒤에 도착합니다.")
      .mockResolvedValueOnce("도착합니다.")
      .mockRejectedValueOnce(new Error("out of memory"));
    const session = new ListenSession("en-US", "ko-KR", ui, translate);
    session.submit("We will arrive in 5 minutes.");
    await vi.waitFor(() => expect(ui.result).toHaveBeenCalledWith(expect.objectContaining({ via: "기기 번역팩" })));
    session.submit("We will arrive in 20 minutes.");
    await vi.waitFor(() => expect(ui.warning).toHaveBeenCalledTimes(1));
    session.submit("Where is my ticket?");
    await vi.waitFor(() => expect(ui.warning).toHaveBeenCalledTimes(2));
    expect(ui.result).toHaveBeenCalledTimes(1);
    expect(network).not.toHaveBeenCalled();
    session.stop();
  });

  it("cancels a pending model reply on stop", async () => {
    const { ui, network } = delayedDevice();
    const translate = vi.fn().mockResolvedValue("곧 도착합니다.");
    const session = new ListenSession("en-US", "ko-KR", ui, translate);
    session.submit("We will arrive soon.");
    session.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(translate.mock.calls[0][1].aborted).toBe(true);
    expect(ui.result).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });
});

it("identifies a pack-free ASAD server result when browser translation is unavailable", async () => {
  const { session, network, ready, ui } = delayedDevice();
  network.mockResolvedValueOnce(Response.json({ via: "ASAD", translation: "곧 도착합니다." }));
  session.submit("We will arrive soon.");
  ready("unavailable");
  await vi.waitFor(() => expect(ui.result).toHaveBeenCalledWith(expect.objectContaining({ via: "ASAD 서버 번역" })));
  expect(network).toHaveBeenCalledOnce();
  session.stop();
});

it("keeps the first direct server turn alive during cold start and bounds the next one normally", async () => {
  vi.useFakeTimers();
  const { session, network, ready, ui } = delayedDevice();
  network.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(
    Response.json({ via: "ASAD", translation: "곧 도착합니다." }),
  ), 15000)));
  ready("unavailable");
  session.submit("We will arrive soon.");
  await vi.advanceTimersByTimeAsync(15001);
  expect(ui.status).toHaveBeenCalledWith("첫 번역 준비 중…");
  expect(ui.result).toHaveBeenCalledOnce();
  session.submit("I'm on the train.");
  await vi.advanceTimersByTimeAsync(16000);
  expect(ui.result).toHaveBeenCalledOnce();
  expect(ui.warning).toHaveBeenCalledOnce();
  session.stop();
});

it.each(["finalized", "retracted"])("discards %s microphone checks and accepts the first real sentence", async (outcome) => {
  let retract!: () => void;
  let emit!: (text: string, isFinal: boolean) => void;
  vi.stubGlobal("SpeechRecognition", class {
    onstart!: () => void;
    onresult!: (event: unknown) => void;
    start() {
      this.onstart();
      retract = () => this.onresult({ resultIndex: 0, results: [] });
      emit = (transcript, isFinal) => this.onresult({
        resultIndex: 0,
        results: [{ isFinal, length: 1, 0: { transcript, confidence: 1 } }],
      });
    }
    stop() {}
  });
  const { session, ui, ready, network } = delayedDevice();
  ready("unavailable");
  session.start({ checkOutput: true });
  emit("Checking the sound", false);
  expect(ui.inputDetected).toHaveBeenCalledWith();
  emit("Checking the sound.", true);
  emit("Delayed check", false);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(ui.partial).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  if (outcome === "retracted") retract();
  session.confirmOutput();
  if (outcome === "finalized") emit("Delayed check result.", true);
  expect(ui.inputDetected).toHaveBeenCalledTimes(3);
  emit("We will arrive soon.", true);
  await vi.waitFor(() => expect(ui.result).toHaveBeenCalledOnce());
  session.stop();
  emit("The microphone is off.", true);
  expect(network).toHaveBeenCalledOnce();
  expect(ui.result.mock.calls[0][0].original).toBe("We will arrive soon.");
});

it("keeps an offline session local even when the connection returns", async () => {
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("navigator", { onLine: true });
  const ui = { result: vi.fn(), warning: vi.fn(), partial: vi.fn(), status: vi.fn(), failed: vi.fn() };
  const session = new ListenSession("en-US", "ko-KR", ui, undefined, true);
  session.submit("I don't have an appointment.");
  await vi.waitFor(() => expect(ui.result).toHaveBeenCalledOnce());
  session.submit("My appointment is at 8.");
  await vi.waitFor(() => expect(ui.warning).toHaveBeenCalledOnce());
  expect(network).not.toHaveBeenCalled();
  session.stop();
});
