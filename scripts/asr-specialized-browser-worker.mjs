// Diagnostic worker: actual WebAssembly inference, no reference text or remote API.
import {env,pipeline} from "./transformers.min.js";
import * as ort from "./ort.mjs";
import {inspectSpeech} from "./asr-vad.mjs";
let model, vad, busy=false;
async function run({kind,audio}){
  if(kind==="load"){
    env.allowRemoteModels=false;env.allowLocalModels=true;env.fetch=self.fetch.bind(self);
    env.localModelPath="/models/";
    env.useBrowserCache=false;env.useWasmCache=false;
    env.backends.onnx.wasm.numThreads=4;
    env.backends.onnx.wasm.wasmPaths={mjs:location.origin+"/ort-wasm-simd-threaded.jsep.mjs",wasm:location.origin+"/ort-wasm-simd-threaded.jsep.wasm"};
    ort.env.wasm.numThreads=1;
    ort.env.wasm.wasmBinary=await (await fetch("/ort.wasm")).arrayBuffer();
    const start=performance.now();
    vad=await ort.InferenceSession.create(new Uint8Array(await (await fetch("/vad")).arrayBuffer()),{executionProviders:["wasm"]});
    model=await pipeline("automatic-speech-recognition","asad/mn-specialized",{device:"wasm",dtype:"q8",local_files_only:true});
    return {loadMs:Math.round(performance.now()-start)};
  }
  if(!model||!vad)throw Error("Models not loaded");
  if(kind==="close"){await model.dispose();await vad.release();model=vad=undefined;return {};}
  if(kind!=="run")throw Error("Unexpected request");
  const start=performance.now(), voice=await inspectSpeech(audio,vad,ort.Tensor);
  const output=voice.voice?String((await model(audio,{language:"mn",task:"transcribe",return_timestamps:false,do_sample:false,num_beams:1,max_new_tokens:384})).text??"").trim():"";
  return {output,vad:voice,ms:Math.round(performance.now()-start)};
}
self.onmessage=async({data})=>{
  if(busy)return self.postMessage({error:"Worker busy"});
  busy=true;
  try{self.postMessage(await run(data));}catch(error){self.postMessage({error:String(error.stack??error)});}finally{busy=false;}
};
