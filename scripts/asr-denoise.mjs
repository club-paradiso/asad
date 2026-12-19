// Experimental 16 kHz PCM spectral noise suppression. No microphone, model
// probabilities, reference text, network, or external DSP library.
const SIZE=512, HOP=256, BINS=SIZE/2+1;
const WINDOW=Float64Array.from({length:SIZE},(_,i)=>Math.sqrt(.5-.5*Math.cos(2*Math.PI*(i+.5)/SIZE)));
const REVERSE=Uint16Array.from({length:SIZE},(_,i)=>{
  let rev=0;
  for(let b=0;b<9;b++){rev=(rev<<1)|(i&1);i>>=1;}
  return rev;
});
const COS=Float64Array.from({length:SIZE/2},(_,i)=>Math.cos(2*Math.PI*i/SIZE));
const SIN=Float64Array.from({length:SIZE/2},(_,i)=>Math.sin(2*Math.PI*i/SIZE));

function fft(re,im,inverse=false){
  for(let i=0;i<SIZE;i++){
    const j=REVERSE[i];
    if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}
  }
  for(let step=2;step<=SIZE;step*=2){
    const half=step/2;
    for(let start=0;start<SIZE;start+=step){
      for(let k=0;k<half;k++){
        const a=start+k,b=a+half,tw=k*SIZE/step;
        const c=COS[tw],s=(inverse?1:-1)*SIN[tw];
        const r=c*re[b]-s*im[b],m=s*re[b]+c*im[b];
        re[b]=re[a]-r;im[b]=im[a]-m;re[a]+=r;im[a]+=m;
      }
    }
  }
  if(inverse)for(let k=0;k<SIZE;k++){re[k]/=SIZE;im[k]/=SIZE;}
}

export const DENOISE_PROFILES=Object.freeze({
  mild:Object.freeze({strength:1.1,minGain:.25}),
  normal:Object.freeze({strength:1.7,minGain:.12}),
  strong:Object.freeze({strength:2.4,minGain:.08}),
});

export function suppressNoise(audio,profile="normal"){
  if(!(audio instanceof Float32Array)||!audio.length||audio.length>30*16000||
      !audio.every(value=>Number.isFinite(value)&&Math.abs(value)<=1))throw Error("Invalid PCM");
  if(!Object.hasOwn(DENOISE_PROFILES,profile))throw Error("Unknown noise suppression profile");
  const {strength,minGain}=DENOISE_PROFILES[profile];
  if(audio.length<6400)return audio.slice();
  const frames=[];
  for(let offset=-SIZE/2;offset<audio.length;offset+=HOP){
    const re=Float64Array.from(WINDOW,(w,i)=>w*(audio[offset+i]??0));
    const im=new Float64Array(SIZE);
    fft(re,im);
    const power=Float64Array.from({length:BINS},(_,k)=>re[k]**2+im[k]**2);
    frames.push({offset,re,im,power,total:power.reduce((a,b)=>a+b,0)});
  }
  // Estimate noise from complete, quiet frames. Exclude padded boundary
  // frames so silence introduced by our own padding cannot bias the floor.
  const complete=frames.filter(f=>f.offset>=0&&f.offset+SIZE<=audio.length);
  const quiet=[...complete].sort((a,b)=>a.total-b.total).slice(0,Math.max(4,Math.ceil(complete.length*.15)));
  const noise=Float64Array.from({length:BINS},(_,k)=>{
    const values=quiet.map(f=>f.power[k]).sort((a,b)=>a-b);
    return values[Math.floor(values.length/2)]*1.4427;
  });
  const average=complete.reduce((sum,f)=>sum+f.total,0)/complete.length;
  const noiseRatio=noise.reduce((sum,x)=>sum+x,0)/Math.max(average,1e-12);
  // Already clean or nearly silent recordings do not need amplification.
  if(average<1e-12||noiseRatio<.006)return audio.slice();
  const out=new Float64Array(audio.length),weight=new Float64Array(audio.length);
  let prior=new Float64Array(BINS).fill(1);
  for(const {offset,re,im,power} of frames){
    const raw=Float64Array.from(power,(p,k)=>Math.sqrt(Math.max(minGain**2,1-strength*noise[k]/Math.max(p,1e-12))));
    const gains=Float64Array.from(raw,(g,k)=>{
      const spectral=.2*(raw[k-1]??g)+.6*g+.2*(raw[k+1]??g);
      return .2*prior[k]+.8*spectral;
    });
    prior=gains;
    for(let i=0;i<SIZE;i++){
      const g=gains[Math.min(i,SIZE-i)];re[i]*=g;im[i]*=g;
    }
    fft(re,im,true);
    for(let i=0;i<SIZE;i++){
      const index=offset+i;
      if(index>=0&&index<audio.length){
        out[index]+=re[i]*WINDOW[i];weight[index]+=WINDOW[i]**2;
      }
    }
  }
  return Float32Array.from(out,(value,i)=>Math.max(-1,Math.min(1,value/Math.max(weight[i],1e-12))));
}
