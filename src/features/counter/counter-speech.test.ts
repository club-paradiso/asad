import { describe, expect, it, vi } from "vitest";
import type { CreateSttOptions, SpeechProvider, SttCredentials, SttStatus } from "@/providers/stt";
import {
  CounterSpeechController,
  utteranceDelay,
  utteranceDelayFloor,
  type CounterSpeechDependencies,
  type CounterVoicePhase,
} from "./counter-speech";

class FakeProvider implements SpeechProvider {
  readonly needsAudio: boolean;
  readonly id;
  disconnected = false;
  sentFrames = 0;
  private partial: (text: string) => void = () => {};
  private stable: (text: string) => void = () => {};
  private status: (status: SttStatus, detail?: string) => void = () => {};
  private error: (error: Error) => void = () => {};

  constructor(options: CreateSttOptions, private readonly connectFailure?: Error) {
    this.id = options.provider;
    this.needsAudio = options.provider === "deepgram" || options.provider === "openai";
  }
  async connect() {
    if (this.connectFailure) throw this.connectFailure;
    this.status("listening");
  }
  sendAudio() { this.sentFrames += 1; }
  async disconnect() { this.disconnected = true; this.status("closed"); }
  onPartial(callback: (text: string) => void) { this.partial = callback; }
  onStable(callback: (text: string) => void) { this.stable = callback; }
  onStatus(callback: (status: SttStatus, detail?: string) => void) { this.status = callback; }
  onError(callback: (error: Error) => void) { this.error = callback; }
  emitPartial(text: string) { this.partial(text); }
  emitStable(text: string) { this.stable(text); }
}

function harness(options?: {
  cloud?: boolean;
  browser?: boolean;
  cloudFailure?: Error;
  browserFailure?: Error;
  microphoneFailure?: Error;
  hfText?: string;
  hf?: boolean;
  language?: string;
  local?: boolean;
  localText?: string;
  localFailure?: Error;
}) {
  const providers: FakeProvider[] = [];
  const phases: CounterVoicePhase[] = [];
  let microphoneStops = 0;
  let fallbackCount = 0;
  const createOptions: CreateSttOptions[] = [];
  const dependencies: CounterSpeechDependencies = {
    fetchCredentials: vi.fn(async () =>
      options?.cloud
        ? { provider: "deepgram" as const, token: "temporary-token" }
        : { provider: "demo" as const },
    ),
    createProvider: (providerOptions) => {
      createOptions.push(providerOptions);
      const provider = new FakeProvider(
        providerOptions,
        providerOptions.provider === "deepgram"
          ? options?.cloudFailure
          : providerOptions.provider === "webspeech"
            ? options?.browserFailure
            : undefined,
      );
      providers.push(provider);
      return provider;
    },
    createMicrophone: ({ onFrame }) => ({
      async start() {
        if (options?.microphoneFailure) throw options.microphoneFailure;
        const frame = new ArrayBuffer(4);
        new DataView(frame).setInt16(0, 1000, true);
        onFrame(frame);
      },
      async stop() { microphoneStops += 1; },
    }),
    browserSpeechSupported: () => options?.browser ?? true,
    cloudAudioSupported: () => true,
    hfFallbackSupported: () => options?.hf ?? !!options?.cloud,
    transcribeHf: vi.fn(async () => options?.hfText ?? ""),
    localWhisperReady: () => options?.local ?? false,
    transcribeLocal: vi.fn(async () => {
      if (options?.localFailure) throw options.localFailure;
      return options?.localText ?? "";
    }),
    connectTimeoutMs: 50,
    stableDelayMs: 0,
  };
  const controller = new CounterSpeechController(
    options?.language ?? "ko-KR",
    {
      onPhase: (phase) => phases.push(phase),
      onPartial: () => {},
      onFallback: () => { fallbackCount += 1; },
    },
    dependencies,
  );
  return {
    controller, providers, phases, createOptions, dependencies,
    get microphoneStops() { return microphoneStops; },
    get fallbackCount() { return fallbackCount; },
  };
}

const nextTask = async () => { await Promise.resolve(); await Promise.resolve(); };

describe("CounterSpeechController", () => {
  it("uses prepared on-device Whisper first and sends nothing to cloud or HF", async () => {
    const run = harness({ cloud: true, browser: true, hf: true, local: true, localText: "Я принёс паспорт", language: "ru-RU" });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.phases).toContain("listening"));
    run.controller.stop();
    await expect(resultPromise).resolves.toEqual({ text: "Я принёс паспорт", usedFallback: false });
    expect(run.dependencies.transcribeLocal).toHaveBeenCalledWith(expect.objectContaining({ language: "ru-RU" }));
    expect(run.dependencies.fetchCredentials).not.toHaveBeenCalled();
    expect(run.dependencies.transcribeHf).not.toHaveBeenCalled();
    expect(run.providers).toHaveLength(0);
  });

  it("blocks unqualified prepared Mongolian Turbo before microphone or external STT", async () => {
    const run = harness({ cloud: true, browser: true, hf: true, local: true, language: "mn-MN" });
    const microphone = vi.spyOn(run.dependencies, "createMicrophone");
    await expect(run.controller.listen()).resolves.toEqual({ text: "", failure: "unsupported-language", usedFallback: false });
    expect(microphone).not.toHaveBeenCalled();
    expect(run.dependencies.transcribeLocal).not.toHaveBeenCalled();
    expect(run.dependencies.fetchCredentials).not.toHaveBeenCalled();
    expect(run.dependencies.transcribeHf).not.toHaveBeenCalled();
    expect(run.providers).toHaveLength(0);
  });

  it("fails closed when on-device Whisper errors instead of quietly sending audio elsewhere", async () => {
    const run = harness({ cloud: true, browser: true, hf: true, local: true, localFailure: new Error("GPU lost") });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.phases).toContain("listening"));
    run.controller.stop();
    await expect(resultPromise).resolves.toEqual({ text: "", failure: "failed", usedFallback: false });
    expect(run.dependencies.transcribeHf).not.toHaveBeenCalled();
    expect(run.providers).toHaveLength(0);
    expect(run.fallbackCount).toBe(0);
  });

  it("keeps the usual chain when on-device Whisper is not prepared", async () => {
    const run = harness({ cloud: true, browser: true, local: false });
    const resultPromise = run.controller.listen();
    await nextTask();
    expect(run.providers[0]?.id).toBe("deepgram");
    run.providers[0].emitStable("네");
    await expect(resultPromise).resolves.toEqual({ text: "네", usedFallback: false });
    expect(run.dependencies.transcribeLocal).not.toHaveBeenCalled();
  });

  it("uses configured cloud speech for one utterance and disposes microphone audio", async () => {
    const run = harness({ cloud: true, browser: true });
    const resultPromise = run.controller.listen();
    await nextTask();
    expect(run.providers[0]?.id).toBe("deepgram");
    expect(run.createOptions[0]?.utterance).toBe(true);
    run.providers[0].emitStable("9월 7일까지예요");
    await expect(resultPromise).resolves.toEqual({ text: "9월 7일까지예요", usedFallback: false });
    expect(run.providers[0].disconnected).toBe(true);
    expect(run.providers[0].sentFrames).toBe(1);
    expect(run.microphoneStops).toBeGreaterThan(0);
  });

  it("falls back from unavailable cloud speech to browser speech", async () => {
    const run = harness({ cloud: true, browser: true, cloudFailure: new Error("offline") });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.providers.map((provider) => provider.id)).toEqual(["deepgram", "webspeech"]));
    run.providers[1].emitStable("여권을 보여 주세요");
    await expect(resultPromise).resolves.toEqual({ text: "여권을 보여 주세요", usedFallback: true });
    expect(run.fallbackCount).toBe(1);
  });

  it("keeps typing available when cloud and browser speech are unavailable", async () => {
    const run = harness({ cloud: false, browser: false });
    await expect(run.controller.listen()).resolves.toEqual({ text: "", failure: "unavailable", usedFallback: false });
    expect(run.providers).toHaveLength(0);
    expect(run.phases.at(-1)).toBe("unavailable");
  });

  it("uses the bounded batch fallback when browser speech is unavailable", async () => {
    const run = harness({ cloud: false, browser: false, hf: true, hfText: "여권을 보여 주세요" });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.phases).toContain("listening"));
    run.controller.stop();
    await expect(resultPromise).resolves.toEqual({
      text: "여권을 보여 주세요",
      usedFallback: false,
    });
  });

  it("uses HF only after configured cloud and browser speech both fail", async () => {
    const run = harness({
      cloud: true,
      browser: true,
      hf: true,
      cloudFailure: new Error("offline"),
      browserFailure: new Error("speech service unavailable"),
      hfText: "안녕하세요",
    });
    await expect(run.controller.listen()).resolves.toEqual({ text: "안녕하세요", usedFallback: true });
    expect(run.providers.map((provider) => provider.id)).toEqual(["deepgram", "webspeech"]);
    expect(run.fallbackCount).toBe(2);
  });

  it("routes a language marked unsupported by browser speech directly to HF", async () => {
    const run = harness({
      language: "uz-UZ",
      cloud: false,
      browser: true,
      hf: true,
      hfText: "Pasportim kerak",
    });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.phases).toContain("listening"));
    run.controller.stop();

    await expect(resultPromise).resolves.toMatchObject({ text: "Pasportim kerak" });
    expect(run.providers).toHaveLength(0);
  });

  it("does not repeat a denied microphone request through another provider", async () => {
    const run = harness({ cloud: true, browser: true, microphoneFailure: new DOMException("denied", "NotAllowedError") });
    await expect(run.controller.listen()).resolves.toEqual({ text: "", failure: "permission", usedFallback: false });
    expect(run.providers.map((provider) => provider.id)).toEqual(["deepgram"]);
  });

  it("keeps the latest partial transcript when stopped early", async () => {
    const run = harness({ cloud: false, browser: true });
    const resultPromise = run.controller.listen();
    await vi.waitFor(() => expect(run.phases).toContain("listening"));
    run.providers[0].emitPartial("I need help with my visa");
    run.controller.stop();
    await expect(resultPromise).resolves.toEqual({ text: "I need help with my visa", usedFallback: false });
    expect(run.phases).toContain("finishing");
  });

  it("cancels the previous silence timer when speech resumes", async () => {
    const run = harness({ cloud: false, browser: true });
    run.dependencies.stableDelayMs = 25;
    let settled = false;
    const resultPromise = run.controller.listen().finally(() => { settled = true; });
    await vi.waitFor(() => expect(run.providers).toHaveLength(1));

    run.providers[0].emitStable("first part");
    await new Promise((resolve) => setTimeout(resolve, 5));
    run.providers[0].emitPartial("continuing");
    await new Promise((resolve) => setTimeout(resolve, 35));
    expect(settled).toBe(false);

    run.providers[0].emitStable("final part");
    await expect(resultPromise).resolves.toMatchObject({ text: "first part final part" });
  });

  it("can stop while recogniser credentials are still loading", async () => {
    const run = harness({ cloud: true, browser: true });
    run.dependencies.fetchCredentials = vi.fn(
      (_language, _access, signal) => new Promise<SttCredentials | null>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      }),
    );

    const resultPromise = run.controller.listen();
    run.controller.stop();
    await expect(resultPromise).resolves.toMatchObject({ failure: "stopped" });
    expect(run.providers).toHaveLength(0);
  });

  it("reports no speech without disabling a later typed turn", async () => {
    const run = harness({ cloud: false, browser: true });
    const resultPromise = run.controller.listen();
    await nextTask();
    await run.providers[0].disconnect();
    await expect(resultPromise).resolves.toEqual({ text: "", failure: "no-speech", usedFallback: false });
  });

  it("prevents two recognisers racing after a rapid double tap", async () => {
    const run = harness({ cloud: false, browser: true });
    const first = run.controller.listen();
    await nextTask();
    await expect(run.controller.listen()).resolves.toEqual({ text: "", failure: "stopped", usedFallback: false });
    expect(run.providers).toHaveLength(1);
    run.controller.stop();
    await first;
  });

  it("aborts the active provider when its component unmounts", async () => {
    const run = harness({ cloud: false, browser: true });
    const resultPromise = run.controller.listen();
    await nextTask();
    run.controller.dispose();
    await expect(resultPromise).resolves.toMatchObject({ failure: "stopped" });
    expect(run.providers[0].disconnected).toBe(true);
  });

  it("passes the selected RTL language to speech", async () => {
    const run = harness({ cloud: false, browser: true });
    const controller = new CounterSpeechController("ar-SA", { onPhase: () => {}, onPartial: () => {} }, run.dependencies);
    const resultPromise = controller.listen();
    await nextTask();
    run.providers[0].emitStable("أحتاج إلى مساعدة");
    await resultPromise;
    expect(run.createOptions[0]?.language).toBe("ar-SA");
  });
});

describe("utterance endpointing", () => {
  it("keeps the full language-specific wait for a sentence that has not ended", () => {
    expect(utteranceDelay("ko-KR", 1700, "체류기간 연장 신청하려고")).toBe(1700);
    expect(utteranceDelay("zh-CN", 1700, "我想申请")).toBe(1900);
    expect(utteranceDelay("en-US", 1700, "I want to extend my")).toBe(1700);
  });

  it("shortens, but never removes, the wait once the recogniser has closed the sentence", () => {
    expect(utteranceDelay("ko-KR", 1700, "체류기간을 연장하고 싶습니다.")).toBe(1020);
    expect(utteranceDelay("en-US", 1700, "Do you have an appointment?")).toBe(1020);
    expect(utteranceDelay("zh-CN", 1700, "我想延长居留期限。")).toBe(1140);
    expect(utteranceDelay("ja-JP", 1700, "予約していますか？")).toBe(1020);
    expect(utteranceDelay("ar-SA", 1700, "هل لديك موعد؟")).toBe(1020);
    for (const language of ["ko-KR", "en-US", "zh-CN", "vi-VN", "th-TH"]) {
      const shortened = utteranceDelay(language, 1700, "Done.");
      expect(shortened).toBeGreaterThanOrEqual(900);
      expect(shortened).toBeLessThan(utteranceDelayFloor(language, 1700));
    }
  });

  it("ignores punctuation on a fragment too short to be a sentence", () => {
    expect(utteranceDelay("en-US", 1700, ".")).toBe(1700);
    expect(utteranceDelay("en-US", 1700, "")).toBe(1700);
  });

  it("still honours an explicit immediate finish", () => {
    expect(utteranceDelay("ko-KR", 0, "끝났습니다.")).toBe(0);
    expect(utteranceDelay("ko-KR", 25, "끝났습니다.")).toBe(25);
  });
});
