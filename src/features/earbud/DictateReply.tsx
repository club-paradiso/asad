import { useEffect, useRef, useState } from "react";
import { WebSpeechProvider } from "@/providers/stt/webspeech";

// Only fill the editable draft. Translating or presenting it takes another tap.
export function DictateReply({ language, write, onActive }: {
  language: string; write: (text: string) => void; onActive: (active: boolean) => void;
}) {
  const release = useRef<(() => void) | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => { release.current?.(); }, []);
  function start() {
    const mic = new WebSpeechProvider({ language, finalOnly: true });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      release.current = null;
      void mic.disconnect().catch(() => {});
    };
    const finish = (failed = false) => {
      if (closed) return;
      close();
      setListening(false);
      onActive(false);
      setError(failed);
    };
    const timer = setTimeout(() => finish(true), 15000);
    setError(false);
    setListening(true);
    onActive(true);
    release.current = close;
    mic.onPartial(text => { if (!closed && text) write(text.slice(0, 500)); });
    mic.onStable(text => {
      if (closed) return;
      write(text.slice(0, 500));
      finish();
    });
    mic.onError(() => finish(true));
    void mic.connect().catch(() => finish(true));
  }
  return <>
    <button type="button" onClick={() => {
      if (!listening) { start(); return; }
      release.current?.();
      onActive(false);
      setListening(false);
    }}>{listening ? "마이크 끄기" : "말로 입력하기"}</button>
    {error && <p role="alert">마이크를 껐어요. 입력한 내용을 확인하거나 직접 적어 주세요.</p>}
  </>;
}
