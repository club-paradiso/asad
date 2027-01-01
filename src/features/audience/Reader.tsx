"use client";

import { Check } from "./Check";
import { captions } from "@/audience/check";
import { Board } from "./Board";
import { labels, describe } from "@/audience/notice";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AudienceError, send, type View } from "@/audience/protocol";
import { languageEndonym, languageDirection } from "@/lib/languages";
import { useWakeLock } from "@/hooks/useWakeLock";
import s from "./audience.module.css";

const copy: Record<string, string[]> = {
  en: [
    "Waiting for the speaker…",
    "Original",
    "Read aloud",
    "Stop audio",
    "Ask the presenter privately",
    "Send",
    "Sent",
    "Try again",
    "No local voice available. Check your headphones and device voices.",
    "Reconnecting…",
    "Session ended",
    "Edited",
    "Translation unavailable",
    "Only the presenter sees your question. Avoid private details.",
  ],
  ko: [
    "발표를 기다리고 있어요.",
    "원문",
    "소리로 듣기",
    "듣기 중지",
    "진행자에게 질문",
    "보내기",
    "전송 완료",
    "다시 시도하세요",
    "기기 음성과 이어폰 연결 상태를 확인하세요.",
    "다시 연결 중…",
    "종료된 발표예요.",
    "교정됨",
    "번역 없음",
    "진행자만 질문을 볼 수 있어요. 개인 정보는 입력하지 마세요.",
  ],
  ja: [
    "開始を待っています",
    "原文",
    "読み上げ",
    "停止",
    "発表者に質問",
    "送信",
    "送信済み",
    "再試行",
    "端末の音声とイヤホンを確認してください",
    "再接続中",
    "終了しました",
    "修正済み",
    "翻訳なし",
    "質問は発表者だけに届きます。個人情報は入力しないでください。",
  ],
  zh: [
    "等待发言…",
    "原文",
    "朗读",
    "停止",
    "向主持人提问",
    "发送",
    "已发送",
    "重试",
    "请检查设备语音和耳机",
    "重新连接…",
    "已结束",
    "已更正",
    "暂无翻译",
    "仅主持人可见，请勿填写个人信息。",
  ],
  vi: [
    "Đang chờ…",
    "Bản gốc",
    "Đọc to",
    "Dừng",
    "Hỏi người trình bày",
    "Gửi",
    "Đã gửi",
    "Thử lại",
    "Kiểm tra giọng đọc và tai nghe",
    "Đang kết nối lại",
    "Đã kết thúc",
    "Đã sửa",
    "Chưa dịch",
    "Chỉ người trình bày thấy câu hỏi. Không ghi thông tin cá nhân.",
  ],
  fr: [
    "En attente…",
    "Original",
    "Écouter",
    "Arrêter",
    "Question à la personne qui présente",
    "Envoyer",
    "Envoyé",
    "Réessayer",
    "Vérifiez les voix et les écouteurs",
    "Reconnexion…",
    "Session terminée",
    "Corrigé",
    "Traduction indisponible",
    "Seule la personne qui présente voit la question. Évitez les données personnelles.",
  ],
  es: [
    "Esperando…",
    "Original",
    "Escuchar",
    "Detener",
    "Pregunta al ponente",
    "Enviar",
    "Enviado",
    "Reintentar",
    "Comprueba las voces y los auriculares",
    "Reconectando…",
    "Sesión finalizada",
    "Corregido",
    "Sin traducción",
    "Solo el ponente verá tu pregunta. Evita los datos personales.",
  ],
};
const noLines: NonNullable<View["lines"]> = [];
const subscribe = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};

export function Reader() {
  const room = useSyncExternalStore(
    subscribe,
    () => location.hash.slice(1),
    () => "",
  );
  return (
    <main className={s.page}>
      <div className={s.wrapper}>
        <header className={s.mast}>
          <strong>ASAD.</strong>
          <span>LIVE CAPTIONS</span>
        </header>
        {/^[\w-]{32}$/.test(room) ? (
          <Feed key={room} room={room} />
        ) : (
          <p>Scan the presenter’s QR · 진행자 QR을 스캔하세요.</p>
        )}
      </div>
    </main>
  );
}

function Feed({ room }: { room: string }) {
  const [view, setView] = useState<View>();
  const [chosen, choose] = useState("");
  const [ended, setEnded] = useState(false);
  const [lost, setLost] = useState(false);
  const [showOriginal, setOriginal] = useState(false);
  const [large, setLarge] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [warning, warn] = useState(false);
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const language = chosen || view?.source || "en-US";
  const t = copy[language.split("-")[0]] ?? copy.en;
  useWakeLock(!ended);
  useEffect(() => {
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    let version: number | undefined;
    let failedSince = 0;
    const subscription = new AbortController();
    const poll = async () => {
      const started = Date.now();
      let delay = 1400;
      try {
        const next = await send<View>(
          { action: "view", room, language: chosen || undefined, version },
          false,
          subscription.signal,
        );
        // Long polls are opt-in. Keep the legacy interval if a server does
        // not support them and bound the rate even for rapid publishers.
        if (next.watch) delay = version === undefined ? 40 : Math.max(40, 1100 - (Date.now() - started));
        if (done) return;
        setLost(false);
        failedSince = 0;
        version = next.version;
        if (next.lines) setView(next);
      } catch (error) {
        if (done) return;
        failedSince ||= Date.now();
        if (
          (error instanceof AudienceError && [400, 403, 410].includes(error.status)) ||
          Date.now() - failedSince > 90000
        ) {
          setEnded(true);
          // Drop the transcript, but retain the source locale for readers
          // who used the default language without opening the picker.
          setView((prev) => (prev ? { ...prev, lines: [] } : undefined));
          return;
        }
        setLost(true);
      }
      if (!done) timer = setTimeout(poll, failedSince ? 3500 : delay);
    };
    void poll();
    return () => {
      done = true;
      subscription.abort();
      clearTimeout(timer);
    };
  }, [chosen, room]);

  const lines = view?.lines ?? noLines;
  const latest = lines.at(-1);
  const bulletin = view?.notice;
  const lastNotice = useRef("");
  const reminder = view?.reminder ?? 0;
  const lastSpoken = useRef(0);
  const playback = useRef(0);
  function stop() {
    playback.current++;
    if (voice.current) window.speechSynthesis.cancel();
    voice.current = null;
    setSpeaking(false);
  }
  function say(text: string) {
    if (!voice.current) return;
    const ticket = ++playback.current;
    // Never let playback drift many sentences behind the presenter.
    if (speechSynthesis.pending) speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice.current;
    utterance.lang = language;
    utterance.onerror = () => {
      if (ticket !== playback.current) return;
      warn(true);
      stop();
    };
    speechSynthesis.speak(utterance);
  }
  function toggle() {
    if (speaking) return stop();
    const voices = window.speechSynthesis?.getVoices().filter((v) => v.localService) ?? [];
    const selected =
      voices.find((v) => v.lang === language) ??
      voices.find((v) => !language.startsWith("zh-") && v.lang.split(/[-_]/)[0] === language.split("-")[0]);
    if (!selected || !window.SpeechSynthesisUtterance) {
      warn(true);
      return;
    }
    warn(false);
    voice.current = selected;
    lastSpoken.current = latest?.seq ?? 0;
    setSpeaking(true);
    if (bulletin)
      say(labels(language)[bulletin.revision > 1 ? 9 : 8] + ". " + describe(bulletin.details, language));
    else say(latest?.text || languageEndonym(language));
  }
  useEffect(() => {
    if (!speaking || !latest || latest.seq <= lastSpoken.current) return;
    const next = lines.filter(
      (line) => line.seq > lastSpoken.current && line.text && !bulletin?.replaced.includes(line.seq),
    );
    lastSpoken.current = latest.seq;
    // Combine short bursts, but don't replay a long backlog after reconnecting.
    if (next.length)
      say(
        next
          .slice(-3)
          .map((line) => line.text)
          .join(" "),
      );
    // Playback is keyed to sequence, never a correction or a polling tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speaking, latest, lines]);
  useEffect(() => {
    if (!bulletin) return;
    const event = [language, bulletin.revision, reminder].join("/");
    if (lastNotice.current === event) return;
    lastNotice.current = event;
    if (speaking)
      say(labels(language)[bulletin.revision > 1 ? 9 : 8] + ". " + describe(bulletin.details, language));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulletin, language, speaking, reminder]);
  useEffect(() => {
    window.speechSynthesis?.getVoices();
    return () => {
      playback.current = -1;
      if (voice.current) window.speechSynthesis.cancel();
      voice.current = null;
    };
  }, [ended]);

  if (ended) return <h1>{t[10]}</h1>;
  if (!view) return <p role="status">{lost ? t[9] : "Connecting…"}</p>;
  return (
    <section lang={language} dir={languageDirection(language)} className={s.setup}>
      <div className={s.row}>
        <select
          aria-label="Language"
          value={language}
          onChange={(e) => {
            stop();
            warn(false);
            choose(e.target.value);
            setView({ ...view, lines: [], reminder: undefined });
          }}
        >
          {view.languages.map((lang) => (
            <option key={lang} value={lang}>
              {languageEndonym(lang)}
            </option>
          ))}
        </select>
        <button aria-pressed={large} onClick={() => setLarge(!large)}>
          A+
        </button>
        <button onClick={toggle} aria-pressed={speaking}>
          {speaking ? t[3] : t[2]}
        </button>
      </div>
      {language !== view.source && (
        <label>
          <input type="checkbox" checked={showOriginal} onChange={(e) => setOriginal(e.target.checked)} />{" "}
          {t[1]}
        </label>
      )}
      {warning && <p role="alert">{t[8]}</p>}
      {lost && <p role="status">{t[9]}</p>}
      {bulletin && reminder > 0 && (
        <aside className={s.reminder} role="status" key={reminder} data-reminder={reminder}>
          <b>↻ {labels(language)[8]}</b>
          {describe(bulletin.details, language)
            .split(" · ")
            .map((field, index) => (
              <strong key={index} dir="auto">
                {field}
              </strong>
            ))}
        </aside>
      )}
      {bulletin && <Board notice={bulletin} language={language} />}
      <section aria-live="polite" aria-atomic="true" className={s.current} data-large={large}>
        {latest ? (
          <>
            <small>
              #{latest.seq} {latest.revision > 1 && t[11]}{" "}
              {bulletin?.replaced.includes(latest.seq) && labels(language)[12]}
            </small>
            <div dir="auto">{latest.text || t[12]}</div>
            {(!latest.text || (showOriginal && language !== view.source)) && (
              <p lang={view.source} dir="auto">
                {latest.original}
              </p>
            )}
          </>
        ) : (
          t[0]
        )}
      </section>
      {bulletin?.check && <Check key={bulletin.revision} notice={bulletin} room={room} lang={language} />}
      <QuestionForm key={language} room={room} language={language} t={t} />
      {lines
        .slice(0, -1)
        .reverse()
        .map((line) => (
          <article className={s.item} key={line.seq}>
            <small>
              #{line.seq} {line.revision > 1 && t[11]}{" "}
              {bulletin?.replaced.includes(line.seq) && labels(language)[12]}
            </small>
            <div dir="auto">{line.text || t[12]}</div>
            {(!line.text || (showOriginal && language !== view.source)) && (
              <p lang={view.source} dir="auto">
                {line.original}
              </p>
            )}
          </article>
        ))}
    </section>
  );
}

function QuestionForm({ room, language, t }: { room: string; language: string; t: string[] }) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [ticket, track] = useState("");
  const [invite, open] = useState("");
  useEffect(() => {
    if (!ticket) return;
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const { code } = await send<{ code: string | null }>({ action: "collect", room, id: ticket });
        if (done) return;
        open(code ?? "");
      } catch (e) {
        if (e instanceof AudienceError && e.status === 410) {
          if (!done) open("");
          return;
        }
      }
      if (!done) timer = setTimeout(read, 3000);
    }
    void read();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [room, ticket]);
  return (
    <details className={s.ask}>
      <summary>
        {t[4]} {invite && "· 1:1"}
      </summary>
      {invite && (
        <a className={s.link} href={"/c/" + invite} target="_blank" rel="noreferrer">
          {captions(language)[3]}
        </a>
      )}
      <p>{t[13]}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim() || status === "…") return;
          setStatus("…");
          try {
            const { id } = await send<{ id: string }>({ action: "ask", room, language, text });
            track(id);
            open("");
            setText("");
            setStatus(t[6]);
          } catch {
            setStatus(t[7]);
          }
        }}
      >
        <textarea
          aria-label={t[4]}
          maxLength={300}
          disabled={status === "…"}
          dir="auto"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setStatus("");
          }}
        />
        <div className={s.row}>
          <button className={s.primary} disabled={status === "…" || !text.trim()}>
            {t[5]}
          </button>
          <span role="status">{status}</span>
        </div>
      </form>
    </details>
  );
}
