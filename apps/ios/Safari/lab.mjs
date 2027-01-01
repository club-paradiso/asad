import {engine, collect, wordsText} from "./engine.mjs";
const el = id => document.getElementById(id);
const now = () => performance.now();
async function get(name) {
  const r = await fetch("./"+name,{cache:"no-store"});
  if (!r.ok) throw Error("자료 없음");
  return r;
}
const normal = s => [...s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,"")];
function distance(a,b) {
  let d = Array.from({length:b.length+1},(_,i)=>i);
  a.forEach((c,i)=>{
    const e = [i+1];
    b.forEach((k,j)=>e.push(Math.min(d[j]+(c===k?0:1),d[j+1]+1,e[j]+1)));
    d = e;
  });
  return d[b.length];
}
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const bytes = async name => new Uint8Array(await (await get(name)).arrayBuffer());
async function pack() {
  const fast = await bytes("tinyasr-relaxed.wasm");
  return engine(WebAssembly.validate(fast)?fast:await bytes("tinyasr.wasm"),await bytes("ko"),await bytes("vad"),"ko");
}
let interrupted = false;
document.addEventListener("visibilitychange",()=>{ if (document.hidden) interrupted=true; });
el("go").onclick = async ()=>{
  const mode = el("path").value, count = Number(el("size").value), state = el("state");
  const report = {mode,platform:"browser",language:"ko-KR",paced:true,load:0,planned:count*(mode==="base"?1:2),trials:[],status:"incomplete"};
  el("go").disabled=true;
  interrupted=false;
  try {
    state.textContent="모델 준비 중";
    const {manifest,rows} = await (await get("manifest")).json();
    report.manifest=manifest;
    const model = mode==="wasm" ? await pack() : null;
    for (const [i,row] of rows.slice(0,count).entries()) {
      const pcm = new Float32Array((await bytes(String(i))).buffer);
      if (pcm.length!==row.n) throw Error("잘못된 길이");
      for (const low of model ? [!!(i%2),!(i%2)] : [false]) {
        if (interrupted) throw Error("백그라운드 전환");
        const ref=normal(row.reference), t={sha:row.sha,low,chars:ref.length,seconds:row.n/16000,ok:false};
        report.trials.push(t);
        try {
          const s={words:[],partial:""};
          const start=now();
          model?.prepare(low);
          const ready=now();
          t.prepareMS=ready-start;
          let cost=0;
          if (model) for (let p=0;p<pcm.length;p+=800) {
            const end=Math.min(p+800,row.n),gap=ready+end/16-now();
            if (gap>0) await sleep(gap);
            const a=now();
            collect(s,model.push(pcm.subarray(p,end)));
            cost+=now()-a;
          }
          else await sleep(row.n/16);
          const f=now();
          let text;
          if (model) { collect(s,model.finish()); text=wordsText(s.words); }
          else text=await (await get("base/"+i)).text();
          const done=now();
          if (interrupted) throw Error("중단");
          t.pushMS=cost; t.finishMS=done-f; t.tailMS=Math.max(0,done-ready-row.n/16);
          t.rtf=(cost+t.finishMS)/(row.n/16);
          t.errors=distance(ref,normal(text)); t.ok=normal(text).length>0;
        } catch { model?.reset(); }
        state.textContent=report.trials.length+" / "+report.planned+" · 성공 "+report.trials.filter(x=>x.ok).length;
        if(report.trials.length>=2 && report.trials.slice(-2).every(x=>!x.ok)) throw Error("엔진 또는 연결 확인");
      }
    }
    if(!interrupted) report.status="finished";
  } catch(e){ state.textContent+=" · 중단 "+e.message; }
  finally {
    const a=el("save");
    if(a.href) URL.revokeObjectURL(a.href);
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:"application/json"}));
    a.hidden=false;el("go").disabled=false;
  }
};
