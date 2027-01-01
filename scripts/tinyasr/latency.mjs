// Join by clip, not by success. A withheld or ambiguous trial always misses the target.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";

const [root, ...logs] = process.argv.slice(2);
const input = await readFile(join(root, "browser", "rows.json"));
assert.equal(
  createHash("sha256").update(input).digest("hex"),
  "e0eaa79404378c9453d034f0e5ae641d468070faabb08231e395786d822d1004",
);
const clips = JSON.parse(input);
const times = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    n,
    p50: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null,
    p95: sorted[Math.ceil(n * 0.95) - 1] ?? null,
    within2s: sorted.filter((v) => v <= 2000).length,
  };
};
assert.equal(logs.length, 2);
const trials = [];
for (const [index, path] of logs.entries()) {
  const [config, ...rows] = (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  const summary = rows.pop();
  assert.equal(config.load, index * 2);
  assert.equal(config.asr, "tinyasr");
  assert.equal(config.reps, clips.length);
  assert.equal(rows.length, clips.length);
  const samples = rows.map((row, i) => {
    assert.equal(row.clip, clips[i].sha);
    assert.equal(row.i, i);
    assert.ok(["delivered", "held", "missing-or-ambiguous"].includes(row.status));
    const finals = row.steps.filter((step) => step.kind === "tinyasr");
    const final = finals[0];
    const valid = row.status !== "missing-or-ambiguous";
    const finishMs = valid ? final.offset + final.ms : null;
    if (valid) {
      assert.ok(finals.length === 1 && !final.failed && final.offset >= 0 && final.ms > 0);
      assert.ok(row.draftMs >= finishMs);
    }
    if (row.status === "delivered") {
      assert.ok(row.readerMs >= row.draftMs && row.afterClickMs >= 0);
    } else assert.equal(row.readerMs, undefined);
    return {
      i,
      status: row.status,
      sealMs: valid ? final.offset : null,
      finishMs,
      toDraftMs: valid ? row.draftMs - finishMs : null,
      draftMs: row.draftMs ?? null,
      afterClickMs: row.afterClickMs ?? null,
      readerMs: row.readerMs ?? null,
      forwardRuns: row.steps.filter((s) => s.kind === "forward").length,
    };
  });
  const stages = Object.fromEntries(
    ["sealMs", "finishMs", "toDraftMs", "draftMs", "afterClickMs", "readerMs"].map((stage) => [
      stage,
      times(samples.map((r) => r[stage])),
    ]),
  );
  assert.equal(stages.readerMs.n, summary.n);
  assert.equal(stages.readerMs.within2s, summary.within2s);
  assert.equal(stages.readerMs.p50, summary.p50);
  trials.push({
    config,
    attempts: rows.length,
    held: rows.filter((r) => r.status === "held").length,
    ambiguous: rows.filter((r) => r.status === "missing-or-ambiguous").length,
    hitRate: stages.readerMs.within2s / rows.length,
    stages,
    samples,
  });
}
assert.equal(trials[0].config.chromium, trials[1].config.chromium);
console.log(JSON.stringify(trials, null, 2));
