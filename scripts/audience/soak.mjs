// node --conditions=react-server --import tsx scripts/audience/soak.mjs
// Simulated room time. No HTTP, audio, client rendering or model inference.
import assert from "node:assert/strict";
import { operate } from "../../src/audience/rooms.ts";
import { HISTORY } from "../../src/audience/protocol.ts";
assert.ok(!process.env.VERCEL && process.env.ASAD_AUDIENCE_REDIS !== "1");
const minutes = Number(process.argv[2] ?? 120);
assert.ok(Number.isInteger(minutes) && minutes > 0 && minutes <= 220);
const duration = minutes * 60000;
const clock = Date.now,
  start = clock();
let time = 0,
  reads = 0,
  seq = 0,
  corrections = 0;
const versions = Array(50).fill(undefined);
Date.now = () => start + time;
try {
  const keys = await operate({ action: "create", source: "ko-KR", targets: ["en-US"] });
  const { room } = keys;
  for (time = 0; time <= duration; time += 200) {
    if (time % 6000 === 0) {
      seq++;
      const publish = (revision) =>
        operate({
          ...keys,
          action: "publish",
          line: {
            seq,
            revision,
            original: "문장 " + seq,
            translations: { "en-US": "Line " + seq + "-" + revision },
          },
        });
      await publish(1);
      if (seq % 20 === 0) {
        await publish(2);
        await publish(1);
        corrections++;
      }
    }
    if (time % 1400 === 0 || time === duration) {
      await Promise.all(
        versions.map(async (version, i) => {
          const data = await operate({ action: "view", room, version, language: "en-US" });
          assert.equal(data.version, seq + corrections);
          if (version !== data.version) {
            assert.equal(data.lines.length, Math.min(seq, HISTORY));
            assert.equal(data.lines.at(-1).text, "Line " + seq + "-" + (seq % 20 === 0 ? 2 : 1));
          } else assert.equal(data.lines, undefined);
          reads++;
          versions[i] = data.version;
        }),
      );
    }
  }
  await operate({ action: "end", ...keys });
  await assert.rejects(operate({ room, action: "view" }), { status: 410 });
  const orphan = await operate({ action: "create", source: "ko-KR", targets: [] });
  time += 90001;
  await assert.rejects(operate({ room: orphan.room, action: "view" }), { status: 410 });
  console.log(
    JSON.stringify({
      simulatedMinutes: minutes,
      clients: versions.length,
      reads,
      seq,
      corrections,
      wallMs: clock() - start,
    }),
  );
} finally {
  Date.now = clock;
}
