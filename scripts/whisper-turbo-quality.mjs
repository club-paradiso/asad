import { readFileSync } from "node:fs";
import { hasTranscriptContent, isDegenerateTranscript, wrongTranscriptScript } from "../public/offline-v2/whisper-quality.mjs";

// Provisional release ceilings, not measured population guarantees.
// The 10–12 rows from PR #209 are retained in the first sample block.
// Sample three disjoint blocks and require unique transcripts within each language.
export const LANGUAGES = [
  ["ko_kr", "ko", "ko-KR", 12, 0.15],
  ["en_us", "en", "en-US", 12, 0.15],
  ["cmn_hans_cn", "zh", "zh-CN", 12, 0.15],
  ["ru_ru", "ru", "ru-RU", 12, 0.15],
  ["mn_mn", "mn", "mn-MN", 24, 0.30],
  ["vi_vn", "vi", "vi-VN", 12, 0.20],
  ["id_id", "id", "id-ID", 12, 0.20],
  ["hi_in", "hi", "hi-IN", 12, 0.20],
].map(([config, code, tag, minimum, maxCer]) => ({ config, code, tag, minimum, maxCer }));
export const OFFSETS = [10, 50, 90];
export const MAX_ROW_CER = 0.8;

// Preserve combining marks (e.g. Hindi vowel signs), not punctuation/case/spaces.
export const normalise = text => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
export function score(reference, hypothesis) {
  const a = [...normalise(reference)];
  const b = [...normalise(hypothesis)];
  if (!hasTranscriptContent(reference)) throw new Error("Empty normalized reference");
  const edits = distance(a,b);
  const rejected = !hasTranscriptContent(hypothesis) ? "empty" : isDegenerateTranscript(hypothesis) ? "repetition" : null;
  return { edits, referenceChars: a.length, cer: edits / a.length, rejected };
}

function distance(a,b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

export function wordScore(reference, hypothesis, code) {
  const segmenter = new Intl.Segmenter(code, {granularity: "word"});
  const words = text => {
    // FLEURS Mandarin references space each Han character. Segment both
    // sides identically without merging neighbouring Latin words.
    const input = text.normalize("NFKC").toLowerCase();
    const joined = ["zh", "ja"].includes(code)
      ? input.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, "")
      : input;
    return [...segmenter.segment(joined)].filter(item => item.isWordLike).map(item => item.segment);
  };
  const a = words(reference);
  if (!a.length) throw Error("No reference words");
  return {wordEdits: distance(a, words(hypothesis)), words: a.length};
}

/** Raw outputs always count, including rejected turns. Never average only successful turns. */
export function evaluateLanguage(policy, rows, failure) {
  const reasons = [];
  if (failure) reasons.push(failure);
  if (rows.length !== policy.minimum) reasons.push(`Expected ${policy.minimum} rows, got ${rows.length}`);
  const indexes = new Set();
  const references = new Set();
  const audioHashes = new Set();
  const scores = [];
  for (const row of rows) {
    if (!Number.isInteger(row.index) || indexes.has(row.index)) reasons.push("Missing or duplicate row index");
    indexes.add(row.index);
    if (typeof row.audioSha256 !== "string" || !/^[a-f0-9]{64}$/.test(row.audioSha256) || audioHashes.has(row.audioSha256)) reasons.push("Missing or duplicate audio hash");
    audioHashes.add(row.audioSha256);
    try {
      const reference = normalise(row.reference);
      if (references.has(reference)) reasons.push("Duplicate normalized reference");
      references.add(reference);
      scores.push({...score(row.reference, row.output), ...wordScore(row.reference, row.output, policy.code)});
      if (wrongTranscriptScript(row.output,policy.code)) reasons.push("Unexpected transcript script at row " + row.index);
      if (row.unknownTokens || row.output.includes("�")) reasons.push("Unknown token");
    } catch (error) {
      reasons.push(String(error));
    }
  }
  const meanCer = scores.length ? scores.reduce((sum, row) => sum + row.cer, 0) / scores.length : null;
  const corpusCer = scores.length ? scores.reduce((sum, row) => sum + row.edits, 0) / scores.reduce((sum, row) => sum + row.referenceChars, 0) : null;
  const worstCer = scores.length ? Math.max(...scores.map(row => row.cer)) : null;
  const rejected = scores.filter(row => row.rejected).length;
  if (meanCer === null || meanCer > policy.maxCer) reasons.push("Mean CER exceeds ceiling or is missing");
  if (corpusCer === null || corpusCer > policy.maxCer) reasons.push("Corpus CER exceeds ceiling or is missing");
  if (worstCer === null || worstCer > MAX_ROW_CER) reasons.push("Worst utterance CER exceeds ceiling or is missing");
  if (rejected) reasons.push(`${rejected} empty or repetitive transcripts`);
  const wer = scores.length ? scores.reduce((sum,r) => sum + r.wordEdits, 0) / scores.reduce((sum,r) => sum + r.words, 0) : null;
  // Provisional guardrail for gross word loss. Never relax the CER gate.
  const maxWer = policy.code === "mn" ? 0.65 : policy.maxCer === 0.15 ? 0.45 : 0.5;
  if (wer === null || wer > maxWer) reasons.push("Corpus WER exceeds ceiling or is missing");
  return { passed: !reasons.length, wer, maxWer, reasons, meanCer, corpusCer, worstCer, rejected, minimum: policy.minimum, maxCer: policy.maxCer, count: rows.length };
}

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

/**
 * Release qualification as the app enforces it (src/providers/offline/runtime.ts).
 * Returns null when the qualification was recorded for a different pinned
 * revision: the gate then fails closed instead of treating nothing as released.
 */
export function releasedTags() {
  const qualification = readJson("../src/providers/offline/asr-qualification.json");
  const models = readJson("../src/providers/offline/models.json");
  return qualification.revision === models.speechTurbo?.revision ? qualification.qualified : null;
}

/**
 * Release gate. Every language must be measured in full (no missing, duplicate
 * or short reports, no run failure). Languages the app releases must pass
 * every unchanged quality ceiling. Languages the app keeps blocked are still
 * scored and reported, but their quality alone does not block the build,
 * because the runtime refuses them (TURBO_QUALITY_MESSAGE). Promoting a
 * language into asr-qualification.json makes its ceilings binding again.
 */
export function evaluateGate(languages, pinned, loadError, released = releasedTags()) {
  if (pinned !== true || loadError || !Array.isArray(released)) return false;
  const releasedSet = new Set(released.map(tag => tag.toLowerCase()));
  return languages.length === LANGUAGES.length &&
    LANGUAGES.every(policy => {
      const matches = languages.filter(language => language.code === policy.code);
      if (matches.length !== 1) return false;
      const [report] = matches;
      if (report.failure || report.rows?.length !== policy.minimum) return false;
      if (!releasedSet.has(policy.tag.toLowerCase())) return true;
      return evaluateLanguage(policy, report.rows, report.failure).passed;
    });
}

/** Which languages are released, for reports and annotations. */
export const isReleased = (tag, released = releasedTags()) =>
  Array.isArray(released) && released.some(value => value.toLowerCase() === tag.toLowerCase());
