// @vitest-environment node
import { it, expect, vi } from "vitest";
import { guidance } from "./modes";
import { Publisher, type Publication } from "./publisher";
it("surfaces only operator-supplied source lines with a matching citation first", () => {
  const g = guidance(
    "church",
    "베드로전서 2장 9절입니다.",
    ["베드로전서 1장 3절", "베드로전서 2장 9절"].map((original) => ({ original, translations: {} })),
  );
  expect(g.sources[0]).toEqual({ row: 2, text: "베드로전서 2장 9절" });
  expect(g.terms[0][1]).toBe("1 Peter");
  expect(guidance("church", "베드로전서 2장 9절").sources).toEqual([]);
  expect(guidance("general", "베드로전서 2장 9절").hold).toBe(false);
});
it("holds domain terms without changing the source", () => {
  for (const [mode, text] of [
    ["immigration", "여권 사본"],
    ["education", "독립변수"],
    ["conference", "정족수"],
    ["tourism", "탑승구"],
    ["medical", "안녕하세요"],
  ] as const)
    expect(guidance(mode, text).hold).toBe(true);
});
it("cannot disable medical review, including source only or corrected translations", async () => {
  const sent = vi.fn(async () => {});
  let status: Publication = { lines: [], pending: 0, issue: "" };
  const p = new Publisher(
    { host: "", room: "" },
    new Map(),
    0,
    (v) => {
      status = v;
    },
    "ko-KR",
    sent,
    false,
    false,
    [],
    undefined,
    "medical",
  );
  p.add("환영합니다");
  await vi.waitFor(() => expect(status.draft).toBeDefined());
  expect(sent).not.toHaveBeenCalled();
  p.decide(status.draft!, {});
  await vi.waitFor(() => expect(status.lines.length).toBe(1));
  p.correct(1, "Welcome", "en-US");
  await vi.waitFor(() => expect(status.draft?.revision).toBe(2));
  expect(sent).toHaveBeenCalledOnce();
  p.close();
});
