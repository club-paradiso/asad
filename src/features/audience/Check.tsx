"use client";
import { useEffect, useRef, useState } from "react";
import { captions, choices, type Reply } from "@/audience/check";
import { type Notice } from "@/audience/notice";
import { send, type Keys } from "@/audience/protocol";
import { normaliseCode } from "@/counter/codes";
import s from "./audience.module.css";

export function Check({ room, notice, lang }: { room: string; notice: Notice; lang: string }) {
  const [token] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, "0")).join(""),
  );
  const [answer, set] = useState<Reply>("seen");
  const [error, warn] = useState(false);
  const [busy, wait] = useState(false);
  const rev = notice.revision;
  const order = useRef(0);
  useEffect(() => {
    let done = false,
      timer: ReturnType<typeof setTimeout>;
    const n = ++order.current;
    const seen = async () => {
      try {
        await send({ action: "reply", room, rev, token, language: lang, order: n, value: "seen" });
      } catch {
        if (!done && order.current === n) timer = setTimeout(seen, 4000);
      }
    };
    void seen();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [room, token, rev, lang]);
  const t = captions(lang);
  async function choose(value: Reply) {
    if (busy) return;
    wait(true);
    try {
      await send({ action: "reply", room, rev, token, language: lang, order: ++order.current, value });
      set(value);
      warn(false);
    } catch {
      warn(true);
    } finally {
      wait(false);
    }
  }
  return (
    <section className={s.item}>
      <b>{t[0]}</b>
      <div className={s.fields}>
        {[...choices(notice, lang), { key: "unknown" as const, value: t[1] }].map((opt) => (
          <button
            disabled={busy}
            key={opt.key}
            aria-pressed={answer === opt.key}
            onClick={() => void choose(opt.key)}
          >
            {opt.value}
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert">↻</p>
      ) : (
        answer !== "seen" && (
          <p role="status">
            {t[2]} ·{" "}
            {answer === "new" ? "✓" : "→ " + choices(notice, lang).find((o) => o.key === "new")?.value}
          </p>
        )
      )}
    </section>
  );
}

export function Invite({ keys, id }: { keys: Keys; id: string }) {
  const [code, edit] = useState("");
  const [status, set] = useState("");
  return (
    <details>
      <summary>이 질문자와 1:1 통역</summary>
      <p>
        <a className={s.link} href="/counter" target="_blank" rel="noreferrer">
          새 창에서 Counter 열기
        </a>{" "}
        후 새 대화 코드를 입력하세요. 전송 조건은 Counter에서 별도로 확인하세요. 질문을 닫으면 미수신 초대도
        지워져요.
      </p>
      <div className={s.row}>
        <input
          aria-label="새 대화 코드"
          placeholder="AS-XXXX"
          value={code}
          maxLength={12}
          onChange={(e) => edit(e.target.value)}
        />
        <button
          disabled={!normaliseCode(code)}
          onClick={async () => {
            try {
              await send({ action: "invite", ...keys, id, code: normaliseCode(code) });
              set("초대 보냄");
            } catch {
              set("전송 실패");
            }
          }}
        >
          초대 보내기
        </button>
      </div>
      <small>{status}</small>
    </details>
  );
}
