"use client";

import { Diagnostics } from "@/audience/tinyasr/Diagnostics";
import { Timings } from "@/audience/tinyasr/metrics";
import { TinySpeech } from "@/audience/tinyasr/provider";
import { useTiny } from "@/audience/tinyasr/useTiny";
import { numericDifference } from "@/audience/notice";
import { profiles, guidance, type Mode } from "@/audience/modes";
import { BoardEditor } from "./Board";
import { Script } from "./Script";
import type { ScriptRow } from "@/audience/script";
import { Invite } from "./Check";
import type { ResponseStats } from "@/audience/check";
import { Booth } from "@/audience/memory";
import { Studio } from "./Studio";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  languages,
  MAX_TARGETS,
  AudienceError,
  send,
  type Caption,
  type Keys,
  type Question,
} from "@/audience/protocol";
import { Publisher, translate, type Publication, type Channel } from "@/audience/publisher";
import { prepareChannel, opus, desktop } from "@/audience/channels";
import { QrCode } from "@/features/counter/QrCode";
import { languageEndonym } from "@/lib/languages";
import { openSession } from "@/lib/session-client";
import { useWakeLock } from "@/hooks/useWakeLock";
import { MicrophoneCapture } from "@/providers/stt/audio";
import { enabledHere, recognizeHere } from "@/audience/local-speech";
import type { SpeechProvider } from "@/providers/stt/types";
import { LocalSpeechProvider, speechProfile } from "@/providers/offline/speech";
import { localRuntime } from "@/providers/offline/runtime";
import { WebSpeechProvider } from "@/providers/stt/webspeech";
import type { TranscriptSegment } from "@/types";
import s from "./audience.module.css";

const noEvents = () => () => {};
const initial: Publication = { lines: [], pending: 0, issue: "" };
const empty: TranscriptSegment[] = [];
type Incoming = Question & { result?: string };
const end = (keys: Keys) => send({ ...keys, action: "end" }, true);
const koreanPair = (source: string) => (source === "ko-KR" ? "en-US" : source === "en-US" ? "ko-KR" : "");

export function Standalone() {
  const [source, setSource] = useState("ko-KR");
  const [active, setActive] = useState(false);
  return (
    <main className={s.page} lang="ko">
      <div className={s.wrapper}>
        <header className={s.mast}>
          <Link href="/live">← ASAD Live</Link>
          <span>진행자용</span>
        </header>
        <h1>청중에게 자막 보내기</h1>
        <p>한 번의 발표를 여러 언어로 공유하세요. 청중은 QR을 찍고 읽을 언어를 고르면 돼요.</p>
        <label className={s.row}>
          발표 언어
          <select value={source} disabled={active} onChange={(e) => setSource(e.target.value)}>
            {languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.ko === l.endonym ? l.ko : l.ko + " · " + l.endonym}
              </option>
            ))}
          </select>
        </label>
        <Host key={source} source={source} onAir={setActive} />
      </div>
    </main>
  );
}

export function LiveAudience({
  source,
  segments,
  onOpen,
}: {
  source: string;
  segments: TranscriptSegment[];
  onOpen: (open: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [count, setCount] = useState(0);
  if (!languages.some((l) => l.id === source)) return null;
  return (
    <>
      <button
        type="button"
        className={s.launch}
        data-on={active}
        onClick={() => {
          dialog.current?.showModal();
          onOpen(true);
        }}
      >
        {waiting ? "검토 대기" : active ? "● 송출" : "청중 QR"}
        {count > 0 && " · " + count}
      </button>
      <dialog ref={dialog} aria-label="청중 자막" className={s.dialog} onClose={() => onOpen(false)}>
        <div className={s.wrapper} lang="ko">
          <div className={s.mast}>
            <strong>ASAD / 청중 자막</strong>
            <button onClick={() => dialog.current?.close()}>콘솔로 돌아가기</button>
          </div>
          <Host
            source={source}
            segments={segments}
            onAir={setActive}
            onQuestions={setCount}
            onReview={setWaiting}
          />
        </div>
      </dialog>
    </>
  );
}

function Host({
  source,
  segments = empty,
  onAir,
  onQuestions,
  onReview,
}: {
  source: string;
  segments?: TranscriptSegment[];
  onAir: (on: boolean) => void;
  onQuestions?: (count: number) => void;
  onReview?: (waiting: boolean) => void;
}) {
  const integrated = !!onQuestions;
  const [booth] = useState(() => new Booth());
  const [channels] = useState(() => new Map<string, Channel>());
  const [targets, setTargets] = useState<string[]>([]);
  const [choice, setChoice] = useState(source === "en-US" ? "ko-KR" : "en-US");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [gate, setGate] = useState(false);
  const [access, setAccess] = useState("");
  const [keys, setKeys] = useState<Keys>();
  const [selective, setSelective] = useState(true);
  const [script, saveScript] = useState<ScriptRow[]>([]);
  const [mode, setMode] = useState<Mode>("general");
  const [manualReview, setReview] = useState(false);
  const [quick, setQuick] = useState(false);
  const [repeatLocal,setRepeatLocal] = useState(false);
  const [lowCpu,setLowCpu] = useState(false);
  const [adaptivePause,setAdaptivePause] = useState(false);
  const [previewLocal, setPreviewLocal] = useState(false);
  const [publication, setPublication] = useState(initial);
  const [stats, setStats] = useState<ResponseStats>();
  const [questions, setQuestions] = useState<Incoming[]>([]);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [showQR, setShowQR] = useState(true);
  const [lost, setLost] = useState(false);
  const [pressure, setPressure] = useState({ pending: 0, lost: 0 });
  const [profile, setProfile] = useState("");
  const [finalOnly, setFinalOnly] = useState(false);
  const [ambient, setAmbient] = useState(false);
  const [mic, setMic] = useState(false);
  const [partial, setPartial] = useState("");
  const speech = useRef<SpeechProvider | null>(null);
  const capture = useRef<MicrophoneCapture | null>(null);
  const unpin = useRef<(() => void) | null>(null);
  const publisher = useRef<Publisher | null>(null);
  const [meter] = useState(() => new Timings());
  const tiny = useTiny(source, meter);
  useEffect(() => {
    if(publication.draft) publisher.current?.rendered(publication.draft);
  }, [publication.draft]);
  const [cpu, setCpu] = useState(false);
  const [local, setLocal] = useState(false);
  const available = useSyncExternalStore(noEvents, enabledHere, () => false);
  const canAccelerate = available && !integrated && mode === "general" && !!channels.get("en-US")?.reviewedOpus;
  const accelerated = canAccelerate && quick;
  const canPreview = !!tiny.pack && source === "ko-KR" && mode === "general" &&
    !!channels.get("en-US")?.localPreview && !accelerated;
  const review = manualReview || mode === "medical" || accelerated || !!tiny.pack;
  const [viewerOrigin, setOrigin] = useState("");
  const preparing = useRef<AbortController | null>(null);
  const baseline = useRef(segments.length);
  const active = useRef<Keys | undefined>(undefined);
  const join = keys ? (viewerOrigin || window.location.origin) + "/audience#" + keys.room : "";
  useWakeLock(!!keys);

  useEffect(() => {
    baseline.current = segments.length;
    publisher.current?.ingest(segments);
  }, [segments]);

  useEffect(() => {
    const cleanup = () => {
      preparing.current?.abort();
      publisher.current?.close();
      const prior = speech.current;
      speech.current = null;
      void capture.current?.stop();
      capture.current = null;
      void prior?.disconnect();
      unpin.current?.();
      unpin.current = null;
      if (active.current) void end(active.current).catch(() => {});
      active.current = undefined;
      for (const channel of channels.values()) channel.dispose();
      channels.clear();
    };
    const leave = (event: PageTransitionEvent) => {
      if (!active.current && !channels.size && !preparing.current && !unpin.current) return;
      cleanup();
      // A restored bfcache document must not retain a dead room or mic.
      if (event.persisted)
        window.addEventListener("pageshow", () => window.location.reload(), { once: true });
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      cleanup();
    };
  }, [channels]);

  useEffect(() => {
    if (!keys) return;
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    const answers = new Map<string, string | undefined>();
    // A burst of questions must not exhaust an on-device worker's slots.
    const lanes = new Map<string, Promise<void>>();
    const poll = async () => {
      try {
        const { questions, counts, revision, groups } = await send<
          ResponseStats & {
            questions: Question[];
          }
        >({ action: "inbox", ...keys });
        if (done) return;
        setLost(false);
        setStats({ counts, revision, groups });
        setQuestions(questions.map((q) => ({ ...q, result: answers.get(q.id) })));
        onQuestions?.(questions.length);
        for (const id of answers.keys()) if (!questions.some((q) => q.id === id)) answers.delete(id);
        for (const q of questions) {
          if (answers.has(q.id) || q.language === source) continue;
          const channel = channels.get(q.language);
          answers.set(q.id, undefined);
          const previous = lanes.get(q.language) ?? Promise.resolve();
          lanes.set(
            q.language,
            previous.then(async () => {
              if (done || !answers.has(q.id)) return;
              const result = channel
                ? await translate(channel.reverse, q.text, q.language, source, channel.reserve?.reverse)
                : "";
              if (done || !answers.has(q.id)) return;
              answers.set(q.id, result);
              setQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, result } : item)));
            }),
          );
        }
      } catch (error) {
        if (done) return;
        if (error instanceof AudienceError && [403, 410].includes(error.status)) {
          reset();
          setNotice("공유가 만료됐어요. 새 QR을 발급하세요.");
          return;
        }
        setLost(true);
      }
      if (!done) timer = setTimeout(poll, 1800);
    };
    void poll();
    return () => {
      done = true;
      clearTimeout(timer);
    };
    // reset only reads stable refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, channels, source, onQuestions]);

  function stopMic() {
    publisher.current?.cancelPreview();
    const provider = speech.current;
    speech.current = null;
    void capture.current?.stop();
    capture.current = null;
    void provider?.disconnect();
    setMic(false);
    setPressure({ pending: 0, lost: 0 });
    setPartial("");
  }

  function reset() {
    stopMic();
    active.current = undefined;
    publisher.current?.close();
    publisher.current = null;
    setKeys(undefined);
    saveScript([]);
    setPublication(initial);
    onReview?.(false);
    setQuestions([]);
    setStats(undefined);
    setLost(false);
    setCopied(false);
    setShowQR(true);
    setMessage("");
    onAir(false);
    onQuestions?.(0);
  }

  async function prepare(target: string, usePack = false) {
    if (channels.has(target) || busy || keys) return;
    const controller = new AbortController();
    preparing.current = controller;
    setBusy("번역 준비 중…");
    setNotice("");
    const timer = setTimeout(() => controller.abort(), usePack ? 300000 : 90000);
    try {
      const pair = usePack
        ? await opus(source, controller.signal, setBusy)
        : await prepareChannel(source, target, controller.signal);
      if (controller.signal.aborted) {
        pair.dispose();
        return;
      }
      if (usePack) setReview(true);
      channels.set(target, pair);
      saveScript([]);
      booth.activate();
      setTargets([...channels.keys()]);
      setChoice(languages.find((l) => l.id !== source && !channels.has(l.id))?.id ?? "");
    } catch {
      setNotice(
        controller.signal.aborted
          ? "언어 준비가 중단됐어요."
          : usePack
            ? "번역팩 준비 실패 · 인터넷과 여유 공간을 확인하세요."
            : "이 기기에서 양방향 번역을 준비하지 못했어요. 데스크톱 Chrome에서 지원되는 언어를 고르거나 한영 번역팩을 사용하세요.",
      );
    } finally {
      clearTimeout(timer);
      setBusy("");
    }
  }

  async function start() {
    if (busy || tiny.busy || active.current) return;
    setNotice("");
    setBusy("QR 발급 중…");
    const controller = new AbortController();
    preparing.current = controller;
    try {
      if (gate && !(await openSession(access))) {
        setNotice("접근 키를 확인하세요.");
        return;
      }
      const { viewerOrigin, ...result } = await send<Keys & { viewerOrigin?: string }>({
        action: "create",
        source,
        targets,
      });
      setOrigin(viewerOrigin ?? "");
      if (controller.signal.aborted) {
        void end(result).catch(() => {});
        return;
      }
      active.current = result;
      publisher.current = new Publisher(
        result,
        channels,
        baseline.current,
        (value) => {
          setPublication(value);
          onReview?.(!!value.draft);
        },
        source,
        undefined,
        review,
        selective,
        script,
        booth,
        mode,
        accelerated,
        tiny.pack ? meter : undefined,
        canPreview && repeatLocal && !previewLocal,
      );
      setKeys(result);
      onAir(true);
      setGate(false);
      setAccess("");
    } catch (error) {
      if (error instanceof AudienceError && error.status === 403) setGate(true);
      else
        setNotice(
          error instanceof AudienceError && error.status === 503
            ? "공유 저장소를 사용할 수 없어요. 단일 Node 서버에서 실행하거나 서버의 공유 저장소 설정을 확인하세요."
            : "QR 발급 실패 · 잠시 뒤 다시 시도하세요.",
        );
    } finally {
      setBusy("");
    }
  }

  async function addDesktop(target: string) {
    if (busy || keys) return;
    const controller = new AbortController();
    preparing.current = controller;
    const timer = setTimeout(() => controller.abort(), 40000);
    setBusy("로컬 엔진 확인 중…");
    setNotice("");
    try {
      const local = await desktop(source, target, controller.signal);
      if (controller.signal.aborted) return;
      const primary = channels.get(target);
      if (primary) primary.reserve = local;
      else channels.set(target, local);
      saveScript([]);
      booth.activate();
      setTargets([...channels.keys()]);
      setChoice(languages.find((l) => l.id !== source && !channels.has(l.id))?.id ?? "");
    } catch {
      setNotice("로컬 M2M-100을 사용할 수 없어요. 진행 컴퓨터의 서버 설정과 언어 지원을 확인하세요.");
    } finally {
      clearTimeout(timer);
      setBusy("");
    }
  }

  async function cpuSpeech() {
    if (busy || keys || !enabledHere() || (local && !cpu)) return;
    if(cpu) {
      setCpu(false);
      setLocal(false);
      return;
    }
    const controller = new AbortController();
    preparing.current = controller;
    setBusy("이 컴퓨터의 음성 인식 서버 확인 중…");
    setNotice("");
    try {
      await recognizeHere(new Float32Array(), controller.signal);
      controller.signal.throwIfAborted();
      setCpu(true);
      setLocal(true);
    } catch {
      if(!controller.signal.aborted) setNotice("이 컴퓨터의 Whisper Base를 확인할 수 없어요. 로컬 서버와 접근 설정을 확인하세요.");
    } finally {
      setBusy("");
    }
  }

  async function offlineSpeech() {
    if (busy || keys) return;
    if (local) {
      unpin.current?.();
      unpin.current = null;
      setLocal(false);
      return;
    }
    const controller = new AbortController();
    preparing.current = controller;
    setBusy("기기 음성 인식 준비 중…");
    setNotice("");
    const release = localRuntime.retain();
    try {
      await localRuntime.prepare(["speech"], false);
      controller.signal.throwIfAborted();
      if (localRuntime.snapshot().speech.status !== "ready") await localRuntime.prepare(["speech"], true);
      controller.signal.throwIfAborted();
      if (localRuntime.snapshot().speech.status !== "ready") throw new Error();
      unpin.current = release;
      setLocal(true);
    } catch {
      release();
      setNotice("기기 음성 인식을 준비하지 못했어요. 설치 상태를 확인한 뒤 다시 시도하세요.");
    } finally {
      setBusy("");
    }
  }

  function listen() {
    if (mic) {
      stopMic();
      return;
    }
    const selected = finalOnly ? "economy" : speechProfile(
      navigator.hardwareConcurrency,
      (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    );
    setProfile(tiny.pack ? "TinyASR · 기기 내 인식" : cpu ? "이 컴퓨터의 Whisper Base" : selected === "economy" ? "절전 · 확정 우선" : "자동 · 긴 발화 미리보기");
    const provider: SpeechProvider = tiny.pack
      ? new TinySpeech(tiny.pack, ambient, (pending, lost) => {
          if (speech.current === provider) setPressure({ pending, lost });
        },{lowCpu,adaptivePause})
      : local
      ? new LocalSpeechProvider({
          model: "speech",
          language: source,
          audience: {
            profile: selected,
            echoGuard: ambient,
            recognize: cpu ? recognizeHere : undefined,
            onPressure(pending, lost) {
              if (speech.current === provider) setPressure({ pending, lost });
            },
          },
        })
      : new WebSpeechProvider({ language: source, finalOnly: true });
    speech.current = provider;
    setNotice("");
    setMic(true);
    provider.onPartial((value) => {
      if (speech.current !== provider) return;
      setPartial(value);
      if (canPreview && previewLocal) {
        if (value) publisher.current?.preview(value);
        else publisher.current?.cancelPreview();
      }
    });
    provider.onStable((value) => {
      if (speech.current !== provider) return;
      setPartial("");
      if (tiny.pack) publisher.current?.addSpeech(value);
      else publisher.current?.add(value);
    });
    const failed = () => {
      if (speech.current !== provider) return;
      stopMic();
      setNotice(
        tiny.pack || local
          ? "기기 내 음성 인식이 멈췄어요. 마이크와 음성팩을 확인하거나 글로 보내세요."
          : "마이크 또는 브라우저 음성 인식을 사용할 수 없어요. 권한을 확인하거나 글로 보내세요.",
      );
    };
    provider.onError(failed);
    provider.onStatus((status) => {
      if (status === "error" || status === "closed") failed();
    });
    void provider
      .connect()
      .then(async () => {
        if (speech.current !== provider) {
          await provider.disconnect();
          return;
        }
        if (!provider.needsAudio) return;
        const started = performance.now();
        let previous = 0;
        const device = new MicrophoneCapture({
          onResampleMs: tiny.pack && meter.enabled ? ms => meter.add("resample",ms) : undefined,
          noiseSuppression: ambient,
          echoCancellation: ambient,
          onFrame: (frame) => {
            if (tiny.pack && meter.enabled) {
              const now = performance.now();
              meter.add(previous ? "frameGap" : "captureStart",now-(previous || started));
              previous = now;
            }
            provider.sendAudio(frame);
          },
          onError: failed,
          onEnded: failed,
        });
        capture.current = device;
        try {
          await device.start();
        } finally {
          if (speech.current !== provider) await device.stop();
        }
      })
      .catch(failed);
  }

  if (!keys)
    return (
      <section className={s.setup}>
        {!integrated && <Diagnostics meter={meter} />}
        {!integrated && tiny.control(!!busy || local)}
        {tiny.pack && <details>
          <summary className="py-3 cursor-pointer">TinyASR 지연 실험</summary>
          <p>인식 결과가 달라지거나 발화가 잘릴 수 있어요. 매 문장을 확인하세요.</p>
          <label className="block py-2"><input type="checkbox" checked={lowCpu} disabled={!!busy}
            onChange={e=>setLowCpu(e.target.checked)}/> TinyASR 저부하 모드</label>
          <label className="block py-2"><input type="checkbox" checked={adaptivePause} disabled={!!busy}
            onChange={e=>setAdaptivePause(e.target.checked)}/> 조용한 구간에서 종료 대기 단축</label>
        </details>}
        {tiny.pack && <p>인식 결과가 틀릴 수 있어요. 매 문장의 원문과 번역을 확인한 뒤 승인하세요.</p>}
        {!integrated && source === "ko-KR" && (
          <div className={s.item}>
            <button type="button" disabled={!!busy || cpu || !!tiny.pack || tiny.busy} aria-pressed={local && !cpu} onClick={() => void offlineSpeech()}>
              {local && !cpu ? "기기 음성 인식 사용 중 · 해제" : "한국어 기기 음성 인식 준비 (Whisper)"}
            </button>
            <p>
              처음에는 인터넷으로 음성팩을 받습니다. 설치 후에는 마이크 소리를 이 기기에서만 처리해요. 청중과
              같은 네트워크의 로컬 서버를 사용하면 인터넷 없이 자막을 공유할 수 있어요.
            </p>
            {available && <>
              <p>Whisper Base를 켜면 마이크 소리를 이 컴퓨터에서 실행한 ASAD 음성 인식 서버로 보냅니다. 음성 파일은 저장하지 않아요. 마이크는 공유를 시작한 뒤 따로 켭니다.</p>
              <button type="button" disabled={!!busy || !!tiny.pack || tiny.busy || (local && !cpu)} aria-pressed={cpu} onClick={()=>void cpuSpeech()}>
                {cpu ? "Whisper Base 사용 중 · 해제" : "이 컴퓨터의 Whisper Base 연결"}
              </button>
            </>}
          </div>
        )}
        <div className={s.item}>
          <label className={s.row}>
            발표 분야
            <select
              aria-label="발표 분야"
              value={mode}
              disabled={!!busy}
              onChange={(e) => setMode(e.target.value as Mode)}
            >
              {Object.entries(profiles).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <p>{profiles[mode].prompt}</p>
          {mode !== "general" && (
            <small>
              분야별 한영 용어가 나오면 검토를 요청해요. 원고에서 찾은 문장과 용어는 진행자만 볼 수 있어요.
            </small>
          )}
        </div>
        <h2>청중 언어</h2>
        <div className={s.tags}>
          <span>{languageEndonym(source)} · 원문</span>
          {targets.map((lang) => (
            <button
              key={lang}
              disabled={!!busy}
              onClick={() => {
                if (lang === "en-US") setQuick(false);
                channels.get(lang)?.dispose();
                channels.delete(lang);
                booth.activate();
                booth.human.delete(lang);
                saveScript([]);
                setTargets([...channels.keys()]);
                setChoice(lang);
              }}
            >
              {languageEndonym(lang)} ×
            </button>
          ))}
        </div>
        {targets.length < MAX_TARGETS && (
          <>
            <div className={s.row}>
              <select
                aria-label="추가 언어"
                disabled={!!busy}
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
              >
                {languages
                  .filter((l) => l.id !== source && !targets.includes(l.id))
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.ko === l.endonym ? l.ko : l.endonym + " · " + l.ko}
                    </option>
                  ))}
              </select>
              <button disabled={!!busy} onClick={() => void prepare(choice)}>
                언어 추가
              </button>
            </div>
            <p>
              데스크톱 Chrome에서 언어를 하나씩 추가하세요. 양방향 번역이 준비된 언어를 최대 8개까지 공유할 수
              있어요.
            </p>
            <button
              disabled={!!busy || !choice}
              onClick={() => {
                channels.set(choice, {
                  manual: true,
                  forward: async () => "",
                  reverse: async () => "",
                  dispose() {},
                });
                booth.human.add(choice);
                booth.activate();
                saveScript([]);
                setTargets([...channels.keys()]);
                setChoice(languages.find((l) => l.id !== source && !channels.has(l.id))?.id ?? "");
              }}
            >
              통역사 직접 입력으로 추가
            </button>
            {koreanPair(source) && !channels.has(koreanPair(source)) && (
              <button disabled={!!busy} onClick={() => void prepare(koreanPair(source), true)}>
                한영·영한 로컬 번역팩 사용 (약 440 MB)
              </button>
            )}
          </>
        )}
        <details className={s.item}>
          <summary>이 컴퓨터의 무료 M2M-100 엔진</summary>
          <p>
            로컬 서버에서 직접 실행할 때만 사용하세요. 기기 번역이 누락되거나 검증에 실패한 문장을 이
            컴퓨터에서 다시 번역할 수 있어요.
          </p>
          {choice && targets.length < MAX_TARGETS && (
            <button type="button" disabled={!!busy} onClick={() => void addDesktop(choice)}>
              {languageEndonym(choice)} 로컬 엔진 추가
            </button>
          )}
          {targets.map((t) =>
            channels.get(t)?.manual || channels.get(t)?.desktop ? null : channels.get(t)?.reserve ? (
              <p key={t}>{languageEndonym(t)} · 보조 엔진 연결됨</p>
            ) : (
              <button type="button" key={t} disabled={!!busy} onClick={() => void addDesktop(t)}>
                {languageEndonym(t)} 실패 시 재번역
              </button>
            ),
          )}
        </details>
        {busy && busy !== "QR 발급 중…" && (
          <button onClick={() => preparing.current?.abort()}>준비 취소</button>
        )}
        {!!targets.length && (
          <Studio
            key={"studio" + targets.join()}
            booth={booth}
            channels={channels}
            source={source}
            targets={targets}
          />
        )}
        <Script
          key={targets.join(",")}
          source={source}
          channels={channels}
          targets={targets}
          onSave={saveScript}
          busy={!!busy}
        />
        {canPreview && (
          <div className={s.item}>
            <label>
              <input type="checkbox" disabled={!!busy} checked={previewLocal}
                onChange={(e) => setPreviewLocal(e.target.checked)} />{" "}
              TinyASR 중간 원문 미리 번역 (실험)
            </label>
            <label className="block py-2"><input type="checkbox" disabled={!!busy || previewLocal}
              checked={repeatLocal && !previewLocal} onChange={e=>setRepeatLocal(e.target.checked)}/>{" "}
              직전 승인 문장과 일치할 때만 한영 번역 재사용 (실험)</label>
            <p>이 기기에서만 처리해요. 원문이 바뀌면 다시 번역해 지연이 늘어날 수 있어요.</p>
          </div>
        )}
        {canAccelerate && (
          <div className={s.item}>
            <label>
              <input type="checkbox" disabled={!!busy} checked={quick} onChange={(e) => setQuick(e.target.checked)} />{" "}
              한영 초안 가속 실험 · 매 문장 검토
            </label>
            <p>확정 원문을 이 컴퓨터의 OPUS 서버로 보내요. 번역이 달라질 수 있어요. 실패하면 기존 번역팩을 사용해요.</p>
          </div>
        )}
        <div className={s.consent}>
          <label>
            <input
              type="checkbox"
              checked={review}
              disabled={!!busy || mode === "medical" || accelerated || !!tiny.pack}
              onChange={(event) => setReview(event.target.checked)}
            />{" "}
            송출 전 검토
          </label>
          {!review && (
            <label style={{ display: "block" }}>
              <input
                type="checkbox"
                disabled={!!busy}
                checked={selective}
                onChange={(e) => setSelective(e.target.checked)}
              />{" "}
              숫자·조건·예외·부정·이름·번역 실패는 검토 후 승인
            </label>
          )}
          <p>
            검토 대상은 연결된 번역기로 역번역하고, 보조 엔진이 있으면 결과를 비교해요. 두 번역이 같아도 직접
            확인하세요.
          </p>
          <p>로컬 번역팩을 추가하면 자동으로 켜져요. 중요한 안내는 원문과 번역을 확인하고 보내세요.</p>
          <b>
            {review
              ? "승인하기 전에는 원문과 번역을 청중에게 보내지 않아요."
              : integrated
                ? "공유 시작 이후 확정되는 발표 원문을 자동 전송해요."
                : "시작 후 마이크를 켜거나 직접 입력하세요."}
          </b>
          <p>
            링크가 있으면 누구나 최근 24개 자막과 원문을 볼 수 있어요. 질문은 진행자에게만 전달돼요. 민감한
            내용은 공유하지 마세요.
          </p>
          <p>최대 4시간 공유해요. 종료하면 서버에서 삭제되고 진행자 연결이 끊기면 90초 뒤 만료돼요.</p>
          {integrated && <p>기존 Live의 음성 인식과 통역 설정은 유지돼요. 창을 닫아도 공유는 계속돼요.</p>}
          {gate && (
            <label>
              접근 키 <input type="password" value={access} onChange={(e) => setAccess(e.target.value)} />
            </label>
          )}
          {notice && <p role="alert">{notice}</p>}
          <button className={s.primary} onClick={() => void start()} disabled={!!busy || tiny.busy}>
            {busy || (targets.length ? "동의하고 자막 공유 시작" : "동의하고 원문만 공유 시작")}
          </button>
        </div>
      </section>
    );

  return (
    <section className={s.setup}>
      {tiny.pack && <Diagnostics meter={meter} />}
      <div className={s.row}>
        <b role="status">
          {lost ? "연결 재시도 중" : "● 공유 중"} · {targets.length + 1}개 언어 · {profiles[mode].title}
        </b>
        <button
          className={s.stop}
          onClick={async () => {
            if (publication.pending && !window.confirm("아직 보내지 않은 문장이 있어요. 공유를 종료할까요?"))
              return;
            reset();
            setNotice("");
            try {
              await end(keys);
            } catch {
              setNotice("서버 종료 확인 실패 · 진행자 연결이 끊기면 최대 90초 후 만료돼요.");
            }
          }}
        >
          공유 종료
        </button>
      </div>
      {script.length > 0 && (
        <b role="status">
          {publication.position?.mode === "script"
            ? "원고 " + ((publication.position.row ?? 0) + 1) + " / " + script.length
            : publication.position
              ? "즉흥 발언 · 원고 복귀 대기"
              : "원고 준비됨 · " + script.length + "줄"}
        </b>
      )}
      <button aria-expanded={showQR} onClick={() => setShowQR(!showQR)}>
        {showQR ? "QR 접기" : "참여 QR 다시 보기"}
      </button>
      <div className={s.invite} hidden={!showQR}>
        <QrCode value={join} label="청중 참여 QR" />
        <div>
          <h2>QR을 스캔하세요</h2>
          <p>Scan to read live captions</p>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(join);
                setCopied(true);
              } catch {
                setNotice("아래 링크를 길게 눌러 복사하세요.");
              }
            }}
          >
            {copied ? "복사 완료" : "링크 복사"}
          </button>
          <a href={join} target="_blank" rel="noreferrer">
            {join}
          </a>
        </div>
      </div>
      {!integrated && (
        <>
          {accelerated && <p>한영 초안 가속 실험 · 승인 후 송출</p>}
          {viewerOrigin && (
            <p>로컬 네트워크 공유 중 · HTTP에서는 암호화되지 않아요. 개인정보를 입력하지 마세요.</p>
          )}
          {tiny.pack ? <p>TinyASR · 원문을 확인한 뒤 승인하세요. 미리보기는 청중에게 보내지 않아요.</p> : local ? (
            <p>{cpu ? "Whisper Base · 마이크 소리는 이 컴퓨터의 로컬 서버에서만 인식해요." : "기기 내 Whisper · 마이크 소리는 이 기기에서만 처리해요."}</p>
          ) : (
            <p>
              마이크를 켜면 브라우저가 음성을 인식해요. 음성이 브라우저 제공사로 전송될 수 있어요. 확정된
              문장만 공유해요.
            </p>
          )}
          {(tiny.pack || local) && (
            <label>
              <input
                type="checkbox"
                checked={ambient}
                disabled={mic}
                onChange={(e) => setAmbient(e.target.checked)}
              />{" "}
              주변 소음·스피커 울림 억제 요청 (믹서 입력은 끄기)
            </label>
          )}
          {local && !cpu && (
            <label>
              <input type="checkbox" checked={finalOnly} disabled={mic}
                onChange={(event) => setFinalOnly(event.target.checked)} />{" "}
              확정 인식 우선 · 긴 발화의 진행자 미리보기 끄기
            </label>
          )}
          {(tiny.pack || local) && mic && (
            <p role="status">
              {profile} · 음성 대기 {pressure.pending}개
            </p>
          )}
          {pressure.lost > 0 && (
            <p role="alert">인식 누락 {pressure.lost}구간 · 원문을 확인해 직접 보내세요.</p>
          )}
          <button className={s.primary} onClick={listen}>
            {mic ? "마이크 끄기" : "마이크 켜기"}
          </button>
          {partial && <p dir="auto">인식 중 · {partial}</p>}
        </>
      )}
      <form
        className={s.row}
        onSubmit={(e) => {
          e.preventDefault();
          if (publisher.current?.add(message)) setMessage("");
        }}
      >
        <input
          aria-label="직접 보낼 문장"
          placeholder="직접 보낼 문장"
          maxLength={500}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          dir="auto"
        />
        <button disabled={!message.trim()}>{review ? "검토 대기열에 추가" : "전송"}</button>
      </form>
      {notice && <p role="alert">{notice}</p>}
      {publication.issue && <p role="alert">{publication.issue}</p>}
      {publication.draft &&
        publication.comparisons?.map((c) => (
          <aside className={s.item} key={c.lang} aria-label="번역 비교">
            <b>
              {languageEndonym(c.lang)} · {c.reasons.join(" · ")}
            </b>
            {c.alternative && <p dir="auto">보조 번역 · {c.alternative}</p>}
            {c.back && <p dir="auto">역번역 · {c.back}</p>}
            <small>수정 전 초안 기준 · 진행자만 표시</small>
          </aside>
        ))}
      {!!publication.cues?.length && (
        <aside className={s.item} aria-label="진행자 문맥 도움">
          <b>이전 발언 · 진행자만 표시</b>
          {publication.cues.map((c, i) => (
            <p key={i} dir="auto">
              {c.conflict ? "확인 필요 · " : ""}
              {c.label} (#{c.seq})<br />
              {c.excerpt}
            </p>
          ))}
        </aside>
      )}
      {publication.draft &&
        booth.hints(publication.draft.original).map((hint) => (
          <p key={hint.original}>
            {hint.original} → {targets.map((lang) => hint.translations[lang]).join(" · ")}
          </p>
        ))}
      {publication.draft && (
        <Review
          key={publication.draft.ticket}
          line={publication.draft}
          mode={mode}
          script={script}
          targets={targets}
          decide={(line, translations) => publisher.current?.decide(line, translations)}
          revise={(line, text) => {
            if (publication.draft === line) publisher.current?.correct(line.seq, text);
          }}
        />
      )}
      {!!targets.length && (
        <Studio
          booth={booth}
          channels={channels}
          source={source}
          targets={targets}
          recent={publication.lines}
        />
      )}
      <BoardEditor stats={stats} keys={keys} line={publication.lines[0]} />
      <h2>청중 질문 · {questions.length}</h2>
      {questions.map((q) => (
        <article key={q.id} className={s.item}>
          <Invite keys={keys} id={q.id} />
          <b dir="auto">{q.language === source ? q.text : (q.result ?? "번역 중…")}</b>
          {q.language !== source && (
            <p dir="auto">
              {q.result === "" && "번역 실패 · "}
              {q.text}
            </p>
          )}
          <button
            onClick={async () => {
              try {
                await send({ ...keys, action: "dismiss", id: q.id });
                setQuestions((prev) => prev.filter((item) => item.id !== q.id));
              } catch {
                setNotice("질문 처리 실패 · 다시 시도하세요.");
              }
            }}
          >
            확인 완료
          </button>
        </article>
      ))}
      <h2>보낸 자막 {publication.pending > 0 && "· 전송 대기 " + publication.pending}</h2>
      {!publication.lines.length && <p>첫 문장을 기다리고 있어요.</p>}
      {publication.lines.map((line) => (
        <Editor
          key={line.seq + "-" + line.revision}
          line={line}
          source={source}
          targets={targets}
          disabled={publication.pending > 0}
          correct={(text, lang) => publisher.current?.correct(line.seq, text, lang)}
        />
      ))}
    </section>
  );
}

function Review({
  mode,
  script,
  line,
  targets,
  decide,
  revise,
}: {
  line: Caption;
  targets: string[];
  mode: Mode;
  script: ScriptRow[];
  decide: (draft: Caption, translations?: Record<string, string>) => void;
  revise: (draft: Caption, text: string) => void;
}) {
  const [original, setOriginal] = useState(line.original);
  const [translations, setTranslations] = useState(line.translations);
  const changed = original.trim() !== line.original;
  const [checked, confirm] = useState(false);
  const [medical, acknowledge] = useState(false);
  const cue = guidance(mode, line.original, script);
  const different = targets.filter(
    (t) => translations[t]?.trim() && numericDifference(original, translations[t]),
  );
  const warning = !changed && different.length > 0;
  return (
    <section className={s.item} aria-label="검토 대기">
      <h2>송출 전 검토</h2>
      {mode !== "general" && (
        <aside aria-label="분야별 대조">
          <b>{profiles[mode].title}</b>
          <p>{profiles[mode].prompt}</p>
          {cue.passage && <p>인용 위치 · {cue.passage}</p>}
          {cue.terms.length > 0 && <p>{cue.terms.map((t) => t.join(" → ")).join(" · ")}</p>}
          {cue.sources.map((r) => (
            <p key={r.row} dir="auto">
              관련 원고 {r.row}행 · {r.text}
            </p>
          ))}
        </aside>
      )}
      <label>
        발표 원문
        <textarea
          maxLength={500}
          dir="auto"
          value={original}
          onChange={(e) => {
            confirm(false);
            acknowledge(false);
            setOriginal(e.target.value);
          }}
        />
      </label>
      {targets.map((lang) => (
        <label key={lang}>
          {languageEndonym(lang)}
          <textarea
            aria-label={languageEndonym(lang)}
            maxLength={1200}
            dir="auto"
            value={translations[lang] ?? ""}
            disabled={changed}
            placeholder="번역을 확인할 수 없어요. 직접 입력하세요."
            onChange={(e) => {
              confirm(false);
              acknowledge(false);
              setTranslations({ ...translations, [lang]: e.target.value });
            }}
          />
        </label>
      ))}
      {mode === "medical" && !changed && (
        <label>
          <input type="checkbox" checked={medical} onChange={(e) => acknowledge(e.target.checked)} /> 의료진
          또는 담당 통역사가 공개할 문장을 확인했어요
        </label>
      )}
      {warning && (
        <label>
          <input type="checkbox" checked={checked} onChange={(e) => confirm(e.target.checked)} /> 원문과 숫자
          표기가 달라요. 값과 단위를 대조했어요 ({different.map(languageEndonym).join(", ")})
        </label>
      )}
      <div className={s.row}>
        <button onClick={() => decide(line)}>건너뛰기</button>
        {changed ? (
          <button disabled={!original.trim()} onClick={() => revise(line, original)}>
            원문 수정 후 다시 검토
          </button>
        ) : (
          <button
            className={s.primary}
            disabled={
              (mode === "medical" && !medical) ||
              (warning && !checked) ||
              targets.some((lang) => !translations[lang]?.trim())
            }
            onClick={() => decide(line, translations)}
          >
            승인하고 보내기
          </button>
        )}
      </div>
    </section>
  );
}

function Editor({
  line,
  source,
  targets,
  correct,
  disabled,
}: {
  line: Caption;
  source: string;
  targets: string[];
  disabled: boolean;
  correct(text: string, lang?: string): void;
}) {
  const [editing, setEditing] = useState("");
  const [text, setText] = useState("");
  return (
    <article className={s.item}>
      <small>
        #{line.seq} {line.revision > 1 && "· 교정됨"}
      </small>
      {[source, ...targets].map((lang) => {
        const value = lang === source ? line.original : line.translations[lang];
        return (
          <div key={lang} className={s.row}>
            <div>
              <small>{languageEndonym(lang)}</small>
              <div dir="auto">{value || "번역 실패 또는 중요 정보 불일치 · 교정이 필요해요."}</div>
            </div>
            <button
              onClick={() => {
                setEditing(lang);
                setText(value ?? "");
              }}
            >
              교정
            </button>
          </div>
        );
      })}
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            correct(text, editing === source ? undefined : editing);
            setEditing("");
          }}
        >
          <label>
            {languageEndonym(editing)} 교정
            <textarea
              value={text}
              dir="auto"
              maxLength={editing === source ? 500 : 1200}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className={s.row}>
            <button type="button" onClick={() => setEditing("")}>
              취소
            </button>
            <button disabled={!text.trim() || disabled} className={s.primary}>
              {editing === source ? "모든 언어 다시 번역" : "교정 반영"}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
