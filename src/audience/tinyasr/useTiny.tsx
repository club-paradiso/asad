"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TinyPack } from "./provider";
import { packFor, removeTinyPacks } from "./assets";

import type { Timings } from "./metrics";

export function useTiny(tag: string, meter?: Timings) {
  const [loaded, setLoaded] = useState<TinyPack>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const current = useRef<TinyPack | undefined>(undefined);
  const operation = useRef<AbortController | undefined>(undefined);
  const clear = useCallback(() => {
    operation.current?.abort();
    operation.current = undefined;
    current.current?.dispose();
    current.current = undefined;
    setBusy(false);
    setLoaded(undefined);
    setMessage("");
  }, []);
  useEffect(() => {
    const leave = () => clear();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      clear();
    };
  }, [tag, clear]);

  const toggle = async () => {
    if (current.current || operation.current) return clear();
    const controller = new AbortController();
    operation.current = controller;
    const timer = setTimeout(() => controller.abort(), 180000);
    setBusy(true);
    setMessage("");
    try {
      const ready = await TinyPack.prepare(tag, controller.signal, meter);
      if (operation.current !== controller || controller.signal.aborted) {
        ready.dispose();
        return;
      }
      current.current = ready;
      setLoaded(ready);
    } catch {
      if (operation.current === controller)
        setMessage("TinyASR 준비 실패 · 기기 지원, 인터넷과 저장 공간을 확인하거나 기존 입력을 사용하세요.");
    } finally {
      clearTimeout(timer);
      if (operation.current === controller) {
        operation.current = undefined;
        setBusy(false);
      }
    }
  };
  const pack = loaded?.tag === tag ? loaded : undefined;
  const control = (disabled = false) =>
    packFor(tag) && (
      <div>
        <button
          type="button"
          className="min-h-11 font-semibold underline"
          disabled={disabled}
          aria-pressed={!!pack}
          onClick={() => void toggle()}
        >
          {busy
            ? "TinyASR 준비 중 · 취소"
            : pack
              ? "TinyASR 사용 중 · 해제"
              : "TinyASR 기기 음성인식 준비 (실험)"}
        </button>
        <p className="text-sm">
          처음 선택할 때 GitHub와 Hugging Face에서 약 36~43MB를 받아요. 음성은 기기에서만 인식해요.
        </p>
        {pack && (
          <button
            className="min-h-11 text-sm underline"
            type="button"
            disabled={disabled}
            onClick={async () => {
              clear();
              try {
                await removeTinyPacks();
                setMessage("저장한 TinyASR 팩을 모두 삭제했어요.");
              } catch {
                setMessage("저장 공간에서 TinyASR 팩을 삭제하지 못했어요.");
              }
            }}
          >
            TinyASR 팩 전체 삭제
          </button>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    );
  return { pack, busy, control, clear };
}
