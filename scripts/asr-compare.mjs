import {readFile, writeFile, stat} from "node:fs/promises";
import {createReadStream} from "node:fs";
import {join, resolve} from "node:path";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {decodeGreedyCtc, vocabById} from "./whisper-mn-ctc.mjs";
import {LANGUAGES, evaluateLanguage, score} from "./whisper-turbo-quality.mjs";
import {PILOT} from "./asr-coverage.mjs";
import {decodeWav, samples, verifyFixture} from "./asr-fleurs.mjs";

import {addNoise, whiteNoise} from "./asr-noise.mjs";

const [dir, mode, scope = "paired"] = process.argv.slice(2);
const root = resolve(dir);
const json = async path => JSON.parse(await readFile(path, "utf8"));
const {omni} = await json(new URL("./whisper-mn-experimental-models.json",import.meta.url));
const pins = await json(new URL("./asr-weights.json",import.meta.url));
const folder = join(root,"models",omni.repo);
const pin = mode === "fp32" ? omni.files[0] : pins[mode];
assert.ok(pin && ["paired","all","pilot","stress"].includes(scope));
const file = mode === "fp32" ? join(folder,"model.onnx") : join(root,mode+".onnx");
async function verify(path,p) {
  assert.equal((await stat(path)).size,p.bytes);
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk);
  assert.equal(h.digest("hex"),p.sha256);
}
await verify(file,pin);
await verify(join(folder,"vocab.json"),omni.files[1]);
const vocab = vocabById(await json(join(folder,"vocab.json")));
const ort = await import("onnxruntime-node");
const start = performance.now();
const session = await ort.InferenceSession.create(file,{executionProviders:["cpu"],intraOpNumThreads:4,enableCpuMemArena:false});
const report = {mode,scope,pin,backend:"ORT node CPU, 4 threads",node:process.version,ort:ort.env.versions.node,
  dataset:"Google FLEURS, CC BY 4.0",loadMs: Math.round(performance.now()-start),languages:[]};
async function paired() {
  const folder = join(root,"mn-omni-24");
  const items = (await json(join(folder,"samples.json"))).samples;
  verifyFixture("paired",items);
  return Promise.all(items.map(async item=>{
    assert.match(item.file,/^row-\d+\.wav$/);
    const bytes = await readFile(join(folder,item.file));
    assert.equal(createHash("sha256").update(bytes).digest("hex"),item.audioSha256);
    return {...item,audio:decodeWav(bytes)};
  }));
}
async function transcribe(audio) {
  const start = performance.now();
  const input = new ort.Tensor("float32", audio, [1, audio.length]);
  const {logits} = await session.run({audio:input});
  try {
    const result = decodeGreedyCtc(logits.data,logits.dims,vocab);
    return {...result, ms:Math.round(performance.now()-start)};
  } finally {
    logits.dispose();
    input.dispose();
  }
}
if (scope === "stress") {
  report.syntheticSnrDb = 10;
  report.controls = [];
  for (const seconds of [1, 4, 12]) {
    for (const noise of [false, true]) {
      const audio = noise ? whiteNoise(16000*seconds, 0.01, seconds) : new Float32Array(16000*seconds);
      report.controls.push({noise, seconds, ...await transcribe(audio)});
    }
  }
  if (report.controls.some(row => row.text || row.unknownTokens)) process.exitCode = 1;
}
for (const policy of scope==="pilot" ? PILOT : LANGUAGES.filter(p=>scope==="all"||p.code==="mn")) {
  const rows=[];
  let failure;
  try {
    const items = ["paired","stress"].includes(scope) ? await paired()
      : await samples(policy,join(root,scope==="pilot"?"pilot":"fleurs"),true);
    for(const {audio,...item} of items) {
      const signal = scope === "stress" ? addNoise(audio,report.syntheticSnrDb,item.index) : audio;
      const {text,unknownTokens,ms} = await transcribe(signal);
      rows.push({...item,seconds:audio.length/16000,ms,output:text,unknownTokens,...score(item.reference,text)});
    }
  } catch(error) { failure=String(error); }
  const metrics=evaluateLanguage(policy,rows,failure);
  if (scope==="pilot") {
    metrics.passed=false;
    metrics.reasons.push("Pilot only, no release qualification");
  }
  const elapsed=rows.reduce((s,r)=>s+r.ms,0);
  const total=rows.reduce((s,r)=>s+r.seconds,0);
  const l={code:policy.code,config:policy.config,split:policy.split??"validation",...metrics,meanMs:elapsed/rows.length,rtf:elapsed/(1000*total),peakMiB:process.resourceUsage().maxRSS/1024};
  console.log(mode,l);
  report.languages.push({...l,rows});
  await writeFile(join(root,mode+"-"+scope+".json"), JSON.stringify(report,null,2));
  if(!metrics.passed) process.exitCode=1;
}
await session.release();
