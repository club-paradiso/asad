// Local lab only. Stage verified assets from loopback, disconnect before inference.
import {chromium} from "playwright";
import {createServer} from "node:http";
import {createReadStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {decodeWav,verifyFixture} from "./asr-fleurs.mjs";

import {score,evaluateLanguage,LANGUAGES} from "./whisper-turbo-quality.mjs";
const [root,mode="mixed",backend="wasm"]=process.argv.slice(2);
const threads=Number(process.env.ORT_THREADS??1);
assert.ok([1,2,4].includes(threads));
const json=async path=>JSON.parse(await readFile(path,"utf8"));
const pin=(await json("scripts/asr-weights.json"))[mode];
assert.ok(pin?.bytes && ["wasm","webgpu"].includes(backend));
const {omni}=await json("scripts/whisper-mn-experimental-models.json");
const vocabBytes=await readFile(join(root,"models",omni.repo,"vocab.json"));
assert.equal(createHash("sha256").update(vocabBytes).digest("hex"),omni.files[1].sha256);

const items=(await json(join(root,"mn-omni-24","samples.json"))).samples;
verifyFixture("paired",items);
const clips=process.argv.includes("--all") ? items : items.slice(0,1);
const audio=[];
for(const sample of clips) {
  assert.match(sample.file,/^row-\d+\.wav$/);
  const wav=await readFile(join(root,"mn-omni-24",sample.file));
  assert.equal(createHash("sha256").update(wav).digest("hex"),sample.audioSha256);
  audio.push(decodeWav(wav));
}
const dist="node_modules/onnxruntime-web/dist/";
const paths=new Map([
  ["/worker.mjs","scripts/asr-browser-worker.mjs"],
  ["/whisper-mn-ctc.mjs","scripts/whisper-mn-ctc.mjs"],
  ["/vocab",join(root,"models",omni.repo,"vocab.json")],
  ["/model",join(root,mode+".onnx")],["/ort.mjs",dist+"ort."+backend+".bundle.min.mjs"],
  ["/ort.wasm",dist+"ort-wasm-simd-threaded"+(backend==="wasm"?"":".jsep")+".wasm"]]);
const server=createServer((req,res)=>{
  if(threads>1){
    res.setHeader("Cross-Origin-Opener-Policy","same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy","require-corp");
  }
  if(req.url==="/")return res.end("<!doctype html><title>ASR offline lab</title>");
  if(/^\/pcm\/\d+$/.test(req.url) && audio[Number(req.url.slice(5))])return res.end(Buffer.from(audio[Number(req.url.slice(5))].buffer));
  if(!paths.has(req.url)){res.writeHead(404);return res.end();}
  res.setHeader("Content-Type",req.url.endsWith(".mjs")?"text/javascript":"application/octet-stream");
  createReadStream(paths.get(req.url)).on("error",()=>res.destroy()).pipe(res);
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",args:["--disable-background-networking"]});
  const context=await browser.newContext({serviceWorkers:"block"});
  const page=await context.newPage();
  const blocked=[];
  let offline=false;
  await context.route("**/*", route=>{
    if(!offline && new URL(route.request().url()).origin===origin)return route.continue();
    blocked.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  await page.goto(origin);
  const info=await page.evaluate(async({backend,pin,vocabulary,threads,count})=>{
    const worker=new Worker("/worker.mjs",{type:"module"});
    const request=(message,transfer=[])=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{worker.terminate();reject(Error("Worker deadline"));},120000);
      worker.onerror=event=>{clearTimeout(timer);reject(Error(event.message));};
      worker.onmessage=({data})=>{
        clearTimeout(timer);
        if(data.error) reject(Error(data.error));
        else resolve(data);
      };
      worker.postMessage(message,transfer);
    });
    const clips=await Promise.all(Array.from({length:count},async(_,i)=>
      new Float32Array(await (await fetch("/pcm/"+i)).arrayBuffer())));
    const result=await request({kind:"load",backend,pin,vocabulary,threads});
    window.runClip=i=>request({kind:"run",audio:clips[i]},[clips[i].buffer]);
    window.release=async()=>{await request({kind:"close"});worker.terminate();};
    return {...result,userAgent:navigator.userAgent,worker:true};
  },{pin,vocabulary:omni.files[1],backend,threads,count:clips.length});
  offline=true;
  await context.setOffline(true);
  const rows=[];
  for(const [i,sample] of clips.entries()){
    const {ms,text,unknownTokens}=await page.evaluate(i=>window.runClip(i),i);
    rows.push({...sample,ms,output:text,unknownTokens,...score(sample.reference,text)});
    console.error("Processed",i+1,ms);
  }
  await page.evaluate(()=>window.release());
  const metrics=clips.length===24 ? evaluateLanguage(LANGUAGES.find(p=>p.code==="mn"),rows) : null;
  console.log(JSON.stringify({mode,backend,threads,...info,blocked,metrics,rows}));
  assert.equal(blocked.length,0);
  assert.ok(rows.every(row=>row.output&&!row.unknownTokens));
  if(metrics && !metrics.passed)process.exitCode=1;
} finally {await browser?.close();server.close();}
