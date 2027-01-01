import type { ScriptRow } from "./script";

export function memoryKey(org: string, source: string, targets: string[]) {
  return "asad:audience:phrases:v1:" + JSON.stringify([org.normalize("NFC").trim(), source, targets]);
}
export const match = (a: string, b: string) => a.normalize("NFC").trim() === b.normalize("NFC").trim();
export function remember(rows: ScriptRow[], line: ScriptRow) {
  return [
    { original: line.original, translations: { ...line.translations } },
    ...rows.filter((r) => !match(r.original, line.original)),
  ].slice(0, 100);
}
export class Booth {
  entries: ScriptRow[] = [];
  org = "";
  human = new Set<string>();
  activate(org = "", rows: ScriptRow[] = []) {
    this.org = org;
    this.entries = rows;
  }
  exact(text: string, lang: string) {
    return this.entries.find((r) => match(r.original, text))?.translations[lang];
  }
  hints(text: string) {
    return this.entries.filter((r) => text.includes(r.original) && !match(text, r.original)).slice(0, 6);
  }
}
