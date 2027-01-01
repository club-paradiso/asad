"use client";
import { useState } from "react";
import type { Timings } from "./metrics";

export function Diagnostics({ meter }: { meter: Timings }) {
  const [active, setActive] = useState(meter.enabled);
  const [view, setView] = useState(meter.snapshot());
  function save() {
    const report = meter.snapshot();
    setView(report);
    const link = document.createElement("a");
    link.download = "asad-timing.json";
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return (
    <details className="my-3 text-sm">
      <summary className="cursor-pointer py-3">기기 성능 진단</summary>
      <p>
        진단을 켜고 음성팩을 준비한 뒤 발표하세요. 이 탭에서 시간과 처리량만 집계해요. 음성과 문장은 기록하지
        않아요.
      </p>
      <label>
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => {
            meter.setEnabled(e.target.checked);
            setActive(meter.enabled);
          }}
        />{" "}
        진단 켜기
      </label>
      <div className="flex flex-wrap gap-3 py-2">
        <button type="button" onClick={() => setView(meter.snapshot())}>
          결과 새로고침
        </button>
        <button type="button" onClick={save}>
          JSON 내보내기
        </button>
        <button
          type="button"
          onClick={() => {
            meter.clear();
            setView(meter.snapshot());
          }}
        >
          초기화
        </button>
      </div>
      <p>최근 최대 512회 기준 중앙값 / 상위 95% 지점 (ms). 청중 도착 시간은 별도 측정해요.</p>
      {(
        [
          ["prepare", "음성팩 준비"],
          ["workerQueue", "워커 대기"],
          ["finishRoundTrip", "종료 요청 후 인식 확정"],
          ["forward", "번역"],
          ["safety", "안전 검사"],
          ["reviewWait", "검토 대기"],
          ["publishRoundTrip", "서버 왕복"],
        ] as const
      ).map(([key, label]) => {
        const s = view.stats[key];
        return (
          s && (
            <p key={key}>
              {label} · {Math.round(s.p50)} / {Math.round(s.p95)} ({s.n}회)
            </p>
          )
        );
      })}
    </details>
  );
}
