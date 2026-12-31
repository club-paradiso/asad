// @vitest-environment node
import { expect, it } from "vitest";
import { SessionContext } from "./context";
const line = (seq: number, original: string, en = "") => ({
  seq,
  revision: 1,
  original,
  translations: { en },
});
it("recalls a passage beyond the public window and invalidates corrections and closed sessions", () => {
  const c = new SessionContext();
  c.remember(line(1, "베드로전서 2장 9절을 읽겠습니다."));
  for (let i = 2; i <= 161; i++) c.remember(line(i, "일반적인 말입니다."));
  expect(c.cues("앞서 읽었던 말씀입니다.", 162)[0]).toMatchObject({ seq: 1 });
  c.remember(line(1, "고린도전서 1장 2절"));
  expect(c.cues("그 구절을 읽겠습니다.", 162)[0].excerpt).toContain("고린도");
  c.remember(line(1, "이것은 정정입니다."));
  expect(c.cues("그 구절을 읽겠습니다.", 162)).toEqual([]);
  c.remember(line(3, "오늘은 오후 3시 정문입니다."));
  expect(c.cues("오후 4시 동문입니다.", 4)[0].conflict).toBe(true);
  expect(c.cues("오후 4시 동문입니다.", 3)).toEqual([]);
  c.clear();
  expect(c.cues("오후 4시 동문입니다.", 4)).toEqual([]);
});
it("flags ambiguous people, tracks organizations, concepts, decisions and inconsistent repeated translations", () => {
  const c = new SessionContext();
  c.remember(line(1, "김지연 교수님입니다."));
  c.remember(line(2, "유상호 목사님입니다."));
  c.remember(line(3, "바다대학교입니다.", "Sea University."));
  c.remember(line(4, "우리의 안건은 학습 이론입니다."));
  expect(c.cues("그분이 오셨습니다.", 5).map((c) => c.conflict)).toEqual([true, true]);
  for (const q of ["해당 기관", "이 이론", "그 안건"]) expect(c.cues(q, 5).length).toBeGreaterThan(0);
  expect(c.cues("바다대학교입니다.", 6, { en: "Ocean University." })[0].conflict).toBe(true);
});
