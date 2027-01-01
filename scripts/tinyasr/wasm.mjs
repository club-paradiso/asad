// Run the same WASM stream decoder as the web worker, faster-than-wall-clock
// audio input (no sleep). Milliseconds are processing cost, not user latency.
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { decodeWav } from "../asr-fleurs.mjs";
import { engine, collect, wordsText } from "../../public/tinyasr/engine.mjs";
import manifest from "../../src/audience/tinyasr/assets.json" with { type: "json" };

const [root, ...groups] = process.argv.slice(2);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function asset(name) {
  const data = await readFile(join(root, name));
  assert.equal(hash(data), manifest.assets[name].sha256);
  return name.endsWith(".gz") ? gunzipSync(data) : data;
}
const fast = await asset("tinyasr-relaxed.wasm");
const wasm = WebAssembly.validate(fast) ? fast : await asset("tinyasr.wasm");
const vad = await asset("silero_vad.onnx.gz");
for (const group of groups) {
  const code = group === "extra" ? "ko" : group;
  const [lang, file] = Object.values(manifest.packs).find(([l]) => l.split("-")[0] === code);
  const decoder = engine(wasm, await asset(file), vad, lang);
  const folder = join(root, group);
  const rows = JSON.parse(await readFile(join(folder, "rows.json")));
  const half = process.env.ASAD_WASM_HALF;
  if (half !== undefined) {
    assert.ok(group === "extra" && rows.length === 340 && ["0", "1"].includes(half));
    rows.splice(half === "0" ? 170 : 0, 170);
  }
  const output = join(folder, half === undefined ? "wasm.jsonl" : "wasm-" + half + ".jsonl");
  await writeFile(output, "");
  for (const row of rows) {
    assert.match(row.path, /^\d+\.wav$/);
    const raw = await readFile(join(folder, row.path));
    assert.equal(hash(raw), row.sha);
    const pcm = decodeWav(raw);
    assert.equal(pcm.length, row.n);
    const state = { words: [], partial: "" };
    const start = performance.now();
    for (let pos = 0; pos < pcm.length; pos += 800)
      collect(state, decoder.push(pcm.subarray(pos, pos + 800)));
    collect(state, decoder.finish());
    const text = wordsText(state.words);
    await appendFile(
      output,
      JSON.stringify({ sha: row.sha, ms: Math.round(performance.now() - start), text }) + "\n",
    );
  }
  console.log("Completed", group, rows.length, hash(wasm));
}
