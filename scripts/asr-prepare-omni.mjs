// Download only public, commit-pinned weights. No speech input or credentials.
import {createHash} from "node:crypto";
import {createReadStream,createWriteStream} from "node:fs";
import {mkdir,readFile,rename,rm,stat} from "node:fs/promises";
import {join} from "node:path";
import {pipeline} from "node:stream/promises";
const {omni}=JSON.parse(await readFile(new URL("./whisper-mn-experimental-models.json",import.meta.url)));
const root=join(process.argv[2],"models",omni.repo);
await mkdir(root,{recursive:true});
for(const entry of omni.files){
  const target=join(root,entry.path);
  const valid=async path=>{
    if ((await stat(path).catch(()=>null))?.size!==entry.bytes)return false;
    const hash=createHash("sha256");
    for await(const chunk of createReadStream(path))hash.update(chunk);
    return hash.digest("hex")===entry.sha256;
  };
  if(await valid(target)) continue;
  const part=target+".part";
  try{
    const response=await fetch("https://huggingface.co/"+omni.repo+"/resolve/"+omni.revision+"/"+entry.path,
      {credentials:"omit",signal:AbortSignal.timeout(900000)});
    if(!response.ok||!response.body) throw Error("Download failed "+response.status);
    await pipeline(response.body,createWriteStream(part));
    if(!await valid(part))throw Error("Model integrity failure");
    await rename(part,target);
  } finally {await rm(part,{force:true});}
}
