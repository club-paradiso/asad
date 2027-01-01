// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { blank } from "./notice";
import type { Keys } from "./protocol";
import { operate } from "./rooms";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  vi.stubEnv("ASAD_AUDIENCE_REDIS", "1");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://isolated.invalid");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fixture");
  let raw: string | null = null;
  const db = { writes: 0, interrupt: undefined as (() => Promise<void>) | undefined, unavailable: false };
  vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
    if (db.unavailable) return new Response(null, { status: 503 });
    const [op, , , , key, next] = JSON.parse(options.body as string);
    if (op === "GET") return Response.json({ result: raw });
    db.writes++;
    const interrupt = db.interrupt;
    db.interrupt = undefined;
    await interrupt?.();
    if ((raw ? JSON.parse(raw).key : "") !== key) return Response.json({ result: 0 });
    raw = next || null;
    return Response.json({ result: 1 });
  });
  const keys = (await operate({ action: "create", source: "ko-KR", targets: ["en-US"] })) as Keys;
  const update = async (base: number) => {
    await operate({
      ...keys,
      action: "notice",
      check: true,
      base,
      details: { ...blank, desk: String(base + 1) },
    });
  };
  await update(0);
  await update(1);
  const reply = {
    room: keys.room,
    action: "reply",
    value: "new",
    rev: 2,
    order: 2,
    language: "en-US",
    token: "z".repeat(32),
  };
  const stats = () => operate({ ...keys, action: "inbox" });
  return { keys, update, stats, reply, db };
}

it("groups 50 simultaneous votes, deduplicates old attempts and rejects bad requests separately", async () => {
  const { db, stats, reply } = await fixture();
  const previous = db.writes;
  await Promise.all([
    ...Array.from({ length: 50 }, (_, i) => operate({ ...reply, token: String(i).padStart(32, "x") })),
    operate(reply),
    operate({ ...reply, order: 1, value: "old" }),
    expect(operate({ ...reply, language: "ja-JP" })).rejects.toMatchObject({ status: 400 }),
    expect(operate({ ...reply, rev: 1 })).rejects.toMatchObject({ status: 409 }),
  ]);
  expect(db.writes - previous).toBe(1);
  expect(await stats()).toMatchObject({ counts: { new: 51, old: 0 } });
});
it("revalidates each response if a correction wins the conditional write", async () => {
  const { db, stats, reply, update } = await fixture();
  db.interrupt = () => update(2);
  await expect(operate(reply)).rejects.toMatchObject({ status: 409 });
  expect(await stats()).toMatchObject({ groups: [], revision: 3 });
});
it("retains the newly published line when retrying a concurrent response", async () => {
  const { keys, db, stats, reply } = await fixture();
  db.interrupt = async () => {
    await operate({
      ...keys,
      action: "publish",
      line: { original: "새 소식", seq: 1, revision: 1, translations: { "en-US": "News" } },
    });
  };
  await operate(reply);
  expect(await stats()).toMatchObject({ counts: { new: 1 } });
  expect(await operate({ action: "view", room: keys.room, language: "en-US" })).toMatchObject({
    lines: [{ text: "News" }],
  });
});
it("does not acknowledge a failed batch and releases the queue for retries", async () => {
  const { db, reply, stats } = await fixture();
  db.unavailable = true;
  await expect(operate(reply)).rejects.toMatchObject({ status: 503 });
  db.unavailable = false;
  expect(await stats()).toMatchObject({ groups: [] });
  await operate(reply);
  expect(await stats()).toMatchObject({ counts: { new: 1 } });
});
