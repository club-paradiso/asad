// Paired throughput, never an end-to-end latency claim. Keep hypotheses in memory only.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { decodeWav } from "../asr-fleurs.mjs";
import { normalise, score, wordScore } from "../whisper-turbo-quality.mjs";
import { engine, collect, wordsText } from "../../public/tinyasr/engine.mjs";
import manifest from "../../src/audience/tinyasr/assets.json" with { type: "json" };
import plan from "../../benchmarks/audience/tinyasr-plan.json" with { type: "json" };
const [root, group, first = "0", limit = "500", variants = "normal,low"] = process.argv.slice(2);
const lang = group === "extra" ? "ko" : group.replace(/^new-/, "");
import extra from "./exploratory.json" with {type:"json"};
const other=Object.hasOwn(extra,lang)?extra[lang]:undefined;
const folder = join(root, group);
const source = await readFile(join(folder, "rows.json"));
const hash = (x) => createHash("sha256").update(x).digest("hex");
const all = JSON.parse(source);
if (group.startsWith("new-")) assert.equal(all.length, plan.cohorts[lang][2]);
const rows = all.slice(+first, +first + +limit);
assert.ok(rows.length);
async function get(file) {
  const bytes = await readFile(join(root, file));
  assert.equal(hash(bytes), other?.file===file?other.weight:manifest.assets[file].sha256);
  return file.endsWith("gz") ? gunzipSync(bytes) : bytes;
}
const [tag, file] = other ? [other.tag,other.file] : Object.values(manifest.packs).find(([l]) => l.split("-")[0] === lang);
const fast = await get("tinyasr-relaxed.wasm"),
  simd = await get("tinyasr.wasm");
const weights = await get(file),
  vad = await get("silero_vad.onnx.gz");
const configs = variants.split(",").map((name) => {
  assert.ok(["normal", "low", "reuse", "simd", "warm", "batch"].includes(name));
  const wasm = name === "simd" || !WebAssembly.validate(fast) ? simd : fast;
  const start = performance.now();
  const model = engine(wasm, weights, vad, tag, { lowCpu: name === "low", reuse: name === "reuse" });
  return { name, model, loadMs: performance.now() - start, relaxed: wasm === fast };
});
console.log(
  JSON.stringify({
    group,
    manifest: hash(source),
    first: +first,
    count: rows.length,
    models: configs.map(({ name, loadMs, relaxed }) => ({ name, loadMs, relaxed })),
  }),
);
for (const [idx, row] of rows.entries()) {
  assert.match(row.path, /^\d+\.wav$/);
  const bytes = await readFile(join(folder, row.path));
  assert.equal(hash(bytes), row.sha);
  const pcm = decodeWav(bytes);
  assert.equal(pcm.length, row.n);
  const trial = { group, index: +first + idx, ms: row.n / 16, results: {} };
  for (const { model, name } of trial.index % 2 ? [...configs].reverse() : configs) {
    const state = { words: [], partial: "" };
    const cpu = process.cpuUsage(),
      begin = performance.now();
    if (name === "warm") model.prepare();
    const prepared = performance.now();
    const step = name === "batch" ? 1600 : 800;
    for (let i = 0; i < pcm.length; i += step) collect(state, model.push(pcm.subarray(i, i + step)));
    const seal = performance.now();
    collect(state, model.finish());
    const end = performance.now(),
      used = process.cpuUsage(cpu);
    const text = wordsText(state.words);
    const v = score(row.reference, text);
    const digits = (s) =>
      s
        .normalize("NFKC")
        .match(/\p{Nd}+/gu)
        ?.join("|") ?? "";
    const match = (pattern) => (pattern.test(row.reference) ? Number(pattern.test(text)) : null);
    trial.results[name] = {
      edits: v.edits,
      chars: v.referenceChars,
      ...wordScore(row.reference, text, lang),
      digits: digits(row.reference) ? Number(digits(row.reference) === digits(text)) : null,
      negMarker: lang === "ko" ? match(/않|없|아니|금지|불가/) : null,
      conditionMarker: lang === "ko" ? match(/경우|다면|으면|때에만/) : null,
      blank: !normalise(text),
      repetition: v.rejected === "repetition",
      prepare: prepared - begin,
      stream: seal - prepared,
      finish: end - seal,
      total: end - begin,
      cpuMs: (used.user + used.system) / 1000,
      rss: process.memoryUsage.rss(),
      wasm: model.memoryBytes(),
    };
  }
  console.log(JSON.stringify(trial));
}
