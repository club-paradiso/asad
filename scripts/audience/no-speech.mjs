// Run from the repository root after staging public assets. No microphone, transcripts or files written.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { engine, collect, wordsText } = await import(pathToFileURL(resolve("public/tinyasr/engine.mjs")));
const manifest = JSON.parse(readFileSync("src/audience/tinyasr/assets.json"));
function get(file) {
  const raw = readFileSync(resolve(process.argv[2], file));
  assert.equal(createHash("sha256").update(raw).digest("hex"), manifest.assets[file].sha256);
  return file.endsWith(".gz") ? gunzipSync(raw) : raw;
}
const wasm = get("tinyasr-relaxed.wasm");
const dec = engine(wasm, get("ko.tzf.gz"), get("silero_vad.onnx.gz"), "ko");
for (const kind of ["silence", "white", "impulses"]) {
  const results = [0, 0];
  for (let i = 0; i < 6; i++) {
    const pcm = new Float32Array(16000 * (2 + i));
    let seed = 101 + i;
    for (let j = 0; j < pcm.length; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      if (kind === "white") pcm[j] = (seed / 2 ** 31 - 1) * 0.02;
      if (kind === "impulses" && seed % 512 === 0) pcm[j] = 0.15;
    }
    for (const low of i % 2 ? [1, 0] : [0, 1]) {
      const state = { words: [], partial: "" };
      for (let j = 0; j < pcm.length; j += 800) collect(state, dec.push(pcm.subarray(j, j + 800), !!low));
      collect(state, dec.finish());
      if (wordsText(state.words)) results[low]++;
    }
  }
  console.log(JSON.stringify({ kind, n: 6, normalNonempty: results[0], lowNonempty: results[1] }));
}
