import { needsCheck, numericDifference } from "./notice";
import type { Channel, Translate } from "./publisher";
import { hasConversationMismatch } from "@/counter/integrity";

export type Comparison = { lang: string; reasons: string[]; alternative?: string; back?: string };
const markers = [
  ["조건", /경우|다면|으면|면(?:\s|$)|때에만|한해서|에만|\b(?:if|only|provided|unless|when)\b/iu],
  ["예외", /예외|제외|다만|빼고|이외|\b(?:except|unless|excluding|besides)\b/iu],
  [
    "부정·제한",
    /않|없|아닙|아니|금지|불가|마세|못(?:하|해|\s)|안\s*(?:되|돼|됩|하)|\b(?:never|no|not|cannot|without)\b|n't\b/iu,
  ],
  [
    "고유명사",
    /[가-힣]{2,5}\s*(?:교수|목사|박사|선생님|대표님|위원장|대학교|교회)|\b(?:Mr|Mrs|Dr|Prof)\.|\b[A-Z]{2,10}\b/u,
  ],
  ["정정", /정정|취소|변경|아니라|바뀌|대신|\b(?:changed|cancelled|instead|correction)\b/iu],
] as const;
export function warnings(text: string) {
  const list: string[] = markers.filter(([, r]) => r.test(text)).map(([name]) => name);
  if (needsCheck(text)) list.push("주요 안내");
  return list;
}
// Compare associations, not just a bag of numbers. Conservative alerts are
// intentional. Operators can approve a valid reorder or number written as words.
const roles = [
  ["성인", "성인|어른|adults?"],
  ["어린이", "아동|어린이|아이|children|child"],
  ["학생", "학생|students?"],
  ["보호자", "보호자|guardians?"],
  ["신청인", "신청인|신청자|applicants?"],
  ["직원", "직원|staff"],
  ["외국인", "외국인|foreigners?"],
  ["창구", "창구|counter|desk"],
  ["정문", "정문|main gate"],
  ["동문", "동문|east gate"],
];
const units = [
  ["원", "원|won|krw"],
  ["달러", "달러|dollars?|usd"],
  ["장", "장|부|copies|copy|sheets?"],
  ["인원", "명|people|persons?"],
  ["기간(일)", "일|days?"],
  ["기간(월)", "개월|months?"],
  ["기간(년)", "년|years?"],
  ["거리", "km|킬로미터|kilomet(?:er|re)s?"],
  ["무게", "kg|킬로그램|kilograms?"],
  ["층", "층|(?:st|nd|rd|th)? ?floor"],
];
function linked(text: string) {
  const s = text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  const result: string[] = [];
  for (const [k, pattern] of roles) {
    for (const m of s.matchAll(
      new RegExp("(?:^|[^a-z])(?:" + pattern + ")(?![a-z])[^0-9,;.!?]{0,14}([0-9]+)", "gu"),
    ))
      result.push(k + " " + m[1]);
  }
  for (const [k, pattern] of units) {
    for (const m of s.matchAll(new RegExp("([0-9]+)\\s*(?:" + pattern + ")(?![a-z])", "gu")))
      result.push(k + " " + m[1]);
  }
  return result.sort().join("|");
}
const compare = (a: string, b: string) =>
  a.toLowerCase().replace(/[\p{P}\s]/gu, "") === b.toLowerCase().replace(/[\p{P}\s]/gu, "");
export function discrepancies(a: string, b: string, source: string, target: string) {
  if (!b) return ["번역 누락 또는 기존 무결성 검사 실패"];
  const reasons: string[] = [];
  if (numericDifference(a, b)) reasons.push("숫자 대조");
  if ([source, target].every((t) => /^(en|ko)(-|$)/.test(t))) {
    if (/\d/.test(a) && linked(a) !== linked(b)) reasons.push("대상별 수량·단위 대조");
    for (const [name, r] of markers) if (r.test(a) !== r.test(b)) reasons.push(name + " 대조");
  }
  return reasons;
}
async function bounded(run: Translate, value: string, signal: AbortSignal) {
  if (signal.aborted) return "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const timeout = new Promise<string>((resolve) => {
      ctrl.signal.addEventListener("abort", () => resolve(""), { once: true });
      timer = setTimeout(stop, 6000);
    });
    const draft = (await Promise.race([timeout, run(value, ctrl.signal)])).trim();
    return draft.length > 1200 || draft === value ? "" : draft;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

// These fields never become part of a Caption or a server request to the room.
export async function inspect(
  channel: Channel,
  original: string,
  value: string,
  source: string,
  lang: string,
  signal: AbortSignal,
  usedReserve = false,
  meter?: import("./tinyasr/metrics").Timings,
): Promise<Comparison> {
  const reasons = [...warnings(original), ...discrepancies(original, value, source, lang)];
  if (usedReserve) reasons.push(value ? "기본 번역 보류 · 보조 엔진 사용" : "두 번역 모두 보류");
  if (!reasons.length || channel.manual || signal.aborted) return { lang, reasons };
  const reverse = async () => {
    const start = meter?.enabled ? performance.now() : undefined;
    const back = await bounded(channel.reverse, value, signal);
    if (start !== undefined) meter?.add("reverse", performance.now() - start);
    return back;
  };
  const [alternative, back] = await Promise.all([
    channel.reserve && !usedReserve ? bounded(channel.reserve.forward, original, signal) : undefined,
    value ? reverse() : undefined,
  ]);
  if (!usedReserve && channel.reserve && (!alternative || !compare(value, alternative)))
    reasons.push(alternative ? "두 엔진의 표현이 다름" : "보조 엔진 확인 실패");
  if (value && !back) reasons.push("역번역 확인 실패");
  if (
    back &&
    (hasConversationMismatch(original, back, source, source) ||
      discrepancies(original, back, source, source).length)
  )
    reasons.push("역번역 의미 대조 필요");
  return { lang, reasons, alternative, back };
}
