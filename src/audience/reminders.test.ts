// @vitest-environment node
import { expect, it } from "vitest";
import { operate } from "./rooms";
import { blank } from "./notice";
import type { Keys } from "./protocol";
it("scopes follow-up to one language, checks host, round, revision and drops identity at the boundary", async () => {
  const keys = (await operate({ action: "create", source: "ko-KR", targets: ["en-US", "ja-JP"] })) as Keys;
  const { room } = keys;
  const update = (base: number) =>
    operate({ ...keys, action: "notice", check: true, base, details: { ...blank, desk: String(base + 1) } });
  await update(0);
  await update(1);
  const reply = {
    action: "reply",
    rev: 2,
    room,
    value: "seen",
    language: "ja-JP",
    order: 1,
    token: "z".repeat(32),
  };
  await operate(reply);
  await operate({ ...reply, value: "old", language: "en-US", order: 2 });
  await operate(reply);
  const stats = () => operate({ ...keys, action: "inbox" });
  expect(await stats()).toMatchObject({
    counts: { old: 1, seen: 0 },
    groups: [{ language: "en-US", counts: { old: 1 } }],
  });
  const remind = { action: "remind", ...keys, language: "en-US", round: 0, rev: 2 };
  for (const [bad, status] of [
    [{ host: "w".repeat(32) }, 403],
    [{ language: "zh-CN" }, 400],
    [{ language: "ja-JP" }, 409],
    [{ text: "hidden" }, 400],
    [{ rev: 1 }, 409],
  ] as const)
    await expect(operate({ ...remind, ...bad })).rejects.toMatchObject({ status });
  await operate(remind);
  await expect(operate(remind)).rejects.toMatchObject({ status: 409 });
  const view = (language: string) => operate({ action: "view", language, room });
  const result = await view("en-US");
  expect(result).toMatchObject({ reminder: 1 });
  for (const key of ["before", "counts", "groups", "locales", reply.token])
    expect(JSON.stringify(result)).not.toContain(key);
  expect(await view("ja-JP")).not.toHaveProperty("reminder");
  expect(await view("ko-KR")).not.toHaveProperty("reminder");
  await operate({ ...reply, language: "en-US", value: "new", order: 3 });
  expect(await stats()).toMatchObject({ groups: [{ before: { old: 1 }, counts: { new: 1 }, round: 1 }] });
  await expect(operate({ ...remind, round: 1 })).rejects.toMatchObject({ status: 409 });
  await update(2);
  expect(await stats()).toMatchObject({ groups: [] });
  expect(await view("en-US")).not.toHaveProperty("reminder");
  await operate({ action: "end", ...keys });
});
