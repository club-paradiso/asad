export type ScriptRow = { original: string; translations: Record<string, string> };
export type Position = { mode: "script" | "live"; row?: number; next: number };
const key = (text: string) =>
  text
    .normalize("NFC")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[.。!！]+(?=\s|$)/gu, "");
// Never fuzzy-replace something that was actually said. A missed match is
// safe because it still goes through the ordinary live translation path.
export function follow(rows: ScriptRow[], spoken: string, next: number): Position {
  const text = key(spoken);
  if (!text) return { mode: "live", next };
  for (let width = 1; width <= Math.min(rows.length, 4); width++) {
    const matches = rows
      .map((_, i) => i)
      .filter(
        (i) =>
          i + width <= rows.length &&
          key(
            rows
              .slice(i, i + width)
              .map((r) => r.original)
              .join(" "),
          ) === text,
      );
    if (!matches.length) continue;
    const start = matches.find((i) => i >= next) ?? matches.at(-1)!;
    return { mode: "script", row: start, next: start + width };
  }
  return { mode: "live", next };
}
export function parseScript(value: string, targets: string[]) {
  if (!value.trim()) return [];
  const rows = value
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split("|").map((t) => t.trim()));
  if (
    rows.length > 250 ||
    rows.some(
      ([s, ...t]) => !s || s.length > 500 || t.length > targets.length || t.some((v) => v.length > 1200),
    )
  )
    throw new Error("원문 500자, 번역 1,200자, 총 250줄 이내로 열 순서를 확인하세요.");
  return rows.map(([original, ...texts]) => ({
    original,
    translations: Object.fromEntries(targets.map((t, i) => [t, texts[i] || ""])),
  }));
}
export function prepared(rows: ScriptRow[], position: Position, lang: string) {
  if (position.row === undefined) return "";
  const parts = rows.slice(position.row, position.next).map((r) => r.translations[lang]);
  const value = parts.join(" ");
  return parts.every(Boolean) && value.length <= 1200 ? value : "";
}
