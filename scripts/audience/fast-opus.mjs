// Optional, single-flight CPU sidecar. No downloads, user data on disk or content logs.
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { env, pipeline, StoppingCriteria, StoppingCriteriaList } from "@huggingface/transformers";

const token = process.env.ASAD_FIELD_TOKEN;
if (!token || token.length < 32 || !process.argv[2])
  throw Error("Set ASAD_FIELD_TOKEN and pass the pack root");
const expected = Buffer.from("Bearer " + token);
const { translation: spec } = JSON.parse(
  await readFile(new URL("../../src/providers/offline/models.json", import.meta.url)),
);
env.allowRemoteModels = false;
env.useFSCache = false;
const dir = await mkdtemp(join(tmpdir(), "asad-opus-"));
let run;
try {
  // Load only verified bytes. Ignore extra configs and unverified files in the source folder.
  for (const { path, bytes, sha256 } of spec.files) {
    const data = await readFile(join(process.argv[2], spec.repo, spec.revision, path));
    if (data.length !== bytes || createHash("sha256").update(data).digest("hex") !== sha256)
      throw Error("Model integrity failure");
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), data, { flag: "wx", mode: 0o600 });
  }
  run = await pipeline("translation", dir, {
    device: "cpu",
    dtype: "q8",
    local_files_only: true,
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}

async function translate(text, signal) {
  signal.throwIfAborted();
  const inputs = run.tokenizer([text], { truncation: false });
  if (inputs.input_ids.dims[1] > 256) throw Error("Long input");
  const stop = new StoppingCriteriaList();
  stop.push(
    new (class extends StoppingCriteria {
      _call() {
        return [signal.aborted];
      }
    })(),
  );
  const ids = await run.model.generate({
    ...inputs,
    num_beams: 1,
    max_new_tokens: 160,
    stopping_criteria: stop,
  });
  signal.throwIfAborted();
  if (ids.dims[1] >= 161) throw Error("Incomplete");
  const [result] = run.tokenizer.batch_decode(ids, { skip_special_tokens: true });
  if (!result.trim() || result.length > 1200 || /[<>]/.test(result)) throw Error("Invalid");
  return result.trim();
}
if (!/subway/i.test(await translate("지하철역이 어디인가요?", AbortSignal.timeout(15000))))
  throw Error("Warm-up failed");
let busy = false;
const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const reject = (status) => res.writeHead(status, { Connection: "close" }).end();
  const auth = Buffer.from(req.headers.authorization ?? "");
  if (
    req.method !== "POST" ||
    req.url !== "/translate" ||
    req.headers["content-type"] !== "application/json" ||
    auth.length !== expected.length ||
    !timingSafeEqual(auth, expected)
  )
    return reject(403);
  const size = Number(req.headers["content-length"]);
  if (!Number.isInteger(size) || size < 1 || size > 8192 || req.headers["transfer-encoding"])
    return reject(400);
  if (busy) return reject(503);
  busy = true;
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (body.length !== size) return reject(400);
    const { source, target, text } = JSON.parse(body);
    if (source !== "ko" || target !== "en" || typeof text !== "string" || !text.trim() || text.length > 500)
      return reject(400);
    const result = await translate(text, AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]));
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ result }));
  } catch {
    if (!res.destroyed) reject(503);
  } finally {
    busy = false;
  }
});
server.setTimeout(5000);
server.listen(18733, "127.0.0.1", () => console.log("OPUS ready on loopback"));
