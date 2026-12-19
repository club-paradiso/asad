// Shared by the browser worker, server transcript guard and CPU benchmark.
// Generation settings are explicit so CI measures the production decoder.
const languages = new Set(["ko", "en", "zh", "ru", "mn", "vi", "id", "hi"]);

export function turboDecodeOptions(language) {
  if (!languages.has(language)) throw new Error("Unsupported Whisper Turbo language");
  return {
    language, task: "transcribe", return_timestamps: false,
    // Hindi exceeded the common 160-token cap on long utterances in the
    // pinned evaluation. Keep the higher cap limited to this locale.
    // Hindi remains unqualified for automatic use until independent validation.
    max_new_tokens: language === "hi" ? 384 : 160, do_sample: false, num_beams: 1,
    // Mitigate runaway token repetition. Mandarin passed the original and
    // independently pinned validation cohorts. Mongolian remains blocked.
    ...(["mn", "zh"].includes(language) ? { repetition_penalty: 1.1, no_repeat_ngram_size: 4 } : {}),
  };
}

/** U+FFFD indicates decoding loss, never a verified transcript. */
export const hasUnknownTranscriptToken = text => text.includes("\uFFFD");

/** Silences/punctuation-only output are not usable speech. */
export const hasTranscriptContent = text => /[\p{L}\p{N}]/u.test(text.normalize("NFKC"));

/** Reject obvious letter/syllable/phrase loops, not legitimate repeated digits. */
export function isDegenerateTranscript(text) {
  const normalized = text.normalize("NFC").toLowerCase();
  const compact = normalized.replace(/\s+/gu, "");
  if (/(\p{L})\1{9,}/u.test(compact)) return true;
  if (/([\p{L}\p{M}]{2,4})\1{5,}/u.test(compact)) return true;
  // Longer whitespace-delimited phrase loops, allowing punctuation between
  // repeated words. Four repetitions are required to avoid ordinary emphasis.
  const words = normalized.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  for (let start = 0; start < words.length; start++) {
    for (let width = 2; width <= 8 && start + 4 * width <= words.length; width++) {
      const phrase = words.slice(start, start + width).join(" ");
      if (phrase.length < 8 || !/\p{L}/u.test(phrase)) continue;
      if ([1, 2, 3].every(i => words.slice(start + i * width, start + (i + 1) * width).join(" ") === phrase)) return true;
    }
  }
  return false;
}

// A Hindi utterance in Arabic script is unusable as a Hindi transcript.
// Tolerate short names, Latin abbreviations, numbers and code switching.
export function wrongTranscriptScript(text, code) {
  const expected = {hi:/\p{Script=Devanagari}/u, mn:/\p{Script=Cyrillic}/u, ru:/\p{Script=Cyrillic}/u,
    ko:/\p{Script=Hangul}/u, zh:/\p{Script=Han}/u, en:/\p{Script=Latin}/u,
    vi:/\p{Script=Latin}/u, id:/\p{Script=Latin}/u}[code];
  if (!(expected instanceof RegExp)) return false;
  const letters = text.normalize("NFC").match(/\p{L}/gu) ?? [];
  if (letters.length < 8 || letters.some(c=>expected.test(c))) return false;
  // Preserve ASCII names and document identifiers in non-Latin speech.
  return letters.some(c=>!/[A-Za-z]/.test(c));
}
