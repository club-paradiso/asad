"use client";

import { useTiny } from "@/audience/tinyasr/useTiny";
import { HomeLink } from "@/components/HomeLink";
import { CopyText } from "@/components/CopyText";
import { TurnHistory, updateTurns } from "./TurnHistory";
import { ReplyPanel } from "./ReplyPanel";
import { Courier } from "./Courier";
import { scenes, type Scene } from "./conversation";
import type { Turn } from "./listen-session";
import { openSession } from "@/lib/session-client";
import { PhrasePicker } from "./PhrasePicker";
import { useOnline } from "@/hooks/useOnline";
import { preparedExamples } from "@/counter/phrase-match";
import { useReadingSize } from "@/components/brand/ReadingSize";
import { DeskTitle } from "@/components/brand/DeskTitle";
import { useCallback, useEffect, useRef, useState } from "react";
import { LauncherBar } from "@/components/brand/LauncherBar";
import { useCapability } from "@/hooks/useCapability";
import { LIVE_SOURCE_LANGUAGES, findLanguage } from "@/lib/languages";
import { WebSpeechProvider } from "@/providers/stt/webspeech";
import { sttLanguageSupport } from "@/providers/stt/capability";
import { setAudioSessionMode } from "./audio-routing";
import { ListenSession, warmServer, type ListenResult, type ListenCallbacks } from "./listen-session";
import { earbudPairProblem, usesAsadTranslation, type EarbudOutputLanguage } from "./language-pairs";
import { useTranslationPack } from "./useTranslationPack";
import { useSpeechPlayback } from "./useSpeechPlayback";

const button = "min-h-12 rounded-xl border border-[#586788] bg-white px-3 font-semibold text-[var(--accent)]";
const primary = "gu-action min-h-14 rounded-md bg-[var(--accent)] px-3 font-bold text-white disabled:opacity-50";
const select = "mt-1 min-h-12 w-full rounded-md border border-[#586788] bg-white px-2 text-base";

export function PublicListener() {
  const reading = useReadingSize();
  const online = useOnline();
  const [localSession, setLocalSession] = useState(false);
  const [source, setSource] = useState("en-US");
  const [target, setTarget] = useState<EarbudOutputLanguage>("ko-KR");
  const [typed, setTyped] = useState(false);
  const [rows, setRows] = useState<Turn[]>([]);
  const [scene, setScene] = useState<Scene>("auto");
  const [speed, setSpeed] = useState(1.12);
  const [hold, setHold] = useState<"pause" | "reply" | null>(null);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (!finished) return;
    const timer = setTimeout(() => setFinished(false), 2700);
    return () => clearTimeout(timer);
  }, [finished]);
  const [active, setActive] = useState(false);
  const [warning, setWarning] = useState("");
  const [partial, setPartial] = useState("");
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ListenResult | null>(null);
  const [draft, setDraft] = useState("");
  const speakResults = useRef(false);
  const probing = useRef(false);
  const [detected, setDetected] = useState(false);
  const iphone = useCapability(() => /iPhone/i.test(navigator.userAgent));
  const [heard, setHeard] = useState(false);
  const session = useRef<ListenSession | null>(null);
  const audio = useSpeechPlayback(target);
  const { stop: silence } = audio;
  const hasMic = useCapability(() => WebSpeechProvider.isSupported());
  const { pack, state, busy, translate } = useTranslationPack(source, target);
  const tiny = useTiny(translate ? source : "");
  const localMic = translate && tiny.pack;
  const canListen = !!localMic || hasMic && sttLanguageSupport("webspeech", source) !== "unsupported";
  const offline = active ? localSession : !online;
  const typing = (offline && !localMic) || typed || !canListen;
  const voice = !offline && audio.supported && audio.enabled;
  const direct = usesAsadTranslation(source, target);
  const examples = preparedExamples(source, target);
  const canStart = !busy && !tiny.busy && (!tiny.pack || !!translate || typed) && !earbudPairProblem(source, target) &&
    (!offline || !!translate || examples.length > 0);
  const checking = active && !hold && voice && !heard;
  const iphoneCheck = checking && !typing && iphone;
  const testing = audio.voiceTest === "pending" || audio.voiceTest === "started";
  const micReady = typing || status === "듣는 중";

  const stage = !active ? "setup" : hold ?? (checking ? "sound" : typing ? "write" : "listen");
  const previous = useRef(stage);
  const heading = useRef<HTMLHeadingElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const confirmedButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // A stage change replaces the control the visitor just used. Keep focus
  // with the task, without interrupting reading on each recognition event.
  useEffect(() => {
    if (previous.current === stage) return;
    previous.current = stage;
    if (stage === "setup") startButton.current?.focus();
    else if (stage === "write" && input.current) input.current.focus();
    else heading.current?.focus();
  }, [stage]);

  useEffect(() => {
    if (checking && audio.voiceTest === "ended" && micReady &&
        (!document.activeElement || document.activeElement === document.body)) {
      confirmedButton.current?.focus();
    }
  }, [checking, audio.voiceTest, micReady]);

  const release = useCallback(() => {
    probing.current = false;
    speakResults.current = false;
    session.current?.stop();
    session.current = null;
    silence();
    setAudioSessionMode("auto");
  }, [silence]);

  const stop = useCallback(() => {
    release();
    setActive(false);
    setRows([]);
    setHold(null);
    setLocalSession(false);
    setPartial("");
    setDraft("");
    setResult(null);
    setWarning("");
    setStatus("");
    setHeard(false);
    setDetected(false);
  }, [release]);

  useEffect(() => {
    if (!active || localSession) return;
    const disconnected = () => {
      stop();
      setWarning("인터넷 연결이 끊겨 통역을 멈췄어요. 글로 계속할 수 있어요.");
    };
    window.addEventListener("offline", disconnected);
    return () => window.removeEventListener("offline", disconnected);
  }, [active, localSession, stop]);

  useEffect(() => {
    const hidden = () => {
      if (!document.hidden) return;
      stop();
      if (iphoneCheck) setWarning("화면을 벗어나 마이크를 껐어요. 다시 켜고 입력과 출력을 확인하세요.");
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [iphoneCheck, stop]);

  useEffect(() => {
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      release();
    };
  }, [release, stop]);

  useEffect(() => {
    if (!checking || typing) return;
    const timer = setTimeout(() => {
      stop();
      setWarning("소리 확인 시간이 지나 마이크를 껐어요. 다시 마이크를 켜 주세요.");
    }, 60000);
    return () => clearTimeout(timer);
  }, [checking, typing, stop]);

  const resetProbe = useCallback(() => {
    silence();
    setDetected(false);
    probing.current = true;
  }, [silence]);

  useEffect(() => {
    if (!active || !voice) return;
    // Some browsers also fire devicechange on initial permission. There
    // is no confirmed route to invalidate before the first test starts.
    const changed = () => {
      if (!session.current) return;
      // Selecting the iPhone input during setup is expected. Reset both
      // checks without ending capture or authorising any speech output.
      if (iphoneCheck && !speakResults.current) {
        resetProbe();
        return;
      }
      if (!heard && audio.voiceTest === "untested") return;
      stop();
      setWarning("오디오 장치가 바뀌어 통역을 멈췄어요. 이어폰을 확인하고 다시 시작하세요.");
    };
    const devices = navigator.mediaDevices;
    devices?.addEventListener?.("devicechange", changed);
    return () => devices?.removeEventListener?.("devicechange", changed);
  }, [active, voice, heard, audio.voiceTest, stop, iphoneCheck, resetProbe]);

  const callbacks = (writing = typing): ListenCallbacks => ({
    inputDetected: () => { if (probing.current) setDetected(true); },
    turn: row => setRows(current => updateTurns(current, row)),
    status: setStatus, partial: setPartial, warning: setWarning,
    failed: (message) => { stop(); setWarning(message); setTyped(true); },
    result: (answer) => {
      setWarning("");
      setResult(answer);
      if (writing) setDraft((text) => text.trim() === answer.original ? "" : text);
      if (speakResults.current) audio.enqueue(answer.translation);
    },
  });

  const interruptQueue = () => {
    setRows(current => current.map(row => row.state === "waiting" ? { ...row, state: "missed" } : row));
  };

  const holdSession = (mode: "pause" | "reply") => {
    release();
    interruptQueue();
    setWarning("");
    setDetected(false);
    setPartial("");
    setHeard(false);
    setHold(mode);
  };

  const begin = () => {
    if (!canStart || session.current) return;
    silence();
    setWarning("");
    setFinished(false);
    setHold(null);
    setLocalSession(offline);
    setActive(true);
    setStatus(typing ? "입력 대기" : "마이크 연결 중");
    const next = new ListenSession(source, target, callbacks(), translate, offline, scene, localMic);
    session.current = next;
    if (!typing) {
      probing.current = iphone && voice;
      audio.prepareMic();
      next.start({ checkOutput: voice });
    } else if (voice) {
      audio.testVoice();
    }
    if (!offline && !translate && !busy) {
      // Prepare authentication during the user's sound check or typing.
      // No utterance is sent. Don't load a graph after the session ends.
      void openSession().then(ok => {
        if (ok && session.current === next && voice) warmServer(source, target);
      });
    }
  };

  const confirm = (withSound: boolean) => {
    if (!session.current || !checking || !micReady) return;
    if (withSound && audio.voiceTest !== "ended") return;
    silence();
    probing.current = false;
    speakResults.current = withSound;
    if (!withSound) audio.setPlayback(false);
    session.current.confirmOutput();
    setHeard(withSound);
  };

  const play = (text: string) => {
    if (!speakResults.current) return;
    silence();
    audio.enqueue(text);
  };
  const history = <TurnHistory rows={rows} source={source} target={target}
    play={!hold && voice ? play : undefined} retry={hold ? undefined : row => {
      setWarning("");
      session.current?.submit(row.original, row);
    }} />;
  return (
    <div lang="ko" data-surface="launcher" data-large-text={reading.large} className="min-h-dvh">
      <LauncherBar reading={reading.control} />
      <main id="main-content" className="listen-screen mx-auto grid max-w-xl grid-cols-1 gap-3 px-4 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] break-keep [overflow-wrap:anywhere]">
        {active ? <h1 tabIndex={-1} ref={heading} className="scroll-mt-20 text-2xl font-bold">
          {hold === "reply" ? `${findLanguage(target)?.ko} → ${findLanguage(source)?.ko}` :
            `${findLanguage(source)?.ko} → ${findLanguage(target)?.ko}`}
          <span className="sr-only">{hold === "reply" ? " 답장" : hold ? " 일시정지" : checking ? " 이어폰 확인" : " 통역 시작"}</span>
        </h1> : <DeskTitle desk="listen"><h1>이어폰 통역</h1></DeskTitle>}
        {!active && finished && !warning && <div className="gu-shift" role="status"><Courier mode="off" />통역 종료 · 구 대리 퇴근!</div>}
        {offline && <p role="status" className="rounded-lg bg-[#ffedaa] px-3 py-2 font-semibold">
          {online ? "다시 연결됐어요. 종료할 때까지 기기에서만 번역해요." :
            "오프라인 · 음성 대신 글로 대화해요."}
        </p>}
        {warning && <p role="alert" className="rounded-lg bg-white p-3 font-semibold text-[#972505]">{warning}</p>}
        {!active ? <>
          <div className="gu-panel grid grid-cols-1 gap-3 bg-white p-4">
            <h2 className="text-lg font-bold">{voice ? "1. 언어 선택" : "언어 선택"}</h2>
            <div className="listen-languages" data-swap={direct}>
              <label className="min-w-0 font-semibold">{typing ? "입력할 언어" : "말하는 언어"}
                <select className={select} value={source} onChange={(e) => {
                  const lang = e.target.value;
                  setWarning("");
                  setSource(lang);
                  if (lang === target) {
                    setTarget(lang === "ko-KR" ? "en-US" : "ko-KR");
                    stop();
                  }
                }}>
                  {LIVE_SOURCE_LANGUAGES.map((lang) => <option key={lang.id} value={lang.id}>{lang.ko}</option>)}
                </select>
              </label>
              {direct && <button type="button" className="gu-swap" aria-label="언어 방향 바꾸기" disabled={busy && state !== "failed"}
                onClick={() => {
                  if (source !== "en-US" && source !== "ko-KR") return;
                  stop();
                  setSource(target);
                  setTarget(source);
                }}>
                <svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 8h16l-4-4M20 16H4l4 4" />
                </svg>
              </button>}
              <label className="min-w-0 font-semibold">{voice ? "들을 언어" : "자막 언어"}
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
            {translate && (!typed || offline) && tiny.control()}
            {offline && localMic && <button className={button} onClick={() => setTyped(!typed)}>
              {typed ? "마이크로 말하기" : "직접 입력"}
            </button>}
            {offline ? <p id="listen-consent">
              {!typing && localMic ? "상대방의 동의를 받고 말하세요. 이 기기에서 인식하고 번역해요." : translate ? "받아 둔 번역팩으로 직접 입력한 문장을 번역해요." :
                examples.length ? "이 언어는 준비된 문장 " + examples.length + "개를 바로 번역할 수 있어요." :
                "이 언어의 준비된 문장이 없어요. 영어 또는 한국어를 골라 주세요."}
            </p> : <>
            <p className="font-medium" role="status">
              {typing
                ? voice ? "이어폰을 연결하세요. 소리를 확인한 뒤 문장을 입력해요." : "문장을 입력하면 번역이 화면에 나와요."
                : <>{voice && "이어폰을 연결하세요. "}마이크 사용을 물으면 <strong>‘허용’</strong>을 누르세요.</>}
            </p>
            {!canListen && <p>지금은 글로 입력할 수 있어요. 말로 하려면 Safari나 Chrome에서 열고 언어를 확인하세요.</p>}
            {!audio.supported && <p>이 기기에서는 번역을 자막으로 보여 드려요.</p>}
            <p id="listen-consent" className="text-sm leading-relaxed text-[var(--fg-muted)]">
              상대방의 동의를 받고 개인정보는 빼 주세요.{" "}
              {!typing && (localMic ? "TinyASR가 이 기기에서만 음성을 인식해요. " : "음성은 브라우저 제공사에 전송될 수 있어요. ")}
              {translate ? "번역은 이 기기에서 처리해요." : direct ?
                "필요할 때 ASAD 서버로 문장을 보내 번역해요." :
                "기기에서 번역할 수 없으면 외부 번역 서비스로 문장을 보내요."}
            </p>
            </>}
            <button className={primary} ref={startButton} aria-describedby="listen-consent" disabled={!canStart} onClick={begin}>
              {busy ? state === "failed" ? "아래에서 번역 방법을 선택하세요" : "번역 준비 중…" :
                offline ? (!typing && localMic ? "동의하고 마이크 켜기" : translate ? "글로 번역하기" : "준비된 문장 고르기") : !voice ? "동의하고 자막 시작" : typing ? "동의하고 이어폰 소리 확인" : "동의하고 마이크 켜기"}
            </button>
            {!offline && (canListen || audio.supported) && <div className="flex flex-wrap gap-2">
              {canListen && <button className={button + " grow"} onClick={() => {
                setWarning("");
                setTyped(!typed);
              }}>{typed ? "마이크로 말하기" : "직접 입력"}</button>}
              {audio.supported && <button className={button + " grow"} onClick={() => {
                stop();
                audio.setPlayback(!audio.enabled);
              }}>{voice ? "자막만 보기" : "이어폰 음성 켜기"}</button>}
            </div>}
          </div>
          {!offline && <details className="gu-history">
            <summary>대화 상황 · {scenes[scene]}</summary>
            <label className="block pb-3">상황에 맞는 표현
              <select className={select} value={scene} onChange={e => setScene(e.target.value as Scene)}>
                {Object.entries(scenes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
          </details>}
          {pack && state !== "unsupported" && <div className="grid gap-1 text-sm">
            {state === "ready" ? <div className="flex items-center justify-between">
              <span role="status" className="font-bold">✓ 이 기기에서 번역 중</span>
              <button className="min-h-11 px-2 underline" onClick={() => {
                if (window.confirm("이 방향의 번역팩을 삭제할까요? ASAD의 다른 화면에서도 사용할 수 없게 돼요.")) void pack.remove();
              }}>번역팩 삭제</button>
            </div> : state === "available" || state === "failed" ? <>
              {state === "failed" && <p role="alert">번역팩을 열지 못했어요. 저장 공간과 연결을 확인하고 다시 시도해 주세요.</p>}
              {online && <details open={state === "failed"}>
                <summary className="cursor-pointer py-3 text-[var(--fg-muted)] underline">인터넷 없이 번역하려면 (선택)</summary>
                <p className="mb-2">지금 선택한 방향의 번역팩을 Wi-Fi로 받으세요. 연결이 끊겨도 직접 입력한 문장을 번역할 수 있어요.</p>
                <button className={button} onClick={() => void pack.prepare(true)}>
                  {state === "failed" ? "설치 다시 시도" : "기기 번역팩 설치"} · 약 {pack.megabytes}MB
                </button>
              </details>}
              {state === "failed" && <button className="min-h-11 underline" onClick={pack.cancel}>번역팩 없이 계속</button>}
            </> : <div className="flex min-h-12 items-center justify-between">
              <span role="status">{typeof state === "number" ? "번역팩 받는 중 " + state + "%" :
                state === "loading" ? "번역 준비 중…" : "번역팩 확인 중…"}</span>
              <button className="min-h-11 px-2 underline" onClick={pack.cancel}>취소</button>
            </div>}
          </div>}
          {online && !direct && !translate && <details className="text-[var(--fg-muted)]">
            <summary className="min-h-11 cursor-pointer py-2">이 언어의 번역 방법</summary>
            <p>기기에서 2초 안에 준비되지 않으면 OpenRouter를 통해 번역해요. 연결이 어려울 때는 준비된 질문과 답을 이용하세요.</p>
          </details>}
        </> : <>
          <div className="flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-2">
              {!hold && <Courier mode={status.includes("번역") ? "type" : partial || status === "듣는 중" ? "hear" : "wait"} />}
              <p role="status">{hold === "reply" ? "답장 중" : hold ? "일시정지" : audio.status === "speaking" ? "번역 읽는 중" : checking && !typing && micReady ? "마이크 켜짐" : status}</p>
            </div>
            <button className={button + " shrink-0"} onClick={() => { stop(); setFinished(true); }}>통역 종료</button>
          </div>
          {hold === "reply" ? <ReplyPanel source={target} target={source} local={offline || !!translate}
            canDictate={!typing && sttLanguageSupport("webspeech", target) !== "unsupported"} scene={scene} resume={begin} /> : hold === "pause" ? <>
            <button className={primary} onClick={begin}>통역 재개</button>
            <p>마이크와 소리를 껐어요. {voice && "재개할 때 이어폰 소리를 다시 확인해요."}</p>
            {history}
          </> : checking ? <section className="gu-panel grid gap-3 bg-white p-4" aria-label="이어폰 확인">
            <h2 className="text-xl font-bold">2. 이어폰 확인</h2>
            {iphoneCheck && <>
              <p>상대방이 iPhone 가까이에서 짧게 말해 보세요. 지금은 마이크만 확인해요.</p>
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg bg-[#eef2ff] px-3">
                <span role="status" className="font-semibold text-[var(--accent)]">
                  {detected ? "말소리 인식됨" : audio.voiceTest !== "untested" ? "입력 다시 확인 가능" : micReady ? "말소리 기다리는 중" : "마이크 연결 중"}
                </span>
                <button className="min-h-11 underline" onClick={resetProbe}>입력 다시 확인</button>
              </div>
              <details>
                <summary className="min-h-11 cursor-pointer py-2 font-semibold text-[var(--accent)]">iPhone 마이크 + AirPods 설정 방법</summary>
                <ol className="grid list-decimal gap-2 pl-5">
                  <li>화면 오른쪽 위에서 아래로 쓸어내려 제어 센터를 여세요. 홈 버튼이 있다면 화면 아래에서 위로 쓸어올리세요.</li>
                  <li>위쪽의 Safari 등 브라우저 이름을 누르고 ‘입력’에서 <strong>iPhone 마이크</strong>를 고르세요. 입력 메뉴가 없으면 기본 마이크를 사용해요.</li>
                  <li>제어 센터의 재생 대상을 <strong>AirPods</strong>로 선택하세요. 돌아와서 ‘입력 다시 확인’을 누르세요.</li>
                </ol>
              </details>
            </>}
            <p role="status">
              {audio.voiceTest === "ended" ? "이어폰에서만 들렸나요? 휴대폰에서 들리면 이어폰을 다시 연결하세요." :
                testing ? "안내 음성이 끝날 때까지 들어 보세요." :
                "아래 버튼을 눌러 안내 음성이 이어폰에서만 들리는지 확인하세요."}
            </p>
            {audio.voiceTest === "failed" && <p role="alert">소리가 나지 않으면 음량을 높이고 이어폰을 다시 연결해 보세요. 자막으로도 시작할 수 있어요.</p>}
            {audio.voiceTest === "ended" && <button ref={confirmedButton} className={primary} disabled={!micReady} onClick={() => confirm(true)}>
              이어폰에서 들렸어요 · 통역 시작
            </button>}
            <button className={audio.voiceTest === "ended" ? button : primary} disabled={!micReady || testing}
              onClick={() => {
                probing.current = false;
                audio.testVoice(typing ? "playback" : "play-and-record");
              }}>
              {testing ? "테스트 음성 재생 중…" : audio.voiceTest === "untested" ? "이어폰 소리 확인" : "테스트 음성 다시 듣기"}
            </button>
            <button className={button} disabled={!micReady} onClick={() => confirm(false)}>소리 없이 자막만 보기</button>
          </section> : <>
            <h2 className="text-lg font-bold">{offline ? "글로 번역하기" : voice ? "3. 통역 중" : "자막 통역 중"}</h2>
            <section className="gu-panel grid grid-cols-1 gap-3 rounded-lg border border-[var(--line)] bg-white p-4" aria-label="통역 결과">
              <p lang={target} aria-live="polite" aria-atomic="true"
                className={result ? "text-2xl font-bold [overflow-wrap:anywhere]" : "sr-only"}>{result?.translation}</p>
              {result ? <>
                <p lang={source} dir="auto" className="text-[var(--fg-muted)] [overflow-wrap:anywhere]">{result.original}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {voice && <button className={button} onClick={() => play(result.translation)}>다시 듣기</button>}
                  <CopyText key={result.translation} value={result.translation} label="번역 복사" />
                </div>
              </> : <p>{offline && !translate ? "아래에서 문장을 누르면 여기에 번역이 나와요." : typing ? "문장을 입력하면 여기에 번역이 표시돼요." : "한 문장씩 말하고 잠깐 쉬어 주세요."}
                {!typing && direct && !partial && <span className="mt-2 block text-[var(--fg-muted)]">
                  이렇게 말해 보세요. <q lang={source}>{source === "en-US" ? "The train arrives in five minutes." : "오늘은 바다를 보러 가고 싶어요."}</q>
                </span>}</p>}
              {partial && <p lang={source} dir="auto" className="border-t pt-3 [overflow-wrap:anywhere]">{partial}</p>}
            </section>
            {!typing && <div className="gu-pair-actions">
              {(direct || preparedExamples(target, source).length > 0) &&
                <button className={primary} onClick={() => holdSession("reply")}>{direct ? "내가 답하기" : "준비된 답장"}</button>}
              <button className={button} onClick={() => holdSession("pause")}>일시정지</button>
            </div>}
            {typing && (!offline || translate) && <form className="grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              setWarning("");
              setResult(null);
              session.current?.submit(draft);
            }}>
              <label htmlFor="listen-text" className="font-semibold">번역할 문장</label>
              <textarea ref={input} id="listen-text" className="min-h-24 min-w-0 w-full rounded-md border bg-white p-3 text-base" placeholder="여기에 입력하세요" dir="auto"
                value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={500} />
              <button className={primary} disabled={!draft.trim() || status === "번역 중" || status === "첫 번역 준비 중…"}>번역하기</button>
            </form>}
            {typing && (direct || preparedExamples(target, source).length > 0) &&
              <button className={button} onClick={() => holdSession("reply")}>{direct ? "내가 답하기" : "준비된 답장"}</button>}
            {history}
            {voice && <label className="flex flex-wrap items-center justify-between gap-2 font-semibold">읽는 속도
              <select className="min-h-12 rounded-xl border border-[#586788] bg-white px-3" value={speed}
                onChange={e => { const rate = Number(e.target.value); setSpeed(rate); audio.setRate(rate); }}>
                <option value="0.8">천천히</option><option value="1.12">보통</option><option value="1.35">빠르게</option>
              </select>
            </label>}
            {typing && examples.length > 0 && <PhrasePicker source={source} target={target} examples={examples}
              open={offline && !translate} busy={status === "번역 중" || status === "첫 번역 준비 중…"}
              choose={line => {
                session.current?.submit(line);
                heading.current?.focus();
                heading.current?.scrollIntoView({ block: "start" });
              }} />}
            {!typing && <button className={button} onClick={() => {
              // Some browsers leave an utterance in the interim state. Let the
              // listener verify and submit it manually, without a second capture.
              session.current?.stop();
              interruptQueue();
              silence();
              // Switching off capture may switch the output back to the phone.
              speakResults.current = false;
              setHeard(false);
              setAudioSessionMode("auto");
              setTyped(true);
              setDraft(partial.slice(0, 500));
              setPartial("");
              setStatus("입력 대기");
              session.current = new ListenSession(source, target, callbacks(true), translate, offline, scene);
              if (voice) audio.testVoice();
            }}>{partial ? "마이크 끄고 인식한 문장 수정" : "마이크 끄고 직접 입력으로 전환"}</button>}
            <p className="text-[var(--fg-muted)]">통역하는 동안 이 화면을 열어 두세요. 종료하면 화면의 대화가 지워져요.</p>
            {result && <details>
              <summary className="min-h-11 cursor-pointer py-2">번역 정보</summary>
              <p>{result.via}</p>
            </details>}
          </>}
        </>}
        {active && audio.notice && <p role="alert">{audio.notice}</p>}
        {!active && <HomeLink href="/#travel" className="flex min-h-12 items-center justify-center font-semibold text-[var(--accent)]">여행 회화 · 인터넷 없이 40문장</HomeLink>}
        <HomeLink href="/#express" className="flex min-h-11 items-center justify-center text-center font-semibold text-[var(--accent)]">준비된 질문과 답 보기</HomeLink>
      </main>
    </div>
  );
}
