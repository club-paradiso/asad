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
