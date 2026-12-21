// Experimental audio-only Silero VAD adapter for the speech candidate. It never
// rewrites an ASR transcript or uses reference text. State resets per utterance.
export const VAD_THRESHOLD=.5;
export const VAD_MIN_CONSECUTIVE_FRAMES=3;
export async function inspectSpeech(audio,session,Tensor){
  if(!(audio instanceof Float32Array)||audio.length>480000||!audio.every(v=>Number.isFinite(v)&&Math.abs(v)<=1))throw Error("Invalid 16kHz PCM");
  if(audio.length===0)return {voice:false,peak:0,maxRun:0};
  const size=512,contextSize=64;
  let context=new Float32Array(contextSize),state=new Float32Array(2*128),maxRun=0,run=0,peak=0;
  for(let offset=0;offset<audio.length;offset+=size){
    const frame=new Float32Array(contextSize+size);
    frame.set(context);frame.set(audio.subarray(offset,offset+size),contextSize);
    const input=new Tensor("float32",frame,[1,frame.length]);
    const recurrent=new Tensor("float32",state,[2,1,128]);
    const sampleRate=new Tensor("int64",BigInt64Array.of(16000n),[]);
    let result;
    try{
      result=await session.run({input,state:recurrent,sr:sampleRate});
      const prob=result.output?.data?.[0],next=result.stateN?.data;
      if(!Number.isFinite(prob)||prob<0||prob>1||next?.length!==256||!Array.from(next).every(Number.isFinite))throw Error("Invalid VAD output");
      peak=Math.max(peak,prob);
      run=prob>=VAD_THRESHOLD?run+1:0;
      maxRun=Math.max(maxRun,run);
      state=new Float32Array(next);
      context=frame.slice(-contextSize);
    }finally{
      input.dispose();recurrent.dispose();sampleRate.dispose();
      for(const value of Object.values(result??{}))value.dispose();
    }
  }
  return {voice:maxRun>=VAD_MIN_CONSECUTIVE_FRAMES,peak,maxRun};
}
