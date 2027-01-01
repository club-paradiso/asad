import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { score } from "../whisper-turbo-quality.mjs";
const [root, method = "native", ...groups] = process.argv.slice(2);
assert.ok(["native", "wasm"].includes(method));
const read = (group, name) => readFile(join(root, group, name), "utf8");
const pins = {
  ko: "f64cc0945de6b31ec2d9fb60280fe3695f0588b81298b23aa7f66c40fa182318",
  extra: "f6874e8480c8c09d6acedd9683fd6a643d76d0cf288e197c9aa2c9b24695abf0",
  en: "f887b2dd225d83e562d1e68a66a1695cdf04d0a783c7152e26bbf2d2ae071e85",
  ja: "372f786c966b4458f29d8172a8e9618e2520903a0a91b04dfdcecd04e1a56707",
  zh: "d222d79560097cb5e8890fe9f4b5add2207d516cd8c3c17d496700770d219ed6",
  vi: "14d0e88110c423c092c0afcbbdc52eb2791d02d31c420f1516e1075772c82b0b",
};
function stats(rows) {
  let edits = 0,
    chars = 0,
    exact = 0,
    rejected = 0;
  const times = [];
  for (const row of rows) {
    const v = score(row.reference, row.text);
    edits += v.edits;
    chars += v.referenceChars;
    exact += Number(!v.edits);
    rejected += Number(!!v.rejected);
    assert.ok(Number.isFinite(row.ms) && row.ms >= 0);
    times.push(row.ms);
  }
  times.sort((a, b) => a - b);
  const n = rows.length;
  return {
    n,
    chars,
    edits,
    cer: edits / chars,
    exact,
    rejected,
    audioSeconds: rows.reduce((sum, row) => sum + row.n, 0) / 16000,
    processingWithin2s: times.filter((ms) => ms <= 2000).length,
    processingP50ms: (times[(n - 1) >> 1] + times[n >> 1]) / 2,
    processingP95ms: times[Math.ceil(n * 0.95) - 1],
  };
}
const results = { method, groups: {} };
const all = [];
for (const group of groups.length ? groups : Object.keys(pins)) {
  const source = await read(group, "rows.json");
  assert.equal(createHash("sha256").update(source).digest("hex"), pins[group]);
  const rows = JSON.parse(source);
  const measured = async (engine, n) => {
    const samples = (await read(group, engine + ".jsonl"))
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    assert.equal(samples.length, n);
    return samples.map((s, i) => {
      assert.equal(s.sha, rows[i].sha);
      return { ...rows[i], text: s.text, ms: s.ms };
    });
  };
  const data = await measured(method, rows.length);
  const entry = (results.groups[group] = { tiny: stats(data) });
  if (group === "ko" || group === "extra") all.push(...data);
  if (group !== "extra" && process.env.ASR_SKIP_BASE !== "1") {
    const n = Math.min(32, data.length);
    entry.paired = { base: stats(await measured("base", n)), tiny: stats(data.slice(0, n)) };
  }
}
if (results.groups.ko && results.groups.extra) {
  for (const field of ["sha", "reference", "path"]) assert.equal(new Set(all.map((r) => r[field])).size, 500);
  results.korean = stats(all);
}
console.log(JSON.stringify(results, null, 2));
