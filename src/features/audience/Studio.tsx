"use client";
import { useState } from "react";
import { languageEndonym } from "@/lib/languages";
import { Booth, memoryKey, remember } from "@/audience/memory";
import type { Caption } from "@/audience/protocol";
import type { Channel } from "@/audience/publisher";
import { parseScript } from "@/audience/script";
import s from "./audience.module.css";

export function Studio({
  booth,
  channels,
  source,
  targets,
  recent,
}: {
  booth: Booth;
  channels: Map<string, Channel>;
  source: string;
  targets: string[];
  recent?: Caption[];
}) {
  const [org, name] = useState(booth.org);
  const [entries, update] = useState(booth.entries);
  const [operators, assign] = useState([...booth.human]);
  const [input, edit] = useState("");
  const [status, report] = useState("");
  const storage = memoryKey(org, source, targets);
  function change(value: typeof entries) {
    if (!org.trim()) return;
    if (value.length) localStorage.setItem(storage, JSON.stringify(value));
    else localStorage.removeItem(storage);
    booth.activate(org.trim(), value);
    update(value);
  }
  function save(id?: string) {
    try {
      const lines = id
        ? (recent?.filter((line) => line.seq === Number(id)) ?? [])
        : parseScript(input, targets);
      if (!lines.length || lines.some((r) => targets.some((t) => !r.translations[t]?.trim()))) throw Error();
      change(lines.reduce((a, r) => remember(a, r), entries));
      edit("");
      report("이 기기에 저장됨");
    } catch {
      report("모든 언어의 문구와 기기 저장 권한을 확인하세요.");
    }
  }
  return (
    <details className={s.item}>
      <summary>
        통역사 배정 · 조직별 표현 {booth.org && "· " + booth.org + " " + entries.length + "개"}
      </summary>
      <p>통역사 담당 언어는 같은 진행 화면에서 직접 입력하고 승인합니다. 변경은 다음 문장부터 적용돼요.</p>
      {targets.map((t) => (
        <div key={t}>
          <label>
            <input
              type="checkbox"
              disabled={channels.get(t)?.manual}
              checked={operators.includes(t)}
              onChange={(e) => {
                if (e.target.checked) booth.human.add(t);
                else booth.human.delete(t);
                assign([...booth.human]);
              }}
            />{" "}
            {languageEndonym(t)} 직접 통역
          </label>
        </div>
      ))}
      <p>
        조직 이름과 언어 순서가 같은 경우에만 불러옵니다. 전체가 일치하면 재사용하고, 일부만 일치하면 검토
        화면에서 제안합니다. 공개해도 되는 문장만 저장하세요.
      </p>
      <div className={s.row}>
        <input
          aria-label="조직 이름"
          placeholder="교회·행사 이름"
          value={org}
          maxLength={48}
          onChange={(e) => {
            name(e.target.value);
            booth.activate();
            update([]);

            report("");
          }}
        />
        <button
          disabled={!org.trim()}
          onClick={() => {
            try {
              const data = JSON.parse(localStorage.getItem(storage) ?? "[]");
              if (
                !Array.isArray(data) ||
                data.length > 100 ||
                data.some(
                  (r) =>
                    typeof r?.original !== "string" ||
                    !r.original ||
                    r.original.length > 500 ||
                    targets.some(
                      (t) => typeof r.translations?.[t] !== "string" || r.translations[t].length > 1200,
                    ),
                )
              )
                throw Error();
              booth.activate(org.trim(), data);

              update(data);
              report("사용 중 · " + booth.org);
            } catch {
              report("저장소를 열 수 없어요.");
            }
          }}
        >
          불러오기
        </button>
      </div>
      {booth.org && (
        <>
          <label>
            {["원문", ...targets.map(languageEndonym)].join(" | ")}
            <textarea aria-label="검수한 표현" value={input} onChange={(e) => edit(e.target.value)} />
          </label>
          <button onClick={() => save()} disabled={!input.trim()}>
            검수한 표현 저장
          </button>
          {recent?.slice(0, 5).map((line) => (
            <p key={line.seq}>
              <button onClick={() => save(String(line.seq))}>#{line.seq} 저장</button> {line.original}
            </p>
          ))}
          {entries.map((row, i) => (
            <p key={row.original}>
              {row.original} · {targets.map((t) => row.translations[t]).join(" / ")}{" "}
              <button
                onClick={() => {
                  try {
                    change(entries.filter((_, j) => i !== j));
                    report("삭제됨");
                  } catch {
                    report("삭제 실패");
                  }
                }}
              >
                삭제
              </button>
            </p>
          ))}
        </>
      )}
      <p role="status">{status}</p>
    </details>
  );
}
