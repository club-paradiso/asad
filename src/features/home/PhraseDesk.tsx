import { QuestionSearch } from "@/audience/tinyasr/QuestionSearch";
import { DeskTitle } from "@/components/brand/DeskTitle";
import { useRef, useState } from "react";
import { COUNTER_LANGUAGES } from "@/counter/languages";
import { phrasesFor, QUICK_PHRASES } from "@/counter/quick-phrases";
import { CloseIcon } from "@/components/ui/icons";
import styles from "./phrase.module.css";

// Voice lookup only selects pre-written phrases after explicit confirmation.
const languages = COUNTER_LANGUAGES.filter(({ code }) =>
  code !== "ko-KR" && QUICK_PHRASES.every((item) => !!item.text[code]),
);
const prompts = phrasesFor("host");
const replies = phrasesFor("guest");
const initial = prompts.find((item) => item.id === "appointment") ?? prompts[0];

export function PhraseDesk() {
  const [voice, setVoice] = useState(false);
  const [code, setCode] = useState("en-US");
  const [prompt, setPrompt] = useState(initial);
  const [answer, setAnswer] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const present = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const language = languages.find((item) => item.code === code)!;
  const changeQuestion = (id: string) => {
    const next = prompts.find(item => item.id === id);
    if (!next) return;
    setPrompt(next);
    setAnswer(null);
    dialog.current?.querySelector("[data-flipped]")?.scrollTo?.(0, 0);
  };
  const direction = language.rtl ? "rtl" : "ltr";
  const reply = replies.find((item) => item.id === answer);

  return (
    <section className={`gu-panel ${styles.desk}`} id="express" aria-labelledby="express-title">
      <DeskTitle desk="express"><h1 id="express-title">한 화면으로 대화하기</h1></DeskTitle>
      <p className={styles.hint}>질문을 고르고 상대방에게 보여주세요.</p>
      <label>
        <span>상대방 언어</span><span aria-hidden="true" className="float-right">{languages.length}개 언어</span>
        <select aria-label="상대방 언어" value={code} onChange={(event) => setCode(event.target.value)}>
          {languages.map((lang) => <option key={lang.code} value={lang.code}>{lang.ko} · {lang.endonym}</option>)}
        </select>
      </label>
      <label>
        <span>보여줄 한국어 문장</span>
        <select value={prompt.id} onChange={(event) => changeQuestion(event.target.value)}>
          {prompts.map((item) => <option key={item.id} value={item.id}>{item.text["ko-KR"]}</option>)}
        </select>
      </label>
      <button type="button" className="min-h-11 text-sm underline" aria-expanded={voice}
        onClick={() => setVoice(!voice)}>{voice ? "음성 검색 닫기" : "음성으로 질문 찾기"}</button>
      {voice && <QuestionSearch key={code} choose={changeQuestion} />}
      <p className={styles.preview} lang={code} dir={direction} aria-live="polite">{prompt.text[code]}</p>
      <button ref={present} className={`gu-action ${styles.present}`} type="button" onClick={() => {
        setVoice(false);
        setAnswer(null);
        setFlipped(false);
        dialog.current?.showModal();
        dialog.current?.querySelector("[data-flipped]")?.scrollTo?.(0, 0);
      }}>크게 보여주고 답 받기</button>

      <div className={styles.shortcuts} role="group" aria-label="자주 쓰는 질문">
        {([["appointment", "예약"], ["show-id", "신분증"], ["wait-moment", "대기"], ["write-it", "작성"]] as const)
          .map(([id, label]) => <button key={id} type="button" aria-pressed={prompt.id === id}
            onClick={() => changeQuestion(id)}>{label}</button>)}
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
            <label className={styles.next}>
              <span aria-hidden="true">{prompt.text["ko-KR"]}</span>
              <select aria-label="다음 질문 고르기" value={prompt.id} onChange={event => changeQuestion(event.target.value)}>
                {prompts.map(item => <option key={item.id} value={item.id}>{item.text["ko-KR"]}</option>)}
              </select>
            </label>
            <strong role="status">{reply ? "상대방 답변 · " + reply.text["ko-KR"] : "상대방이 고른 답이 여기에 나와요."}</strong>
          </div>
        </div>
      </dialog>
    </section>
  );
}
