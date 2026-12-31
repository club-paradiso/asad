// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { translate } from "./publisher";
describe("reserve routing", () => {
  it("calls a second model only for missing or unsafe results", async () => {
    const b = vi.fn(async () => "Please pay 3,000 won.");
    expect(
      await translate(async () => "Please pay 5,000 won.", "3,000원을 결제하세요.", "ko-KR", "en-US", b),
    ).toBe("Please pay 3,000 won.");
    expect(await translate(async () => "See you soon", "이따 봐요", "ko-KR", "en-US", b)).toBe(
      "See you soon",
    );
    expect(b).toHaveBeenCalledTimes(1);
    expect(await translate(async () => "", "5,000원을 결제하세요.", "ko-KR", "en-US", b)).toBe("");
  });
});
import { operate } from "./rooms";
import { blank, describe as renderNotice, suggest, needsCheck } from "./notice";
import type { Keys, View } from "./protocol";
const create = () => operate({ action: "create", source: "ko-KR", targets: ["en-US"] }) as Promise<Keys>;
it("keeps only approved current details across reconnect and rejects stale amendments", async () => {
  const keys = await create();
  const details = { ...blank, ...suggest("오후 3시 정문에서 3시 반 동문으로 변경") };
  expect(details.time).toBe("15:30");
  expect(suggest("3시 집결")).toEqual({});
  expect(needsCheck("사진을 찍지 마세요")).toBe(true);
  const action = { action: "notice", ...keys, base: 0, details };
  await operate(action);
  await expect(operate(action)).rejects.toMatchObject({ status: 409 });
  await expect(operate({ ...action, base: 1, details: { ...details, time: "27:00" } })).rejects.toMatchObject(
    { status: 400 },
  );
  const page = (await operate({ action: "view", room: keys.room })) as View;
  expect(renderNotice(page.notice!.details, "en")).toContain("East gate");
});
import { follow, parseScript, prepared } from "./script";
it("follows jumps, merged lines, ad libs, return and repeat without fuzzy replacements", () => {
  const rows = parseScript("Welcome | 환영합니다\nAt 3 | 3시\nGo now | 갑시다", ["ko-KR"]);
  const start = follow(rows, "Welcome. At 3", 0);
  expect(start.next).toBe(2);
  expect(prepared(rows, start, "ko-KR")).toBe("환영합니다 3시");
  expect(follow(rows, "At 4", 2).mode).toBe("live");
  expect(follow(rows, "Do not go now", 2).mode).toBe("live");
  expect(follow(rows, "Go now", 1).next).toBe(3);
  expect(follow(rows, "Welcome", 3).row).toBe(0);
});
it("deduplicates anonymous check-ins, resets them and keeps invitations out of public results", async () => {
  const keys = await create(),
    { room } = keys;
  const update = (base: number) =>
    operate({
      action: "notice",
      ...keys,
      base,
      check: true,
      details: { ...blank, spot: base ? "main" : "east", time: "13:30" },
    });
  await update(0);
  await update(1);
  const reply = { action: "reply", room, rev: 2, token: "a".repeat(32), value: "seen" };
  await operate(reply);
  await operate({ ...reply, value: "old" });
  await operate(reply);
  expect(await operate({ ...keys, action: "inbox" })).toMatchObject({ counts: { old: 1, seen: 0 } });
  await operate({ ...reply, value: "new" });
  const { id } = (await operate({ room, action: "ask", text: "help", language: "en-US" })) as { id: string };
  await operate({ action: "invite", ...keys, id, code: "AHCD" });
  const publicView = JSON.stringify(await operate({ room, action: "view" }));
  for (const key of [id, "AHCD", "replies", reply.token]) expect(publicView).not.toContain(key);
  expect(await operate({ room, action: "collect", id })).toEqual({ code: "AHCD" });
  await operate({ action: "dismiss", ...keys, id });
  await expect(operate({ room, action: "collect", id })).rejects.toMatchObject({ status: 410 });
  await update(2);
  await expect(operate(reply)).rejects.toMatchObject({ status: 409 });
  expect(await operate({ ...keys, action: "inbox" })).toMatchObject({ counts: { old: 0, new: 0 } });
});
import { Booth, remember, memoryKey } from "./memory";
it("reuses only an approved whole sentence and scopes it by organization and languages", () => {
  const b = new Booth();
  b.entries = remember([], { original: "제주", translations: { "en-US": "Jeju" } });
  expect(b.exact("제주", "en-US")).toBe("Jeju");
  expect(b.exact("제주가 아닙니다", "en-US")).toBeUndefined();
  expect(b.hints("제주가 아닙니다")).toHaveLength(1);
  expect(memoryKey("A", "ko", ["en"])).not.toEqual(memoryKey("B", "ko", ["en"]));
});

import { lanOrigin } from "./lan";
it("limits alternate QR origins to literal private IPs", () => {
  for (const host of ["127.0.0.2", "10.1.2.3", "172.16.1.9", "172.31.0.2", "192.168.2.80"]) {
    const origin = "http://" + host + ":3100";
    expect(lanOrigin(origin)).toBe(origin);
  }
  for (const host of [
    "8.8.4.4",
    "172.32.1.2",
    "127.1",
    "10.0.0.1.example",
    "10.0.0.1@evil.com",
    "10.0.0.1/?",
    "10.1.2.3:99999",
    "10.1.2.3#x",
  ])
    expect(lanOrigin("http://" + host)).toBe("");
});

it("records 50 simultaneous local replies exactly once without losing a caption", async () => {
  const keys = await create();
  for (const base of [0, 1])
    await operate({
      ...keys,
      action: "notice",
      base,
      details: { ...blank, spot: base ? "east" : "main" },
      check: true,
    });
  const replies = Array.from({ length: 50 }, (_, i) => ({
    action: "reply",
    room: keys.room,
    rev: 2,
    token: String(i).padStart(32, "0"),
    value: i < 30 ? "new" : i < 37 ? "old" : i < 40 ? "unknown" : "seen",
  }));
  await Promise.all([
    ...replies.map((r) => operate(r)),
    ...replies.map((r) => operate({ ...r, value: "seen" })),
    operate({
      ...keys,
      action: "publish",
      line: { seq: 1, revision: 1, original: "안내", translations: { "en-US": "Notice" } },
    }),
  ]);
  expect(await operate({ ...keys, action: "inbox" })).toMatchObject({
    counts: { new: 30, old: 7, unknown: 3, seen: 10 },
  });
  expect(await operate({ room: keys.room, action: "view" })).toMatchObject({ lines: [{ seq: 1 }] });
  await operate({ ...keys, action: "end" });
});

import { numericDifference } from "./notice";
it("requires confirmation for changed digits even in manually supplied drafts", () => {
  expect(numericDifference("오후 3시 30분", "At 4:30 pm")).toBe(true);
  expect(numericDifference("₩12,345", "12345 won")).toBe(false);
  expect(numericDifference("B1", "B1, B1")).toBe(true);
  expect(renderNotice({ ...blank, desk: "12" }, "en-US")).toBe("Desk 12");
  expect(renderNotice({ ...blank, desk: "12" }, "ko-KR")).toBe("12번 창구");
});

it("wakes local viewers on public changes, timeout, abort and room closure", async () => {
  vi.useFakeTimers();
  try {
    const keys = await create(),
      { room } = keys;
    const signal = new AbortController();
    const wait = (version: number) =>
      operate({ action: "view", room, language: "en-US", version }, signal.signal);
    const viewers = Array.from({ length: 50 }, () =>
      operate({ action: "view", room, language: "en-US", version: 0 }, new AbortController().signal),
    );
    let notified = false;
    const first = viewers[0].then(() => {
      notified = true;
    });
    await operate({ action: "ask", room, language: "en-US", text: "private" });
    await vi.advanceTimersByTimeAsync(25);
    expect(notified).toBe(false);
    await operate({
      action: "publish",
      ...keys,
      line: { seq: 1, revision: 1, original: "원문", translations: { "en-US": "Public" } },
    });
    const results = await Promise.all(viewers);
    await first;
    expect(notified).toBe(true);
    for (const v of results)
      expect(v).toMatchObject({ watch: true, version: 1, lines: [{ text: "Public" }] });
    const timeout = wait(1);
    await vi.advanceTimersByTimeAsync(3001);
    expect(await timeout).not.toHaveProperty("lines");
    const corrected = wait(1);
    await operate({ action: "notice", ...keys, base: 0, details: { ...blank, time: "15:30" } });
    expect(await corrected).toMatchObject({ watch: true, version: 2, notice: { revision: 1 } });
    const closed = wait(2);
    const closedCheck = expect(closed).rejects.toMatchObject({ status: 410 });
    await operate({ action: "end", ...keys });
    await closedCheck;
    const more = await create();
    const aborted = operate({ action: "view", room: more.room, version: 0 }, signal.signal);
    signal.abort();
    expect(await aborted).toMatchObject({ version: 0 });
    await operate({ ...more, action: "end" });
  } finally {
    vi.useRealTimers();
  }
});
