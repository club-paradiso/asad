import { localRuntime, turboLanguage, turboReleaseQualityBlocked } from "./runtime";

type SpeechModel = "speechTurbo" | "speech";
type Snapshot = ReturnType<typeof localRuntime.snapshot>;
type Route = { kind: "local"; model: SpeechModel; language: string; backend: "webgpu" | "wasm" }
  | { kind: "text"; reason: "quality" | "device" | "offline" | "preparing" }
  | { kind: "consent" };

// Only production adapters can be returned here. Experimental CTC files are
// not installable until device and language qualification has completed.
export function counterRoute(tag: string, state: Snapshot, online: boolean, memoryGiB?: number): Route {
  const language = turboLanguage(tag);
  const gpu = state.speechTurbo;
  const tiny = state.speech;
  const korean = language === "ko";
  const constrained = memoryGiB !== undefined && memoryGiB <= 2;
  const turboReady = gpu.status === "ready" && !constrained;
  // Tiny Korean missed the FLEURS gate (20.7% CER vs. 15%). Keep its
  // explicit Live setting, but do not auto-select it for Counter.
  if (language && turboReleaseQualityBlocked(tag) && (gpu.status !== "unavailable" || gpu.error)) {
    return { kind: "text", reason: "quality" };
  }
  if (language && turboReady) return { kind: "local", model: "speechTurbo", language, backend: "webgpu" };
  if (korean && tiny.status === "ready") return {kind:"text",reason:"quality"};
  if (language && (gpu.error || gpu.status === "ready" || (korean && tiny.error))) {
    return { kind: "text", reason: "device" };
  }
  if (language && (gpu.status !== "unavailable" || (korean && tiny.status !== "unavailable"))) {
    return { kind: "text", reason: "preparing" };
  }
  return online ? { kind: "consent" } : { kind: "text", reason: "offline" };
}

export function currentRoute(tag: string): Route {
  const device = globalThis.navigator as Navigator & { deviceMemory?: number };
  return counterRoute(tag, localRuntime.snapshot(), device?.onLine !== false, device?.deviceMemory);
}

export async function restoreCounterModels(tag: string) {
  const language = turboLanguage(tag);
  if (!language) return;
  const lowMemory = ((globalThis.navigator as Navigator & { deviceMemory?: number })?.deviceMemory ?? Infinity) <= 2;
  const models: SpeechModel[] = lowMemory || turboReleaseQualityBlocked(tag) ? [] : ["speechTurbo"];

  for (const model of models) {
    if (localRuntime.snapshot()[model].status !== "ready") await localRuntime.prepare([model], false);
    if (currentRoute(tag).kind === "local") return;
  }
}
