import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGUAGES, evaluateGate, evaluateLanguage, normalise, score, MAX_ROW_CER } from "./whisper-turbo-quality.mjs";
import { turboDecodeOptions, isDegenerateTranscript } from "../public/offline-v2/whisper-quality.mjs";

const row = (index, reference = `Би паспорт авчирсан ${index}`, output = reference) => ({
  index, audioSha256: index.toString(16).padStart(64, "0"), reference, output,
});
const rowsFor = policy => Array.from({ length: policy.minimum }, (_, index) => row(index, "AB12345678 " + index));
const mn = LANGUAGES.find(policy => policy.code === "mn");
const en = LANGUAGES.find(policy => policy.code === "en");

test("explicit deterministic decode policy limits repetition only for Mongolian and Mandarin", () => {
  for (const { code } of LANGUAGES) {
    const options = turboDecodeOptions(code);
    assert.equal(options.language, code);
    assert.equal(options.task, "transcribe");
    assert.equal(options.return_timestamps, false);
    assert.equal(options.do_sample, false);
    assert.equal(options.num_beams, 1);
    assert.equal(options.max_new_tokens, code === "hi" ? 384 : 160);
    assert.equal(options.no_repeat_ngram_size, ["mn", "zh"].includes(code) ? 4 : undefined);
    assert.equal(options.repetition_penalty, ["mn", "zh"].includes(code) ? 1.1 : undefined);
  }
  for (const language of ["mn-MN", "xx", "", undefined]) assert.throws(() => turboDecodeOptions(language));
});

test("CER uses Unicode codepoints, keeps Mongolian diacritics, Hindi marks and digits", () => {
  assert.equal(score("Өдөр 123!", "өдөр123").cer, 0);
  assert.equal(score("Ө", "О").cer, 1);
  assert.ok(score("की", "का").cer > 0);
  assert.equal(normalise("ắ"), normalise("a\u0306\u0301"));
  assert.equal(score("А", "АБВ").cer, 2);
  assert.throws(() => score("...", "test"));
});

test("rejects syllable and phrase loops but does not erase document numbers", () => {
  for (const loop of ["ээээээээээ", "хаха".repeat(6), "паспорт авчирсан, ".repeat(4)]) {
    assert.equal(isDegenerateTranscript(loop), true);
    assert.equal(score("Би паспорт авчирсан", loop).rejected, "repetition");
  }
  for (const text of ["111111111111", "121212121212", "Би паспорт авчирсан", "Тийм, тийм.", "passport number 123 passport number 456 passport number 789 passport number 012"]) {
    assert.equal(isDegenerateTranscript(text), false);
  }
  assert.equal(score("паспорт", " ").rejected, "empty");
});

test("three samples, missing or duplicated evidence, and provider failure cannot pass", () => {
  assert.equal(evaluateLanguage(mn, rowsFor(mn).slice(0, 3)).passed, false);
  assert.equal(evaluateLanguage(mn, rowsFor(mn), "HTTP 503").passed, false);
  const duplicate = rowsFor(en);
  duplicate[1] = duplicate[0];
  assert.equal(evaluateLanguage(en, duplicate).passed, false);
  assert.equal(evaluateLanguage(en, []).passed, false);
});

test("Mongolian 78.1% CER regression fails even if all requests succeeded", () => {
  const rows = rowsFor(mn).map((_, index) => {
    const ref = "монголпаспорт".repeat(84).slice(0, 998) + String(index).padStart(2, "0");
    const out = "abcdefghijklmnopqrstuvwxyz".repeat(31).slice(0, 781) + ref.slice(781);
    return row(index, ref, out);
  });
  const result = evaluateLanguage(mn, rows);
  assert.ok(Math.abs(result.meanCer - 0.781) < 1e-10);
  assert.equal(result.rejected, 0);
  assert.equal(result.passed, false);
});

test("empty or degenerate output and catastrophic individual error fail rather than disappearing", () => {
  for (const output of ["", "ээээээээээ", "zzzzzzzzzz"]) {
    const rows = rowsFor(en);
    rows[0] = row(0, undefined, output);
    const result = evaluateLanguage(en, rows);
    assert.equal(result.passed, false);
    assert.equal(result.rejected, 1);
    assert.equal(result.count, en.minimum);
  }
  const rows = rowsFor(en);
  rows[0] = row(0, "abc", "xyz");
  assert.ok(evaluateLanguage(en, rows).worstCer > MAX_ROW_CER);
  assert.equal(evaluateLanguage(en, rows).passed, false);
});

test("per-language gates cannot be masked by other languages, missing reports or pin mismatch", () => {
  const reports = LANGUAGES.map(policy => ({ code: policy.code, rows: rowsFor(policy) }));
  assert.equal(evaluateGate(reports, true), true);
  assert.equal(evaluateGate(reports, false), false);
  assert.equal(evaluateGate(reports, true, "load failed"), false);
  assert.equal(evaluateGate(reports.slice(0, 7), true), false);
  const broken = reports.map(report => report.code === "mn" ? { ...report, rows: [] } : report);
  assert.equal(evaluateGate(broken, true), false);
  assert.equal(evaluateGate([...reports.slice(0, 7), reports[0]], true), false);
});

test("macro and corpus CER both enforce the local ceiling, not rounded display values", () => {
  const policy = { ...en, minimum: 2, maxCer: 0.15 };
  // Very long bad row dominates corpus but not macro.
  const long = "abcdefghij".repeat(100);
  const altered = "k".repeat(200) + long.slice(200);
  const corpus = evaluateLanguage(policy, [row(0, "a", "a"), row(1, long, altered)]);
  assert.ok(corpus.meanCer < 0.15);
  assert.ok(corpus.corpusCer > 0.15);
  assert.equal(corpus.passed, false);
  // One short bad row dominates macro but not corpus.
  const macro = evaluateLanguage(policy, [row(0, "abc", "axc"), row(1, long, long)]);
  assert.ok(macro.meanCer > 0.15);
  assert.ok(macro.corpusCer < 0.15);
  assert.equal(macro.passed, false);
});

test("release benchmark CLI fails closed and writes an actionable report on a failed model download", () => {
  const dir = mkdtempSync(join(tmpdir(), "asad-whisper-gate-"));
  const out = join(dir, "report.json");
  try {
    const preload = "data:text/javascript," + encodeURIComponent(
      "globalThis.fetch = async () => new Response('synthetic unavailable', {status: 503});"
    );
    const result = spawnSync(process.execPath, [
      "--import", preload, fileURLToPath(new URL("./bench-whisper-turbo.mjs", import.meta.url)), dir, out,
    ], { encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(report.pinned, false);
    assert.equal(report.gatePassed, false);
    assert.match(report.pinError, /503/);
    assert.deepEqual(report.languages, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
