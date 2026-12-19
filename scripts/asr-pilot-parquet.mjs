// Alternative public validation export for rows API scan-size errors.
import {mkdir,open} from "node:fs/promises";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
const root=process.argv[2];
const {parquet_files:files}=await (await fetch("https://datasets-server.huggingface.co/parquet?dataset=google%2Ffleurs")).json();
for(const config of ["th_th","es_419","bn_in","my_mm","fil_ph"]){
  const dir=join(root,config);
  await mkdir(dir,{recursive:true});
  const spec=files.find(f=>f.config===config && f.split==="validation");
  const url=new URL(spec.url);
  if(url.origin!=="https://huggingface.co"||!url.pathname.startsWith("/datasets/google/fleurs/")) throw Error("Invalid asset URL");
  const target=join(dir,"data.parquet");
  const file=await open(target,"w");
  try{
    const size=8*1024*1024;
    let next=0;
    async function download(){
      while(next<spec.size){
        const start=next;
        next+=size;
        const end=Math.min(spec.size,start+size)-1;
        const response=await fetch(url,{headers:{Range:"bytes="+start+"-"+end},signal:AbortSignal.timeout(90000)});
        if(response.status!==206||response.headers.get("content-range")!=="bytes "+start+"-"+end+"/"+spec.size)throw Error("Invalid range response "+response.status);
        const bytes=Buffer.from(await response.arrayBuffer());
        if(bytes.length!==end+1-start)throw Error("Truncated range");
        if((await file.write(bytes,0,bytes.length,start)).bytesWritten!==bytes.length)throw Error("Short file write");
      }
    }
    const jobs=await Promise.allSettled(Array.from({length:6},download));
    for(const result of jobs)if(result.status==="rejected")throw result.reason;
    execFileSync("python3",["scripts/asr-pilot-parquet.py",dir],{stdio:"inherit"});
    console.log("Ready",config);
  }catch(e){console.error(config,e.message);process.exitCode=1;}finally{await file.close();}
}
