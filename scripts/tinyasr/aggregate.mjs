import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import plan from "../../benchmarks/audience/tinyasr-plan.json" with { type: "json" };
const reports = {};
for (const file of process.argv.slice(2)) {
  const [header, ...rows] = (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  const { group, manifest, first, count, models } = header;
  const report = (reports[group] ??= { manifest, rows: [], models });
  assert.equal(manifest, report.manifest);
  assert.equal(count, rows.length);
  assert.deepEqual(
    models.map((m) => m.name),
    report.models.map((m) => m.name),
  );
  for (const [i, r] of rows.entries()) {
    assert.equal(r.group, group);
    assert.equal(r.index, first + i);
    assert.ok(!report.rows[r.index]);
    report.rows[r.index] = r;
  }
}
for (const [group, report] of Object.entries(reports)) {
  const { rows, models } = report;
  const n = rows.filter(Boolean).length;
  const expected = group.startsWith("new-")
    ? plan.cohorts[group.slice(4)][2]
    : group === "ko"
      ? 160
      : group === "extra"
        ? 340
        : 20;
  report.expected = expected;
  report.n = n;
  report.complete = n === expected && rows.length === expected;
  report.results = {};
  for (const { name } of models) {
    const values = rows.filter(Boolean).map((r) => r.results[name]);
    const sum = (k) => values.reduce((s, v) => s + Number(v[k]), 0);
    const stat = (k) => {
      const v = values.map((r) => r[k]).sort((a, b) => a - b);
      return { p50: (v[(n - 1) >> 1] + v[n >> 1]) / 2, p95: v[Math.ceil(0.95 * n) - 1] };
    };
    const subset = (k) => ({ matched: sum(k), eligible: values.filter((r) => r[k] !== null).length });
    const audio = rows.reduce((s, r) => s + r.ms, 0);
    report.results[name] = {
      cer: sum("edits") / sum("chars"),
      edits: sum("edits"),
      chars: sum("chars"),
      wer: ["ko", "extra", "en", "ja", "zh", "vi"].includes(group) ? null : sum("wordEdits") / sum("words"),
      nameMarker: values.every((v) => v.nameMarker !== undefined) ? subset("nameMarker") : null,
      exact: values.filter((v) => v.edits === 0).length,
      blank: sum("blank"),
      repetition: sum("repetition"),
      digits: subset("digits"),
      negMarker: subset("negMarker"),
      conditionMarker: subset("conditionMarker"),
      audioMs: audio,
      rtf: sum("total") / audio,
      cpuPercent: (100 * sum("cpuMs")) / sum("total"),
      total: stat("total"),
      stream: stat("stream"),
      finish: stat("finish"),
      maxRss: Math.max(...values.map((v) => v.rss)),
      maxWasm: Math.max(...values.map((v) => v.wasm)),
    };
  }
  delete report.rows;
}
console.log(JSON.stringify(reports, null, 2));
