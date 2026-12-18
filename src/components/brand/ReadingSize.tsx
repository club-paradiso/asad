"use client";

import { useState } from "react";
import { useClientValue } from "@/hooks/useClientValue";

const key = "asad-large-text";

export function useReadingSize() {
  const saved = useClientValue(() => {
    try { return localStorage.getItem(key) === "1"; }
    catch { return false; }
  }, false);
  const [choice, setChoice] = useState<boolean>();
  const large = choice ?? saved;
  const control = (
    <button type="button" className="reading-size" aria-pressed={large} onClick={() => {
      setChoice(!large);
      try {
        if (large) localStorage.removeItem(key);
        else localStorage.setItem(key, "1");
      } catch { /* Still works on this screen when storage is blocked. */ }
    }}>
      <span aria-hidden="true">{large ? "✓ " : "가⁺ "}</span>큰 글씨
    </button>
  );
  return { large, control };
}
