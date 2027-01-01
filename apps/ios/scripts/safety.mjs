// Bundled offline. No service keys, JS eval of user input, network or browser globals.
import { warnings, discrepancies } from "../../../src/audience/verify";
import { validateTranslationIntegrity, hasConversationMismatch } from "../../../src/counter/integrity";
import { validTranslation } from "../../../src/features/earbud/validated";
import { QUICK_PHRASES } from "../../../src/counter/quick-phrases";
import { hasTranscriptContent, hasUnknownTranscriptToken, wrongTranscriptScript, isDegenerateTranscript } from "../../../public/offline-v2/whisper-quality.mjs";

export function phrases(from, to) {
  return QUICK_PHRASES.filter(p => p.text[from] && p.text[to]).map(p => [p.text[from], p.text[to]]);
}
function bad(text, lang) {
  return !hasTranscriptContent(text) || hasUnknownTranscriptToken(text) ||
    wrongTranscriptScript(text, lang.split("-")[0]) || isDegenerateTranscript(text);
}
export function assess(a, b, from, to, back, fixed) {
  if (!a.trim() || !b.trim() || a.length > 500 || b.length > 1200 || from === to ||
      bad(a, from) || bad(b, to) || !validTranslation(a, b, from, to) ||
      validateTranslationIntegrity(a, b, from, to).status !== "verified") return ["무결성 검사 실패"];
  if (fixed && phrases(from, to).some(([x, y]) => x === a && y === b)) return [];
  const reasons = [...warnings(a), ...discrepancies(a, b, from, to)];
  if (!back || back === b || back.length > 1200 || bad(back, from) ||
      !validTranslation(b, back, to, from) || hasConversationMismatch(a, back, from, from) ||
      discrepancies(a, back, from, from).length) reasons.push("역번역 확인 필요");
  // No second independent translator yet. Hold risk cases even after review.
  return reasons;
}
