// Controlled values are rendered locally, never translated by an LLM.
export const spots = ["main", "east", "west", "south", "north", "parking", "lobby", "exit"] as const;
export type Spot = (typeof spots)[number];
export type Details = {
  time: string;
  spot: Spot | "";
  date: string;
  won: string;
  floor: string;
  desk: string;
  noPhoto: boolean;
};
export type Notice = {
  check?: boolean;
  revision: number;
  details: Details;
  previous?: Details;
  seq?: number;
  replaced: number[];
};
export const blank: Details = { time: "", spot: "", date: "", won: "", floor: "", desk: "", noPhoto: false };
const words: Record<string, string[]> = {
  ko: [
    "정문",
    "동문",
    "서문",
    "남문",
    "북문",
    "주차장",
    "로비",
    "출구",
    "최신 안내",
    "정정 안내",
    "촬영 금지",
    "{n}번 창구",
    "이전 안내",
  ],
  en: [
    "Main gate",
    "East gate",
    "West gate",
    "South gate",
    "North gate",
    "Parking lot",
    "Lobby",
    "Exit",
    "Latest notice",
    "Correction",
    "No photography",
    "Desk {n}",
    "Previous notice",
  ],
  ja: [
    "正門",
    "東門",
    "西門",
    "南門",
    "北門",
    "駐車場",
    "ロビー",
    "出口",
    "最新情報",
    "訂正",
    "撮影禁止",
    "{n}番窓口",
    "以前の案内",
  ],
  zh: [
    "正门",
    "东门",
    "西门",
    "南门",
    "北门",
    "停车场",
    "大厅",
    "出口",
    "最新通知",
    "更正",
    "禁止拍照",
    "{n}号窗口",
    "先前通知",
  ],
  vi: [
    "Cổng chính",
    "Cổng đông",
    "Cổng tây",
    "Cổng nam",
    "Cổng bắc",
    "Bãi đỗ xe",
    "Sảnh",
    "Lối ra",
    "Thông báo",
    "Đính chính",
    "Cấm chụp ảnh",
    "Quầy {n}",
    "Thông báo cũ",
  ],
  fr: [
    "Entrée principale",
    "Porte est",
    "Porte ouest",
    "Porte sud",
    "Porte nord",
    "Parking",
    "Hall",
    "Sortie",
    "Annonce",
    "Rectification",
    "Photos interdites",
    "Guichet {n}",
    "Ancienne annonce",
  ],
  es: [
    "Entrada principal",
    "Puerta este",
    "Puerta oeste",
    "Puerta sur",
    "Puerta norte",
    "Estacionamiento",
    "Vestíbulo",
    "Salida",
    "Aviso",
    "Corrección",
    "Prohibido fotografiar",
    "Ventanilla {n}",
    "Aviso anterior",
  ],
};
export const labels = (language: string) => words[language.split("-")[0]] ?? words.en;
export const spotName = (key: Spot, lang: string) => labels(lang)[spots.indexOf(key)];
export function describe(d: Details, lang: string) {
  const l = labels(lang);
  return [
    d.date,
    d.time,
    d.spot && spotName(d.spot, lang),
    d.floor && d.floor + "F",
    d.desk && l[11].replace("{n}", d.desk),
    d.won && "₩" + Number(d.won).toLocaleString("en-US"),
    d.noPhoto && l[10],
  ]
    .filter(Boolean)
    .join(" · ");
}
const two = (n: number) => String(n).padStart(2, "0");
export function suggest(text: string): Partial<Details> {
  const out: Partial<Details> = {};
  let meridian = "";
  for (const m of text.matchAll(
    /(오전|오후)?\s*(?<!\d)(\d{1,2})\s*(?:시(?!간)\s*(?:(반)|(\d{1,2})분)?|:([0-5]\d))/gu,
  )) {
    meridian = m[1] || meridian;
    const h = Number(m[2]),
      min = m[3] ? 30 : Number(m[4] || m[5] || 0);
    if (h > 23 || min > 59 || (!meridian && !m[5] && h > 0 && h <= 12) || (meridian && (h < 1 || h > 12)))
      continue;
    out.time = two(meridian ? (h % 12) + (meridian === "오후" ? 12 : 0) : h) + ":" + two(min);
  }
  for (const m of text.matchAll(/정문|동문|서문|남문|북문|주차장|로비|출구/g))
    out.spot = spots[words.ko.indexOf(m[0])];
  const amount = [...text.matchAll(/(?<![\d,])([0-9,]+)\s*원/g)].at(-1);
  if (amount) out.won = amount[1].replaceAll(",", "");
  const date = [...text.matchAll(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/g)].at(-1);
  if (date) out.date = date[1] + "-" + two(+date[2]) + "-" + two(+date[3]);
  const floor = [...text.matchAll(/(지하\s*)?(\d+)층/g)].at(-1);
  if (floor) out.floor = (floor[1] ? "B" : "") + floor[2];
  const desk = [...text.matchAll(/(\d+)번\s*창구/g)].at(-1);
  if (desk) out.desk = desk[1];
  if (/(사진|촬영).{0,16}(금지|마세|불가|안\s*됩)/.test(text)) out.noPhoto = true;
  return out;
}

export function needsCheck(text: string) {
  return /\d|변경|정정|취소|금지|말아|마세요|안\s*됩|정문|동문|서문|남문|북문|주차장|아니라|\b(?:not|never|cancelled|instead|changed|must|prohibited)\b/i.test(
    text,
  );
}

// This flags formatting differences too. Let an operator verify equivalent
// forms such as 3 pm / 15:00 instead of rewriting a time automatically.
export function numericDifference(original: string, translation: string) {
  const digits = (s: string) =>
    (
      s
        .normalize("NFKC")
        .replace(/(\d),(?=\d{3}(?:\D|$))/gu, "$1")
        .match(/\p{Nd}+/gu) ?? []
    )
      .sort()
      .join("|");
  return digits(original) !== digits(translation);
}
