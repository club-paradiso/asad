"use client";

import { DeskTitle } from "@/components/brand/DeskTitle";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Wordmark } from "@/components/brand/Wordmark";
import { useCapability } from "@/hooks/useCapability";
import { LIVE_SOURCE_LANGUAGES, findLanguage } from "@/lib/languages";
import { WebSpeechProvider } from "@/providers/stt/webspeech";
import { sttLanguageSupport } from "@/providers/stt/capability";
import { setAudioSessionMode } from "./audio-routing";
import { ListenSession, warmServer, type ListenResult, type ListenCallbacks } from "./listen-session";
import { earbudPairProblem, usesAsadTranslation, type EarbudOutputLanguage } from "./language-pairs";
import { useTranslationPack } from "./useTranslationPack";
import { useSpeechPlayback } from "./useSpeechPlayback";

const button = "min-h-12 rounded-md border border-[var(--line-strong)] bg-white px-3 font-semibold text-[var(--accent)]";
const primary = "gu-action min-h-14 rounded-md bg-[var(--accent)] px-3 font-bold text-white disabled:opacity-50";
const select = "mt-2 min-h-12 w-full rounded-md border border-[var(--line-strong)] bg-white px-2 text-base";

export function PublicListener() {
  const [source, setSource] = useState("en-US");
  const [target, setTarget] = useState<EarbudOutputLanguage>("ko-KR");
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(false);
  const [warning, setWarning] = useState("");
  const [partial, setPartial] = useState("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ListenResult | null>(null);
  const [draft, setDraft] = useState("");
  const [tested, setTested] = useState(false);
  const [heard, setHeard] = useState(false);
  const session = useRef<ListenSession | null>(null);
  const audio = useSpeechPlayback(target);
  const { stop: silence } = audio;
  const hasMic = useCapability(() => WebSpeechProvider.isSupported());
  const canListen = hasMic && sttLanguageSupport("webspeech", source) !== "unsupported";
  const typing = typed || !canListen;
  const voice = audio.supported && audio.enabled;
  const { pack, state, busy, translate } = useTranslationPack(source, target);
  const direct = usesAsadTranslation(source, target);
  const canStart = !busy && !earbudPairProblem(source, target) && (!voice || (tested && heard && audio.voiceTest !== "failed"));

  const release = useCallback(() => {
    session.current?.stop();
    session.current = null;
    silence();
    setAudioSessionMode("auto");
  }, [silence]);

  const stop = useCallback(() => {
    release();
    setActive(false);
    setPartial("");
    setDraft("");
    setResult(null);
    setWarning("");
    setTested(false);
    setHeard(false);
  }, [release]);

  useEffect(() => {
    const hidden = () => { if (document.hidden) stop(); };
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hidden);
      release();
    };
  }, [release, stop]);

  const callbacks = (): ListenCallbacks => ({
    status: setStatus, partial: setPartial, warning: setWarning,
    failed: (message) => { stop(); setWarning(message); setTyped(true); },
    result: (answer) => {
      setWarning("");
      setResult(answer);
      if (voice) audio.enqueue(answer.translation);
    },
  });

  const begin = () => {
    if (!canStart || session.current) return;
    silence();
    setWarning("");
    setActive(true);
    setStatus(typing ? "입력 대기" : "마이크 연결 중");
    const next = new ListenSession(source, target, callbacks(), translate);
    session.current = next;
    if (!typing) {
      audio.prepareMic();
      next.start();
    }
  };

  return (
    <div lang="ko" data-surface="launcher" className="min-h-dvh">
      <header className="gu-bar pt-[env(safe-area-inset-top)]">
        <Link href="/" prefetch={false} className="mx-auto flex min-h-14 max-w-xl items-center justify-between px-4 text-sm font-semibold">
          <Wordmark variant="compact" /> 홈으로
        </Link>
      </header>
      <main className="mx-auto grid max-w-xl gap-3 px-4 pt-4 pb-[max(24px,env(safe-area-inset-bottom))] break-keep">
        {active ? <h1 className="text-3xl font-bold">{findLanguage(source)?.ko} → {findLanguage(target)?.ko}</h1> :
          <DeskTitle desk="listen"><h1>이어폰 통역</h1></DeskTitle>}
        {!active ? <>
          <p className="text-[var(--fg-muted)]">이어폰을 연결하고 한 문장씩 말해 보세요. 한영 통역은 설치 없이 바로 쓸 수 있어요.</p>
          <div className="gu-panel grid gap-4 rounded-lg border border-[var(--line)] bg-white p-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="min-w-0 text-sm font-semibold">말하는 언어
                <select className={select} value={source} onChange={(e) => {
                  const lang = e.target.value;
                  setSource(lang);
                  if (lang === target) {
                    setTarget(lang === "ko-KR" ? "en-US" : "ko-KR");
                    stop();
                  }
                }}>
                  {LIVE_SOURCE_LANGUAGES.map((lang) => <option key={lang.id} value={lang.id}>{lang.ko}</option>)}
                </select>
              </label>
              <label className="min-w-0 text-sm font-semibold">들을 언어
                <select className={select} value={target} onChange={(e) => {
                  const lang = e.target.value as EarbudOutputLanguage;
                  stop();
                  setTarget(lang);
                  if (lang === source) setSource(lang === "ko-KR" ? "en-US" : "ko-KR");
                }}>
                  <option value="ko-KR">한국어</option>
                  <option value="en-US">영어</option>
                </select>
              </label>
            </div>
            {canListen ? <div className="grid grid-cols-2 gap-2" role="group" aria-label="입력 방식">
              {["마이크", "직접 입력"].map((name, index) => (
                <button key={name} className={button + " aria-pressed:ring-2 aria-pressed:ring-[var(--accent)]"} aria-pressed={typed === !!index}
                  onClick={() => setTyped(!!index)}>{name}</button>
              ))}
            </div> : <p className="text-sm">이 브라우저나 언어에서 음성 인식을 지원하지 않아 직접 입력으로 시작해요.</p>}
            {pack && state !== "unsupported" && <div className="grid gap-1 text-sm">
              {state === "ready" ? <div className="flex items-center justify-between">
                <span role="status" className="font-bold">✓ 기기 번역팩 사용 중</span>
                <button className="min-h-11 px-2 underline" onClick={() => {
                  if (window.confirm("이 방향의 번역팩을 삭제할까요? ASAD의 다른 화면에서도 사용할 수 없게 돼요.")) void pack.remove();
                }}>삭제</button>
              </div> : state === "available" || state === "failed" ? <>
                {state === "failed" && <p role="alert">번역팩을 열지 못했어요. 저장 공간과 연결을 확인하고 다시 시도해 주세요.</p>}
                <details open={state === "failed"}>
                  <summary className="cursor-pointer py-3 text-[var(--fg-muted)] underline">기기에서만 번역하기 (선택)</summary>
                  <p className="mb-2">번역할 문장을 ASAD에 보내지 않으려면 설치하세요. Wi-Fi를 권장해요.</p>
                  <button className={button} onClick={() => void pack.prepare(true)}>
                    {state === "failed" ? "설치 다시 시도" : "기기 번역팩 설치"} · 약 {pack.megabytes}MB
                  </button>
                </details>
                {state === "failed" && <button className="min-h-11 underline" onClick={pack.cancel}>번역팩 없이 계속</button>}
              </> : <div className="flex min-h-12 items-center justify-between">
                <span role="status">{typeof state === "number" ? "번역팩 받는 중 " + state + "%" :
                  state === "loading" ? "번역 시험 중…" : "번역팩 확인 중…"}</span>
                <button className="min-h-11 px-2 underline" onClick={pack.cancel}>취소</button>
              </div>}
            </div>}
            {voice && <>
              <button className={tested ? button : primary} onClick={() => {
                setHeard(false);
                setTested(true);
                audio.testVoice();
                if (!tested && !translate && !busy) warmServer(source, target);
              }}>{tested ? "테스트 음성 다시 듣기" : "이어폰 소리 확인"}</button>
              {tested && audio.voiceTest !== "failed" && <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={heard} className="size-5" onChange={(e) => setHeard(e.target.checked)} />
                이어폰에서 테스트 음성이 들렸어요
              </label>}
              {tested && audio.voiceTest === "failed" && <p role="alert">재생에 실패했어요. 기기의 음량과 출력 장치를 확인해 주세요.</p>}
            </>}
            {!audio.supported && <p>이 기기는 음성 출력을 지원하지 않아 자막만 표시해요.</p>}
            <p className="text-sm leading-relaxed text-[var(--fg-muted)]">
              {!typing && "브라우저 제공사에 음성이 전송될 수 있어요. "}
              {translate ? "번역은 이 기기에서만 처리해요. " : direct ?
                "기기에서 번역할 수 없으면 문장을 ASAD 서버에서 번역해요. " :
                "기기 내 번역이 안 되거나 지원 확인이 2초를 넘기면 문장을 OpenRouter와 연결된 모델로 보내요. "}
              상대방의 동의를 받고 개인정보는 말하거나 입력하지 마세요.
            </p>
            {(!voice || tested) && <button className={primary} disabled={!canStart} onClick={begin}>
              {voice ? "동의하고 통역 시작" : "동의하고 자막 시작"}
            </button>}
          </div>
          {audio.supported && <button className="min-h-11 text-sm font-semibold text-[var(--accent)]" onClick={() => {
            stop();
            audio.setPlayback(!audio.enabled);
          }}>{voice ? "소리가 안 들려요 · 자막만 사용" : "이어폰 음성 켜기"}</button>}
          <p className="text-sm text-[var(--fg-muted)]">화면을 열어 두세요. 다른 앱으로 이동하면 통역이 종료돼요.{!translate && !direct && " 이 언어는 무료 서버 한도에 따라 통역이 중단될 수 있어요."}</p>
        </> : <>
          <div className="flex items-center justify-between">
            <p role="status">{audio.status === "speaking" ? "번역 읽는 중" : status}</p>
            <button className={button} onClick={stop}>통역 종료</button>
          </div>
          <section className="gu-panel grid gap-3 rounded-lg border border-[var(--line)] bg-white p-4" aria-label="통역 결과">
            {result ? <>
              <p className="text-sm text-[var(--fg-muted)]">{result.via}</p>
              <p lang={target} aria-live="polite" className="text-2xl font-bold [overflow-wrap:anywhere]">{result.translation}</p>
              <p lang={source} dir="auto" className="text-[var(--fg-muted)] [overflow-wrap:anywhere]">{result.original}</p>
              {voice && <button className={button} onClick={() => { silence(); audio.enqueue(result.translation); }}>다시 듣기</button>}
            </> : <p>{typing ? "문장을 입력하면 여기에 번역이 표시돼요." : "한 문장씩 말하고 잠깐 쉬어 주세요."}</p>}
            {partial && <p lang={source} dir="auto" className="border-t pt-3 [overflow-wrap:anywhere]">{partial}</p>}
          </section>
          {typing && <form className="grid gap-3" onSubmit={(event) => {
            event.preventDefault();
            session.current?.submit(draft);
            setDraft("");
          }}>
            <textarea className="min-h-24 rounded-md border bg-white p-3 text-base" aria-label="번역할 문장" placeholder="번역할 문장" dir="auto"
              value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} />
            <button className={primary} disabled={!draft.trim() || status === "번역 중" || status === "첫 번역 준비 중…"}>번역하기</button>
          </form>}
          {!typing && <button className={button} onClick={() => {
            // Some browsers leave an utterance in the interim state. Let the
            // listener verify and submit it manually, without a second capture.
            session.current?.stop();
            silence();
            setAudioSessionMode("auto");
            setTyped(true);
            setDraft(partial.slice(0, 500));
            setPartial("");
            setStatus("입력 대기");
            session.current = new ListenSession(source, target, callbacks(), translate);
          }}>{partial ? "마이크 끄고 인식한 문장 수정" : "마이크 끄고 직접 입력으로 전환"}</button>}
          <p className="text-sm text-[var(--fg-muted)]">이름·숫자·부정 표현은 원문과 대조하세요. 통역 종료 시 화면의 대화를 지워요.</p>
        </>}
        {warning && <p role="alert" className="text-[var(--danger)]">{warning}</p>}
        {active && audio.notice && <p role="alert">{audio.notice}</p>}
        <Link href="/#express" className="min-h-11 text-center font-semibold text-[var(--accent)]">준비된 질문과 답 보기</Link>
      </main>
    </div>
  );
}
