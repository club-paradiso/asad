"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import models from "@/providers/offline/models.json";
import { InferenceWorker, prepareShell } from "@/providers/offline/runtime";
import english from "./en-ko.json";

type State = "checking" | "available" | "loading" | "ready" | "failed" | "unsupported" | number;
const initial = (): State => "checking";
const noop = () => () => {};

export class TranslationPack {
  private state: State = "checking";
  private listeners = new Set<() => void>();
  private version = 0;
  private client: InferenceWorker;
  private cache: string;
  readonly megabytes: number;

  constructor(private spec: typeof english) {
    this.client = new InferenceWorker({ ...models, translation: spec });
    this.cache = "asad-model-v1-" + spec.revision;
    // Include the shared WASM runtime and JS on a first visit.
    this.megabytes = Math.ceil(spec.files.reduce((n, file) => n + file.bytes, 0) / 1e6) + 31;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  private update(state: State) {
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  async restore() {
    const version = ++this.version;
    try {
      if (!globalThis.Worker || !globalThis.WebAssembly || !globalThis.crypto?.subtle || !globalThis.caches) {
        this.update("unsupported");
        return;
      }
      const installed = await caches.has(this.cache) &&
        await (await caches.open(this.cache)).match("/offline-v2/verified.json");
      if (version !== this.version) return;
      if (installed) await this.prepare(false);
      else this.update("available");
    } catch {
      if (version === this.version) this.update("unsupported");
    }
  }

  async prepare(download: boolean) {
    const version = ++this.version;
    try {
      if (download) {
        this.update(0);
        if (process.env.NODE_ENV === "production") {
          await prepareShell(true);
          if (version !== this.version) return;
        }
        await this.client.request("translation", "download", undefined, undefined, (ratio) => {
          if (version === this.version) this.update(Math.floor(ratio * 100));
        });
      }
      if (version !== this.version) return;
      this.update("loading");
      const toKorean = this.spec === english;
      const sample = toKorean ? "The weather is nice today." : "지하철역이 어디인가요?";
      const result = await this.translate(sample);
      if (version !== this.version) return;
      if (!(toKorean ? /날씨/.test(result) : /subway/i.test(result)) || /[<>]/.test(result)) {
        throw new Error("Translation sample failed");
      }
      this.update("ready");
    } catch {
      if (version === this.version) {
        this.client.resetWorker("Pack unavailable");
        this.update("failed");
      }
    }
  }

  translate = async (text: string, signal?: AbortSignal) => {
    const response = await this.client.request("translation", "run", text, signal);
    return response.result?.trim() ?? "";
  };

  cancel = () => {
    this.version++;
    this.client.resetWorker("Pack closed");
    this.update("available");
  };

  async remove() {
    this.cancel();
    const version = this.version;
    this.update("checking");
    try {
      await caches.delete(this.cache);
      if (version === this.version) this.update("available");
    } catch {
      if (version === this.version) this.update("failed");
    }
  }
}

export function useTranslationPack(source: string, target: string) {
  const spec = source.startsWith("en-") && target === "ko-KR" ? english :
    source === "ko-KR" && target === "en-US" ? models.translation : null;
  const pack = useMemo(() => spec && new TranslationPack(spec), [spec]);
  const state = useSyncExternalStore(pack?.subscribe ?? noop, pack?.snapshot ?? initial, initial);
  useEffect(() => {
    if (!pack) return;
    void pack.restore();
    return pack.cancel;
  }, [pack]);
  return {
    pack, state, busy: !!pack && !["ready", "available", "unsupported"].includes(String(state)),
    translate: state === "ready" ? pack?.translate : undefined,
  };
}
