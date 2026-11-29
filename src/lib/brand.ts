/**
 * Brand constants.
 *
 * The service is called ASAD, short for 아무튼서로알아들었으면된거아닌가요.
 * Since the 2026-11 airmail redesign the voice is plain and exact: the name
 * keeps its origin, but the product no longer shrugs at errors. It treats a
 * message crossing a language border like international airmail, labelled in
 * both languages, with the risky contents declared for a person to check.
 *
 * `nameLead` / `nameTail` are kept for any lockup that sets the full Korean
 * name on two lines; the split falls at the clause boundary.
 */
export const BRAND = {
  name: "아무튼서로알아들었으면된거아닌가요",
  nameLead: "아무튼서로알아들었으면",
  nameTail: "된거아닌가요",
  /** Full Korean name with spaces, for running text. */
  secondaryMark: "아무튼 서로 알아들었으면 된 거 아닌가요",
  /** The working name, on every screen. */
  shortName: "ASAD",
  /** The wordmark: the short name with a period, in the Club Paradiso style. */
  wordmark: "ASAD.",
  tagline: "말이 달라도, 숫자는 그대로.",
  taglineEn: "Different languages. The same numbers.",
  liveTagline: "들리는 대로 정리하고, 확인할 곳을 표시합니다.",
  descriptor: "AI 통역 보조",
  englishDescriptor: "AI-assisted interpretation",
  description:
    "창구에서는 방문객과 QR로 대화하고, 설교·강연에서는 통역사를 돕는 AI 통역 보조. 이름·숫자·날짜·금액은 따로 표시해 사람이 확인합니다.",
  liveDescription:
    "설교·강연·회의에서 사람이 직접 통역할 때, 원문 흐름과 표현 제안을 화면에 보여주는 실시간 통역 보조.",
  /**
   * The identity colour, for anywhere a platform asks for one value: a
   * manifest, a store listing, an embed host's `primaryColor`. Airmail blue,
   * the same value as the action colour on light surfaces.
   */
  primaryColor: "#1d44a6",
} as const;

export const BRAND_TITLE = `${BRAND.shortName} · ${BRAND.descriptor}`;
