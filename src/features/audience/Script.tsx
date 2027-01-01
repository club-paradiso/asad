"use client";
import { useState, useRef, useEffect } from "react";
import { translate, type Channel } from "@/audience/publisher";
import { parseScript, type ScriptRow } from "@/audience/script";
import { languageEndonym } from "@/lib/languages";
import s from "./audience.module.css";

export function Script({
  source,
  channels,
  targets,
  onSave,
  busy,
}: {
  source: string;
  channels: Map<string, Channel>;
  targets: string[];
  onSave: (rows: ScriptRow[]) => void;
  busy: boolean;
}) {
  const [value, set] = useState("");
  const [status, report] = useState("");
  const [running, setRunning] = useState(false);
  const ticket = useRef(0);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [],
  );

  const run = async (fill: boolean) => {
    const id = ++ticket.current;
    try {
      const rows = parseScript(value, targets);
      if (fill) {
        setRunning(true);
        for (const [i, r] of rows.entries()) {
          report("번역 준비 " + (i + 1) + " / " + rows.length);
          for (const lang of targets) {
            const channel = channels.get(lang);
            if (!channel || id !== ticket.current) return;
            if (!r.translations[lang])
              r.translations[lang] = await translate(
                channel.forward,
                r.original,
                source,
                lang,
                channel.reserve?.forward,
              );
          }
        }
        if (id !== ticket.current) return;
        set(
          rows
            .map((r) =>
              [r.original, ...targets.map((t) => r.translations[t].replace(/[|\r\n]+/g, " "))].join(" | "),
            )
            .join("\n"),
        );
        report("결과를 검수하고 원고 적용을 누르세요. 빈 칸은 발표 중 번역해요.");
      } else {
        onSave(rows);
        report(rows.length ? rows.length + "줄 적용됨" : "원고 해제됨");
      }
    } catch (e) {
      report(e instanceof Error ? e.message : "원고 확인 실패");
    } finally {
      if (id === ticket.current) setRunning(false);
    }
  };
  return (
    <details className={s.item}>
      <summary>발표 원고 · 즉흥 발언 자동 전환</summary>
      <p>
        언어를 먼저 확정하세요. 언어를 변경하면 원고가 초기화됩니다. 원문과 일치하는 문장에만 검수한 번역을
        사용하고 다른 발언은 실시간 번역해요. 메모는 넣지 마세요.
      </p>
      <label>
        {["원문", ...targets.map(languageEndonym)].join(" | ")}
        <textarea
          aria-label="발표 원고"
          rows={6}
          value={value}
          disabled={busy || running}
          placeholder="문장마다 줄을 바꿔 입력하세요."
          onChange={(e) => {
            set(e.target.value);
            onSave([]);
            report("미적용");
          }}
        />
      </label>
      <div className={s.row}>
        {running ? (
          <button
            onClick={() => {
              ticket.current++;
              setRunning(false);
              report("중단됨");
            }}
          >
            번역 중단
          </button>
        ) : (
          <button disabled={busy || !targets.length || !value.trim()} onClick={() => void run(true)}>
            빈 칸 미리 번역
          </button>
        )}
        <button className={s.primary} disabled={running || busy} onClick={() => void run(false)}>
          검수한 원고 적용
        </button>
      </div>
      <small role="status">{status}</small>
    </details>
  );
}
