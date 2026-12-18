import { airportPhrase } from "./airport-phrases";
import { travel } from "./travel";
import { QUICK_PHRASES } from "./quick-phrases";

const everyday = [
  ["예약이 있어요.", "I have an appointment."],
  ["예약이 없어요.", "I don't have an appointment."],
  ["예약을 변경하고 싶어요.", "I'd like to reschedule my appointment."],
  ["어디에서 기다리면 되나요?", "Where should I wait?"],
  ["어떤 서류가 필요한가요?", "What documents do I need?"],
  ["여권을 잃어버렸어요.", "I lost my passport."],
  ["얼마예요?", "How much is it?"],
  ["카드로 결제할 수 있나요?", "Can I pay by card?"],
  ["영수증을 주세요.", "Could I have a receipt, please?"],
  ["화장실이 어디예요?", "Where is the restroom?"],
  ["가장 가까운 역이 어디예요?", "Where is the nearest station?"],
  ["이 버스는 공항에 가나요?", "Does this bus go to the airport?"],
  ["천천히 말씀해 주세요.", "Please speak slowly."],
  ["조금 더 크게 말씀해 주세요.", "Could you speak a little louder?"],
  ["지도에서 보여 주시겠어요?", "Could you show me on the map?"],
  ["길을 잃었어요.", "I'm lost."],
];

const entries: Record<string, string>[] = [
  ...everyday.map(([ko, en]) => ({ "ko-KR": ko, "en-US": en })),
  ...travel.map(([, , ko, en]) => ({ "ko-KR": ko, "en-US": en })),
  ...QUICK_PHRASES.map(({ text }) => text),
];

export function preparedExamples(source: string, target: string) {
  return entries.filter(row => row[source] && row[target]).map(row => row[source]);
}

// Match a whole utterance. Never drop a number, negation, or extra clause.
function key(text: string) {
  return text.normalize("NFC").trim().replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ").replace(/[.!?。？！؟]+$/u, "").trim().toLowerCase();
}

export function knownPhrase(text: string, source: string, target: string) {
  const input = key(text);
  if (!input || source === target) return;
  return airportPhrase(input, source, target) ?? entries.find(row => row[source] && row[target] && key(row[source]) === input)?.[target];
}
