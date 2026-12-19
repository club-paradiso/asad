import {readFile, mkdir, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve,dirname,join} from "node:path";
import assert from "node:assert/strict";
import {samples} from "./asr-fleurs.mjs";
import {LANGUAGES,evaluateLanguage,score} from "./whisper-turbo-quality.mjs";

const root = resolve(process.argv[2]);
const {speech} = JSON.parse(await readFile("src/providers/offline/models.json","utf8"));
const prepare = process.argv[3] === "--prepare";
for (const f of speech.files) {
  const file = join(root,"models",speech.repo,f.path);
  if (prepare) {
    const response=await fetch("https://huggingface.co/"+speech.repo+"/resolve/"+speech.revision+"/"+f.path);
    if (!response.ok) throw Error(f.path+" HTTP "+response.status);
    const content=Buffer.from(await response.arrayBuffer());
    assert.equal(createHash("sha256").update(content).digest("hex"),f.sha256);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,content);
  }
  const bytes=await readFile(file);
  assert.equal(bytes.length,f.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),f.sha256);
}
if (!prepare) {
  const {env,pipeline}=await import("@huggingface/transformers");
  env.allowRemoteModels=false;
  env.localModelPath=join(root,"models")+"/";
  const asr=await pipeline("automatic-speech-recognition",speech.repo,{revision:speech.revision,dtype:"q8",device:"cpu",
    local_files_only:true,session_options:{enableCpuMemArena:false,intraOpNumThreads:2}});
  const policy=LANGUAGES.find(p=>p.code==="ko");
  const rows=[];
  for(const {audio,...item} of await samples(policy,join(root,"fleurs"),true)){
    const start=performance.now();
    const {text}=await asr(audio,{language:"ko",task:"transcribe",return_timestamps:false,max_new_tokens:96});
    rows.push({...item,output:text,ms:performance.now()-start,...score(item.reference,text)});
  }
  await asr.dispose();
  const result=evaluateLanguage(policy,rows);
  console.log(result);
  await writeFile(join(root,"tiny-ko.json"),JSON.stringify({speech,...result,rows},null,2));
  if(!result.passed) process.exitCode=1;
}
