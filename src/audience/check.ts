import { describe, type Notice } from "./notice";
export type Reply = "new" | "old" | "unknown" | "seen";
export type Counts = Record<Reply, number>;
export const totals = (values: Record<string, Reply> = {}) =>
  Object.values(values).reduce<Counts>(
    (a, v) => {
      a[v]++;
      return a;
    },
    { new: 0, old: 0, unknown: 0, seen: 0 },
  );
const copy: Record<string, string[]> = {
  ko: ["변경 후 안내를 골라 주세요", "잘 모르겠어요", "응답 완료", "비공개 1:1 통역 열기"],
  en: ["Which notice applies now?", "Not sure", "Response received", "Open private 1:1 interpretation"],
  ja: ["変更後の案内はどれですか？", "わかりません", "回答済み", "個別通訳を開く"],
  zh: ["现在以哪条通知为准？", "不确定", "已回复", "打开一对一翻译"],
  es: ["¿Qué aviso está vigente?", "No sé", "Respuesta recibida", "Abrir interpretación individual"],
  fr: ["Quelle annonce est à jour ?", "Je ne sais pas", "Réponse reçue", "Ouvrir le dialogue privé"],
  vi: ["Thông báo nào đang có hiệu lực?", "Không chắc", "Đã nhận", "Mở phiên dịch riêng"],
};
export const captions = (lang: string) => copy[lang.split("-")[0]] ?? copy.en;
export function choices(notice: Notice, lang: string) {
  if (!notice.previous) return [];
  const options = [
    { key: "old", value: describe(notice.previous, lang) },
    { key: "new", value: describe(notice.details, lang) },
  ] as const;
  return notice.revision % 2 ? [...options].reverse() : [...options];
}

export type ResponseStats = {
  counts: Counts;
  revision?: number;
  groups?: { language: string; counts: Counts; round: number; before?: Counts }[];
};
export const needsReminder = (c: Counts) => c.old + c.unknown + c.seen > 0;
