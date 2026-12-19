// Isolated candidate decoder runs on the exact pinned Turbo model and fixtures.
// Diagnostic reports cannot replace the eight-language release benchmark.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { samples, verifyFixture } from "./asr-fleurs.mjs";
import { loadIndependent, verifyIndependent, checkDisjoint } from "./asr-independent.mjs";
import { LANGUAGES, evaluateLanguage, score } from "./whisper-turbo-quality.mjs";
import { turboDecodeOptions } from "../public/offline-v2/whisper-quality.mjs";

const [directory, code, profile, scope = "release"] = process.argv.slice(2);
assert.ok(directory && ["zh","hi"].includes(code) && ["release","independent"].includes(scope));
const profiles = {
  "zh-repeat": {repetition_penalty:1.1,no_repeat_ngram_size:4},
  "hi-long": {max_new_tokens:384},
};
assert.ok(profile==="shared" || (Object.hasOwn(profiles,profile) && profile.startsWith(code+"-")));
const work=resolve(directory);
const {speechTurbo:spec}=JSON.parse(await readFile(new URL("../src/providers/offline/models.json",import.meta.url)));
for(const f of spec.files){
  const path=join(work,"models",spec.repo,f.path);
  assert.equal((await stat(path)).size,f.bytes);
  const digest=createHash("sha256");
  for await(const chunk of createReadStream(path))digest.update(chunk);
  assert.equal(digest.digest("hex"),f.sha256);
}
const policy=LANGUAGES.find(p=>p.code===code);
const release=await samples(policy,join(work,"fleurs"),true);
verifyFixture(code,release);
const clips=scope==="independent"?await loadIndependent(work,code):release;
const verify=rows=>scope==="independent"?verifyIndependent(code,rows):verifyFixture(code,rows);
verify(clips);
if(scope==="independent")checkDisjoint(clips,release);
const {env,pipeline}=await import("@huggingface/transformers");
env.allowRemoteModels=false;
env.localModelPath=join(work,"models")+"/";
const options={...turboDecodeOptions(code),...(profiles[profile]??{})};
const result={diagnosticOnly:true,profile,scope,code,revision:spec.revision,dtype:spec.dtype,options,
  backend:"ORT CPU 3 threads",rows:[],incomplete:true};
const target=join(work,scope==="release"?profile+".json":scope+"-"+code+"-"+profile+".json");
const run=await pipeline("automatic-speech-recognition",spec.repo,{revision:spec.revision,device:"cpu",dtype:spec.dtype,
  local_files_only:true,session_options:{enableCpuMemArena:false,intraOpNumThreads:3}});
try{
  // Measure high-error cases first to expose failures early. Store canonical order.
  const priority=code==="zh"?[95]:[13,52,93];
  const ordered=[...clips].sort((a,b)=>(priority.includes(b.index)?1:0)-(priority.includes(a.index)?1:0));
  for(const clip of ordered){
    const {audio,...metadata}=clip;
    const start=performance.now();
    const {text}=await run(audio,options);
    const output=String(text??"").trim();
    const row={...metadata,seconds:audio.length/16000,ms:Math.round(performance.now()-start),output,...score(metadata.reference,output)};
    result.rows.push(row);
    result.rows.sort((a,b)=>clips.findIndex(r=>r.index===a.index)-clips.findIndex(r=>r.index===b.index));
    await writeFile(target,JSON.stringify(result,null,2));
    console.log(code,row.index,(100*row.cer).toFixed(2),row.ms,output.includes("�")?"unknown":"");
  }
  verify(result.rows);
  result.incomplete=false;
  result.metrics=evaluateLanguage(policy,result.rows);
  await writeFile(target,JSON.stringify(result,null,2));
  console.log(result.metrics);
  if(!result.metrics.passed)process.exitCode=1;
}finally{await run.dispose();}
