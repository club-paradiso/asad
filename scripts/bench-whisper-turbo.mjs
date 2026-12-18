/**
 * Verify and measure the on-device Whisper large-v3-turbo model.
 *
 *   node scripts/bench-whisper-turbo.mjs <work-dir> [out.json]
 *
 * 1. Downloads every file the browser will download, at the pinned revision in
 *    src/providers/offline/models.json, and checks bytes + SHA-256. A model
 *    file that changed upstream fails here, not on a counter PC.
 * 2. Fetches a few FLEURS validation utterances (CC-BY-4.0) for each of the eight
 *    counter languages and transcribes them with the language set, the way the
 *    app calls the model. Reports character error rate, latency and memory.
 *
 * What this does NOT measure: WebGPU in a browser. This is ONNX Runtime on the
 * CI runner's CPU, so the latency numbers say nothing about a counter PC's GPU.
 * Accuracy is the useful part: the same quantised weights are being decoded.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import os from "node:os";

const [workArg, outArg] = process.argv.slice(2);
if (!workArg) throw new Error("Usage: node scripts/bench-whisper-turbo.mjs <work-dir> [out.json]");
const work = resolve(workArg);
const out = outArg ? resolve(outArg) : join(work, "whisper-turbo.json");
const root = new URL("../", import.meta.url);
const models = JSON.parse(await readFile(new URL("src/providers/offline/models.json", root), "utf8"));
const spec = models.speechTurbo;
if (!spec) throw new Error("models.json has no speechTurbo entry");

// FLEURS config, Whisper code, the app's language tag.
const LANGUAGES = [
  ["ko_kr", "ko", "ko-KR"],
  ["en_us", "en", "en-US"],
  ["cmn_hans_cn", "zh", "zh-CN"],
  ["ru_ru", "ru", "ru-RU"],
  ["mn_mn", "mn", "mn-MN"],
  ["vi_vn", "vi", "vi-VN"],
  ["id_id", "id", "id-ID"],
  ["hi_in", "hi", "hi-IN"],
];
const PER_LANGUAGE = Number(process.env.TURBO_SAMPLES ?? 3);
// Skip the first rows: public/offline-v1/ko-check.wav came from ko_kr/validation.
const OFFSET = 10;


async function download(url, target) {
  await mkdir(dirname(target), { recursive: true });
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`Download failed ${response.status}: ${url}`);
  await streamPipeline(Readable.fromWeb(response.body), createWriteStream(target));
}

async function fileHash(path) {
  const hash = createHash("sha256");
  const { createReadStream } = await import("node:fs");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// 1. Pinned files. Bootstrap: a spec still pointing at "main" with empty
// hashes is resolved to the current commit and reported, never accepted.
let revision = spec.revision;
if (revision === "main") {
  const response = await fetch(`https://huggingface.co/api/models/${spec.repo}/revision/main`);
  if (!response.ok) throw new Error(`Could not resolve ${spec.repo}@main: ${response.status}`);
  revision = (await response.json()).sha;
}
const modelDir = join(work, "models", spec.repo);
const verified = [];
for (const file of spec.files) {
  const target = join(modelDir, file.path);
  const existing = await stat(target).catch(() => null);
  if (!existing || existing.size !== file.bytes) {
    await download(`https://huggingface.co/${spec.repo}/resolve/${revision}/${file.path}`, target);
  }
  const bytes = (await stat(target)).size;
  const hash = await fileHash(target);
  verified.push({ path: file.path, bytes, sha256: hash, ok: bytes === file.bytes && hash === file.sha256 });
}
const pinned = revision === spec.revision && verified.every((file) => file.ok);

// 2. FLEURS samples through the datasets-server rows API.
function decodeWav(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") throw new Error("Not a WAV file");
  let offset = 12;
  let format;
  let channels;
  let rate;
  let bits;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      rate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      const frames = Math.floor(size / (channels * (bits / 8)));
      const mono = new Float32Array(frames);
      for (let frame = 0; frame < frames; frame++) {
        let sum = 0;
        for (let channel = 0; channel < channels; channel++) {
          const at = body + (frame * channels + channel) * (bits / 8);
          sum += format === 3 ? view.getFloat32(at, true) : view.getInt16(at, true) / 32768;
        }
        mono[frame] = sum / channels;
      }
      if (rate === 16000) return mono;
      // Linear resample; FLEURS is already 16 kHz, this is only a guard.
      const ratio = rate / 16000;
      return Float32Array.from({ length: Math.floor(frames / ratio) }, (_, i) => mono[Math.floor(i * ratio)]);
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

async function samples(config) {
  // The validation split: every config's validation Parquet is under the
  // rows API's 300 MB scan limit, which several test splits exceed.
  const url = `https://datasets-server.huggingface.co/rows?dataset=google%2Ffleurs&config=${config}&split=validation&offset=${OFFSET}&length=${PER_LANGUAGE}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`FLEURS rows failed for ${config}: ${response.status}`);
  const { rows } = await response.json();
  const result = [];
  for (const { row } of rows) {
    const source = Array.isArray(row.audio) ? row.audio[0] : row.audio;
    const audio = await fetch(source.src);
    if (!audio.ok) throw new Error(`FLEURS audio failed for ${config}: ${audio.status}`);
    const bytes = Buffer.from(await audio.arrayBuffer());
    if (!(source.type ?? "").includes("wav") && bytes.toString("ascii", 0, 4) !== "RIFF") {
      throw new Error(`FLEURS audio for ${config} is ${source.type}, not WAV`);
    }
    result.push({ id: row.id, reference: row.transcription, audio: decodeWav(bytes) });
  }
  return result;
}

// Character error rate on letters and digits only: punctuation, spacing and
// case are not what a counter conversation depends on.
const normalise = (text) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function cer(reference, hypothesis) {
  const a = [...normalise(reference)];
  const b = [...normalise(hypothesis)];
  if (!a.length) return b.length ? 1 : 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length] / a.length;
}

const { env, pipeline } = await import("@huggingface/transformers");
env.allowRemoteModels = false;
env.localModelPath = join(work, "models") + "/";

let peak = Math.round(process.memoryUsage.rss() / 1048576);
const sampler = setInterval(() => { peak = Math.max(peak, Math.round(process.memoryUsage.rss() / 1048576)); }, 50);

// The browser decodes q4f16 on WebGPU. ONNX Runtime's CPU provider may not
// implement every float16 kernel; if it cannot load the exact pinned files,
// the run says so and stops rather than quietly measuring another model.
const started = performance.now();
let run;
let loadError;
try {
  run = await pipeline("automatic-speech-recognition", spec.repo, {
    device: "cpu", dtype: spec.dtype, local_files_only: true,
    session_options: { enableCpuMemArena: false },
  });
} catch (error) {
  loadError = error instanceof Error ? error.message : String(error);
}
const loadMs = Math.round(performance.now() - started);

const languages = [];
if (run) {
  for (const [config, code, tag] of LANGUAGES) {
    const rows = [];
    let failure;
    try {
      for (const sample of await samples(config)) {
        const t = performance.now();
        const { text } = await run(sample.audio, { language: code, task: "transcribe", max_new_tokens: 160 });
        rows.push({
          id: sample.id,
          seconds: +(sample.audio.length / 16000).toFixed(1),
          ms: Math.round(performance.now() - t),
          cer: +cer(sample.reference, text).toFixed(3),
          reference: sample.reference,
          output: text.trim(),
        });
        peak = Math.max(peak, Math.round(process.memoryUsage.rss() / 1048576));
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    const mean = (key) => rows.length ? +(rows.reduce((sum, row) => sum + row[key], 0) / rows.length).toFixed(3) : null;
    languages.push({ tag, code, config, failure, meanCer: mean("cer"), meanMs: mean("ms"), rows });
  }
  await run.dispose();
}
clearInterval(sampler);

const report = {
  model: spec.repo,
  revision,
  pinnedRevision: spec.revision,
  dtype: spec.dtype,
  downloadBytes: spec.files.reduce((sum, file) => sum + file.bytes, 0),
  environment: `${os.platform()} ${os.arch()} ${os.cpus()[0]?.model} x${os.cpus().length} · Node ${process.version} · ONNX Runtime CPU`,
  pinned,
  files: verified,
  loadMs,
  loadError,
  peakRssMiB: peak,
  languages,
};
await writeFile(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, languages: languages.map(({ rows, ...rest }) => ({ ...rest, outputs: rows.map((row) => row.output) })) }, null, 2));
if (!pinned) {
  console.error("Pinned model files did not match models.json.");
  process.exitCode = 1;
}
if (loadError) {
  console.error(`Model did not load: ${loadError}`);
  process.exitCode = 1;
}
if (languages.some((language) => language.failure)) process.exitCode = 1;
