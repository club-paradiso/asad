import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const runtime = new URL("public/offline-v2/", root);
const transformers = JSON.parse(await readFile(new URL("node_modules/@huggingface/transformers/package.json", root)));
const ort = JSON.parse(await readFile(new URL("node_modules/onnxruntime-web/package.json", root)));
assert.equal(transformers.version, "4.3.2");
assert.equal(ort.version, transformers.dependencies["onnxruntime-web"]);
const files = ["inference.js", "source-vocab.mjs", "whisper-quality.mjs", "transformers.min.js", "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm", "ko-check.wav"];
for (const name of files) assert.ok((await stat(new URL(name, runtime))).size > 100, name);
const shell = await readFile(new URL("public/sw.js", root), "utf8");
const browser = await readFile(new URL("src/providers/offline/runtime.ts", root), "utf8");
const worker = await readFile(new URL("inference.js", runtime), "utf8");
for (const file of files) {
  assert.ok(shell.includes(`/offline-v2/${file}`), `service worker missing ${file}`);
  assert.ok(browser.includes(`"${file}"`), `client missing ${file}`);
}
assert.match(worker, /env\.allowRemoteModels = false/);
assert.match(worker, /env\.useCustomCache = true/);
assert.match(worker, /env\.useWasmCache = false/);
assert.match(worker, /wasmPaths = \{ mjs: wasmFactory, wasm \}/);
console.log("PASS Transformers.js v4 and version-matched ONNX v4 offline assets");

// The serverless runtime only receives files named in the route trace.
// Reproduce that environment without access to the checkout's node_modules,
// which would mask a missing dynamically required native package.
if (process.platform === "linux") {
  const { execFileSync } = await import("node:child_process");
  const { copyFile, mkdir, mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { dirname, join, relative, resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const project = fileURLToPath(root);
  const route = join(project, ".next/server/app/api/earbud/translate");
  const trace = JSON.parse(await readFile(join(route, "route.js.nft.json"), "utf8"));
  const isolated = await mkdtemp(join(tmpdir(), "asad-trace-"));
  try {
    for (const file of trace.files) {
      const source = resolve(route, file);
      const path = relative(project, source);
      if (!path.startsWith("node_modules/")) continue;
      const destination = join(isolated, path);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(source, destination);
    }
    execFileSync(process.execPath, ["-e", `
      const ort = require("onnxruntime-node");
      if (!ort.listSupportedBackends().some(b => b.name === "cpu")) throw Error("No CPU backend");
      require("@huggingface/transformers");
      import("@huggingface/transformers").catch(error => { console.error(error); process.exitCode = 1; });
    `], { cwd: isolated, env: { ...process.env, NODE_PATH: "" }, stdio: "inherit" });
    console.log("PASS isolated earbud server trace and ONNX CPU backend");
  } finally {
    await rm(isolated, { recursive: true, force: true });
  }
}
