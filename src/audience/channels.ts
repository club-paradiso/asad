import { fastOpus } from "./fast-opus";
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
    return { localPreview: true, forward: from.translate, reverse: to.translate, dispose, reviewedOpus: source === "ko-KR" ? fastOpus : undefined };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    signal.removeEventListener("abort", dispose);
  }
}

// Only a host on the computer running the explicitly enabled local engine
// can opt in. Never send an unapproved draft to a remote deployment.
export async function desktop(source: string, target: string, signal: AbortSignal): Promise<Channel> {
  if (!["localhost", "127.0.0.1"].includes(location.hostname)) throw new Error("Loopback required");
  const direction = (from: string, to: string) => async (text: string, signal: AbortSignal) => {
    const r = await fetch("/api/audience/engine", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: from, target: to, text }),
      signal,
    });
    if (!r.ok) throw new Error("Engine offline");
    return (await r.json()).result as string;
  };
  const forward = direction(source, target),
    reverse = direction(target, source);
  const sample = source === "ko-KR" ? "안녕하세요." : "Good morning.";
  const translated = await forward(sample, signal);
  await reverse(translated, signal);
  return { desktop: true, forward, reverse, dispose() {} };
}
