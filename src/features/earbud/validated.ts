import { lostReference, quantityText } from "./conversation";
import { hasConversationMismatch } from "@/counter/integrity";
import { knownPhrase } from "@/counter/phrase-match";
import { checkCandidate } from "./ensemble/decision";
import { earbudPairProblem, usesAsadTranslation } from "./language-pairs";

// Apply the same basic checks to device, server and replay paths.
export function validTranslation(text: string, translated: string, source: string, target: string) {
  if (earbudPairProblem(source, target) || !text.trim() || text.length > 500) return false;
  const normalize = (s: string) => s.toLowerCase().replace(/[\p{P}\s]/gu, "");
  if (/[<>{}]|https?:\/\//i.test(translated)) return false;
  // Spanish "No." is also the exact English answer. Only allow an echo
  // when the fixed bilingual table independently confirms the wording.
  if (normalize(text) === normalize(translated)) return knownPhrase(text, source, target) === translated;
  if (usesAsadTranslation(source, target)) {
    if (lostReference(text, translated)) return false;
    // Compare equivalent spoken quantities semantically. Only digits present
    // in the actual source may require a literal token in the final gate.
    const normalizedTarget = quantityText(translated);
    if (hasConversationMismatch(quantityText(text), normalizedTarget, source, target)) return false;
    return checkCandidate(text, normalizedTarget, target).ok;
  }
  if (source === "mn-MN" && hasConversationMismatch(text, translated, source, target)) return false;
  return checkCandidate(text, translated, target).ok;
}
