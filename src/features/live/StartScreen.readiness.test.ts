import qualification from "@/providers/offline/asr-qualification.json";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "@/app/api/config/route";
import { readinessRows } from "./StartScreen";

const configWithDisclosure = {
  stt: { configured: "webspeech", cloudAvailable: false },
  llm: {
    configured: "Google Gemini",
    modelAvailable: true,
    routingMode: "reliable",
    sustainsLiveSermon: true,
    freeTierDisclosure: [
      {
        label: "Google Gemini",
        note: "Free tier submissions may be used to improve products.",
      },
    ],
  },
  bible: { configured: "reference-only", textAvailable: false, translation: "" },
  counter: {
    provider: "OpenRouter",
    mayTrain: false,
    note: "",
    openWeightModel: true,
  },
} satisfies AppConfig;

describe("launcher booth preflight readiness", () => {
  it("keeps provider capacity estimates out of the translation status", () => {
    const rows = readinessRows({
      config: {
        ...configWithDisclosure,
        llm: {
          ...configWithDisclosure.llm, configured: "OpenRouter",
          sustainsLiveSermon: false, capacityNote: "예상 용량 제한",
        },
      },
      source: "webspeech",
    });
    const translation = rows.find(row => row.label === "AI");
    expect(translation).toMatchObject({ value: "온라인 번역", level: "limited" });
    expect(JSON.stringify(translation)).not.toMatch(/OpenRouter|용량 제한/);
  });

  it("marks an unverified raw Sermon input as limited without blocking it", () => {
    const [, input] = readinessRows({
      config: null,
      context: "worship",
      source: "deepgram",
      audioInputLabel: "USB Mixer",
      audioInputSupported: true,
      boothPreflightVerified: false,
    });

    expect(input).toMatchObject({
      label: "입력",
      value: "USB Mixer · 사전 점검 안 됨",
      level: "limited",
    });
    expect(input.detail).toMatch(/그대로 시작해도 됩니다/);
  });

  it("returns the same Sermon input to ready after a matching fresh preflight", () => {
    const [, input] = readinessRows({
      config: null,
      context: "worship",
      source: "deepgram",
      audioInputLabel: "USB Mixer",
      audioInputSupported: true,
      boothPreflightVerified: true,
    });

    expect(input).toMatchObject({
      label: "입력",
      value: "USB Mixer",
      level: "ready",
    });
  });

  it("does not require a booth preflight outside a worship context", () => {
    const [, input] = readinessRows({
      config: null,
      context: "generic",
      source: "deepgram",
      audioInputLabel: "USB Mixer",
      audioInputSupported: true,
      boothPreflightVerified: false,
    });

    expect(input.level).toBe("ready");
  });

  it("blocks a remembered input after that physical device disappears", () => {
    const [, input] = readinessRows({
      config: null,
      context: "worship",
      source: "deepgram",
      audioInputLabel: "선택한 입력을 찾을 수 없음",
      audioInputSupported: true,
      audioInputAvailable: false,
      boothPreflightVerified: true,
    });

    expect(input).toMatchObject({ level: "blocked" });
    expect(input.value).toMatch(/연결이 끊겼습니다/);
  });
});

describe("launcher privacy readiness", () => {
  it("requires disclosure before a training-capable free provider can start", () => {
    const privacy = readinessRows({
      config: configWithDisclosure,
      source: "webspeech",
      consent: "needed",
    })[4];

    expect(privacy).toMatchObject({
      label: "개인정보",
      value: "시작 전에 확인이 필요합니다",
      level: "limited",
    });
  });

  it("does not claim no-training after the interpreter accepts the disclosure", () => {
    const privacy = readinessRows({
      config: configWithDisclosure,
      source: "webspeech",
      consent: "granted",
    })[4];

    expect(privacy).toMatchObject({
      label: "개인정보",
      value: "외부 제공자 정책 확인됨",
      level: "limited",
    });
    expect(privacy.detail).toContain("Google Gemini");
    expect(privacy.detail).toContain("improve products");
  });

  it("keeps an already-acknowledged browser truthful on a later visit", () => {
    const privacy = readinessRows({
      config: configWithDisclosure,
      source: "webspeech",
      consent: "clear",
    })[4];

    expect(privacy.value).toBe("외부 제공자 정책 확인됨");
    expect(privacy.value).not.toMatch(/학습하지 않습니다/);
  });
});

describe("launcher input kind", () => {
  it("names the laptop microphone as not the console feed in a worship booth", () => {
    const [, input] = readinessRows({
      config: null,
      context: "worship",
      source: "deepgram",
      audioInputLabel: "MacBook Air 마이크",
      audioInputSupported: true,
      boothPreflightVerified: true,
    });
    expect(input).toMatchObject({ label: "입력", level: "limited" });
    expect(input.value).toMatch(/콘솔 피드가 아닙니다/);
  });

  it("leaves a USB input alone", () => {
    const [, input] = readinessRows({
      config: null,
      context: "worship",
      source: "deepgram",
      audioInputLabel: "USB Audio Device (0d8c:0014)",
      audioInputSupported: true,
      boothPreflightVerified: true,
    });
    expect(input.level).toBe("ready");
  });
});

describe("on-device Whisper turbo readiness", () => {
  const language = (input: Partial<Parameters<typeof readinessRows>[0]>) =>
    readinessRows({ config: configWithDisclosure, source: "offline", ...input })
      .find((row) => row.label === "언어");

  it("only offers qualified locales and keeps Korean tiny on Korean → English", () => {
    for (const tag of ["ko-KR", "en-US", "zh-CN", "zh-TW", "ru-RU", "vi-VN", "id-ID", "hi-IN"]) {
      const target = tag === "ko-KR" ? "en-US" : "ko-KR";
      expect(language({ localSpeechModel: "speechTurbo", sourceLanguage: tag, targetLanguage: target })?.level).toBe(qualification.qualified.includes(tag) ? "ready" : "blocked");
    }
    expect(language({ sourceLanguage: "mn-MN", targetLanguage: "ko-KR" })?.level).toBe("blocked");
    expect(language({ localSpeechModel: "speechTurbo", sourceLanguage: "mn-MN", targetLanguage: "ko-KR" })?.level).toBe("blocked");
  });

  it("blocks a language outside the eight and keeps offline mode on Korean → English", () => {
    expect(language({ localSpeechModel: "speechTurbo", sourceLanguage: "th-TH", targetLanguage: "ko-KR" })?.level).toBe("blocked");
    expect(language({ localSpeechModel: "speechTurbo", offlineMode: true, sourceLanguage: "mn-MN", targetLanguage: "ko-KR" })?.level).toBe("blocked");
  });
});
