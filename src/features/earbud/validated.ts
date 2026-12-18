import { checkCandidate } from "./ensemble/decision";
import { earbudPairProblem } from "./language-pairs";

// Apply the same basic checks to device, server and replay paths.
export function validTranslation(text: string, translated: string, source: string, target: string) {
  if (earbudPairProblem(source, target) || !text.trim() || text.length > 500) return false;
  const normalize = (s: string) => s.toLowerCase().replace(/[\p{P}\s]/gu, "");
  if (normalize(text) === normalize(translated) || /[<>{}]|https?:\/\//i.test(translated)) return false;
  return checkCandidate(text, translated, target).ok;
}
