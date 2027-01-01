// Diagnostic native-CPU evaluation: source model + audio-only VAD.
// All audio/model bytes are verified. No voice data is uploaded and no app
// qualification is possible from this report (browser conversion is separate).
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createReadStream,createWriteStream} from "node:fs";
import {mkdir,readFile,writeFile,rename,rm,stat} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {pipeline} from "node:stream/promises";
import {spawnSync} from "node:child_process";
import {samples,verifyFixture,decodeWav} from "./asr-fleurs.mjs";
import {checkDisjoint,loadIndependent} from "./asr-independent.mjs";
import {LANGUAGES,evaluateLanguage} from "./whisper-turbo-quality.mjs";
import {addNoise,addColoredNoise,whiteNoise} from "./asr-noise.mjs";
import {inspectSpeech} from "./asr-vad.mjs";

const [work,scope="holdout",conditionArg="clean,noisy,colored"]=process.argv.slice(2);
assert.ok(work&&["prepare","holdout","release","independent","dev"].includes(scope));
const root=resolve(work),json=async p=>JSON.parse(await readFile(p,"utf8"));
const pins=await json(new URL("./asr-specialized-models.json",import.meta.url));
const modelDir=join(root,"models",pins.model.repo);
const vadPath=join(root,"models/silero-vad/silero_vad.onnx");
async function valid(path,pin){
  if((await stat(path).catch(()=>null))?.size!==pin.bytes)return false;
  const digest=createHash("sha256");
  for await(const chunk of createReadStream(path))digest.update(chunk);
  return digest.digest("hex")===pin.sha256;
}
async function stage(path,pin,url){
  if(await valid(path,pin))return;
  if(scope!=="prepare")throw Error("Missing or unverified candidate asset: "+path);
  const part=path+".part";
  try{
    const response=await fetch(url,{credentials:"omit",signal:AbortSignal.timeout(900000)});
    if(!response.ok||!response.body)throw Error("Candidate download HTTP "+response.status);
    await pipeline(response.body,createWriteStream(part));
    assert.ok(await valid(part,pin),"Candidate hash mismatch");
    await rename(part,path);
  }finally{await rm(part,{force:true});}
}
await mkdir(modelDir,{recursive:true});await mkdir(join(root,"models/silero-vad"),{recursive:true});
for(const f of pins.model.files)await stage(join(modelDir,f.path),f,"https://huggingface.co/"+pins.model.repo+"/resolve/"+pins.model.revision+"/"+f.path);
await stage(vadPath,pins.vad,"https://raw.githubusercontent.com/"+pins.vad.repo+"/"+pins.vad.revision+"/"+pins.vad.path);
if(scope==="prepare")process.exit(0);
const conditions=conditionArg.split(",");
assert.ok(conditions.length>0&&new Set(conditions).size===conditions.length&&conditions.every(c=>["clean","noisy","colored"].includes(c)));
const policy=LANGUAGES.find(p=>p.code==="mn");
const release=await samples(policy,join(root,"fleurs"),true);
const pairedDir=join(root,"mn-omni-24"),manifest=await json(join(pairedDir,"samples.json"));
verifyFixture("paired",manifest.samples);
const paired=await Promise.all(manifest.samples.map(async item=>{
  assert.match(item.file,/^row-\d+\.wav$/);
  const b=await readFile(join(pairedDir,item.file));
  assert.equal(createHash("sha256").update(b).digest("hex"),item.audioSha256);
  return {...item,audio:decodeWav(b)};
}));
let clips=scope==="dev"?paired.slice(0,8):scope==="holdout"?paired.slice(8):release;
if(scope==="independent"){
  clips=await loadIndependent(root,"mn");
  checkDisjoint(clips,[...release,...paired]);
}
const ort=await import("onnxruntime-node");
const session=await ort.InferenceSession.create(vadPath,{executionProviders:["cpu"],intraOpNumThreads:1,interOpNumThreads:1});
const dir=join(root,"specialized-"+scope),input={conditions:{},controls:[]};
await mkdir(dir,{recursive:true});
async function prepare(audio,meta,condition,name){
  const vad=await inspectSpeech(audio,session,ort.Tensor);
  const bytes=Buffer.alloc(audio.length*4);
  for(let i=0;i<audio.length;i++)bytes.writeFloatLE(audio[i],4*i);
  const file=name+".f32";await writeFile(join(dir,file),bytes);
  return {...meta,file,condition,seconds:audio.length/16000,pcmSha256:createHash("sha256").update(bytes).digest("hex"),vad};
}
try{
  for(const condition of conditions){
    input.conditions[condition]=[];
    for(const {audio,...meta} of clips){
      const signal=condition==="noisy"?addNoise(audio,10,meta.index):condition==="colored"?addColoredNoise(audio,10,meta.index+10000):audio;
      input.conditions[condition].push(await prepare(signal,meta,condition,condition+"-"+meta.index));
    }
  }
  for(const seconds of [1,4,12])for(const noise of [false,true]){
    const audio=noise?whiteNoise(16000*seconds,.01,seconds):new Float32Array(16000*seconds);
    input.controls.push(await prepare(audio,{noise,seconds},"control","control-"+seconds+"-"+noise));
  }
}finally{await session.release();}
const inputPath=join(dir,"manifest.json"),outputPath=join(dir,"inference.json");
await writeFile(inputPath,JSON.stringify(input));
const run=spawnSync("python",[fileURLToPath(new URL("./asr-specialized.py",import.meta.url)),modelDir,inputPath,outputPath],
  {stdio:"inherit",env:{...process.env,HF_HUB_OFFLINE:"1",TRANSFORMERS_OFFLINE:"1"}});
if(run.status!==0)throw Error("Candidate inference failed: "+(run.error??run.signal??run.status));
const actual=await json(outputPath);
assert.deepEqual(Object.keys(actual.conditions),conditions);
const metrics=Object.fromEntries(conditions.map(condition=>{
  const rows=actual.conditions[condition];assert.equal(rows.length,input.conditions[condition].length);
  rows.forEach((row,i)=>{
    const expected=input.conditions[condition][i];
    assert.equal(row.pcmSha256,expected.pcmSha256);
    assert.equal(row.reference,expected.reference);assert.equal(row.index,expected.index);
    assert.deepEqual(row.vad,expected.vad);
  });
  return [condition,evaluateLanguage({...policy,minimum:clips.length},rows)];
}));
assert.equal(actual.controls.length,input.controls.length);
const controlsPassed=actual.controls.every((row,i)=>row.pcmSha256===input.controls[i].pcmSha256&&
  row.vad.voice===false&&row.output==="");
const result={diagnosticOnly:true,complete:true,scope,pins,metrics,controlsPassed,...actual};
await writeFile(join(root,"specialized-"+scope+".json"),JSON.stringify(result,null,2));
console.log({metrics,controlsPassed});
if(!controlsPassed||Object.values(metrics).some(m=>!m.passed))process.exitCode=1;
