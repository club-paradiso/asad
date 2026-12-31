import type { ScriptRow } from "./script";

type Profile = { title: string; prompt: string; terms: Record<string, string>; focus: RegExp };
export const profiles = {
  general: { title: "일반", prompt: "전체 발표에 공통 검사를 적용합니다.", terms: {}, focus: /(?!)/ },
  church: {
    title: "예배·설교",
    prompt: "성경 권·장·절과 인용 범위를 확인하세요. 인용문은 검수한 원고에서만 대조하세요.",
    focus: /\d+\s*장\s*\d+\s*절|\d+:\d+|본문|말씀|성경|\bverse\b/i,
    terms: {
      베드로전서: "1 Peter",
      베드로후서: "2 Peter",
      요한복음: "Gospel of John",
      요한일서: "1 John",
      창세기: "Genesis",
      출애굽기: "Exodus",
      로마서: "Romans",
      성령: "Holy Spirit",
      은혜: "grace",
      구원: "salvation",
      부활: "resurrection",
      설교: "sermon",
      세례: "baptism",
      예배: "worship",
      성찬: "Communion",
    },
  },
  immigration: {
    title: "출입국·행정",
    prompt: "서류명과 원본·사본, 체류자격, 기한, 조건을 원문과 대조하세요. 개인정보는 공유하지 마세요.",
    focus: /[A-Z]-?\d|서류|비자|수수료|신고|허가|면제|visa|permit/i,
    terms: {
      체류자격: "status of stay",
      체류기간: "period of stay",
      외국인등록증: "residence card",
      여권: "passport",
      신청인: "applicant",
      대리인: "representative",
      원본: "original",
      사본: "copy",
      방문예약: "visit reservation",
      발급: "issuance",
      연장: "extension",
      면제: "exemption",
      출국: "departure",
      입국: "entry",
    },
  },
  education: {
    title: "교육·강의",
    prompt: "정의, 가설, 인용 출처와 수치 단위를 구분하세요.",
    focus: /정의|실험|과제|인용|시험|논문|\btheorem\b/i,
    terms: {
      가설: "hypothesis",
      독립변수: "independent variable",
      종속변수: "dependent variable",
      표본: "sample",
      상관관계: "correlation",
      인과관계: "causation",
      이론: "theory",
      "제출 기한": "submission deadline",
      학점: "credit",
    },
  },
  conference: {
    title: "회의·컨퍼런스",
    prompt: "제안과 확정된 결정, 담당자, 다음 일정을 대조하세요.",
    focus: /마감|담당|제안|발표자|다음 회의|의결|취소|chair|vote|agenda/i,
    terms: {
      정족수: "quorum",
      안건: "agenda item",
      가결: "adopted",
      부결: "rejected",
      기권: "abstention",
      의장: "chair",
      합의: "agreement",
      보류: "deferred",
      만장일치: "unanimous",
      질의응답: "Q&A",
    },
  },
  tourism: {
    title: "관광·행사",
    prompt: "집결 시간, 출발 장소와 변경 사항은 검토 후 중요 안내에 고정하세요.",
    focus: /도착|예약|탑승|출발|집결|meeting point|departure/i,
    terms: {
      집결지: "meeting point",
      출구: "exit",
      매표소: "ticket office",
      탑승구: "boarding gate",
      환승: "transfer",
      입장권: "admission ticket",
      주차장: "parking lot",
      정문: "main gate",
      동문: "east gate",
    },
  },
  medical: {
    title: "의료 안내 · 매 문장 검토",
    prompt:
      "비식별 안내만 사용하세요. 의료진 또는 담당 통역사가 원문과 번역을 대조해 매번 승인해야 합니다. 환자별 진료 정보는 공유하지 마세요.",
    focus: /[\s\S]/,
    terms: {
      접수: "registration",
      진료실: "consultation room",
      대기실: "waiting room",
      병동: "ward",
      외래: "outpatient",
      통역사: "interpreter",
      검사실: "examination room",
      수납: "payment",
      예약: "appointment",
    },
  },
} satisfies Record<string, Profile>;
export type Mode = keyof typeof profiles;
export function guidance(mode: Mode, text: string, rows: ScriptRow[] = []) {
  const profile: Profile = profiles[mode];
  const normalized = text.toLowerCase();
  const terms = Object.entries(profile.terms).filter(
    ([ko, en]) => text.includes(ko) || normalized.includes(en.toLowerCase()),
  );
  const relevant = terms.map(([ko, en]) =>
    rows.findIndex((r) => r.original.includes(ko) || r.original.toLowerCase().includes(en.toLowerCase())),
  );
  const passage =
    mode === "church"
      ? text.match(/[가-힣]{2,10}\s*\d+\s*장\s*\d+\s*절|[1-3]?\s*[A-Z][a-z]+\s+\d+:\d+/u)?.[0]
      : undefined;
  const exact = passage
    ? rows.findIndex((r) => r.original.replaceAll(" ", "").includes(passage.replaceAll(" ", "")))
    : -1;
  const sources = Array.from(new Set([exact, ...relevant]))
    .filter((i) => i >= 0)
    .slice(0, 3)
    .map((i) => ({ row: i + 1, text: rows[i].original }));
  return { hold: !!terms.length || profile.focus.test(text), terms, sources, passage };
}
