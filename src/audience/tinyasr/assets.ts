import manifest from "./assets.json";

type Asset = keyof typeof manifest.assets;
export const packFor = (tag: string) =>
  Object.hasOwn(manifest.packs, tag) ? manifest.packs[tag as keyof typeof manifest.packs] : undefined;
const store = "asad-tinyasr-v1";
const urlFor = (file: Asset) =>
  file.endsWith(".wasm")
    ? "https://raw.githubusercontent.com/dkaraush/tinyasr/" + manifest.code + "/web/" + file
    : "https://huggingface.co/TelegramMessenger/TinyASR/resolve/" + manifest.revision + "/models/" + file;

export async function verified(file: Asset, data: ArrayBuffer) {
  const spec = manifest.assets[file];
  if (data.byteLength !== spec.bytes) return false;
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("") === spec.sha256;
}

async function read(file: Asset, signal: AbortSignal) {
  const key = urlFor(file);
  const cache = await caches.open(store);
  const existing = await cache.match(key);
  if (existing) {
    const data = await existing.arrayBuffer();
    if (await verified(file, data)) return data;
    await cache.delete(key);
  }
  signal.throwIfAborted();
  const response = await fetch(key, {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  if (!response.ok || !response.body) throw Error("Asset unavailable");
  const bytes = new Uint8Array(manifest.assets[file].bytes);
  const reader = response.body.getReader();
  let filled = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes.set(value, filled);
      filled += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (filled !== bytes.length || !(await verified(file, bytes.buffer))) throw Error("Asset mismatch");
  signal.throwIfAborted();
  await cache.put(key, new Response(bytes));
  return bytes.buffer;
}

export async function download(tag: string, signal: AbortSignal) {
  const pack = packFor(tag);
  if (
    !pack ||
    !globalThis.Worker ||
    !globalThis.DecompressionStream ||
    !globalThis.crypto?.subtle ||
    !globalThis.caches ||
    !globalThis.WebAssembly
  )
    throw Error("Unsupported TinyASR");
  const [lang, file] = pack;
  let wasm = await read("tinyasr-relaxed.wasm", signal);
  if (!WebAssembly.validate(wasm)) wasm = await read("tinyasr.wasm", signal);
  if (!WebAssembly.validate(wasm)) throw Error("SIMD unavailable");
  const vad = await read("silero_vad.onnx.gz", signal);
  const weights = await read(file as Asset, signal);
  signal.throwIfAborted();
  return { lang, wasm, vad, weights };
}
export async function removeTinyPacks() {
  return caches.delete(store);
}
