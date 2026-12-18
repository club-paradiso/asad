/**
 * Whisper sometimes falls into a loop and emits one character or syllable over
 * and over (seen on Mongolian FLEURS clips: "…ээээээээ…"). Showing that to a
 * visitor or interpreter as if it were what someone said is worse than saying
 * recognition failed, so both Whisper paths treat it as a failure.
 */
export function isDegenerateTranscript(text: string): boolean {
  const compact = text.replace(/\s+/gu, "");
  if (compact.length < 12) return false;
  // The same character 10+ times in a row.
  if (/(.)\1{9,}/u.test(compact)) return true;
  // A short unit (2–4 characters) repeated 6+ times in a row.
  return /(.{2,4})\1{5,}/u.test(compact);
}
