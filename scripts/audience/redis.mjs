// Only an ephemeral loopback server. No connection to any configured service.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { operate } from "../../src/audience/rooms.ts";
import { blank } from "../../src/audience/notice.ts";
const path = await mkdtemp(join(tmpdir(), "asad-redis-"));
const port = String(21000 + Math.floor(Math.random() * 20000));
const server = spawn(
  "redis-server",
  ["--bind", "127.0.0.1", "--port", port, "--save", "", "--appendonly", "no", "--dir", path],
  { stdio: "ignore" },
);
const ready = once(server, "exit");
const cli = (...args) =>
  JSON.parse(
    execFileSync("redis-cli", ["-p", port, "--json", ...args.map(String)], {
      stdio: ["ignore", "pipe", "ignore"],
    }).toString(),
  );
const origin = "https://isolated.invalid";
process.env.ASAD_AUDIENCE_REDIS = "1";
process.env.UPSTASH_REDIS_REST_URL = origin;
process.env.UPSTASH_REDIS_REST_TOKEN = "fixture-local";
let commands = 0;
globalThis.fetch = async (url, opts) => {
  assert.equal(url, origin);
  const args = JSON.parse(opts.body);
  assert.ok(["GET", "EVAL"].includes(args[0]));
  commands++;
  return Response.json({ result: cli(...args) });
};
try {
  for (let i = 0; i < 80; i++) {
    try {
      if (cli("PING") === "PONG") break;
    } catch {}
    await delay(25);
  }
  assert.equal(
    execFileSync("redis-cli", ["-p", port, "--raw", "INFO", "server"])
      .toString()
      .split("\r\n")
      .find((row) => row.startsWith("process_id:")),
    "process_id:" + server.pid,
  );
  const keys = await operate({ action: "create", source: "ko-KR", targets: ["en-US"] });
  const { room } = keys;
  const notice = (base) =>
    operate({ action: "notice", ...keys, base, details: { ...blank, desk: String(base + 1) }, check: true });
  await notice(0);
  await notice(1);
  const n = 50;
  const make = (i, order, value) => ({
    room,
    action: "reply",
    rev: 2,
    token: String(i).padStart(32, "x"),
    language: i % 2 ? "en-US" : "ko-KR",
    order,
    value,
  });
  const batch = async (order, value) =>
    Promise.allSettled(Array.from({ length: n }, (_, i) => operate(make(i, order, value))));
  const first = await batch(1, "seen");
  const saved = first.filter((t) => t.status === "fulfilled").length;
  console.log("First registration batch", saved, n);
  const [second, publish] = await Promise.all([
    batch(2, "unknown"),
    operate({
      ...keys,
      action: "publish",
      line: { original: "원문", seq: 1, revision: 1, translations: { "en-US": "Text" } },
    }).catch((e) => ({ error: e.status })),
  ]);
  const answers = second.filter((t) => t.status === "fulfilled").length;
  const report = await operate({ action: "inbox", ...keys });
  console.log(JSON.stringify({ saved, answers, publish, commands, groups: report.groups }));
  assert.equal(publish.ok, true);
  assert.equal(saved, n);
  assert.equal(answers, n);
  assert.equal(report.counts.unknown, n);
  assert.equal(report.groups.length, 2);
  await operate({ ...keys, action: "remind", language: "en-US", round: 0, rev: 2 });
  const view = await operate({ action: "view", room, language: "en-US" });
  assert.equal(view.reminder, 1);
  assert.equal(view.lines[0].text, "Text");
  assert.equal((await operate({ action: "view", room })).reminder, undefined);
  await notice(2);
  await assert.rejects(operate(make(3, 3, "old")), { status: 409 });
  assert.equal((await operate({ action: "inbox", ...keys })).groups.length, 0);
  await operate({ ...keys, action: "end" });
  await assert.rejects(operate({ action: "view", room }), { status: 410 });
} finally {
  server.kill();
  await ready;
  await rm(path, { recursive: true, force: true });
}
