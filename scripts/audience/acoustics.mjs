// CPU Node inference with the pinned q8 pack and 50ms PCM frames through the
// production local segmenter. Not a browser, live microphone or room recording.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { pipeline, env } from "@huggingface/transformers";
import { decodeWav } from "../asr-fleurs.mjs";
import { addColoredNoise } from "../asr-noise.mjs";
import { score } from "../whisper-turbo-quality.mjs";
import { localRuntime } from "../../src/providers/offline/runtime.ts";
import { LocalSpeechProvider } from "../../src/providers/offline/speech.ts";
const [root, fixtures] = process.argv.slice(2);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const meta = await readFile(resolve(fixtures, "rows.json"));
assert.equal(
  hash(meta),
  process.argv.includes("--holdout")
    ? "90155b11ef9c2acce19ef779610cb65c56edc4090831bf52977d81055a851651"
    : "ef0d1aacf545b527dc4ad07379938182f184a993f6d630c1f4380d38a6aecf9b",
);
const rows = JSON.parse(meta);
const native = process.argv.includes("--native");
const { speech } = JSON.parse(await readFile("src/providers/offline/models.json", "utf8"));
const weights = resolve(root, speech.repo, speech.revision);
if (!native)
  for (const f of speech.files) assert.equal(hash(await readFile(resolve(weights, f.path))), f.sha256);
env.allowRemoteModels = false;
const run = native
  ? null
  : await pipeline("automatic-speech-recognition", weights, {
      local_files_only: true,
      device: "cpu",
      dtype: "q8",
      session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
    });
const conditions = {
  clean: (x) => x,
  quiet: (x) => x.map((y) => y * 0.25),
  echo: (x) => x.map((y, i) => (y + 0.4 * (x[i - 1920] ?? 0)) / 1.4),
  noise10: (x, seed) => addColoredNoise(x, 10, seed + 1),
};
const results = {};
localRuntime.snapshot = () => ({ speech: { status: "ready" } });
localRuntime.run = async (_, input) => ({
  text: (
    await run(input, { language: "ko", task: "transcribe", return_timestamps: false, max_new_tokens: 96 })
  ).text,
  reply: {},
});
localRuntime.record = () => {};
try {
  for (const [mode, fn] of Object.entries(conditions)) {
    let lost = 0,
      edits = 0,
      referenceChars = 0,
      blank = 0,
      rejected = 0;
    const times = [];
    for (const [id, row] of rows.entries()) {
      const raw = await readFile(resolve(fixtures, row.path));
      assert.equal(hash(raw), row.sha);
      const audio = fn(decodeWav(raw), id);
      let drops = 0;
      const host = new LocalSpeechProvider({
        audience: {
          profile: "economy",
          recognize: native
            ? async (samples, signal) => {
                const response = await fetch("http://127.0.0.1:18732/speech", {
                  method: "POST",
                  redirect: "error",
                  signal,
                  headers: {
                    "Content-Type": "application/octet-stream",
                    Authorization: "Bearer " + process.env.ASAD_FIELD_TOKEN,
                  },
                  body: samples,
                });
                assert.equal(response.status, 200);
                return (await response.json()).text;
              }
            : undefined,
          echoGuard: process.argv.includes("--reduce-echo"),
          onPressure: (_, n) => {
            drops = n;
          },
        },
      });
      await host.connect();
      const text = [];
      let failed;
      host.onError((error) => {
        failed = error;
      });
      host.onStable((t) => text.push(t));
      const start = performance.now();
      for (let j = 0; j < audio.length + 16000; j += 800) {
        const frame = new Int16Array(800);
        for (let i = 0; i < 800; i++)
          frame[i] = Math.round(Math.min(1, Math.max(-1, audio[j + i] ?? 0)) * 32767);
        host.sendAudio(frame.buffer);
      }
      // The single-flight queue can start another run as one settles.
      while (host.running) await host.running;
      await host.disconnect();
      if (failed) throw failed;
      lost += drops;
      times.push(Math.round(performance.now() - start));
      const s = score(row.reference, text.join(" "));
      edits += s.edits;
      referenceChars += s.referenceChars;
      if (s.rejected) rejected++;
      if (!text.length) blank++;
    }
    times.sort((a, b) => a - b);
    results[mode] = {
      n: rows.length,
      edits,
      referenceChars,
      cer: +(edits / referenceChars).toFixed(4),
      blank,
      rejected,
      lost,
      processingMsP50: (times[11] + times[12]) / 2,
      processingMsP95: times[22],
    };
    console.error(mode, results[mode].cer, results[mode].blank);
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  await run?.dispose();
}
