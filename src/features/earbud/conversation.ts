import { usesAsadTranslation } from "./language-pairs";

export const scenes = {
  auto: "자동", travel: "여행", business: "비즈니스", everyday: "일상", counter: "민원", worship: "예배",
};
export type Scene = keyof typeof scenes;

type Pair = readonly [string, string];
// Short, exact utterances only. Never concatenate conversation history into
// a model input. A previous topic expires after a single follow-up.
const common: Pair[] = [
  ["Hang on a sec", "잠깐만요"], ["Give me a sec", "잠깐만 기다려 주세요"],
  ["Could you say that again", "다시 한 번 말씀해 주실래요"],
  ["I'm on my way", "지금 가고 있어요"], ["I'm running late", "조금 늦을 것 같아요"],
  ["I'm gonna be late", "늦을 것 같아요"], ["How much", "얼마죠"],
  ["My bad", "제 실수예요"], ["Got it", "알겠어요"], ["I'm good, thanks", "괜찮아요, 감사합니다"],
  ["I didn't book", "예약 안 했어요"], ["I booked", "예약했어요"],
  ["I haven't paid yet", "아직 결제하지 않았어요"], ["I already paid", "이미 결제했어요"],
  ["What about tomorrow", "내일은 어때요"], ["Sounds good", "좋아요"],
];
const special: Record<Scene, Pair[]> = {
  auto: [],
  travel: [["I need to check out", "체크아웃해야 해요"], ["The gate", "탑승구요"], ["Where's the gate", "탑승구가 어디죠"], ["Any delays", "연착됐나요"]],
  business: [["Let's postpone it", "일정을 미루죠"], ["Can we move it up", "일정을 앞당길 수 있을까요"], ["The minutes", "회의록이요"]],
  everyday: [["Count me in", "저도 할게요"], ["What's up", "무슨 일이에요"], ["The gate", "대문이요"]],
  counter: [["The application", "신청서요"], ["Any openings", "예약 가능한 시간이 있나요"], ["The original", "원본이요"]],
  worship: [["The service", "예배요"], ["Let us pray", "기도하겠습니다"], ["Please be seated", "자리에 앉아 주세요"]],
};

const key = (value: string) => value.trim().toLowerCase().replace(/[’‘]/g, "'")
  .replace(/\s+/g, " ").replace(/[.!?。？！]+$/u, "").trim();

export function inferScene(value: string): Scene {
  const matches: Scene[] = [];
  if (/\b(airport|flight|boarding|luggage|airline|hotel|room key)\b|항공편|비행기|탑승구|공항|호텔/i.test(value)) matches.push("travel");
  if (/\b(meeting|agenda|proposal)\b|회의|안건/i.test(value)) matches.push("business");
  if (/\b(visa|immigration|residence permit)\b|체류|출입국|비자/i.test(value)) matches.push("counter");
  if (/\b(sermon|worship|church|hymn)\b|교회|예배|찬송/i.test(value)) matches.push("worship");
  return matches.length === 1 ? matches[0] : "auto";
}

export function conversationalPhrase(raw: string, source: string, target: string, scene: Scene) {
  if (!usesAsadTranslation(source, target)) return;
  // Keep the spelling supplied by the speaker. No guess at a romanization.
  const name = raw.trim().match(source === "en-US"
    ? /^My name is ([A-Z][a-zA-Z'-]{1,30}(?: [A-Z][a-zA-Z'-]{1,30}){0,3})[.]?$/u
    : /^제 이름은 ([가-힣]{2,6})입니다[.]?$/u);
  if (name) return source === "en-US" ? `제 이름은 ${name[1]}입니다.` : `My name is ${name[1]}.`;
  const input = key(raw);
  const from = source === "en-US" ? 0 : 1;
  const pair = [...special[scene], ...common].find(line => key(line[from]) === input);
  if (!pair) return;
  const question = /[?？]$/.test(raw.trim()) || /^(where|what|how|could|can|any)\b/i.test(pair[0]);
  return pair[1 - from] + (question ? "?" : ".");
}

// A localized station or organization name is valid. Confusing two known
// destinations, or dropping a booking reference, is not.
const landmarks = [
  /서울\s*역|\bseoul station\b/i, /부산\s*역|\bbusan station\b/i,
  /인천\s*(?:국제\s*)?공항|\bincheon (?:international )?airport\b/i,
  /김포\s*(?:국제\s*)?공항|\bgimpo (?:international )?airport\b/i,
  /제주\s*(?:국제\s*)?공항|\bjeju (?:international )?airport\b/i,
  /하이\s*코리아|\bhi\s*korea\b/i, /유엔|국제\s*연합|\bunited nations\b/i,
];
export function lostReference(a: string, b: string) {
  const korean = /[가-힣]/.test(a) ? a : b;
  const english = korean === a ? b : a;
  if (/탑승\s*(?:구|게이트)|게이트/.test(korean) && !/\bgates?\b/i.test(english)) return true;
  if (/탑승\s*권/.test(korean) !== /\bboarding (?:pass(?:es)?|cards?)\b/i.test(english)) return true;
  if (/\bboarding gate\b/i.test(english) && !/탑승\s*구|게이트/.test(korean)) return true;
  if (landmarks.some(re => re.test(a) !== re.test(b))) return true;
  const codes = (text: string) => Array.from(text.toUpperCase().matchAll(/(?<![A-Z0-9])[A-Z]{2,4}-?\d{2,6}(?![A-Z0-9])/g))
    .map(m => m[0].replace(/[- ]/g, "")).filter(s => !/^(KRW|USD|JPY|CNY|EUR|GBP|RMB)\d/.test(s)).sort().join(",");
  return codes(a) !== codes(b);
}

// Normalize only in the validation copy, immediately before concrete units.
// Lone words such as Korean '한' or English 'one' stay untouched.
const counts: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
  일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9,
  십: 10, 십오: 15, 이십: 20, 삼십: 30, 사십: 40, 오십: 50, 육십: 60,
};
export function quantityText(raw: string) {
  return raw.replace(/(?<![\p{L}\d-])([a-z]+)(?=\s+(?:tickets?|rooms?|guests?|people|passengers?|minutes?|hours?|bags?|dollars?)\b)/giu,
    (word, _, start) => {
      if (/(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\s+$/i.test(raw.slice(0, start))) return word;
      return Object.hasOwn(counts, word.toLowerCase()) ? String(counts[word.toLowerCase()]) : word;
    })
    .replace(/(?<![가-힣\d])(다섯|여섯|일곱|여덟|아홉|십오|이십|삼십|사십|오십|육십|[한두세네열십])\s*(?=장|매|명|사람|개|분|시간|달러)/gu,
      (_, word) => String(counts[word]))
    .replace(/(?<![가-힣\d])([일이삼사오육칠팔구])\s+(?=분(?:[\s.,?!]|간|만|후|뒤|쯤|$))/gu,
      (_, word) => String(counts[word]));
}
