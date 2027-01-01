// Usage: node scripts/audience/aggregate-replay.mjs D/new-ko/rows.json clean raw/*.jsonl
// Keep failed attempts. Non-zero exit after emitting evidence if any block lacked a control caption.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { summarize } from "../tinyasr/endpoint.mjs";
import manifests from "../../benchmarks/audience/tinyasr-inputs.json" with { type: "json" };
const [manifest, mode, ...logs] = process.argv.slice(2);
assert.ok(["clean", "stress", "default"].includes(mode));
const source = readFileSync(manifest);
assert.equal(createHash("sha256").update(source).digest("hex"), manifests.ko.manifest);
const clips = JSON.parse(source),
  rows = [],
  badBlocks = [];
const scenarios =
  mode !== "stress" ? ["clean"] : ["adaptive", "continuous", "echo", "fanout", "network", "noise", "quiet"];
for (const file of logs) {
  let header;
  for (let line of readFileSync(file, "utf8").split(/\r?\n/)) {
    line = line.replace(/^\S+Z /, "");
    if (line.startsWith('{"asr":')) header = JSON.parse(line);
    if (!line.startsWith('{"i":')) continue;
    assert.ok(header);
    assert.equal(header.asr, "tinyasr");
    if (header.stock !== undefined) assert.equal(header.stock, mode === "default");
    const r = { scenario: "clean", ...header, ...JSON.parse(line) };
    assert.ok(Number.isInteger(r.i) && r.i >= 0);
    assert.equal(r.clip, clips[r.i].sha);
    assert.equal(r.chromium, rows[0]?.chromium ?? r.chromium);
    assert.ok(scenarios.includes(r.scenario));
    assert.ok(
      [
        "delivered",
        "early",
        "ambiguous",
        "held",
        "multiple",
        "missing-asr",
        "missing-draft",
        "quiet",
        "silence",
        "unresolved",
      ].includes(r.status),
    );
    if (r.status === "delivered") assert.ok(Number.isFinite(r.readerMs) && r.readerMs >= 0);
    rows.push(r);
  }
}
const stats = (rs) => {
  const report = summarize(rs),
    n = rs.length;
  const delivered = rs.filter((r) => r.status === "delivered");
  report.deliveredStages = delivered.length ? summarize(delivered).stages : null;
  const finish = delivered.map((r) => r.steps.find((s) => s.kind === "tinyasr").ms);
  report.finishRoundTripP50 = median(finish);
  report.draftToClickP50 = median(delivered.map((r) => r.readerMs - r.afterClickMs - r.draftMs));
  const count = (s) => report.status[s] ?? 0;
  report.holdRate = count("held") / n;
  report.missingRate = (count("missing-asr") + count("missing-draft")) / n;
  report.indeterminateRate =
    (n - report.delivered - count("held") - count("missing-asr") - count("missing-draft")) / n;
  report.extraForward = rs.reduce((sum, r) => sum + Math.max(0, r.forwardRuns - 1), 0);
  report.multipleFinish = rs.filter((r) => r.steps.filter((s) => s.kind === "tinyasr").length > 1).length;
  report.sealedBeforeEnd = rs.filter((r) => r.steps.some((s) => s.kind === "tinyasr" && s.offset < 0)).length;
  report.peakWithin2s = rs.filter(
    (r) =>
      r.status === "delivered" &&
      Number.isFinite(r.peakReaderMs) &&
      r.peakReaderMs >= 0 &&
      r.peakReaderMs <= 2000,
  ).length;
  const stream = rs.filter((r) => r.status === "delivered" && Number.isFinite(r.streamMs));
  report.deliveredStreamRtf = stream.length
    ? stream.reduce((s, r) => s + r.streamMs, 0) / stream.reduce((s, r) => s + r.durationMs, 0)
    : null;
  return report;
};
const median = (v) => {
  const a = v.sort((x, y) => x - y);
  return a.length ? (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2 : null;
};
function compare(pairs) {
  const ok = pairs.filter((p) => p.every((x) => x.status === "delivered"));
  return {
    baseline: stats(pairs.map((p) => p[0])),
    candidate: stats(pairs.map((p) => p[1])),
    paired: {
      bothDelivered: ok.length,
      medianDeltaMs: median(ok.map(([a, b]) => b.readerMs - a.readerMs)),
      faster: ok.filter(([a, b]) => b.readerMs < a.readerMs).length,
      sameSource: pairs.filter((p) => p.some((r) => r.sameSource)).length,
      sameDraft: pairs.filter((p) => p.some((r) => r.sameDraft)).length,
      bothSameSource: ok.filter((p) => p.some((r) => r.sameSource)).length,
      bothSameDraft: ok.filter((p) => p.some((r) => r.sameDraft)).length,
    },
  };
}
const results = {};
for (const scenario of scenarios)
  for (const load of mode === "clean" ? [0, 2, 4] : [0]) {
    const n = mode !== "stress" ? 100 : 6;
    const set = rows.filter((r) => r.scenario === scenario && r.load === load);
    assert.equal(set.length, n * 2);
    const pairs = [];
    for (let i = 0; i < n; i++) {
      const p = set.filter((r) => r.i === i);
      assert.deepEqual(
        p.map((x) => x.accelerated),
        [!!(i % 2), !(i % 2)],
      );
      assert.equal(p[0].durationMs, p[1].durationMs);
      if (i % 2) p.reverse();
      pairs.push(p);
    }
    const span = mode === "default" ? 20 : 10;
    for (let i = 0; i < n; i += span)
      if (
        !pairs
          .slice(i, i + span)
          .some(([a]) => a.status === "delivered" && a.steps.some((s) => s.kind === "forward"))
      )
        badBlocks.push({ scenario, load, first: i });
    const key = scenario + "-" + load;
    results[key] = compare(pairs);
    if (mode !== "stress")
      for (const [name, filter] of Object.entries({
        short: (p) => p[0].durationMs <= 8000,
        long: (p) => p[0].durationMs > 8000,
        first: (p) => p[0].i % span === 0,
        later: (p) => p[0].i % span !== 0,
      })) {
        const subset = pairs.filter(filter);
        if (subset.length) results[key + "-" + name] = compare(subset);
      }
  }
assert.equal(rows.length, mode === "clean" ? 600 : mode === "default" ? 200 : 84);
console.log(
  JSON.stringify(
    { mode, chromium: rows[0].chromium, attempts: rows.length, badBlocks, results },
    (key, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v),
    2,
  ),
);
if (badBlocks.length) process.exitCode = 1;
