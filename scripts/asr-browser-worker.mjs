// Experimental evaluation worker. No microphone, references or server inference.
import * as ort from "./ort.mjs";
import {decodeGreedyCtc, vocabById} from "./whisper-mn-ctc.mjs";

let session;
let vocab;
let busy = false;

async function asset(path, pin) {
  const response = await fetch(path, {credentials:"omit", redirect:"error"});
  if (!response.ok) throw Error("Missing local asset");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (pin) {
    const hash = await crypto.subtle.digest("SHA-256",bytes);
    const hex = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
    if (bytes.length !== pin.bytes || hex !== pin.sha256) throw Error("Asset integrity failure");
  }
  return bytes;
}

async function run({kind,backend,pin,vocabulary,threads,audio}) {
  if (kind === "load" && !session) {
    if (backend === "webgpu" && !(await navigator.gpu?.requestAdapter())) throw Error("WebGPU adapter unavailable");
    if (threads > 1 && !self.crossOriginIsolated) throw Error("Shared memory unavailable");
    vocab = vocabById(JSON.parse(new TextDecoder().decode(await asset("/vocab",vocabulary))));
    const weights = await asset("/model",pin);
    ort.env.wasm.numThreads = threads;
    ort.env.wasm.wasmBinary = await asset("/ort.wasm");
    const start = performance.now();
    session = await ort.InferenceSession.create(weights,{executionProviders:[backend]});
    return {loadMs: Math.round(performance.now()-start)};
  }
  if (!session) throw Error("No model loaded");
  if (kind === "close") {
    await session.release();
    session = vocab = undefined;
    return {};
  }
  if (kind !== "run" || !(audio instanceof Float32Array) || !audio.length ||
      audio.length > 30*16000 || !audio.every(Number.isFinite)) throw Error("Invalid PCM");
  const start = performance.now();
  const input = new ort.Tensor("float32",audio,[1,audio.length]);
  let logits;
  try {
    ({logits} = await session.run({audio:input}));
    const decoded = decodeGreedyCtc(logits.data, logits.dims, vocab);
    return {...decoded, ms:Math.round(performance.now()-start)};
  } finally {
    logits?.dispose();
    input.dispose();
  }
}

self.onmessage = async ({data}) => {
  if (busy) return self.postMessage({error:"Worker busy"});
  busy = true;
  try { self.postMessage(await run(data)); }
  catch (error) { self.postMessage({error:String(error)}); }
  finally { busy = false; }
};
