"use client";

import models from "./models.json";
import qualification from "./asr-qualification.json";
import { hasTranscriptContent, hasUnknownTranscriptToken, isDegenerateTranscript, wrongTranscriptScript } from "@/providers/stt/degenerate";

export type LocalModel = keyof typeof models;
type Status = "unavailable" | "downloading" | "loading" | "ready";
interface ModelState {
  status: Status;
  progress?: number;
  error?: string;
  device?: string;
  setupMs?: number;
  samples: number[];
  lastSuccess?: string;
}
interface OfflineState {
  translation: ModelState;
  speech: ModelState;
  /** Multilingual Whisper large-v3-turbo on WebGPU. Opt-in, never auto-downloaded. */
  speechTurbo: ModelState;
  shell: boolean;
  speechRoute?: string;
  translationRoute?: string;
}
interface Reply {
  id: number;
  error?: string;
  ratio?: number;
  loading?: boolean;
  ok?: boolean;
  result?: string;
  device?: string;
  setupMs?: number;
  ms?: number;
}
type Pending = { receive: (reply: Reply) => void; fail: (error: Error) => void };

const RUNTIME = "/offline-v2/";
const ASSETS = ["inference.js", "source-vocab.mjs", "whisper-quality.mjs", "transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm", "ko-check.wav"];
const SHELL_CACHE = "asad-offline-shell-v2";
const MARKER = "/offline-v2/shell-ready";
const empty = (): ModelState => ({ status: "unavailable", samples: [] });
const INITIAL: OfflineState = { translation: empty(), speech: empty(), speechTurbo: empty(), shell: false };
const WORD = /[a-z]{2,}/i;
const SPEECH_SAMPLE_TEXT = /공평|확실히/;
export const isEnglishTranslation = (source: string, text: string) =>
  !!text.trim() && source.trim() !== text.trim() && WORD.test(text) &&
  (text.match(/[a-z]/gi)?.length ?? 0) > (text.match(/[가-힣]/g)?.length ?? 0);

/** Options a single run may carry. Only speech models read them. */
export interface RunOptions {
  /** Whisper language code, e.g. "mn". Never auto-detected for Turbo. */
  language?: string;
}

/**
 * The counter's eight languages, as Whisper codes. Turbo is offered only for
 * these: each is a language Whisper lists, and each is one the 8-language CI
 * check transcribes. Anything else stays on the paths that already serve it.
 */
export const TURBO_LANGUAGES = ["ko", "en", "zh", "ru", "mn", "vi", "id", "hi"] as const;
export const turboLanguage = (tag: string | undefined): string | null => {
  const base = tag?.trim().split(/[-_]/)[0]?.toLowerCase();
  return base && (TURBO_LANGUAGES as readonly string[]).includes(base) ? base : null;
};

// A supported tokenizer does not qualify its locale. Keep registry tags
// through this check so that e.g. zh-TW cannot inherit a zh-CN result.
const qualifiedTags = models.speechTurbo.revision === qualification.revision ? qualification.qualified : [];
export const turboReleaseQualityBlocked = (tag: string | undefined): boolean => {
  const language = turboLanguage(tag);
  if (!language || !tag) return false;
  const normalized = tag.trim().replaceAll("_", "-").toLowerCase();
  return !qualifiedTags.some(value => value.toLowerCase() === normalized ||
    (normalized === language && value.split("-")[0] === language));
};
export const TURBO_QUALITY_MESSAGE = "선택한 언어의 기기 내 음성 인식은 정확도 검증 중입니다. 직접 입력해 주세요.";

/**
 * Why this device cannot run Turbo, or null when it can.
 *
 * Turbo is WebGPU only, on purpose: the ~566 MB q4f16 graph needs float16
 * shaders, and on the WASM CPU path one 30-second Whisper window takes far
 * longer than a counter turn can wait. A device that cannot run it is told so
 * before anything is downloaded, rather than after.
 */
export async function turboUnsupportedReason(): Promise<string | null> {
  const memory = (globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory;
  if (memory !== undefined && memory <= 2) return "기기 메모리가 부족해요. 직접 입력해 주세요.";
  const gpu = (globalThis.navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } })?.gpu;
  if (!gpu) return "이 브라우저는 WebGPU를 지원하지 않아 기기 안 Whisper를 쓸 수 없어요. 최신 크롬이나 엣지에서 열어 주세요.";
  const adapter = await gpu.requestAdapter().catch(() => null);
  if (!adapter) return "이 기기에서 WebGPU 그래픽 장치를 찾지 못해 기기 안 Whisper를 쓸 수 없어요.";
  if (!adapter.features.has("shader-f16")) return "이 기기의 그래픽 장치가 float16 연산(shader-f16)을 지원하지 않아 기기 안 Whisper를 쓸 수 없어요.";
  return null;
}

export const localModelInfo = (kind: LocalModel) => ({
  ...models[kind],
  bytes: models[kind].files.reduce((sum, file) => sum + file.bytes, 0),
});
const modelCacheName = (kind: LocalModel) => `asad-model-v1-${models[kind].revision}`;
export const isKoEn = (source: string, target: string) =>
  /^ko(?:-|$)/i.test(source) && /^en(?:-|$)/i.test(target);

// A worker keeps a single graph per kind. Never reuse it across language pairs.
export class InferenceWorker {
  constructor(private readonly specs = models) {}
  private worker: Worker | null = null;
  private nextId = 0;
  private pending = new Map<number, Pending>();
  resetWorker(message: string) {
    this.worker?.terminate();
    this.worker = null;
    for (const call of this.pending.values()) call.fail(new Error(message));
  }

  request(kind: LocalModel, action: "download" | "run", input?: string | Float32Array,
    signal?: AbortSignal, progress?: (ratio: number) => void, options?: RunOptions): Promise<Reply> {
    if (signal?.aborted) return Promise.reject(new DOMException("Cancelled", "AbortError"));
    if (this.pending.size >= 3) return Promise.reject(new Error("Local inference is busy. Try again."));
    this.worker ??= new Worker(RUNTIME + "inference.js", { type: "module", name: "asad-local-inference" });
    const worker = this.worker;
    worker.onmessage = ({ data }: MessageEvent<Reply>) => this.pending.get(data.id)?.receive(data);
    worker.onerror = () => {
      if (this.worker === worker) this.resetWorker("Local inference could not start. Check browser support or device memory.");
    };
    return new Promise<Reply>((resolve, reject) => {
      const id = ++this.nextId;
      const cleanup = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        signal?.removeEventListener("abort", abort);
      };
      // ONNX cannot interrupt a running graph. Reject its result immediately
      // while keeping its slot counted until the graph settles or times out.
      const abort = () => reject(new DOMException("Cancelled", "AbortError"));
      const bytes = this.specs[kind].files.reduce((sum, file) => sum + file.bytes, 0);
      // Turbo is ~566 MB: allow ~0.5 MB/s before calling a download stuck, and
      // its first run also compiles WebGPU shaders for a large graph.
      const limit = action === "download"
        ? Math.max(300_000, Math.round(bytes / 500))
        : kind === "speechTurbo" ? 120_000 : 25_000;
      const timer = setTimeout(() => {
        this.resetWorker(action === "download"
          ? "Model download timed out. Retry to resume verified files."
          : "Local inference timed out. The worker was restarted to free memory.");
      }, limit);
      const fail = (error: Error) => { cleanup(); reject(error); };
      this.pending.set(id, {
        receive: (reply) => {
          if (reply.ratio !== undefined) { progress?.(reply.ratio); return; }
          if (reply.loading === false) return;
          if (reply.error) { fail(new Error(reply.error)); return; }
          cleanup();
          resolve(reply);
        },
        fail,
      });
      signal?.addEventListener("abort", abort, { once: true });
      try {
        worker.postMessage({ id, kind, action, input, options, spec: this.specs[kind] },
          input instanceof Float32Array ? [input.buffer] : []);
      } catch (error) {
        fail(error instanceof Error ? error : new Error("Could not submit local inference."));
      }
    });
  }

}

class LocalRuntime extends InferenceWorker {
  private state = INITIAL;
  private listeners = new Set<() => void>();
  private preparation: Promise<void> | null = null;
  private generation = 0;
  private useCount = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  snapshot = () => this.state;
  serverSnapshot = () => INITIAL;
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  };

  private publish(state: OfflineState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
  private patch(kind: LocalModel, state: Partial<ModelState>) {
    this.publish({ ...this.state, [kind]: { ...this.state[kind], ...state } });
  }

  setRoute(route: "speechRoute" | "translationRoute", provider: string | undefined) {
    if (this.state[route] !== provider) this.publish({ ...this.state, [route]: provider });
  }

  retain() {
    this.useCount++;
    clearTimeout(this.idleTimer);
    return () => {
      this.useCount = Math.max(0, this.useCount - 1);
      this.scheduleRelease();
    };
  }

  private scheduleRelease() {
    clearTimeout(this.idleTimer);
    if (this.useCount === 0) {
      this.idleTimer = setTimeout(() => this.resetWorker("Local runtime is idle."), 30_000);
    }
  }

  async run(kind: LocalModel, input: string | Float32Array, signal?: AbortSignal, options?: RunOptions) {
    if (kind === "speechTurbo" && !TURBO_LANGUAGES.some(code => code === options?.language)) {
      // Whisper would otherwise guess, and a guess is how Mongolian becomes Russian.
      throw new Error("기기 안 Whisper에는 인식할 언어가 필요해요.");
    }
    if (kind === "speechTurbo" && turboReleaseQualityBlocked(options?.language)) {
      throw new Error(TURBO_QUALITY_MESSAGE);
    }
    let reply: Reply;
    try {
      reply = await this.request(kind, "run", input, signal, undefined, options);
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        const message = error instanceof Error ? error.message : "Local inference failed.";
        // Busy work can be dropped without marking a verified model as missing.
        if (!message.startsWith("Local inference is busy")) {
          this.patch(kind, { status: "unavailable", error: message });
        }
      }
      throw error;
    }
    const raw = reply.result?.trim() ?? "";
    const text = kind === "speechTurbo" && !hasTranscriptContent(raw) ? "" : raw;
    if (kind === "speechTurbo" && (hasUnknownTranscriptToken(raw) || isDegenerateTranscript(text) || wrongTranscriptScript(text, options?.language))) {
      // An unusable transcript is a failed turn, not a transcript. The model itself
      // is fine, so its verified status is left alone.
      throw new Error("음성을 또렷하게 알아듣지 못했어요. 다시 말해 주세요.");
    }
    return { text, reply };
  }

  record(kind: LocalModel, reply: Reply) {
    this.patch(kind, {
      status: "ready", error: undefined, device: reply.device, setupMs: reply.setupMs,
      samples: [...this.state[kind].samples.slice(-127), reply.ms ?? 0],
      lastSuccess: models[kind].repo,
    });
  }

  prepare(kinds: LocalModel[], download: boolean): Promise<void> {
    if (this.preparation) {
      const existing = this.preparation;
      const generation = this.generation;
      // A different model may be restoring. Recheck this request after it,
      // but never revive a preparation invalidated by clearing the cache.
      return existing.then(() => {
        if (generation !== this.generation) return;
        if (download || kinds.some(kind => this.state[kind].status !== "ready")) return this.prepare(kinds, download);
      });
    }
    clearTimeout(this.idleTimer);
    const generation = this.generation;
    const current = () => generation === this.generation;
    const restore = async () => {
      if (!globalThis.caches || !globalThis.Worker || !globalThis.WebAssembly || !globalThis.crypto?.subtle) {
        if (download) throw new Error("This browser needs secure Cache Storage, Web Workers and WebAssembly for local models.");
        return;
      }
      try {
        if (download) {
          await prepareShell();
          await navigator.storage?.persist?.().catch(() => false);
        }
        const shell = await shellReady();
        if (current()) this.publish({ ...this.state, shell });
        if (!shell && download && process.env.NODE_ENV === "production") {
          throw new Error("The offline app shell could not be verified. Reload ASAD and retry.");
        }
        for (const kind of kinds) {
          if (!current()) return;
          if (!download && (this.state[kind].status === "ready" || !(await caches.has(modelCacheName(kind))))) continue;
          if (kind === "speechTurbo") {
            const reason = await turboUnsupportedReason();
            if (reason) throw new Error(reason);
          }
          if (download) {
            const exists = await caches.has(modelCacheName(kind));
            const storage = await navigator.storage?.estimate?.().catch(() => undefined);
            if (!exists && storage?.quota && storage.quota - (storage.usage ?? 0) < localModelInfo(kind).bytes) {
              throw new Error("This browser has insufficient storage for the local model.");
            }
            this.patch(kind, { status: "downloading", error: undefined, progress: 0 });
            await this.request(kind, "download", undefined, undefined,
              (progress) => { if (current()) this.patch(kind, { progress }); });
          }
          this.patch(kind, { status: "loading", error: undefined });
          const sample = kind === "translation" ? "오늘 날씨가 좋습니다." : await speechFixture();
          const { text, reply } = await this.run(kind, sample, undefined,
            kind === "speechTurbo" ? { language: "ko" } : undefined);
          if (!current()) return;
          if (typeof sample === "string" ? !isEnglishTranslation(sample, text) : !SPEECH_SAMPLE_TEXT.test(text)) {
            throw new Error("The local model did not pass its inference check.");
          }
          this.record(kind, reply);
        }
      } catch (error) {
        if (current()) {
          const failed = kinds.find((kind) => ["loading", "downloading"].includes(this.state[kind].status))
            ?? kinds.find((kind) => this.state[kind].status !== "ready") ?? kinds[0];
          if (failed) this.patch(failed, { status: "unavailable", error: error instanceof Error ? error.message : "Local setup failed." });
        }
      }
    };
    this.preparation = restore().finally(() => {
      this.preparation = null;
      this.scheduleRelease();
    });
    return this.preparation;
  }

  async clear() {
    if (this.useCount) throw new Error("End the live session before deleting models.");
    this.generation++;
    this.resetWorker("Local models were removed.");
    await this.preparation;
    await Promise.all((await caches.keys()).filter((name) => name.startsWith("asad-model-v1-")).map((name) => caches.delete(name)));
    this.publish({ ...INITIAL, shell: this.state.shell });
  }
}

export const localRuntime = new LocalRuntime();

async function speechFixture() {
  const cache = await caches.open(SHELL_CACHE);
  const path = RUNTIME + "ko-check.wav";
  // Read the fixture from the published shell during restore. A development
  // build has no service worker and may serve it directly during preparation.
  const response = await cache.match(path) ?? (process.env.NODE_ENV !== "production" ? await fetch(path) : undefined);
  if (!response?.ok) throw new Error("The Korean speech verification sample is missing.");
  const wav = new DataView(await response.arrayBuffer());
  // The checked-in fixture is canonical mono 16kHz PCM with a 44-byte header.
  const samples = new Float32Array((wav.byteLength - 44) / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = wav.getInt16(44 + 2 * i, true) / 32768;
  return samples;
}

async function shellReady() {
  if (!(await caches.has(SHELL_CACHE))) return false;
  const cache = await caches.open(SHELL_CACHE);
  const marker = await cache.match(MARKER);
  if (!marker) return false;
  const manifest = await marker.json() as string[];
  if (!manifest.includes("/live") || ASSETS.some((file) => !manifest.includes(RUNTIME + file))) return false;
  return (await Promise.all(manifest.map((path) => cache.match(path)))).every(Boolean);
}

export async function prepareShell(listener = false) {
  if (process.env.NODE_ENV !== "production") return;
  const worker = navigator.serviceWorker?.controller;
  if (!worker) throw new Error("ASAD is installing offline support. Reload this page and retry.");
  const paths = [
    ...ASSETS.map((file) => RUNTIME + file),
    ...Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src], link[href]"))
      .map((node) => node instanceof HTMLScriptElement ? node.src : node.href)
      .concat(performance.getEntriesByType("resource").map((entry) => entry.name))
      .map((url) => new URL(url, location.href))
      .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
      .map((url) => url.pathname),
  ];
  const channel = new MessageChannel();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error("Preparing the offline app shell timed out."));
    }, 60_000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      channel.port1.close();
      if (data?.ok) resolve();
      else reject(new Error("Could not cache the offline app shell. Reload and retry."));
    };
    worker.postMessage({ type: "ASAD_PREPARE_SHELL", listener, paths: [...new Set(paths)] }, [channel.port2]);
  });
}
