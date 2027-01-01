// Reproducible experimental CTC denoising and decoding A/B. Stage public data
// separately. This tool never qualifies an application model.
import assert from "node:assert/strict";
import {readFile,writeFile,stat} from "node:fs/promises";
import {createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {join,resolve} from "node:path";
import {samples,verifyFixture,decodeWav} from "./asr-fleurs.mjs";
import {LANGUAGES,evaluateLanguage,score} from "./whisper-turbo-quality.mjs";
import {decodeGreedyCtc,vocabById} from "./whisper-mn-ctc.mjs";
import {decodeBeamCtc,allowedHindiTokens} from "./asr-ctc-beam.mjs";
import {suppressNoise} from "./asr-denoise.mjs";
import {addNoise,addColoredNoise,whiteNoise} from "./asr-noise.mjs";

const [workArg,scope,profile="normal",decoder="beam"] = process.argv.slice(2);
assert.ok(workArg&&["dev","paired-holdout","all","colored","hi","zh"].includes(scope));
assert.ok(["raw","mild","normal","strong"].includes(profile)&&["greedy","beam"].includes(decoder));
const root=resolve(workArg), json=async path=>JSON.parse(await readFile(path,"utf8"));
const {omni}=await json(new URL("./whisper-mn-experimental-models.json",import.meta.url));
const pin=(await json(new URL("./asr-weights.json",import.meta.url))).dynamic;
const model=join(root,"dynamic.onnx"),vfile=join(root,"models",omni.repo,"vocab.json");
for(const [path,spec] of [[model,pin],[vfile,omni.files[1]]]){
  assert.equal((await stat(path)).size,spec.bytes);
  const h=createHash("sha256");for await(const chunk of createReadStream(path))h.update(chunk);
  assert.equal(h.digest("hex"),spec.sha256);
}
const vocab=vocabById(await json(vfile)),allowed=allowedHindiTokens(vocab);
const code=["hi","zh"].includes(scope)?scope:"mn";
const policy=LANGUAGES.find(p=>p.code===code);
async function readPaired(){
  const dir=join(root,"mn-omni-24");
  const items=(await json(join(dir,"samples.json"))).samples;
  verifyFixture("paired",items);
  return Promise.all(items.map(async item=>{
    assert.match(item.file,/^row-\d+\.wav$/);
    const data=await readFile(join(dir,item.file));
    assert.equal(createHash("sha256").update(data).digest("hex"),item.audioSha256);
    return {...item,audio:decodeWav(data)};
  }));
}
const paired=await readPaired();
let clips;
if(scope==="dev")clips=paired.slice(0,8);
else if(scope==="paired-holdout")clips=paired.slice(8);
else clips=await samples(policy,join(root,"fleurs"),true);

const ort=await import("onnxruntime-node");
const session=await ort.InferenceSession.create(model,{executionProviders:["cpu"],intraOpNumThreads:3,enableCpuMemArena:false});
const result={diagnosticOnly:true,scope,code,profile,decoder,pin,node:process.version,source:"Google FLEURS CC BY 4.0",
  cases:{},controls:[],complete:false};
const target=join(root,"noise-ab-"+scope+"-"+profile+"-"+decoder+".json");
async function transcribe(audio,method){
  const input=new ort.Tensor("float32",audio,[1,audio.length]);
  const start=performance.now();
  const {logits}=await session.run({audio:input});
  try{
    const raw=decodeGreedyCtc(logits.data,logits.dims,vocab);
    const beam=decodeBeamCtc(logits.data,logits.dims,vocab);
    const chosen=method==="beam"?beam:raw;
    const constrained=code==="hi"?decodeBeamCtc(logits.data,logits.dims,vocab,{allowed}):null;
    return {raw,beam,chosen,constrained,ms:Math.round(performance.now()-start)};
  }finally{logits.dispose();input.dispose();}
}
const metrics=(rows,method)=>evaluateLanguage({...policy,minimum:clips.length},rows.map(row=>({
  ...row,output:row[method].text,unknownTokens:row[method].unknownTokens
})));
try{
  // The first eight paired clips are development. All later clips use only the
  // chosen profile; results are diagnostics, even when below release ceilings.
  const conditions=scope==="dev"?["noisy"]:scope==="colored"?["colored"]:code!=="mn"?["clean"]:["clean","noisy"];
  for(const condition of conditions){
    const rows=result.cases[condition]=[];
    for(const {audio,...item} of clips){
      const signal=condition==="noisy"?addNoise(audio,10,item.index):condition==="colored"?addColoredNoise(audio,10,item.index+10000):audio;
      const start=performance.now();
      const filtered=profile==="raw"?signal:suppressNoise(signal,profile);
      const dspMs=Math.round(performance.now()-start);
      const outputs=await transcribe(filtered,decoder);
      rows.push({...item,seconds:audio.length/16000,dspMs,...outputs});
      console.log(scope,condition,item.index,Math.round(score(item.reference,outputs.chosen.text).cer*100),outputs.ms);
      await writeFile(target,JSON.stringify(result,null,2));
    }
  }
  if(!["dev","hi","zh"].includes(scope)){
    for(const seconds of [1,4,12])for(const noise of [false,true]){
      const audio=noise?whiteNoise(seconds*16000,.01,seconds):new Float32Array(seconds*16000);
      const signal=profile==="raw"?audio:suppressNoise(audio,profile);
      result.controls.push({seconds,noise,...await transcribe(signal,decoder)});
    }
  }
  result.summary=Object.fromEntries(Object.entries(result.cases).map(([condition,rows])=>[condition,
    Object.fromEntries((code==="hi"?["raw","beam","constrained"]:["raw","beam"]).map(method=>[method,metrics(rows,method)]))]));
  result.overlapWithPaired=clips.filter(c=>paired.some(p=>p.id===c.id)).length;
  result.complete=true;
  await writeFile(target,JSON.stringify(result,null,2));
  console.log(result.summary);
}finally{await session.release();}
