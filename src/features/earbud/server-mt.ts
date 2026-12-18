import "server-only";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline as streamTo } from "node:stream/promises";
import { sourceVocab } from "../../../public/offline-v2/source-vocab.mjs";
import enKo from "./en-ko.json";
import models from "@/providers/offline/models.json";

type Spec = typeof enKo;
type Translate = (text: string, signal: AbortSignal) => Promise<string>;
const running = new Map<Spec, Promise<Translate>>();
const retryAt = new Map<Spec, number>();
let inFlight = 0;

// The host, immutable revisions and file names are all from the two bundled
// manifests. No user input, credentials, cookies or session data go upstream.
async function download(dir: string, spec: Spec, file: Spec["files"][number], signal: AbortSignal) {
  const url = "https://huggingface.co/" + spec.repo + "/resolve/" + spec.revision + "/" + file.path;
  const path = join(dir, file.path);
  await mkdir(dirname(path), { recursive: true });
  const response = await fetch(url, { cache: "no-store", credentials: "omit", signal });
  if (!response.ok || !response.body) {
    // Log only the status of the static file request, never headers or URLs.
    console.error("Earbud model registry HTTP status", response.status);
    throw new Error("Model asset unavailable");
  }
  const hash = createHash("sha256");
  let size = 0;
  const reader = response.body.getReader();
  async function* verifiedStream() {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > file.bytes) throw new Error("Unexpected model size");
        hash.update(value);
        yield value;
      }
      if (size !== file.bytes || hash.digest("hex") !== file.sha256) throw new Error("Invalid model asset");
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  await streamTo(verifiedStream(), createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
}

async function load(spec: Spec): Promise<Translate> {
  const dir = await mkdtemp(join(tmpdir(), "asad-mt-"));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 32000);
  let stage = "assets";
  const files = spec.files.map(file => download(dir, spec, file, controller.signal));
  try {
    const [{ env, pipeline, MarianTokenizer, Tensor, StoppingCriteria, StoppingCriteriaList }] =
      await Promise.all([import("@huggingface/transformers").catch((error) => {
        stage = "runtime";
        throw error;
      }), Promise.all(files)]);
    stage = "graph";
    env.allowRemoteModels = false;
    env.useFSCache = false;
    const run = await pipeline("translation", dir, {
      dtype: "q8", device: "cpu", local_files_only: true,
      session_options: { intraOpNumThreads: 1, interOpNumThreads: 1, enableCpuMemArena: false },
    });
    let encoder = run.tokenizer;
    if (spec === enKo) {
      const json = JSON.parse(await readFile(join(dir, "tokenizer.json"), "utf8"));
      const buffer = await readFile(join(dir, "source.spm"));
      json.model.vocab = sourceVocab(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
      encoder = new MarianTokenizer(json, JSON.parse(await readFile(join(dir, "tokenizer_config.json"), "utf8")));
    }
    return async (text, signal) => {
      signal.throwIfAborted();
      const inputs = encoder([text.normalize("NFKC")], { truncation: false });
      if (inputs.input_ids.dims[1] > 256) return "";
      const stop = new StoppingCriteriaList();
      stop.push(new class extends StoppingCriteria {
        _call() { return [signal.aborted]; }
      }());
      const ids = await run.model.generate({ ...inputs, max_new_tokens: 96, num_beams: 1, stopping_criteria: stop });
      signal.throwIfAborted();
      if (!(ids instanceof Tensor) || ids.dims[1] >= 97) return "";
      const [decoded] = run.tokenizer.batch_decode(ids, { skip_special_tokens: true });
      return decoded.replace(/^<pad>/, "").replace(/<\/s>$/, "").trim();
    };
  } catch (error) {
    // Stage labels make setup failures diagnosable without logging input.
    console.error("Earbud server model setup failed", stage);
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
    await Promise.allSettled(files);
    // ORT has loaded the graphs into memory. Do not keep a second disk copy.
    await rm(dir, { recursive: true, force: true });
  }
}

// Only the graph is shared. Never cache, log or replay a conversation.
// Concurrent cold starts share a single integrity-checked download per pair.
export function prepareServerTranslation(source: string, target: string) {
  const spec = source === "en-US" && target === "ko-KR" ? enKo :
    source === "ko-KR" && target === "en-US" ? models.translation : null;
  if (!spec) throw new Error("Unsupported pair");
  if ((retryAt.get(spec) ?? 0) > Date.now()) throw new Error("Model cooling down");
  const existing = running.get(spec);
  if (existing) return existing;
  const model = load(spec).catch((error) => {
    running.delete(spec);
    retryAt.set(spec, Date.now() + 15000);
    throw error;
  });
  running.set(spec, model);
  return model;
}

export async function serverTranslation(source: string, target: string, text: string, signal: AbortSignal) {
  if (inFlight >= 6) throw new Error("Server busy");
  signal.throwIfAborted();
  inFlight++;
  try {
    const run = await prepareServerTranslation(source, target);
    return await run(text, signal);
  } finally {
    inFlight--;
  }
}
