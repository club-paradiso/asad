"use client";

import { useState } from "react";

export function CopyText({ value, label }: { value: string; label: string }) {
  const [outcome, setOutcome] = useState<"copied" | "manual">();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setOutcome("copied");
    } catch {
      setOutcome("manual");
    }
  };

  return (
    <div className="gu-copy">
      <button type="button" onClick={copy}>
        <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="8" y="8" width="13" height="13" rx="3" />
          <path d="M4 16H3V6a3 3 0 0 1 3-3h10v1" />
        </svg>
        {label}
      </button>
      <span role="status">{outcome === "copied" ? "복사했어요" : outcome === "manual" ? "아래 내용을 길게 눌러 복사하세요." : ""}</span>
      {outcome === "manual" && <textarea aria-label={label + "할 내용"} readOnly value={value}
        rows={2} onFocus={event => event.currentTarget.select()} dir="auto" />}
    </div>
  );
}
