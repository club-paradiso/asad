// Measure against the original waveform, independently of the live gate and the recognizer.
export function endpoint(samples) {
  const power = [];
  let peak=0;
  for(let i=0;i<samples.length;i+=320) {
    const end=Math.min(samples.length,i+320);
    let sum=0;
    for(let j=i;j<end;j++){
      sum+=samples[j]**2;
      peak=Math.max(peak,Math.abs(samples[j]));
    }
    power.push(Math.sqrt(sum/(end-i)));
  }
  const level = [...power].sort((a,b)=>a-b)[Math.ceil(power.length*.95)-1]??0;
  const gate=Math.max(.00015,.05*level);
  const kind=peak===0?"silence":peak<=.012?"quiet":"signal";
  for(let i=power.length-1;i>=2;i--) {
    if(power[i]>=gate && power.slice(Math.max(0,i-4),i+1).filter(x=>x>=gate).length>=3)
      return {kind,end:Math.min(samples.length/16,(i+1)*20)};
  }
  return {kind:peak?"unresolved":"silence",end:null};
}

export function summarize(rows) {
  const n=rows.length;
  if(!n)throw Error("No attempts");
  const dist=values=>{
    const a=values.filter(x=>Number.isFinite(x)&&x>=0).sort((a,b)=>a-b);
    const p=q=>a[Math.ceil(a.length*q)-1]??null;
    return {n:a.length,p50:a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null,p90:p(.9),p95:p(.95),p99:p(.99)};
  };
  const hits=rows.filter(r=>r.status==="delivered" && Number.isFinite(r.readerMs) && r.readerMs>=0);
  return {n,status:Object.fromEntries([...new Set(rows.map(r=>r.status))].map(s=>[s,rows.filter(r=>r.status===s).length])),
    delivered:hits.length,rate:hits.length/n,
    within:Object.fromEntries([1000,1500,2000,3000].map(t=>[t,hits.filter(r=>r.readerMs<=t).length/n])),
    stages:Object.fromEntries(["sealMs","finalMs","translationMs","draftMs","afterClickMs","readerMs","peakReaderMs","publishMs","readerRenderMs","cpuPercent","rssMiB","workerWaitMs","decodeMs","streamMs","maxQueue"].map(k=>[k,dist((k==="readerMs"?hits:rows).map(r=>r[k]))]))};
}
