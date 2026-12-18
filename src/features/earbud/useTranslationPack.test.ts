import { afterEach, expect, it, vi } from "vitest";
import { InferenceWorker } from "@/providers/offline/runtime";
import models from "@/providers/offline/models.json";
import english from "./en-ko.json";
import { TranslationPack } from "./useTranslationPack";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("checks installed assets without starting a download and tests the language pair", async () => {
  const request = vi.spyOn(InferenceWorker.prototype, "request").mockResolvedValue({ id: 1, result: "오늘 날씨가 좋다." });
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("caches", {
    has: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    open: async () => ({ match: async () => new Response("ok") }),
  });
  const pack = new TranslationPack(english);
  await pack.restore();
  expect(pack.snapshot()).toBe("available");
  expect(request).not.toHaveBeenCalled();
  await pack.restore();
  expect(pack.snapshot()).toBe("ready");
  expect(request).toHaveBeenCalledExactlyOnceWith("translation", "run", "The weather is nice today.", undefined);
  pack.cancel();
});

it("ignores cancelled progress and fails closed when a wrong vocabulary returns unrelated text", async () => {
  const pack = new TranslationPack(models.translation);
  const request = vi.spyOn(InferenceWorker.prototype, "request").mockImplementation(async (_, action, _input, _signal, progress) => {
    if (action === "download") progress?.(0.5);
    return { id: 1, result: "Unrelated words" };
  });
  const pending = pack.prepare(true);
  expect(pack.snapshot()).toBe(50);
  pack.cancel();
  await pending;
  expect(request).toHaveBeenCalledOnce();
  expect(pack.snapshot()).toBe("available");
  await pack.prepare(true);
  expect(pack.snapshot()).toBe("failed");
});
