// @vitest-environment node
import { vi, it, expect } from "vitest";
import { discrepancies, inspect, warnings } from "./verify";
import { Publisher, type Channel, type Publication } from "./publisher";
const mk = (a: string, b: string): Channel => ({
  forward: vi.fn(async () => a),
  reverse: vi.fn(async () => b),
  dispose: vi.fn(),
});
it("flags roles and units even with identical digit sets", () => {
  const cases = [
    ["어른 2명, 아동 3명", "Adults 3, children 2"],
    ["신청인 5부, 보호자 2부", "Applicants 2 copies, guardians 5 copies"],
    ["기한은 3개월입니다.", "The period is 3 days."],
  ];
  for (const [ko, en] of cases)
    expect(discrepancies(ko, en, "ko-KR", "en-US")).toContain("대상별 수량·단위 대조");
  expect(discrepancies("학생 3명은 제외합니다", "3 students can enter", "ko-KR", "en-US")).toContain(
    "예외 대조",
  );
  for (const s of ["미성년자인 경우에만 가능합니다", "동행하지 않아도 됩니다", "이민수 교수님이 옵니다"])
    expect(warnings(s).length).toBeGreaterThan(0);
});
it("does not let a second engine, back translation or private report bypass approval", async () => {
  const channel = mk("Adults 3, children 2", "어른 3명, 어린이 2명");
  channel.reserve = mk("Two adults and three children.", "");
  const transmit = vi.fn(async (line: unknown) => {
    void line;
  });
  let status: Publication = { lines: [], pending: 0, issue: "" };
  const p = new Publisher(
    { host: "", room: "" },
    new Map([["en-US", channel]]),
    0,
    (v) => {
      status = v;
    },
    "ko-KR",
    transmit,
    false,
    true,
  );
  p.add("어른 2명, 어린이 3명");
  await vi.waitFor(() => expect(status.draft).toBeDefined());
  expect(transmit).not.toHaveBeenCalled();
  expect(status.comparisons?.[0].alternative).toMatch(/Two adults/);
  expect(status.comparisons?.[0].back).toMatch(/3명/);
  p.decide(status.draft!, { "en-US": "Adults 2, children 3" });
  await vi.waitFor(() => expect(transmit).toHaveBeenCalledOnce());
  expect(Object.keys(transmit.mock.calls[0]![0] as object).sort()).toEqual([
    "original",
    "revision",
    "seq",
    "translations",
  ]);
  p.close();
});
it("bounds a hanging reverse engine and skips routine speech", async () => {
  const c = mk("Hi", "안녕");
  await inspect(c, "여기입니다", "Here", "ko-KR", "en-US", new AbortController().signal);
  expect(c.reverse).not.toHaveBeenCalled();
  c.reverse = () => new Promise(() => {});
  const abort = new AbortController();
  const x = inspect(c, "3일", "3 days", "ko-KR", "en-US", abort.signal);
  abort.abort();
  expect((await x).reasons).toContain("역번역 확인 실패");
});
it("does not request a third translation or mistake a fallback for a second opinion", async () => {
  const c = mk("", "여기예요");
  c.reserve = mk("Here.", "");
  const push = vi.fn(async () => {});
  let status: Publication = { lines: [], pending: 0, issue: "" };
  const p = new Publisher(
    { host: "", room: "" },
    new Map([["en-US", c]]),
    0,
    (v) => {
      status = v;
    },
    "ko-KR",
    push,
    false,
    true,
  );
  p.add("여기예요");
  await vi.waitFor(() => expect(status.draft).toBeDefined());
  expect(c.reserve.forward).toHaveBeenCalledOnce();
  expect(status.comparisons?.[0].reasons.join()).toMatch("보조 엔진 사용");
  expect(status.comparisons?.[0].alternative).toBeUndefined();
  expect(push).not.toHaveBeenCalled();
  p.close();
});
