import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { normalise, OFFSETS, LANGUAGES } from "./whisper-turbo-quality.mjs";
import { PILOT } from "./asr-coverage.mjs";
import { pathToFileURL } from "node:url";

const fixturePins = JSON.parse(await readFile(new URL("./asr-fixtures.json",import.meta.url),"utf8"));
export function fixtureDigest(rows) {
  return createHash("sha256").update(JSON.stringify(rows.map(r=>[r.index,r.id,r.reference,r.audioSha256]))).digest("hex");
}
export function verifyFixture(code, rows) {
  if (fixtureDigest(rows) !== fixturePins[code]) throw Error("FLEURS fixture changed for " + code);
}

export function decodeWav(buffer) {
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
    if (body + size > buffer.length) throw new Error("Truncated WAV chunk");
    if (id === "fmt ") {
      if (size < 16) throw new Error("Invalid WAV format chunk");
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      rate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (!channels || !rate || rate < 8000 || rate > 192000 ||
          !((format === 1 && bits === 16) || (format === 3 && bits === 32)) ||
          size % (channels * (bits / 8)) !== 0) throw new Error("Unsupported WAV format");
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
      return Float32Array.from({ length: Math.floor(frames / ratio) }, (_, i) => {
        const at = i * ratio;
        const lo = Math.floor(at);
        const hi = Math.min(lo + 1, frames - 1);
        return mono[lo] + (mono[hi] - mono[lo]) * (at - lo);
      });
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

export async function samples({ config, minimum, split = "validation" }, cache, offline = false) {
  async function fetchCached(name, url) {
    const file = join(cache, config, name);
    if (offline) return readFile(file);
    await mkdir(dirname(file), { recursive: true });
    const response = await fetch(url, {signal: AbortSignal.timeout(60000), credentials:"omit"});
    if (!response.ok) throw Error(config + "/" + name + " HTTP " + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(file, bytes);
    return bytes;
  }
  // The FLEURS validation split is within the rows API scan limit. Spread
  // requests across disjoint blocks, retain original 10–12 rows where unique.
  const result = [];
  const seen = new Set();
  const hashes = new Set();
  const perBlock = minimum / OFFSETS.length;
  for (const offset of OFFSETS) {
    let count = 0;
    const url = `https://datasets-server.huggingface.co/rows?dataset=google%2Ffleurs&config=${config}&split=${split}&offset=${offset}&length=${perBlock + 8}`;
    const { rows } = JSON.parse(await fetchCached(offset + ".json", url));
    if (!Array.isArray(rows)) throw new Error(`Invalid FLEURS rows for ${config}`);
    for (const { row, row_idx: index } of rows) {
      if (count === perBlock) break;
      if (!row || !Number.isInteger(index) || index < offset || index >= offset + perBlock + 8 ||
          typeof row.transcription !== "string") throw new Error(`Invalid FLEURS sample metadata for ${config}`);
      const key = normalise(row.transcription);
      if (!key || seen.has(key)) continue;
      const source = Array.isArray(row.audio) ? row.audio[0] : row.audio;
      const asset = new URL(source.src);
      if (asset.protocol !== "https:" || !asset.hostname.endsWith(".huggingface.co")) throw Error("Unexpected audio host");
      const bytes = await fetchCached(index + ".wav", asset);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hashes.has(hash)) continue;
      const pcm = decodeWav(bytes);
      // Reject corrupt or oversized Whisper windows, rather than evaluating
      // silent/truncated input against a complete reference.
      if (!pcm.length || pcm.length > 30 * 16000 || !pcm.some(value => Number.isFinite(value) && value !== 0) || !pcm.every(Number.isFinite)) {
        throw new Error(`Invalid FLEURS audio for ${config} row ${index}`);
      }
      seen.add(key);
      hashes.add(hash);
      count++;
      result.push({ index, id: row.id, reference: row.transcription, audio: pcm, audioSha256: hash });
    }
    if (count !== perBlock) throw new Error(`Insufficient unique samples for ${config} at offset ${offset}: ${count}/${perBlock}`);
  }
  const release = LANGUAGES.find(p => p.config === config);
  if (release) verifyFixture(release.code, result);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cache = process.argv[2];
  const policies = process.argv[3] === "pilot" ? PILOT.filter(p => !process.argv[4] || process.argv.slice(4).includes(p.code)) : LANGUAGES;
  for (const policy of policies) {
    try {
      console.log(policy.code, (await samples(policy, cache)).length);
    } catch (error) { console.error(error); process.exitCode = 1; }
  }
}
