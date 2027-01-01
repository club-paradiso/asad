// Diagnostic only: locally generated pinned ONNX files, real offline worker.
import {chromium} from "playwright";
import {createServer} from "node:http";
import {createReadStream} from "node:fs";
import {readFile,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {verifyIndependent} from "./asr-independent.mjs";
import {evaluateLanguage,LANGUAGES,score} from "./whisper-turbo-quality.mjs";
const root=resolve(process.argv[2]),all=process.argv.includes("--all");
const json=async path=>JSON.parse(await readFile(path,"utf8"));
const pins=await json("scripts/asr-specialized-onnx-files.json");
const {vad,model:source}=await json("scripts/asr-specialized-models.json");
const paths=new Map([
  ["/worker.mjs","scripts/asr-specialized-browser-worker.mjs"],["/asr-vad.mjs","scripts/asr-vad.mjs"],
  ["/transformers.min.js","public/offline-v2/transformers.min.js"],
  ["/ort-wasm-simd-threaded.jsep.mjs","public/offline-v2/ort-wasm-simd-threaded.jsep.mjs"],
  ["/ort-wasm-simd-threaded.jsep.wasm","public/offline-v2/ort-wasm-simd-threaded.jsep.wasm"],
  ["/ort.mjs","node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs"],
  ["/ort.wasm","node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"]]);
async function verify(path,pin){
  const hash=createHash("sha256");let bytes=0;
  for await(const b of createReadStream(path)){hash.update(b);bytes+=b.length;}
  assert.equal(bytes,pin.bytes);assert.equal(hash.digest("hex"),pin.sha256);
}
for(const pin of pins){
  const path=join(root,"models/asad/mn-specialized",pin.path);
  await verify(path,pin);paths.set("/models/asad/mn-specialized/"+pin.path,path);
}
const processor=source.files.find(f=>f.path==="processor_config.json");
const processorPath=join(root,"models",source.repo,processor.path);
await verify(processorPath,processor);paths.set("/models/asad/mn-specialized/processor_config.json",processorPath);
const vadPath=join(root,"models/silero-vad/silero_vad.onnx");
await verify(vadPath,vad);paths.set("/vad",vadPath);
const dir=join(root,"specialized-independent"),manifest=await json(join(dir,"manifest.json"));
verifyIndependent("mn",manifest.conditions.noisy);
assert.equal(manifest.controls.length,6);
assert.deepEqual(manifest.controls.map(r=>[r.seconds,r.noise]),[1,4,12].flatMap(s=>[[s,false],[s,true]]));
const speech=all?manifest.conditions.noisy:manifest.conditions.noisy.slice(0,1);
const clips=[...speech,...manifest.controls];
const pcm=[];
for(const row of clips){
  assert.match(row.file,/^(noisy-\d+|control-\d+-(true|false))\.f32$/);
  const data=await readFile(join(dir,row.file));assert.equal(createHash("sha256").update(data).digest("hex"),row.pcmSha256);pcm.push(data);
}
const server=createServer((req,res)=>{
  res.setHeader("Cross-Origin-Opener-Policy","same-origin");res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
  const pathname=new URL(req.url,"http://localhost").pathname;
  if(pathname==="/")return res.end("<!doctype html><title>ASR diagnostic</title>");
  if(/^\/pcm\/\d+$/.test(pathname)&&pcm[Number(pathname.slice(5))])return res.end(pcm[Number(pathname.slice(5))]);
  if(!paths.has(pathname)){console.error("Missing local asset",pathname);res.writeHead(404);return res.end();}
  res.setHeader("Content-Type",/\.(mjs|js)$/.test(pathname)?"text/javascript":pathname.endsWith(".wasm")?"application/wasm":"application/octet-stream");
  createReadStream(paths.get(pathname)).on("error",()=>res.destroy()).pipe(res);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",args:["--disable-background-networking"]});
  const context=await browser.newContext({serviceWorkers:"block"}),page=await context.newPage();
  const blocked=[];let offline=false;
  await context.route("**/*",route=>{
    if(!offline&&new URL(route.request().url()).origin===origin)return route.continue();
    blocked.push(route.request().url());return route.abort();
  });
  page.on("console",message=>console.error("Browser",message.text()));
  await page.goto(origin);
  const info=await page.evaluate(async(count)=>{
    const worker=new Worker("/worker.mjs",{type:"module"});
    const call=(message,transfer=[])=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{worker.terminate();reject(Error("Worker deadline"));},180000);
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      worker.onmessage=({data})=>{clearTimeout(timer);if(data.error)reject(Error(data.error));else resolve(data);};
      worker.postMessage(message,transfer);
    });
    const clips=await Promise.all(Array.from({length:count},async(_,i)=>new Float32Array(await(await fetch("/pcm/"+i)).arrayBuffer())));
    const result=await call({kind:"load"});
    window.runClip=i=>call({kind:"run",audio:clips[i]},[clips[i].buffer]);
    window.release=async()=>{await call({kind:"close"});worker.terminate();};
    return {...result,userAgent:navigator.userAgent};
  },clips.length);
  offline=true;await context.setOffline(true);
  const rows=[];
  for(const [i,clip] of clips.entries()){
    const out=await page.evaluate(i=>window.runClip(i),i);
    rows.push({...clip,...out,...(clip.reference?score(clip.reference,out.output):{})});
    console.error(clip.file,out.ms,out.vad.voice);
  }
  await page.evaluate(()=>window.release());
  const metrics=all?evaluateLanguage({...LANGUAGES.find(p=>p.code==="mn"),minimum:speech.length},rows.slice(0,speech.length)):null;
  const controlsPassed=rows.slice(speech.length).every(r=>r.vad.voice===false&&r.output==="");
  const report={diagnosticOnly:true,all,...info,blocked,metrics,controlsPassed,rows};
  await writeFile(join(root,"specialized-browser-"+(all?"all":"smoke")+".json"),JSON.stringify(report,null,2));
  console.log({metrics,controlsPassed,blocked});
  assert.equal(blocked.length,0);assert.ok(controlsPassed);assert.ok(rows.slice(0,speech.length).every(r=>r.vad.voice&&r.output));
  if(metrics&&!metrics.passed)process.exitCode=1;
}finally{await browser?.close();server.close();}
