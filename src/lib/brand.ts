/**
 * Brand constants.
 *
 * The service is called ASAD, short for 아무튼서로알아들었으면된거아닌가요.
 * Gu jokes while people choose a mode. Working screens treat a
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
    "말 배달은 구 대리에게. 이어폰 통역, QR 대화, 한 화면 대화와 발표 통역을 한곳에서 시작하세요.",
  liveDescription:
    "설교·강연·회의에서 사람이 직접 통역할 때, 원문 흐름과 표현 제안을 화면에 보여주는 실시간 통역 보조.",
  /**
   * The identity colour, for anywhere a platform asks for one value: a
   * manifest, a store listing, an embed host's `primaryColor`. Airmail blue,
   * the same value as the action colour on light surfaces.
   */
  primaryColor: "#214de2",
} as const;

export const BRAND_TITLE = `${BRAND.shortName} · ${BRAND.descriptor}`;
export const HOME_TITLE = `${BRAND.shortName} · ${BRAND.secondaryMark}?`;
