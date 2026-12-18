import { DeskTitle } from "@/components/brand/DeskTitle";
import { useRef, useState } from "react";
import { COUNTER_LANGUAGES } from "@/counter/languages";
import { phrasesFor, QUICK_PHRASES } from "@/counter/quick-phrases";
import { CloseIcon } from "@/components/ui/icons";
import styles from "./phrase.module.css";

// Only exact, complete language packs. No session, model, or saved replies.
const languages = COUNTER_LANGUAGES.filter(({ code }) =>
  code !== "ko-KR" && QUICK_PHRASES.every((item) => !!item.text[code]),
);
const prompts = phrasesFor("host");
const replies = phrasesFor("guest");
const initial = prompts.find((item) => item.id === "appointment") ?? prompts[0];

export function PhraseDesk() {
  const [code, setCode] = useState("en-US");
  const [prompt, setPrompt] = useState(initial);
  const [answer, setAnswer] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const present = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const language = languages.find((item) => item.code === code)!;
  const direction = language.rtl ? "rtl" : "ltr";
  const reply = replies.find((item) => item.id === answer);

  return (
    <section className={`gu-panel ${styles.desk}`} id="express" aria-labelledby="express-title">
      <DeskTitle desk="express"><h1 id="express-title">한 화면으로 대화하기</h1></DeskTitle>
      <p className={styles.hint}>인터넷 없이도 돼요. 아래에서 질문을 골라 보여주세요.</p>
      <label>
        <span>상대방 언어</span><span aria-hidden="true" className="float-right">{languages.length}개 언어</span>
        <select aria-label="상대방 언어" value={code} onChange={(event) => setCode(event.target.value)}>
          {languages.map((lang) => <option key={lang.code} value={lang.code}>{lang.ko} · {lang.endonym}</option>)}
        </select>
      </label>
      <label>
        <span>보여줄 한국어 문장</span>
        <select value={prompt.id} onChange={(event) => setPrompt(prompts.find((item) => item.id === event.target.value)!)}>
          {prompts.map((item) => <option key={item.id} value={item.id}>{item.text["ko-KR"]}</option>)}
        </select>
      </label>
      <p className={styles.preview} lang={code} dir={direction} aria-live="polite">{prompt.text[code]}</p>
      <button ref={present} className={`gu-action ${styles.present}`} type="button" onClick={() => {
        setAnswer(null);
        setFlipped(false);
        dialog.current?.showModal();
        dialog.current?.querySelector("[data-flipped]")?.scrollTo?.(0, 0);
      }}>크게 보여주고 답 받기</button>

      <div className={styles.shortcuts} role="group" aria-label="자주 쓰는 질문">
        {([["appointment", "예약"], ["show-id", "신분증"], ["wait-moment", "대기"], ["write-it", "작성"]] as const)
          .map(([id, label]) => <button key={id} type="button" aria-pressed={prompt.id === id}
            onClick={() => setPrompt(prompts.find(item => item.id === id)!)}>{label}</button>)}
      </div>
      <dialog ref={dialog} className={styles.sheet} aria-label="한마디 특급" onClose={() => { setAnswer(null); present.current?.focus(); }}>
        <div className={styles.frame}>
          <div className={styles.controls}>
            <button type="button" onClick={() => dialog.current?.close()}><CloseIcon /> 닫기</button>
            <button type="button" aria-pressed={flipped} onClick={() => setFlipped(!flipped)}>180° 돌리기</button>
          </div>
          <div className={styles.visitor} data-flipped={flipped} lang={code} dir={direction}>
            <div className={styles.scroll}>
              <p className={styles.question}>{prompt.text[code]}</p>
              <div className={styles.answers}>
                {replies.map((item) => (
                  <button type="button" key={item.id} aria-pressed={item.id === answer}
                    onClick={() => setAnswer(item.id)}>
                    {item.text[code]}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={styles.staff}>
            <p>{prompt.text["ko-KR"]}</p>
            <strong role="status">{reply ? "상대방 답변 · " + reply.text["ko-KR"] : "상대방이 답변을 누르면 여기에 표시돼요."}</strong>
          </div>
        </div>
      </dialog>
    </section>
  );
}
