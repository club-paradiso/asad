"use client";

import { useEffect, useRef, useState } from "react";
import { TinyMicrophone } from "./provider";
import { useTiny } from "./useTiny";
import { phrasesFor } from "@/counter/quick-phrases";

const prompts = phrasesFor("host");
function key(s: string) {
  return s.normalize("NFC").replace(/[\s.,?!。？！]/gu, "");
}

// Only propose an existing complete phrase. No free text, automatic
// selection, playback, upload or fuzzy substitution on this surface.
export function QuestionSearch({ choose }: { choose: (id: string) => void }) {
  const tiny = useTiny("ko-KR");
  const active = useRef<TinyMicrophone | null>(null);
  const [live, setLive] = useState(false);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function stop() {
    clearTimeout(timer.current);
    const mic = active.current;
    active.current = null;
    void mic?.disconnect();
    setLive(false);
  }
  useEffect(() => {
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);
  function capture() {
    if (!tiny.pack || live) return;
    const mic = new TinyMicrophone(tiny.pack);
    active.current = mic;
    setText("");
    setNotice("");
    setLive(true);
    const fail = () => {
      if (active.current !== mic) return;
      stop();
      setNotice("인식하지 못했어요. 목록에서 질문을 골라 주세요.");
    };
    mic.onError(fail);
    mic.onStable((value) => {
      if (active.current !== mic) return;
      stop();
      setText(value);
    });
    timer.current = setTimeout(fail, 25000);
    void mic.connect().catch(fail);
  }
  const found = prompts.find((item) => key(item.text["ko-KR"]) === key(text));
  return (
    <div className="mt-3 text-sm">
      <p>기기에 저장된 질문과 일치할 때만 제안해요. 개인정보는 말하지 마세요.</p>
      {tiny.control(live)}
      {tiny.pack && (
        <>
          <button type="button" className="min-h-11 underline" onClick={live ? stop : capture}>
            {live ? "듣는 중 · 취소" : "마이크로 한국어 질문 찾기"}
          </button>
          {text && <p role="status">{text}</p>}
          {found ? (
            <button
              type="button"
              className="min-h-11 font-semibold"
              onClick={() => {
                choose(found.id);
                setText("");
              }}
            >
              이 질문 선택 · {found.text["ko-KR"]}
            </button>
          ) : (
            text && <p>일치하는 질문이 없어요. 목록에서 골라 주세요.</p>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
