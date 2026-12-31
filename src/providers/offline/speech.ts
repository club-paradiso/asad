import { BaseSpeechProvider } from "@/providers/stt/types";
import { localRuntime, turboLanguage, turboReleaseQualityBlocked, TURBO_QUALITY_MESSAGE } from "./runtime";

const RATE = 16_000;
const MAXIMUM = 7 * RATE;
const MINIMUM = RATE * 0.35;
const PAUSE = RATE * 0.55;
const VOICE_RMS = 0.012;

export function speechProfile(cores: number, memory?: number) {
  return cores >= 8 && (memory ?? 0) >= 8 ? "preview" : "economy";
}

export interface LocalSpeechOptions {
  audience?: {
    profile: ReturnType<typeof speechProfile>;
    onPressure: (pending: number, lost: number) => void;
  };
  /** `speech` is Korean Whisper tiny (WASM); `speechTurbo` is multilingual large-v3-turbo (WebGPU). */
  model?: "speech" | "speechTurbo";
  /** BCP-47 tag of the speaker's language. Turbo requires one of its eight. */
  language?: string;
}

/** Chunked on-device ASR on the existing AudioWorklet's 16 kHz little-endian PCM. */
export class LocalSpeechProvider extends BaseSpeechProvider {
  readonly id = "offline" as const;
  readonly needsAudio = true;
  private buffer = new Float32Array(MAXIMUM);
  private count = 0;
  private voiced = 0;
  private silence = 0;
  private running: Promise<void> | null = null;
  private queued: Float32Array[] = [];
  private lost = 0;
  private floor = 0.003;
  private segment = 0;
  private previewed = false;
  private economical = false;
  private readonly audience?: LocalSpeechOptions["audience"];
  private lifetime: AbortController | null = null;
  private readonly model: "speech" | "speechTurbo";
  private readonly language: string | null;
  private readonly qualityBlocked: boolean;

  constructor(options: LocalSpeechOptions = {}) {
    super();
    this.audience = options.audience;
    this.model = options.model ?? "speech";
    this.qualityBlocked = this.model === "speechTurbo" && turboReleaseQualityBlocked(options.language);
    this.language = this.model === "speechTurbo" ? turboLanguage(options.language) : "ko";
  }

  async connect() {
    if (!this.language) {
      throw new DOMException("선택한 언어는 기기 내 음성 인식을 지원하지 않아요.", "NotSupportedError");
    }
    if (this.qualityBlocked) {
      throw new DOMException(TURBO_QUALITY_MESSAGE, "NotSupportedError");
    }
    if (localRuntime.snapshot()[this.model].status !== "ready") {
      await localRuntime.prepare([this.model], false);
    }
    if (localRuntime.snapshot()[this.model].status !== "ready") {
      throw new DOMException(
        this.model === "speechTurbo"
          ? (localRuntime.snapshot().speechTurbo.error ?? "고급 설정에서 기기 안 Whisper를 먼저 받아 주세요.")
          : "Prepare and verify the Korean speech model in Settings first.",
        "NotSupportedError",
      );
    }
    this.lifetime = new AbortController();
    this.emitStatus("listening");
  }

  sendAudio(frame: ArrayBuffer) {
    if (!this.lifetime || frame.byteLength < 2) return;
    const pcm = new DataView(frame);
    const samples = Math.floor(pcm.byteLength / 2);
    let power = 0;
    for (let index = 0; index < samples; index++) {
      const value = pcm.getInt16(index * 2, true) / 32768;
      power += value * value;
    }
    const rms = Math.sqrt(power / samples);
    const voice = rms >= (this.audience ? Math.max(0.006, Math.min(0.022, 2.4 * this.floor)) : VOICE_RMS);
    if (this.audience && !voice) this.floor = this.floor * 0.95 + rms * 0.05;
    if (!voice && !this.count) return;
    for (let index = 0; index < samples; index++) {
      this.buffer[this.count++] = pcm.getInt16(index * 2, true) / 32768;
      if (voice) this.voiced++;
      if (this.count === MAXIMUM) this.seal();
      if (!voice && !this.count) break;
    }
    if (voice) this.silence = 0;
    else this.silence += samples;
    if (this.silence >= (this.audience ? RATE * 0.45 : PAUSE)) this.seal();
    if (
      this.audience?.profile === "preview" &&
      !this.economical &&
      !this.previewed &&
      !this.running &&
      this.voiced >= 2 * RATE &&
      this.count < 4 * RATE
    ) {
      this.previewed = true;
      this.transcribe(this.buffer.slice(0, this.count), true);
    }
  }

  private seal() {
    this.segment++;
    this.previewed = false;
    const useful = this.voiced >= MINIMUM;
    const samples = useful ? this.buffer.slice(0, this.count) : null;
    this.count = 0;
    this.voiced = 0;
    this.silence = 0;
    if (!samples) return;
    if (this.running) {
      if (this.audience) {
        // Retain ordered *final* segments. Bound memory and staleness even on a stalled CPU.
        if (
          this.queued.length >= 12 ||
          this.queued.reduce((n, q) => n + q.length, samples.length) > 28 * RATE
        ) {
          this.lost++;
        } else this.queued.push(samples);
        this.audience.onPressure(this.queued.length, this.lost);
      } else {
        if (this.queued.length)
          this.emitError(
            new Error("Local speech recognition is behind. A queued audio segment was dropped."),
          );
        this.queued = [samples];
      }
    } else this.transcribe(samples);
  }

  private transcribe(samples: Float32Array, preview = false) {
    const lifetime = this.lifetime;
    if (!lifetime) return;
    const segment = this.segment;
    const start = performance.now();
    const options = this.model === "speechTurbo" ? { language: this.language ?? undefined } : undefined;
    const run = () => localRuntime.run(this.model, samples, lifetime.signal, options);
    this.running = run()
      .catch((error) => {
        if (
          !this.audience ||
          preview ||
          lifetime.signal.aborted ||
          localRuntime.snapshot()[this.model].status !== "ready"
        )
          throw error;
        return run();
      })
      .then(({ text, reply }) => {
        if (lifetime.signal.aborted) return;
        localRuntime.record(this.model, reply);
        if (performance.now() - start > 950) this.economical = true;
        if (preview) {
          if (this.segment === segment && text) this.emitPartial(text);
        } else if (text) this.emitStable(text);
      })
      .catch((error) => {
        if (lifetime.signal.aborted) return;
        this.economical = true;
        if (this.audience && localRuntime.snapshot()[this.model].status === "ready") {
          if (!preview) this.audience.onPressure(this.queued.length, ++this.lost);
          return;
        }
        this.emitError(error);
        if (localRuntime.snapshot()[this.model].status !== "ready") this.emitStatus("error", "unsupported");
      })
      .finally(() => {
        if (lifetime !== this.lifetime) return;
        this.running = null;
        const queued = this.queued.shift();
        this.audience?.onPressure(this.queued.length, this.lost);
        if (queued) this.transcribe(queued);
      });
  }

  async disconnect() {
    this.lifetime?.abort();
    this.lifetime = null;
    this.running = null;
    this.queued = [];
    this.floor = 0.003;
    this.lost = 0;
    this.previewed = false;
    this.economical = false;
    this.buffer.fill(0);
    this.count = 0;
    this.voiced = 0;
    this.silence = 0;
    this.emitStatus("closed");
  }
}
