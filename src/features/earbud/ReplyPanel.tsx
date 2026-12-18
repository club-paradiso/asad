import { DictateReply } from "./DictateReply";
import { useEffect, useRef, useState } from "react";
import { knownPhrase, preparedExamples } from "@/counter/phrase-match";
import { findLanguage } from "@/lib/languages";
import type { Scene } from "./conversation";
import { usesAsadTranslation } from "./language-pairs";
import { ListenSession } from "./listen-session";
import { useTranslationPack } from "./useTranslationPack";
import { PhrasePicker } from "./PhrasePicker";

// Capture and TTS have already been stopped by the parent. Never use
// the forward pack in reverse, or upload a local-only reply on reconnect.
export function ReplyPanel({ source, target, local, scene, resume, canDictate }: {
  source: string; target: string; canDictate: boolean; local: boolean; scene: Scene; resume: () => void;
}) {
  const { translate, busy, state } = useTranslationPack(source, target);
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [warning, setWarning] = useState("");
  const [working, setWorking] = useState(false);
  const [flip, setFlip] = useState(false);
  const session = useRef<ListenSession | null>(null);
  const show = useRef<HTMLParagraphElement>(null);
  useEffect(() => () => { session.current?.stop(); }, []);
  useEffect(() => { if (answer) show.current?.focus(); }, [answer]);

  const examples = preparedExamples(source, target);
  const freeText = usesAsadTranslation(source, target) && (!!translate || (!local && !busy));
  function submit(text: string) {
    if (working || recording || !text.trim()) return;
    setWarning("");
    setFlip(false);
    const exact = knownPhrase(text, source, target);
    if (exact) { setAnswer(exact); return; }
    if (!freeText) return;
    setWorking(true);
    const fail = (message: string) => { setWorking(false); setWarning(message); };
    session.current?.stop();
    const next = new ListenSession(source, target, {
      status: () => {}, partial: () => {}, failed: fail, warning: fail,
      result: value => { setWorking(false); setAnswer(value.translation); },
    }, translate, local, scene);
    session.current = next;
    next.submit(text);
  }
  return <section className="gu-reply grid min-w-0 gap-3" aria-label="내 답장">
    {answer ? <>
      <p ref={show} className="gu-panel" tabIndex={-1} lang={target} dir="auto" data-rotate={flip}>{answer}</p>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setFlip(!flip)} aria-pressed={flip}>180° 돌리기</button>
        <button onClick={() => { setAnswer(""); setFlip(false); }}>다시 쓰기</button>
      </div>
    </> : <>
      {freeText ? <form className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); submit(draft.trim()); }}>
        <label htmlFor="reply-text" className="font-bold">{findLanguage(source)?.ko}로 답장 쓰기</label>
        <textarea id="reply-text" rows={3} value={draft} maxLength={500} lang={source} disabled={working || recording}
          onChange={e => setDraft(e.target.value)} autoComplete="off" placeholder="여기에 입력하세요" />
        {canDictate && !local && !working && (recording || !draft) &&
          <DictateReply language={source} write={setDraft} onActive={setRecording} />}
        <p className="text-sm">{translate ? "기기에서 번역해요." : "필요하면 ASAD 서버에서 번역해요."} 소리는 나지 않아요.</p>
        <button className="gu-action" disabled={working || recording || !draft.trim()}>{working ? "번역 중…" : "번역해서 크게 보여주기"}</button>
      </form> : <p>{busy && state !== "failed" ? "답장용 번역팩 확인 중…" : "준비된 문장을 고르면 크게 보여줘요."}</p>}
      {warning && <p role="alert">{warning}</p>}
    </>}
    <button className="gu-return" onClick={() => { session.current?.stop(); resume(); }}>통역으로 돌아가기</button>
    {!answer && examples.length > 0 && <PhrasePicker source={source} target={target} examples={examples}
      open={!freeText} busy={working || recording} choose={submit} />}
  </section>;
}
