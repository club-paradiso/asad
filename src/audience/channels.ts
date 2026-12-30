import { translatorPair } from "@/lib/languages";
import { beginBrowserTranslatorPreparation } from "@/providers/llm/browser-translator";
import { TranslationPack } from "@/features/earbud/useTranslationPack";
import models from "@/providers/offline/models.json";
import english from "@/features/earbud/en-ko.json";
import type { Channel } from "./publisher";

// Start BOTH directions in the user gesture. Never offer a language as
// ready when the presenter could only send, but not understand questions.
export async function prepareChannel(source: string, target: string, signal: AbortSignal): Promise<Channel> {
  const forward = translatorPair(source, target);
  const reverse = translatorPair(target, source);
  if (!forward || !reverse) throw new Error("Unsupported");
  const [a, b] = await Promise.all(
    [forward, reverse].map((pair) => beginBrowserTranslatorPreparation({ ...pair, signal }).session),
  );
  const dispose = () => {
    a?.destroy();
    b?.destroy();
  };
  if (!a || !b || signal.aborted) {
    dispose();
    throw new Error("Unavailable");
  }
  return {
    forward: (text, signal) => a.translate(text, { signal }),
    reverse: (text, signal) => b.translate(text, { signal }),
    dispose,
  };
}

export async function opus(
  source: string,
  signal: AbortSignal,
  progress: (value: string) => void,
): Promise<Channel> {
  const a = new TranslationPack(models.translation);
  const b = new TranslationPack(english);
  const dispose = () => {
    a.cancel();
    b.cancel();
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    for (const pack of [a, b]) {
      const unsubscribe = pack.subscribe(() => {
        const state = pack.snapshot();
        progress((pack === a ? "한영 " : "영한 ") + (typeof state === "number" ? state + "%" : "확인 중"));
      });
      try {
        await pack.restore();
        signal.throwIfAborted();
        if (pack.snapshot() === "available") await pack.prepare(true);
        if (pack.snapshot() !== "ready") throw new Error("Model unavailable");
      } finally {
        unsubscribe();
      }
    }
    const [from, to] = source === "ko-KR" ? [a, b] : [b, a];
    return { forward: from.translate, reverse: to.translate, dispose };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    signal.removeEventListener("abort", dispose);
  }
}
