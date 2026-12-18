import { QUICK_PHRASES } from "@/counter/quick-phrases";
import { findLanguage } from "@/lib/languages";
import { guardedFetch } from "@/lib/session-client";
import { beginBrowserTranslatorPreparation, type BrowserTranslatorSession } from "@/providers/llm/browser-translator";
import { WebSpeechProvider } from "@/providers/stt/webspeech";
import { usesAsadTranslation } from "./language-pairs";
import { validTranslation } from "./validated";

export type ListenResult = { original: string; translation: string; via: string };
export type ListenCallbacks = {
  status: (status: string) => void;
  inputDetected?: () => void;
  partial: (text: string) => void;
  result: (value: ListenResult) => void;
  warning: (message: string) => void;
  failed: (message: string) => void;
};

function phraseKey(text: string) {
  return text.trim().toLowerCase().replace(/[.!?。？！]+$/u, "");
}

export function knownPhrase(text: string, source: string, target: string) {
  const key = phraseKey(text);
  return QUICK_PHRASES.find((p) => p.text[source] && phraseKey(p.text[source]) === key)?.text[target];
}

// Only use a language pack already available on this device. Never silently
// start a large download or hold a live microphone waiting for a pack.
async function deviceTranslator(source: string, target: string, signal: AbortSignal) {
  const from = findLanguage(source)?.translator;
  const to = findLanguage(target)?.translator;
  const factory = (globalThis as typeof globalThis & {
    Translator?: { availability(opts: { sourceLanguage: string; targetLanguage: string }): Promise<string> };
  }).Translator;
  if (!from || !to || !factory?.availability) return null;
  // Some Chromium builds expose Translator but never settle availability().
  // Bound this metadata-only check, not creation of a confirmed installed pack.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsupported = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve("unavailable"), 2000);
  });
  try {
    const status = await Promise.race([
      factory.availability({ sourceLanguage: from, targetLanguage: to }), unsupported,
    ]);
    if (status !== "available" || signal.aborted) return null;
  } finally {
    clearTimeout(timer);
  }
  return beginBrowserTranslatorPreparation({ source: from, target: to, signal }).session;
}

// Warm only the chosen graph from the sound check. Never send microphone
// input or wait for this speculative request before starting recognition.
export function warmServer(source: string, target: string) {
  if (!usesAsadTranslation(source, target)) return;
  void guardedFetch("/api/earbud/translate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, target, prepare: true }), cache: "no-store",
  }).catch(() => {});
}

const withheld = "이 문장은 번역하지 못했어요. 문장을 짧게 나눠 다시 시도하세요.";
const unavailable = "번역에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.";

// One request at a time. Never let a slow response read over the next session.
export class ListenSession {
  private readonly controller = new AbortController();
  private mic?: WebSpeechProvider;
  private readonly preparation: Promise<BrowserTranslatorSession | null>;
  private busy = false;
  private pending?: { text: string; at: number };
  private last = { text: "", at: 0 };
  private cooldown = 0;
  private firstServerTurn = true;
  private startup?: ReturnType<typeof setTimeout>;

  constructor(private source: string, private target: string, private ui: ListenCallbacks,
    private readonly pack?: (text: string, signal: AbortSignal) => Promise<string>) {
    const { signal } = this.controller;
    this.preparation = pack ? Promise.resolve(null) : deviceTranslator(source, target, signal).catch(() => null);
  }

  // Opening the mic can change the Bluetooth output. Discard recognition
  // during the route check, including interims and the device's test voice.
  private checkingOutput = false;

  confirmOutput() {
    this.checkingOutput = false;
    this.mic?.setInputCheck();
  }

  start({ checkOutput = false } = {}) {
    this.checkingOutput = checkOutput;
    const mic = new WebSpeechProvider({ language: this.source, finalOnly: true });
    this.mic = mic;
    const { signal } = this.controller;
    if (checkOutput) mic.setInputCheck(() => {
      if (!signal.aborted) this.ui.inputDetected?.();
    });
    const fail = (error?: Error & { code?: string }) => {
      if (signal.aborted) return;
      this.stop();
      this.ui.failed(error?.code === "not-allowed" || error?.name === "NotAllowedError"
        ? "지금은 글로 입력할 수 있어요. 말로 하려면 브라우저 설정에서 마이크를 허용하고 ‘마이크로 말하기’를 누르세요."
        : "글로 입력할 수 있어요. 말로 하려면 인터넷 연결과 선택한 언어를 확인한 뒤 다시 시도하세요.");
    };
    mic.onStatus((state) => {
      if (signal.aborted) return;
      if (state === "listening") clearTimeout(this.startup);
      if (state === "reconnecting") {
        clearTimeout(this.startup);
        this.startup = setTimeout(fail, 12000);
      }
      this.ui.status(state === "listening" ? "듣는 중" : state === "reconnecting" ? "다시 연결 중" : "마이크 연결 중");
    });
    mic.onPartial((text) => { if (!signal.aborted && !this.checkingOutput) this.ui.partial(text); });
    mic.onStable((text) => {
      if (signal.aborted || this.checkingOutput) return;
      this.ui.partial("");
      this.submit(text);
    });
    mic.onError(fail);
    this.startup = setTimeout(fail, 12000);
    // Must run inside the Start gesture, including on Safari.
    void mic.connect().catch(fail);
  }

  stop() {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    clearTimeout(this.startup);
    this.pending = undefined;
    void this.mic?.disconnect().catch(() => {});
    void this.preparation.then((session) => session?.destroy()).catch(() => {});
  }

  submit(raw: string) {
    const text = raw.trim();
    if (!text || this.controller.signal.aborted) return;
    if (text.length > 500) return this.ui.warning("한 번에 500자 이내로 짧게 말해 주세요.");
    const at = Date.now();
    if (this.mic && this.last.text === text && at - this.last.at < 1800) return;
    this.last = { text, at };
    if (this.busy) {
      if (this.pending) this.ui.warning("통역이 밀려 가장 최근 문장부터 이어갈게요.");
      this.pending = { text, at };
      return;
    }
    void this.process(text, at);
  }

  private async process(original: string, at: number) {
    const parent = this.controller.signal;
    const turn = new AbortController();
    let timer = setTimeout(() => turn.abort(), 12000);
    let hint: ReturnType<typeof setTimeout> | undefined;
    let opening = false;
    // Only extend the first ASAD request, after the device check has settled.
    // Never revive expired speech or play a late result over a newer turn.
    const onServer = () => {
      if (!this.firstServerTurn || !usesAsadTranslation(this.source, this.target)) return;
      this.firstServerTurn = false;
      opening = true;
      clearTimeout(timer);
      timer = setTimeout(() => turn.abort(), 40000);
      hint = setTimeout(() => {
        if (!turn.signal.aborted) this.ui.status("첫 번역 준비 중…");
      }, 2500);
    };
    const cancel = () => turn.abort();
    parent.addEventListener("abort", cancel, { once: true });
    this.busy = true;
    this.ui.status("번역 중");
    try {
      // availability() and some browser implementations ignore cancellation.
      // A timeout drops this turn without releasing its text to the network.
      const expired = new Promise<never>((_, reject) => {
        turn.signal.addEventListener("abort", () => reject(new Error("Turn ended")), { once: true });
      });
      const result = await Promise.race([this.translate(original, turn.signal, onServer), expired]);
      if (parent.aborted) return;
      if (typeof result === "string") return this.ui.warning(result);
      if (turn.signal.aborted || Date.now() - at > (opening && !this.pending ? 41000 : 13000)) return this.ui.warning("이 문장은 시간이 오래 걸려 건너뛰었어요. 한 문장씩 다시 시도하세요.");
      if (!validTranslation(original, result.translation, this.source, this.target)) return this.ui.warning(withheld);
      this.ui.result({ original, ...result });
    } catch {
      if (!parent.aborted) this.ui.warning(this.pack ? "기기 번역에 실패했어요. 통역을 종료하고 번역팩을 다시 열어 주세요." : unavailable);
    } finally {
      clearTimeout(timer);
      clearTimeout(hint);
      parent.removeEventListener("abort", cancel);
      this.busy = false;
      if (!parent.aborted) {
        const next = this.pending;
        this.pending = undefined;
        if (next && Date.now() - next.at < 8000) void this.process(next.text, next.at);
        else {
          if (next) this.ui.warning("오래 기다린 문장을 건너뛰었어요. 다시 말해 주세요.");
          this.ui.status(this.mic ? "듣는 중" : "입력 대기");
        }
      }
    }
  }

  private async translate(text: string, signal: AbortSignal, onServer: () => void) {
    const { source, target } = this;
    const phrase = knownPhrase(text, source, target);
    if (phrase) return { translation: phrase, via: "준비 문구" };
    // The setup screen promises no translation upload with an ASAD pack.
    // A missing, cancelled or failed graph must never fall through to cloud.
    if (this.pack) return { translation: await this.pack(text, signal), via: "기기 번역팩" };
    // An installed pack may still be opening when the first phrase arrives.
    const translator = await this.preparation;
    if (signal.aborted) return unavailable;
    if (translator) {
      try {
        const translation = (await translator.translate(text, { signal })).trim();
        if (validTranslation(text, translation, source, target)) return { translation, via: "기기 내 번역" };
      } catch { /* The disclosed free provider remains available. */ }
    }
    const quota = usesAsadTranslation(source, target)
      ? "1분 뒤 다시 시도하세요. 그동안 아래의 준비된 질문과 답을 이용할 수 있어요."
      : "이 언어의 무료 번역 한도에 도달했어요. 아래의 준비된 질문과 답을 이용하세요.";
    if (this.cooldown > Date.now()) return quota;
    if (signal.aborted) return unavailable;
    onServer();
    const response = await guardedFetch("/api/earbud/translate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, target, text }), signal, cache: "no-store",
    });
    if (response.status === 429) {
      this.cooldown = Date.now() + 60000;
      return quota;
    }
    if (!response.ok) return response.status === 422 ? withheld : unavailable;
    const data = await response.json();
    if (typeof data.translation !== "string") return withheld;
    return { translation: data.translation as string, via: data.via === "ASAD" ? "ASAD 서버 번역" : "OpenRouter" };
  }
}
