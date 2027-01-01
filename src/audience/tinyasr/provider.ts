import { BaseSpeechProvider } from "@/providers/stt/types";
import { MicrophoneCapture } from "@/providers/stt/audio";
import {
  hasTranscriptContent,
  hasUnknownTranscriptToken,
  isDegenerateTranscript,
  wrongTranscriptScript,
} from "@/providers/stt/degenerate";
import type { Timings } from "./metrics";
import { download, packFor } from "./assets";

type Callbacks = {
  partial: (text: string) => void;
  final: (text: string) => void;
  fail: () => void;
  pressure: (pending: number, lost: number) => void;
};
export function acceptable(text: string, lang: string) {
  // Japanese is outside the existing Whisper gate's script table.
  if (
    lang === "ja-JP" &&
    (text.match(/\p{L}/gu)?.length ?? 0) >= 8 &&
    /[^A-Za-z]/u.test(text.replace(/[^\p{L}]/gu, "")) &&
    !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text)
  )
    return false;
  return (
    text.length <= 500 &&
    hasTranscriptContent(text) &&
    !hasUnknownTranscriptToken(text) &&
    !isDegenerateTranscript(text) &&
    !wrongTranscriptScript(text, lang.split("-")[0]) &&
    !/[<>]/.test(text)
  );
}

// One worker per explicitly prepared input language. No audio is written to storage.
// A new serial fences late results after stop, a new session or a device change.
export class TinyPack {
  private serial = 0;
  private lowCpu = false;
  private callbacks?: Callbacks;
  private samples = 0;
  private sizes: number[] = [];
  private pending = 0;
  private lost = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private failed = false;
  constructor(
    readonly tag: string,
    private worker: Worker,
    readonly meter?: Timings,
  ) {}

  static async prepare(tag: string, signal: AbortSignal, meter?: Timings) {
    const start = performance.now();
    const assets = await download(tag, signal);
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(Error("TinyASR unavailable"));
        signal.addEventListener("abort", fail, { once: true });
        worker.onerror = fail;
        worker.onmessageerror = fail;
        worker.onmessage = ({ data }) => {
          signal.removeEventListener("abort", fail);
          if (data.ack === "prepare") resolve();
          else fail();
        };
        worker.postMessage({ action: "prepare", id: 0, ...assets }, [
          assets.wasm,
          assets.weights,
          assets.vad,
        ]);
      });
      signal.throwIfAborted();
      meter?.add("prepare", performance.now() - start);
      return new TinyPack(tag, worker, meter);
    } catch (e) {
      worker.terminate();
      throw e;
    }
  }

  private watchdog() {
    clearTimeout(this.timer);
    if (this.sizes.length) this.timer = setTimeout(() => this.fail(), 30000);
  }
  private fail() {
    const previous = this.callbacks;
    this.dispose();
    previous?.fail();
  }
  start(callbacks: Callbacks, lowCpu = false) {
    if (this.failed || this.callbacks) throw Error("TinyASR unavailable");
    const id = ++this.serial;
    this.callbacks = callbacks;
    this.lowCpu = lowCpu;
    this.worker.onerror = this.worker.onmessageerror = () => this.fail();
    this.worker.onmessage = ({ data }) => {
      if (data.id !== this.serial || data.id !== id || this.callbacks !== callbacks) return;
      if (data.error) return this.fail();
      if (data.ack) {
        if (data.stats && this.meter?.enabled) {
          const { wait, stream, decode, echo, bytes, at, n } = data.stats;
          this.meter.add("workerQueue", wait);
          this.meter.add("stream", stream);
          this.meter.add("audioMs", n / 16);
          this.meter.add("echo", echo);
          this.meter.add("finalDecode", decode);
          this.meter.add("wasmBytes", bytes);
          if (data.ack === "finish")
            this.meter.add("finishRoundTrip", performance.timeOrigin + performance.now() - at);
        }
        this.samples -= this.sizes.shift() ?? 0;
        this.watchdog();
        if (data.ack === "finish") callbacks.pressure(--this.pending, this.lost);
        if (data.ack === "reset") callbacks.partial("");
      }
      if (data.partial && acceptable(data.partial, this.tag)) callbacks.partial(data.partial);
      if (typeof data.final === "string") {
        if (acceptable(data.final, this.tag)) callbacks.final(data.final);
        else {
          this.meter?.add("rejected", 1);
          callbacks.partial("");
          callbacks.pressure(this.pending, ++this.lost);
        }
      }
    };
    return id;
  }
  post(id: number, action: "frame" | "finish" | "reset", pcm?: Float32Array) {
    if (id !== this.serial || !this.callbacks) return;
    const n = pcm?.length ?? 0;
    if (
      this.samples + n > 28 * 16000 ||
      (action === "finish" && this.pending >= 12) ||
      this.sizes.length >= 620
    )
      return this.fail();
    this.samples += n;
    this.sizes.push(n);
    this.meter?.add("queueDepth", this.sizes.length);
    if (this.sizes.length === 1) this.watchdog();
    if (action === "finish") this.callbacks.pressure(++this.pending, this.lost);
    try {
      this.worker.postMessage(
        {
          action,
          id,
          lowCpu: this.lowCpu,
          at: this.meter?.enabled ? performance.timeOrigin + performance.now() : undefined,
          [action === "frame" ? "samples" : "buffered"]: pcm,
        },
        pcm ? [pcm.buffer] : [],
      );
    } catch {
      this.fail();
    }
  }
  stop(id: number) {
    if (id !== this.serial || !this.callbacks) return;
    this.callbacks = undefined;
    clearTimeout(this.timer);
    this.sizes = [];
    this.samples = this.pending = this.lost = 0;
    this.serial++;
    if (!this.failed) this.worker.postMessage({ action: "reset", id });
  }
  dispose() {
    this.failed = true;
    this.serial++;
    this.callbacks = undefined;
    clearTimeout(this.timer);
    this.worker.terminate();
  }
}

const RATE = 16000;
export class TinySpeech extends BaseSpeechProvider {
  readonly id = "offline" as const;
  readonly needsAudio = true;
  private serial = 0;
  private voice = 0;
  private silence = 0;
  private length = 0;
  private levels: number[] = [];
  private lead = new Float32Array(RATE / 4);
  private buffered = new Float32Array(14 * RATE + 800);
  constructor(
    private pack: TinyPack,
    private echo = false,
    private pressure: Callbacks["pressure"] = () => {},
    private options: { lowCpu?: boolean; adaptivePause?: boolean } = {},
  ) {
    super();
  }
  async connect() {
    if (!packFor(this.pack.tag)) throw Error("Unsupported TinyASR language");
    this.serial = this.pack.start(
      {
        partial: (text) => this.handlers.onPartial?.(text),
        final: (text) => this.emitStable(text),
        pressure: this.pressure,
        fail: () => this.emitError(Error("TinyASR interrupted")),
      },
      this.options.lowCpu,
    );
    this.emitStatus("listening");
  }
  sendAudio(frame: ArrayBuffer) {
    if (!this.serial || !frame.byteLength) return;
    const view = new DataView(frame);
    for (let start = 0; start + 1 < view.byteLength && this.serial; start += 1600) {
      const startMs = this.pack.meter?.enabled ? performance.now() : 0;
      const pcm = new Float32Array(Math.min(800, Math.floor((view.byteLength - start) / 2)));
      let power = 0;
      for (let i = 0; i < pcm.length; i++) {
        pcm[i] = view.getInt16(start + 2 * i, true) / 32768;
        power += pcm[i] ** 2;
      }
      const rms = Math.sqrt(power / pcm.length);
      const vadStart = this.pack.meter?.enabled ? performance.now() : 0;
      if (this.pack.meter?.enabled) this.pack.meter.add("preprocess", vadStart - startMs);
      this.levels.push(rms);
      if (this.levels.length > 60) this.levels.shift();
      const floor =
        this.levels.length < 20
          ? 0.0008
          : [...this.levels].sort((a, b) => a - b)[Math.floor(this.levels.length / 10)];
      const voiced = rms >= Math.max(0.0009, Math.min(0.018, 2.6 * floor));
      if (this.pack.meter?.enabled) this.pack.meter.add("vad", performance.now() - vadStart);
      if (!voiced && !this.length) {
        this.lead.copyWithin(0, pcm.length);
        this.lead.set(pcm, this.lead.length - pcm.length);
        continue;
      }
      if (!this.length) {
        this.append(this.lead.slice());
        this.lead.fill(0);
      }
      if (voiced) this.voice += pcm.length;
      this.silence = voiced ? 0 : this.silence + pcm.length;
      this.append(pcm);
      // Experimental. Only shorten a very quiet tail after sustained speech.
      const pause =
        this.options.adaptivePause && this.voice >= RATE && floor < 0.0008 && rms < 0.00045
          ? RATE * 0.4
          : RATE / 2;
      if (this.silence >= pause || this.length >= 14 * RATE) this.seal();
    }
  }
  private append(pcm: Float32Array) {
    const n = pcm.length;
    if (this.echo) this.buffered.set(pcm, this.length);
    this.length += n;
    if (!this.echo) this.pack.post(this.serial, "frame", pcm);
  }
  private seal() {
    this.pack.meter?.add(this.voice >= RATE * 0.35 ? "endpoint" : "reset", this.silence / 16);
    if (this.voice >= RATE * 0.35)
      this.pack.post(this.serial, "finish", this.echo ? this.buffered.slice(0, this.length) : undefined);
    else this.pack.post(this.serial, "reset");
    this.buffered.fill(0);
    this.length = this.silence = this.voice = 0;
  }
  async disconnect() {
    this.pack.stop(this.serial);
    this.serial = this.length = this.silence = this.voice = 0;
    this.buffered.fill(0);
    this.lead.fill(0);
    this.levels = [];
    this.emitStatus("closed");
  }
}

// Earphone checks discard all audio before confirmation. No second mic or
// provider fallback should ever hear these samples.
export class TinyMicrophone extends TinySpeech {
  private capture?: MicrophoneCapture;
  private check?: () => void;
  setInputCheck(fn?: () => void) {
    this.check = fn;
  }
  async connect() {
    const capture = new MicrophoneCapture({
      onFrame: (frame) => {
        if (this.capture !== capture) return;
        if (!this.check) this.sendAudio(frame);
        else if (new Int16Array(frame).some((v) => Math.abs(v) > 500)) this.check();
      },
      onError: (e) => this.emitError(e),
      onEnded: () => this.emitError(Error("Microphone disconnected")),
    });
    this.capture = capture;
    try {
      await capture.start();
      if (this.capture !== capture) {
        await capture.stop();
        return;
      }
      await super.connect();
    } catch (e) {
      await capture.stop();
      throw e;
    }
  }
  async disconnect() {
    const capture = this.capture;
    this.capture = undefined;
    await super.disconnect();
    await capture?.stop();
  }
}
