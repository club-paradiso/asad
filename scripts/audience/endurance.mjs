// Real elapsed wall time, in-memory room service. No network, human, models or devices.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { operate } from "../../src/audience/rooms.ts";
import { HISTORY } from "../../src/audience/protocol.ts";
assert.ok(!process.env.VERCEL && process.env.ASAD_AUDIENCE_REDIS !== "1");
const minutes = Number(process.argv[2] ?? 180);
assert.ok(minutes > 0 && minutes <= 220);
const clients = 50;
const keys = await operate({ action: "create", source: "ko-KR", targets: ["en-US", "ja-JP"] });
const start = performance.now();
const versions = Array(clients).fill(-1);
let seq = 0,
  edits = 0,
  reads = 0,
  cycles = 0,
  high = 0,
  maxLagMs = 0;
const status = () =>
  console.log(
    JSON.stringify({
      elapsedMs: Math.round(performance.now() - start),
      clients,
      cycles,
      seq,
      edits,
      reads,
      peakRssMiB: high,
      maxLagMs,
    }),
  );
try {
  for (let tick = 0; tick <= minutes * 60; tick += 2) {
    await delay(Math.max(0, start + tick * 1000 - performance.now()));
    maxLagMs = Math.max(maxLagMs, Math.round(performance.now() - start - tick * 1000));
    if (tick % 6 === 0) {
      seq++;
      const post = (revision) =>
        operate({
          ...keys,
          action: "publish",
          line: {
            seq,
            revision,
            original: "문장 " + seq,
            translations: { "en-US": "en" + seq + "-" + revision, "ja-JP": "ja" + seq + "-" + revision },
          },
        });
      await post(1);
      if (seq % 20 === 0) {
        edits++;
        await post(2);
        await post(1);
      }
    }
    await Promise.all(
      versions.map(async (version, i) => {
        const data = await operate({
          action: "view",
          version,
          room: keys.room,
          language: i % 2 ? "en-US" : "ja-JP",
        });
        assert.equal(data.version, seq + edits);
        if (version === data.version) assert.equal(data.lines, undefined);
        else {
          assert.equal(data.lines.length, Math.min(seq, HISTORY));
          assert.equal(data.lines.at(-1).text, (i % 2 ? "en" : "ja") + seq + "-" + (seq % 20 ? 1 : 2));
        }
        versions[i] = data.version;
        reads++;
      }),
    );
    cycles++;
    high = Math.max(high, Math.round(process.memoryUsage().rss / 1048576));
    if (tick % 60 === 0) status();
  }
} finally {
  await operate({ ...keys, action: "end" });
}
await assert.rejects(operate({ action: "view", room: keys.room }), { status: 410 });
assert.equal(reads, clients * cycles);
console.log("closed and verified");
status();
