/**
 * Diagnostic paired A/B only, never a substitute for the 108-clip release gate.
 * First 3 rows reproduce PR #209 (including duplicated reference IDs); then
 * 3 distinct new validation references from separated offsets. Same pinned
 * weights, same audio bytes. No cloud transcription, no secrets.
 * Usage:
 *   node scripts/bench-whisper-mn-ab.mjs <work-dir> [--prepare|--run|--run-q8|--run-omni|--prepare-24|--run-omni-24]
 * Verified model files must already exist at work-dir/models/<repo>/<path>.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import os from "node:os";
import { turboDecodeOptions } from "../public/offline-v2/whisper-quality.mjs";
import { normalise, score, LANGUAGES, evaluateLanguage } from "./whisper-turbo-quality.mjs";
import { vocabById, decodeGreedyCtc } from "./whisper-mn-ctc.mjs";

const [workArg, mode = "--run"] = process.argv.slice(2);
if (!workArg || !["--prepare", "--run", "--run-q8", "--run-omni", "--prepare-24", "--run-omni-24"].includes(mode)) throw Error("Usage: node scripts/bench-whisper-mn-ab.mjs <work-dir> [--prepare|--run|--run-q8|--run-omni|--prepare-24|--run-omni-24]");
const work = resolve(workArg);
const extended = mode.endsWith("-24");
const directory = join(work, extended ? "mn-omni-24" : "mn-ab");
await mkdir(directory, { recursive: true });
const manifestPath = join(directory, "samples.json");
const kind = mode === "--run-q8" ? "q8" : (mode === "--run-omni" || mode === "--run-omni-24") ? "omni" : "q4f16";
const outputPath = join(directory, kind === "q4f16" ? "report.json" : `report-${kind}.json`);
const baseSpec = JSON.parse(await readFile(new URL("../src/providers/offline/models.json", import.meta.url), "utf8")).speechTurbo;
const experimental = JSON.parse(await readFile(new URL("./whisper-mn-experimental-models.json", import.meta.url), "utf8"));
const spec = kind === "q4f16" ? baseSpec : kind === "omni" ? experimental.omni : {
  ...baseSpec, ...experimental.q8, files: [...baseSpec.files.filter(f => !f.path.startsWith("onnx/")), ...experimental.q8.files],
};
const baseline = { language: "mn", task: "transcribe", return_timestamps: false, max_new_tokens: 160 };
const candidate = turboDecodeOptions("mn");
const profiles = kind === "omni" ? { greedyCtc: { blankId: 0, skipIds: [1, 2, 3], input: "audio", output: "logits" } } :
  { baseline, candidate };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function hashFile(path) {
  const h = createHash("sha256");
  for await (const b of createReadStream(path)) h.update(b);
  return h.digest("hex");
}
async function writeJson(path, data) {
  await writeFile(path + ".tmp", JSON.stringify(data, null, 2) + "\n");
  await rename(path + ".tmp", path);
}
async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw Error(`HTTP ${response.status}: ${new URL(url).pathname}`);
  return response;
}
function decodeWav(b) {
  assert.equal(b.toString("ascii", 0, 4), "RIFF");
  assert.equal(b.toString("ascii", 8, 12), "WAVE");
  let format;
  for (let i = 12; i + 8 <= b.length;) {
    const kind = b.toString("ascii", i, i + 4), size = b.readUInt32LE(i + 4), body = i + 8;
    assert.ok(body + size <= b.length, "truncated WAV chunk");
    if (kind === "fmt ") {
      assert.ok(size >= 16);
      format = { codec: b.readUInt16LE(body), channels: b.readUInt16LE(body + 2), rate: b.readUInt32LE(body + 4), bits: b.readUInt16LE(body + 14) };
    } else if (kind === "data") {
      assert.ok(format, "WAV format before data");
      assert.equal(format.rate, 16000, "expected FLEURS 16 kHz");
      assert.equal(format.channels, 1, "expected FLEURS mono");
      assert.ok((format.codec === 1 && format.bits === 16) || (format.codec === 3 && format.bits === 32), "unsupported WAV encoding");
      const stride = format.bits / 8;
      assert.equal(size % stride, 0);
      const audio = Float32Array.from({ length: size / stride }, (_, n) => format.codec === 1 ? b.readInt16LE(body + n * stride) / 32768 : b.readFloatLE(body + n * stride));
      assert.ok(audio.length && audio.length <= 480000 && audio.every(Number.isFinite) && audio.some(x => x !== 0), "invalid WAV content");
      return audio;
    }
    i = body + size + size % 2;
  }
  throw Error("WAV data missing");
}
async function getRows(offset, length) {
  const query = new URLSearchParams({ dataset: "google/fleurs", config: "mn_mn", split: "validation", offset: String(offset), length: String(length) });
  const data = await (await get("https://datasets-server.huggingface.co/rows?" + query)).json();
  assert.ok(Array.isArray(data.rows), "missing rows");
  return data.rows;
}
async function prepare() {
  const picked = [];
  const distinct = new Set();
  if (extended) {
    // Independent sentence-level holdout: do not reuse the six A/B references.
    const prior = JSON.parse(await readFile(join(work, "mn-ab", "samples.json"), "utf8"));
    for (const sample of prior.samples) distinct.add(normalise(sample.reference));
    for (const offset of [150, 200, 250]) {
      const rows = await getRows(offset, 40);
      let count = 0;
      for (const row of rows) {
        if (count === 8) break;
        assert.ok(row.row_idx >= offset && row.row_idx < offset + 40);
        const key = normalise(row.row.transcription);
        if (!key || distinct.has(key)) continue;
        picked.push({ ...row, cohort: "holdout24" });
        distinct.add(key);
        count++;
      }
      assert.equal(count, 8, "insufficient distinct references in block " + offset);
    }
  } else {
    const originals = await getRows(10, 3);
    assert.deepEqual(originals.map(r => r.row_idx), [10, 11, 12], "original 3 row indices changed");
    picked.push(...originals.map(r => ({ ...r, cohort: "original" })));
    for (const row of originals) distinct.add(normalise(row.row.transcription));
    for (const offset of [50, 90, 130]) {
      const rows = await getRows(offset, 10);
      const row = rows.find(r => typeof r.row.transcription === "string" && normalise(r.row.transcription) && !distinct.has(normalise(r.row.transcription)));
      assert.ok(row, "no distinct reference at block " + offset);
      assert.ok(row.row_idx >= offset && row.row_idx < offset + 10);
      picked.push({ ...row, cohort: "holdout" });
      distinct.add(normalise(row.row.transcription));
    }
  }
  const samples = await Promise.all(picked.map(async ({ row_idx: index, row, cohort }) => {
    const source = Array.isArray(row.audio) ? row.audio[0] : row.audio;
    const asset = new URL(source.src);
    // The rows API is mutable; preserve the snapshot in the returned asset URL
    // and checksum the actual bytes without retaining signed query strings.
    const revision = asset.pathname.match(/\/google\/fleurs\/--\/([a-f0-9]{40})\//)?.[1] ?? null;
    const bytes = Buffer.from(await (await get(asset.toString())).arrayBuffer());
    const audio = decodeWav(bytes);
    const file = `row-${index}.wav`;
    await writeFile(join(directory, file), bytes);
    return { index, id: row.id, cohort, reference: row.transcription, file, datasetRevision: revision, audioSha256: sha(bytes), seconds: audio.length / 16000 };
  }));
  assert.equal(new Set(samples.map(r => r.audioSha256)).size, extended ? 24 : 6, "duplicate audio bytes");
  assert.equal(new Set(samples.map(r => r.datasetRevision)).size, 1, "dataset snapshot changed during fetch");
  await writeJson(manifestPath, { dataset: "google/fleurs", config: "mn_mn", split: "validation", attribution: "Google FLEURS (CC-BY-4.0)", samples });
  console.log("Prepared samples:", samples.map(s => ({ ...s, reference: undefined })));
}
function summary(rows, profile) {
  const scores = rows.map(r => r[profile]);
  return { count: scores.length, meanCer: scores.length ? scores.reduce((sum, r) => sum + r.cer, 0) / scores.length : null,
    corpusCer: scores.length ? scores.reduce((sum, r) => sum + r.edits, 0) / scores.reduce((sum, r) => sum + r.referenceChars, 0) : null,
    rejected: scores.filter(r => r.rejected).length, meanMs: scores.length ? scores.reduce((sum, r) => sum + r.ms, 0) / scores.length : null };
}
async function run() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert.equal(manifest.samples.length, extended ? 24 : 6);
  if (!extended) assert.deepEqual(manifest.samples.filter(s => s.cohort === "original").map(s => s.index), [10, 11, 12]);
  const refs = new Set();
  const sampleAudios = [];
  for (const sample of manifest.samples) {
    assert.match(sample.file, /^row-\d+\.wav$/);
    const bytes = await readFile(join(directory, sample.file));
    assert.equal(sha(bytes), sample.audioSha256);
    sampleAudios.push(decodeWav(bytes));
    const ref = normalise(sample.reference);
    assert.ok(ref);
    if (sample.cohort !== "original") assert.ok(!refs.has(ref), "holdout reference repeated");
    refs.add(ref);
  }
  const verified = [];
  for (const f of spec.files) {
    const path = join(work, "models", spec.repo, f.path);
    const bytes = (await stat(path)).size;
    const actual = await hashFile(path);
    assert.equal(bytes, f.bytes, `size mismatch ${f.path}`);
    assert.equal(actual, f.sha256, `hash mismatch ${f.path}`);
    verified.push({ path: f.path, bytes, sha256: actual });
  }
  const report = {
    scope: extended ? "Mongolian-only independent 24-clip gate; not full 8-language release gate" : kind === "omni" ? "diagnostic-only; same six clips, CTC profile" : "diagnostic-only; 6 paired clips, not release gate",
    intendedPairs: extended ? 24 : 6, complete: false, releaseGateEvaluated: false,
    model: spec.repo, revision: spec.revision, dtype: spec.dtype, verified,
    environment: { node: process.version, platform: os.platform(), cpuCount: os.cpus().length, backend: "ONNX Runtime CPU" },
    dataset: { ...manifest, samples: undefined },
    profiles, rows: [],
  };
  const checkpoint = async () => {
    report.summary = Object.fromEntries((extended ? ["all", "holdout24"] : ["all", "original", "holdout"]).map(cohort => {
      const rows = report.rows.filter(r => cohort === "all" || r.cohort === cohort);
      return [cohort, Object.fromEntries(Object.keys(profiles).map(profile => [profile, summary(rows, profile)]))];
    }));
    if (extended) {
      const gateRows = report.rows.map(r => ({ index: r.index, audioSha256: r.audioSha256, reference: r.reference, output: r.greedyCtc.output.replaceAll("�", "Ϙ") }));
      const policy = LANGUAGES.find(l => l.code === "mn");
      report.mongolianGate = evaluateLanguage(policy, gateRows, report.error);
      if (report.rows.some(r => r.greedyCtc.unknownTokens > 0)) {
        report.mongolianGate.passed = false;
        report.mongolianGate.reasons.push("CTC unknown token emitted");
      }
    }
    await writeJson(outputPath, report);
  };
  await checkpoint();
  let model;
  try {
    const start = performance.now();
    if (kind === "omni") {
      const ort = await import("onnxruntime-node");
      const vocab = JSON.parse(await readFile(join(work, "models", spec.repo, "vocab.json"), "utf8"));
      const idToPiece = vocabById(vocab);
      const session = await ort.InferenceSession.create(join(work, "models", spec.repo, "model.onnx"), {
        executionProviders: ["cpu"], enableCpuMemArena: false,
      });
      const decode = async audio => {
        const result = await session.run({ audio: new ort.Tensor("float32", audio, [1, audio.length]) });
        const tensor = result.logits;
        return decodeGreedyCtc(tensor.data, tensor.dims, idToPiece);
      };
      model = Object.assign(decode, { dispose: () => session.release() });
    } else {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.allowRemoteModels = false;
      env.localModelPath = join(work, "models") + "/";
      model = await pipeline("automatic-speech-recognition", spec.repo, {
        revision: spec.revision, device: "cpu", dtype: spec.dtype, local_files_only: true,
        session_options: { enableCpuMemArena: false },
      });
    }
    report.loadMs = Math.round(performance.now() - start);
    console.log("PIN OK: model loaded", report.loadMs, "ms");
    await checkpoint();
    for (let i = 0; i < manifest.samples.length; i++) {
      const sample = manifest.samples[i];
      const row = { ...sample };
      // Alternate order so one profile is not systematically affected by warmup.
      for (const profile of i % 2 ? Object.keys(profiles).reverse() : Object.keys(profiles)) {
        const t = performance.now();
        const { text, unknownTokens } = await model(sampleAudios[i], report.profiles[profile]);
        const output = typeof text === "string" ? text.trim() : "";
        // Unknown CTC tokens are scored as one non-Mongolian letter each,
        // not silently discarded by the punctuation-insensitive normaliser.
        const quality = score(sample.reference, output.replaceAll("�", "Ϙ"));
        row[profile] = { output, ...quality, ...(unknownTokens === undefined ? {} : { unknownTokens }), ms: Math.round(performance.now() - t) };
        console.log(sample.index, profile, "CER", row[profile].cer, "ms", row[profile].ms, "rejected", row[profile].rejected);
      }
      report.rows.push(row);
      await checkpoint();
    }
    report.complete = report.rows.length === report.intendedPairs;
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
    console.error(report.error);
  } finally {
    await model?.dispose();
    await checkpoint();
    if (!report.complete || (extended && !report.mongolianGate?.passed)) process.exitCode = 1;
    console.log("diagnostic result", report.complete, report.summary);
  }
}
if (mode.startsWith("--prepare")) await prepare();
else await run();
