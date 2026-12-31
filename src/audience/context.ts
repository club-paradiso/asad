import { suggest, describe, blank } from "./notice";
import type { Caption } from "./protocol";

export type Cue = { seq: number; excerpt: string; label: string; conflict?: boolean };
const patterns = {
  passage: /(?:[가-힣]{2,10}\s*\d+\s*장\s*\d+\s*절|(?:[1-3]\s*)?[\p{L}]{2,20}\s+\d{1,3}:\d{1,3})/u,
  person:
    /(?:[가-힣]{2,5}\s*(?:교수|선생|목사|박사|과장|대표|팀장|강사|사장|위원장)님?|\b(?:Dr|Prof|Mr|Mrs|Ms)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/u,
  org: /(?:[가-힣]{2,16}(?:대학교|교회|위원회|연구소|센터|재단|출입국청|주식회사)|\b[A-Z]{2,12}\b)/u,
  concept: /(?:[가-힣]{2,10}\s*(?:이론|법칙|가설|효과|모형)|[“「‘][^”’」]{1,45}[”’」])/u,
  decision: /의결|합의|결정|담당|채택|마감|안건|\b(?:decided|deadline|approved|agreed)\b/iu,
};
const references = {
  passage:
    /앞서.{0,12}(?:말씀|본문|구절)|그\s*(?:말씀|본문|구절)|오늘의?\s*본문|다시.{0,6}본문|that (?:verse|passage)/i,
  person: /그분|이분|그녀|그가|그는|교수님께서|\b(?:he|she|they)\b/i,
  org: /(?:해당|그|이)\s*(?:단체|기관|학교|대학|교회|회사|팀)|that (?:company|organization|church)/i,
  concept: /(?:앞서|방금|그|이)\s*.{0,10}(?:개념|이론|용어|가설|모형)|this (?:concept|theory)/i,
  decision: /지난\s*회의|그\s*(?:결정|안건)|합의한|결정한|our (?:decision|deadline)/i,
};
const names = { passage: "본문", person: "인물", org: "기관", concept: "개념", decision: "회의" };
type Kind = keyof typeof patterns;
const kinds = Object.keys(patterns) as Kind[];
type Anchor = {
  seq: number;
  excerpt: string;
  terms: Partial<Record<Kind, string>>;
  details: ReturnType<typeof suggest>;
  translations: Record<string, string>;
};
// Private session-only cues. No conjectural antecedent is substituted into a caption.
export class SessionContext {
  private anchors: Anchor[] = [];
  clear() {
    this.anchors = [];
  }
  remember(line: Caption) {
    this.anchors = this.anchors.filter((a) => a.seq !== line.seq);
    const terms: Anchor["terms"] = {};
    for (const kind of kinds) {
      const hit = patterns[kind].exec(line.original);
      if (hit) terms[kind] = hit[0];
    }
    const details = suggest(line.original);
    if (!Object.keys(terms).length && !Object.keys(details).length) return;
    this.anchors.push({
      seq: line.seq,
      excerpt: line.original.slice(0, 180),
      terms,
      details,
      translations: { ...line.translations },
    });
    this.anchors.sort((a, b) => b.seq - a.seq);
    this.anchors.length = Math.min(this.anchors.length, 384);
  }
  cues(text: string, before: number, translations: Record<string, string> = {}) {
    const prev = this.anchors.filter((a) => a.seq < before);
    const cues: Cue[] = [];
    const add = (a: Anchor, label: string, conflict = false) =>
      cues.push({ seq: a.seq, excerpt: a.excerpt, label, conflict });
    const details = suggest(text);
    for (const field of Object.keys(details) as Array<keyof typeof details>) {
      const old = prev.find((a) => a.details[field] !== undefined);
      if (old && old.details[field] !== details[field]) {
        add(old, "이전 안내와 다름 · " + describe({ ...blank, ...old.details }, "ko"), true);
        break;
      }
    }
    for (const kind of kinds) {
      const term = patterns[kind].exec(text)?.[0];
      if (term) {
        const a = prev.find((a) => a.terms[kind] === term);
        if (a) {
          // Only exact repeated utterances support a reliable translation comparison.
          const drift =
            a.excerpt === text &&
            Object.entries(translations).some(([l, t]) => a.translations[l] && a.translations[l] !== t);
          add(a, names[kind] + (drift ? " · 같은 원문의 번역이 달라짐" : " · 이전 언급"), drift);
        }
      }
      if (references[kind].test(text)) {
        const matches = prev
          .filter((a) => a.terms[kind])
          .filter((a, i, all) => all.findIndex((b) => b.terms[kind] === a.terms[kind]) === i);
        for (const a of matches.slice(0, 2))
          add(a, names[kind] + " 후보 · " + a.terms[kind], matches.length > 1);
      }
    }
    return cues.sort((a, b) => Number(b.conflict) - Number(a.conflict)).slice(0, 5);
  }
}
