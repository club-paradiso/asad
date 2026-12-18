import { useState } from "react";
import type { Turn } from "./listen-session";

export function updateTurns(rows: Turn[], turn: Turn) {
  if (rows.some(item => item.id === turn.id)) return rows.map(item => item.id === turn.id ? turn : item);
  // A late result must not displace a more recent utterance.
  return turn.state === "waiting" ? [turn, ...rows].slice(0, 5) : rows;
}

export function TurnHistory({ rows, source, target, retry, play }: {
  rows: Turn[]; source: string; target: string;
  retry?: (row: Turn) => void; play?: (text: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return null;
  const missed = rows.filter(r => r.state === "missed").length;
  return <details className="gu-history" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>최근 문장 {rows.length}개{missed > 0 && " · 다시 번역 " + missed + "개"}</summary>
    {expanded && <ol>
      {rows.map((row, index) => <li key={row.id}>
        <p dir="auto" lang={source}>{row.original}</p>
        {row.answer ? <>
          <p lang={target} className="font-bold">{row.answer.translation}</p>
          {play && <button type="button" aria-label={`최근 ${index + 1}번째 문장 다시 듣기`}
            onClick={() => play(row.answer!.translation)}>다시 듣기</button>}
        </> : row.state === "waiting" ? <small>번역 중…</small> :
          retry ? <button type="button" onClick={() => retry(row)}>다시 번역</button> : <small>재개하면 다시 번역할 수 있어요.</small>}
      </li>)}
    </ol>}
  </details>;
}
