import { useState } from "react";
import { knownPhrase } from "@/counter/phrase-match";

function searchKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, "");
}

export function PhrasePicker({ source, target, examples, open, busy, choose }: {
  source: string;
  target: string;
  examples: string[];
  open: boolean;
  busy: boolean;
  choose: (text: string) => void;
}) {
  const [query, setQuery] = useState("");
  const key = searchKey(query);
  const lines = examples.filter(line => !key || searchKey(line).includes(key)
    || searchKey(knownPhrase(line, source, target) ?? "").includes(key));
  return (
    <details open={open} className="gu-phrases">
      <summary className="min-h-12 cursor-pointer py-3 font-bold text-[var(--accent)]">준비된 문장 {examples.length}개</summary>
      <div className="flex items-center gap-2">
        <input type="search" className="min-h-12 w-full min-w-0 rounded-xl border border-[#8792aa] bg-white px-3 text-base"
          placeholder="두 언어로 검색할 수 있어요" aria-label="준비된 문장 검색" value={query}
          onChange={event => setQuery(event.target.value)} autoComplete="off" dir="auto" />
        {query && <button className="min-h-12 shrink-0 px-1 font-semibold text-[var(--accent)]"
          onClick={() => setQuery("")} type="button">지우기</button>}
      </div>
      <p role="status" className="my-2 text-sm">{query && (lines.length ? lines.length + "개 찾았어요." : "다른 단어로 찾아보세요.")}</p>
      <div className="grid gap-2">
        {lines.map(line => (
          <button type="button" key={line} lang={source} dir="auto" disabled={busy}
            className="min-h-12 rounded-xl border border-[#8792aa] bg-white px-3 py-2 text-start font-semibold text-[var(--accent)]"
            onClick={() => { choose(line); setQuery(""); }}>{line}</button>
        ))}
      </div>
    </details>
  );
}
