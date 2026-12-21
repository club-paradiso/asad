/**
 * Verify and measure the on-device Whisper large-v3-turbo model.
 *
 *   node scripts/bench-whisper-turbo.mjs <work-dir> [out.json]
 *
 * 1. Downloads every file the browser will download, at the pinned revision in
 *    src/providers/offline/models.json, and checks bytes + SHA-256. A model
 *    file that changed upstream fails here, not on a counter PC.
 * 2. Fetches 12 FLEURS validation utterances per language (24 for Mongolian, CC-BY-4.0) for each of the eight
 *    counter languages and transcribes them with the language set, the way the
 *    app calls the model. Reports character error rate, latency and memory.
 *
 * What this does NOT measure: WebGPU in a browser. This is ONNX Runtime on the
 * CI runner's CPU, so the latency numbers say nothing about a counter PC's GPU.
 * Accuracy is the useful part: the same quantised weights are being decoded.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline as streamPipeline } from "node:stream/promises";
import os from "node:os";
import { turboDecodeOptions } from "../public/offline-v2/whisper-quality.mjs";
import { LANGUAGES, OFFSETS, score, evaluateLanguage, evaluateGate, isReleased } from "./whisper-turbo-quality.mjs";

const args = process.argv.slice(2).filter(arg => arg !== "--prepare-only");
if (args.length > 2 || args.some(arg => arg.startsWith("--"))) throw Error("Unexpected benchmark argument");
const [workArg, outArg] = args;
if (!workArg) throw new Error("Usage: node scripts/bench-whisper-turbo.mjs <work-dir> [out.json]");
const work = resolve(workArg);
const out = outArg ? resolve(outArg) : join(work, "whisper-turbo.json");
const root = new URL("../", import.meta.url);
const models = JSON.parse(await readFile(new URL("src/providers/offline/models.json", root), "utf8"));
const spec = models.speechTurbo;
if (!spec) throw new Error("models.json has no speechTurbo entry");

// No environment override may shrink a release gate below its fixed sample size.
await mkdir(dirname(out), { recursive: true });
await rm(out, { force: true });
async function download(url, target) {
  if (process.env.ASR_LOCAL_FIXTURES === "1") throw new Error("Missing verified local model file");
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
const verified = [];
let pinError;
try {
  if (revision === "main") {
    const response = await fetch(`https://huggingface.co/api/models/${spec.repo}/revision/main`);
    if (!response.ok) throw new Error(`Could not resolve ${spec.repo}@main: ${response.status}`);
    revision = (await response.json()).sha;
  }
  const modelDir = join(work, "models", spec.repo);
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
} catch (error) {
  pinError = error instanceof Error ? error.message : String(error);
}
const pinned = !pinError && /^[a-f0-9]{40}$/.test(spec.revision) && revision === spec.revision &&
  verified.length === spec.files.length && verified.length > 0 && verified.every((file) => file.ok);

// 2. FLEURS samples through the datasets-server rows API.
import { samples } from "./asr-fleurs.mjs";

if (process.argv.includes("--prepare-only")) {
  if (!pinned) throw new Error(pinError ?? "Model integrity failure");
  for (const policy of LANGUAGES) await samples(policy, join(work, "fleurs"));
  process.exit(0);
}

let peak = Math.round(process.memoryUsage.rss() / 1048576);
const sampler = setInterval(() => { peak = Math.max(peak, Math.round(process.memoryUsage.rss() / 1048576)); }, 50);

// The browser decodes q4f16 on WebGPU. ONNX Runtime's CPU provider may not
// implement every float16 kernel; if it cannot load the exact pinned files,
// the run says so and stops rather than quietly measuring another model.
const started = performance.now();
let run;
let loadError;
try {
  if (!pinned) throw new Error(pinError ?? "Pinned model files did not match models.json.");
  const { env, pipeline } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  env.localModelPath = join(work, "models") + "/";
  run = await pipeline("automatic-speech-recognition", spec.repo, {
    revision: spec.revision, device: "cpu", dtype: spec.dtype, local_files_only: true,
    session_options: { enableCpuMemArena: false, intraOpNumThreads: 4 },
  });
} catch (error) {
  loadError = error instanceof Error ? error.message : String(error);
}
const loadMs = Math.round(performance.now() - started);

const languages = [];
const mnBaseline = [];
let mnBaselineError;
if (run) {
  for (const policy of LANGUAGES) {
    const { config, code, tag } = policy;
    const rows = [];
    let failure;
    try {
      for (const sample of await samples(policy, join(work, "fleurs"), process.env.ASR_LOCAL_FIXTURES === "1")) {
        const t = performance.now();
        const { text } = await run(sample.audio, turboDecodeOptions(code));
        const output = typeof text === "string" ? text.trim() : "";
        rows.push({
          id: sample.id,
          index: sample.index,
          audioSha256: sample.audioSha256,
          seconds: +(sample.audio.length / 16000).toFixed(1),
          ms: Math.round(performance.now() - t),
          ...score(sample.reference, output),
          reference: sample.reference,
          output,
        });
        peak = Math.max(peak, Math.round(process.memoryUsage.rss() / 1048576));
        // Optional paired A/B on the identical Mongolian audio, with the original
        // PR #209 greedy settings. Diagnostic only; never substitutes for the
        // candidate result or weakens the strict gate.
        if (code === "mn" && process.env.TURBO_COMPARE_MN_BASELINE === "1" && !mnBaselineError) {
          try {
            const baselineStart = performance.now();
            const baseline = await run(sample.audio, { language: code, task: "transcribe", return_timestamps: false, max_new_tokens: 160 });
            const baselineText = typeof baseline.text === "string" ? baseline.text.trim() : "";
            mnBaseline.push({ ...rows.at(-1), output: baselineText, ms: Math.round(performance.now() - baselineStart), ...score(sample.reference, baselineText) });
          } catch (error) {
            mnBaselineError = error instanceof Error ? error.message : String(error);
          }
        }
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    const mean = (key) => rows.length ? +(rows.reduce((sum, row) => sum + row[key], 0) / rows.length).toFixed(3) : null;
    languages.push({ tag, code, config, failure, released: isReleased(tag), ...evaluateLanguage(policy, rows, failure), meanMs: mean("ms"), rows });
    await writeFile(out, JSON.stringify({pinned, gatePassed:false, incomplete:true, languages}));
    console.log(code,rows.length,languages.at(-1).meanCer);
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
  pinError,
  files: verified,
  loadMs,
  loadError,
  peakRssMiB: peak,
  dataset: { name: "google/fleurs", split: "validation", offsets: OFFSETS, revision: "rows API, content pinned by scripts/asr-fixtures.json" },
  decodeOptions: Object.fromEntries(LANGUAGES.map(({ code }) => [code, turboDecodeOptions(code)])),
  ...(process.env.TURBO_COMPARE_MN_BASELINE === "1" ? {
    mnBaseline: { ...evaluateLanguage(LANGUAGES.find(policy => policy.code === "mn"), mnBaseline, mnBaselineError), rows: mnBaseline },
  } : {}),
  gatePassed: evaluateGate(languages, pinned, loadError),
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
if (!report.gatePassed) {
  console.error("Whisper language quality gate failed (see report reasons).");
  process.exitCode = 1;
}
