// Fixed validation cohorts disjoint by FLEURS sentence ID, normalized text and
// audio hash from the earlier release and Mongolian paired fixtures.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,writeFile,readFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {decodeWav,fixtureDigest} from "./asr-fleurs.mjs";
import {normalise} from "./whisper-turbo-quality.mjs";

export const independentPins=JSON.parse(await readFile(new URL("./asr-independent-fixtures.json",import.meta.url)));
export function checkDisjoint(rows,prior){
  for(const field of ["id","audioSha256"]){
    const previous=new Set(prior.map(row=>row[field]));
    if(rows.some(row=>previous.has(row[field])))throw Error("Independent fixture overlaps "+field);
  }
  const references=new Set(prior.map(row=>normalise(row.reference)));
  if(rows.some(row=>references.has(normalise(row.reference))))throw Error("Independent fixture overlaps reference");
}
export function verifyIndependent(code,rows){
  const pin=independentPins[code];
  assert.ok(pin&&Array.isArray(rows));
  assert.deepEqual(rows.map(r=>r.index),pin.indices);
  assert.equal(fixtureDigest(rows),pin.fixtureDigest);
}
async function get(url){
  const response=await fetch(url,{signal:AbortSignal.timeout(60000),credentials:"omit"});
  if(!response.ok)throw Error("Fixture fetch failed: HTTP "+response.status);
  return response;
}
export async function prepareIndependent(root,code){
  const pin=independentPins[code];assert.ok(pin);
  const dir=join(root,"independent",code);await mkdir(dir,{recursive:true});
  const rows=[];
  for(const offset of [25,65,115]){
    const indices=pin.indices.filter(index=>index>=offset&&index<offset+18);
    const length=pin.indices.length/3+10;
    const url="https://datasets-server.huggingface.co/rows?"+new URLSearchParams({dataset:pin.dataset,config:pin.config,split:pin.split,offset:String(offset),length:String(length)});
    const {rows:items}=await (await get(url)).json();
    for(const index of indices){
      const item=items.find(r=>r.row_idx===index);
      if(!item)throw Error("Missing independent fixture index "+index);
      const r=item.row;
      const src=new URL(Array.isArray(r.audio)?r.audio[0].src:r.audio.src);
      if(src.protocol!=="https:"||!src.hostname.endsWith(".huggingface.co"))throw Error("Unexpected asset host");
      const bytes=Buffer.from(await (await get(src)).arrayBuffer()),audio=decodeWav(bytes);
      if(audio.length<1600||audio.length>480000||!audio.every(Number.isFinite))throw Error("Invalid fixture audio");
      const file=index+".wav";await writeFile(join(dir,file),bytes);
      rows.push({index,id:r.id,reference:r.transcription,audioSha256:createHash("sha256").update(bytes).digest("hex"),file});
    }
  }
  verifyIndependent(code,rows);
  await writeFile(join(dir,"samples.json"),JSON.stringify({...pin,rows},null,2));
}
export async function loadIndependent(root,code){
  const dir=join(root,"independent",code);
  const {rows}=JSON.parse(await readFile(join(dir,"samples.json"),"utf8"));
  verifyIndependent(code,rows);
  return Promise.all(rows.map(async row=>{
    assert.equal(row.file,row.index+".wav");
    const data=await readFile(join(dir,row.file));
    assert.equal(createHash("sha256").update(data).digest("hex"),row.audioSha256);
    return {...row,audio:decodeWav(data)};
  }));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [root,...codes]=process.argv.slice(2);
  assert.ok(root&&codes.length);
  for(const code of codes)await prepareIndependent(root,code);
}
