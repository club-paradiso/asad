// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { prepareServerTranslation, serverTranslation } from "./server-mt";
import enKo from "./en-ko.json";

vi.mock("@huggingface/transformers", () => ({}));
afterEach(() => { vi.unstubAllGlobals(); });

it("blocks arbitrary models, deduplicates cold starts and rejects tampered weights without sending text", async () => {
  const upstream = vi.fn(async () => new Response("bad weights"));
  vi.stubGlobal("fetch", upstream);
  expect(() => prepareServerTranslation("zh-CN", "ko-KR")).toThrow("Unsupported pair");
  const signal = AbortSignal.abort();
  await expect(serverTranslation("en-US", "ko-KR", "private", signal)).rejects.toThrow();
  expect(upstream).not.toHaveBeenCalled();
  const first = prepareServerTranslation("en-US", "ko-KR");
  expect(prepareServerTranslation("en-US", "ko-KR")).toBe(first);
  await expect(first).rejects.toThrow("Invalid model asset");
  expect(upstream).toHaveBeenCalledTimes(enKo.files.length);
  for (const file of enKo.files) {
    expect(upstream).toHaveBeenCalledWith(
      `https://huggingface.co/${enKo.repo}/resolve/${enKo.revision}/${file.path}`,
      expect.objectContaining({ credentials: "omit", cache: "no-store" }),
    );
  }
  expect(() => prepareServerTranslation("en-US", "ko-KR")).toThrow("cooling down");
});
