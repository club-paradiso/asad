import { env, pipeline } from "./transformers.min.js";

const runtime = new URL("./", import.meta.url).href;
const networkFetch = self.fetch.bind(self);
const wasm = new URL("ort-wasm-simd-threaded.jsep.wasm", runtime).href;
const wasmFactory = new URL("ort-wasm-simd-threaded.jsep.mjs", runtime).href;
// Transformers.js requires a local locator even when serving a custom cache.
// Refuse its implicit fetches. Only an explicit download uses networkFetch.
self.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, runtime);
  if (url.href !== wasm && url.href !== wasmFactory) return Promise.reject(new TypeError("Offline inference asset is not cached."));
  return networkFetch(input, options);
};
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = false;
env.useCustomCache = true;
// v4 supports WASM caching, but the service worker already verifies the entire
// local shell. Avoid blob: imports and prevent ONNX from reaching a CDN.
env.useWasmCache = false;
env.fetch = () => Promise.reject(new TypeError("Unverified remote model fetch blocked."));
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = { mjs: wasmFactory, wasm };
env.backends.onnx.wasm.proxy = false;

const models = new Map();
const MARKER = new URL("verified.json", runtime).href;
const urlFor = (model, path) => `https://huggingface.co/${model.repo}/resolve/${model.revision}/${path}`;
const cacheName = (model) => `asad-model-v1-${model.revision}`;

// v4 can look up config.json under /models or resolve/main even with a
// revision option. Only serve exact files from this verified, pinned spec.
// The message queue below serializes pipeline construction.
let loadingSpec;
env.customCache = {
  async match(url) {
    const spec = loadingSpec;
    const asset = spec?.files.find(({ path }) =>
      url === `/models/${spec.repo}/${path}` ||
      url === urlFor(spec, path) ||
      url === `https://huggingface.co/${spec.repo}/resolve/main/${path}`);
    if (!asset) return undefined;
    const cache = await caches.open(cacheName(spec));
    return cache.match(urlFor(spec, asset.path));
  },
  async put() {},
};

async function complete(model) {
  if (!(await caches.has(cacheName(model)))) return false;
  const cache = await caches.open(cacheName(model));
  if (!(await cache.match(MARKER))) return false;
  for (const asset of model.files) {
    const response = await cache.match(urlFor(model, asset.path));
    if (response?.headers.get("x-asad-sha256") !== asset.sha256 ||
        Number(response.headers.get("content-length")) !== asset.bytes) return false;
  }
  return true;
}

async function download(model, progress) {
  if (await complete(model)) {
    progress(1);
    return;
  }
  const cache = await caches.open(cacheName(model));
  const total = model.files.reduce((sum, asset) => sum + asset.bytes, 0);
  let completed = 0;
  try {
    for (const asset of model.files) {
      const url = urlFor(model, asset.path);
      const cached = await cache.match(url);
      if (cached?.headers.get("x-asad-sha256") === asset.sha256 &&
          Number(cached.headers.get("content-length")) === asset.bytes) {
        completed += asset.bytes;
        progress(completed / total);
        continue;
      }
      const response = await networkFetch(url, { credentials: "omit", cache: "no-store" });
      if (!response.ok || !response.body) throw new Error("Model download failed. Check your connection and retry.");
      const reader = response.body.getReader();
      const bytes = new Uint8Array(asset.bytes);
      let offset = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.byteLength > bytes.length) {
          await reader.cancel();
          throw new Error("Model file failed its size check.");
        }
        bytes.set(value, offset);
        offset += value.byteLength;
        progress((completed + offset) / total);
      }
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
        .map((part) => part.toString(16).padStart(2, "0")).join("");
      if (offset !== asset.bytes || hash !== asset.sha256) throw new Error("Model file failed its integrity check.");
      await cache.put(url, new Response(bytes, { headers: {
        "content-length": String(asset.bytes),
        "x-asad-sha256": hash,
      } }));
      completed += asset.bytes;
    }
  } catch (error) {
    if (error.name === "QuotaExceededError") throw new Error("This browser has insufficient storage for the local model.");
    throw error;
  }
  // Publish the revision only after all files have passed their integrity checks.
  await cache.put(MARKER, new Response("ok"));
}

// This Marian export ships the Korean decoder vocabulary in tokenizer.json.
// The English encoder has its own ordered SentencePiece Unigram vocabulary.
// Read only ModelProto.pieces from the pinned, SHA-verified source.spm.
// Each piece in this export starts with string piece (1), float score (2).
function sourceVocab(buffer) {
  const data = new DataView(buffer);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let cursor = 0;
  function length() {
    let value = 0;
    for (let shift = 0; shift <= 21; shift += 7) {
      const byte = data.getUint8(cursor++);
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid piece size");
  }
  const pieces = [];
  while (data.getUint8(cursor) === 10) {
    cursor++;
    const size = length();
    const end = cursor + size;
    if (data.getUint8(cursor++) !== 10) throw new Error("Missing piece");
    const bytes = length();
    const piece = decoder.decode(new Uint8Array(buffer, cursor, bytes));
    cursor += bytes;
    if (data.getUint8(cursor++) !== 21 || cursor + 4 > end) throw new Error("Missing score");
    pieces.push([piece, data.getFloat32(cursor, true)]);
    cursor = end;
  }
  if (pieces.length !== 32000 || pieces[5][0] !== "▁the") throw new Error("Unexpected English vocabulary");
  pieces.push(["<pad>", 0]);
  return pieces;
}

async function englishEncoder(run, spec) {
  const cache = await caches.open(cacheName(spec));
  const get = (path) => cache.match(urlFor(spec, path));
  const json = await (await get("tokenizer.json")).json();
  json.model.vocab = sourceVocab(await (await get("source.spm")).arrayBuffer());
  const config = await (await get("tokenizer_config.json")).json();
  const encoder = new run.tokenizer.constructor(json, config);
  return async (text) => {
    const inputs = encoder([text.normalize("NFKC")], { truncation: true });
    const ids = await run.model.generate({ ...inputs, max_new_tokens: 96, num_beams: 1 });
    const [decoded] = run.tokenizer.batch_decode(ids, { skip_special_tokens: true });
    return decoded.replace(/^<pad>/, "").replace(/<\/s>$/, "").trim();
  };
}

async function load(kind, spec) {
  if (models.has(kind)) return models.get(kind);
  if (!(await complete(spec))) throw new Error("Local model is incomplete. Prepare it again in Settings.");
  const started = performance.now();
  const task = kind === "speech" ? "automatic-speech-recognition" : "translation";
  // WASM is the supported baseline. The WebGPU backend is deliberately opt-in
  // at the protocol level and never used by the live console without validation.
  const preferences = spec.experimentalGpu && navigator.gpu ? ["webgpu", "wasm"] : ["wasm"];
  for (const device of preferences) {
    try {
      loadingSpec = spec;
      const run = await pipeline(task, spec.repo, {
        revision: spec.revision, dtype: "q8", device, local_files_only: true,
        session_options: { enableCpuMemArena: false },
      });
      const translate = spec.repo === "bjkang12104/opus-mt-en-ko" ? await englishEncoder(run, spec) : null;
      const loaded = { run, translate, device, setupMs: performance.now() - started };
      models.set(kind, loaded);
      return loaded;
    } catch (error) {
      if (device === "wasm") throw error;
    } finally {
      loadingSpec = undefined;
    }
  }
}

let tail = Promise.resolve();
self.addEventListener("message", ({ data }) => {
  const { id, kind, spec, action, input } = data;
  const publish = (message) => self.postMessage({ id, ...message });
  tail = tail.then(async () => {
    if (action === "probe") {
      // Browser CI probes the actual v4 worker + locally served WASM, without
      // downloading large private-use model fixtures or sending API requests.
      const response = await networkFetch(wasm, { cache: "no-store" });
      if (!response.ok) throw new Error("Local ONNX WASM is unavailable.");
      const compiledWasm = await WebAssembly.compile(await response.arrayBuffer());
      publish({ ok: compiledWasm instanceof WebAssembly.Module, version: env.version });
      return;
    }
    if (action === "download") {
      await download(spec, (ratio) => publish({ ratio }));
      publish({ ok: true });
      return;
    }
    const { run, translate, device, setupMs } = await load(kind, spec);
    publish({ loading: false });
    const started = performance.now();
    const result = kind === "speech"
      ? (await run(input, { language: "ko", task: "transcribe", return_timestamps: false, max_new_tokens: 96 })).text
      : translate ? await translate(input)
      : (await run(input, { max_new_tokens: 160, truncation: true })).at(0)?.translation_text;
    publish({ ok: true, result, ms: performance.now() - started, device, setupMs });
  }).catch((error) => publish({ error: error?.message || "Local inference failed." }));
});
