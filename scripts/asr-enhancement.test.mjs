import {test} from "node:test";
import assert from "node:assert/strict";
import {suppressNoise} from "./asr-denoise.mjs";
import {rootMeanSquare,addNoise,addColoredNoise} from "./asr-noise.mjs";
import {decodeBeamCtc,allowedHindiTokens} from "./asr-ctc-beam.mjs";

test("spectral suppression preserves length, finite bounds, empty-speech, and input",()=>{
  const zero=new Float32Array(16000);
  assert.deepEqual(suppressNoise(zero),zero);
  const short=Float32Array.from([.3,-.3]);
  assert.deepEqual(suppressNoise(short),short);
  assert.throws(()=>suppressNoise(new Float32Array([NaN])));
  assert.throws(()=>suppressNoise(new Float32Array([2])));
  assert.throws(()=>suppressNoise(zero,"invalid"));
  const signal=Float32Array.from({length:32000},(_,i)=>i<4000||i>28000?0:Math.sin(i/12)*.3);
  const noisy=addNoise(signal,10,123),before=noisy.slice();
  for(const profile of ["mild","normal","strong"]){
    const result=suppressNoise(noisy,profile);
    assert.equal(result.length,noisy.length);
    assert.ok(result.every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
    assert.deepEqual(noisy,before);
    assert.deepEqual(result,suppressNoise(noisy,profile));
    // Synthetic sinusoid test verifies the DSP, not recognition performance.
    assert.ok(rootMeanSquare(result.map((v,i)=>v-signal[i]))<
      rootMeanSquare(noisy.map((v,i)=>v-signal[i])));
  }
});

const vocab=new Map([[0,"<s>"],[1,"<pad>"],[2,"</s>"],[3,"<unk>"],[4," "],[5,"а"],[6,"б"]]);
const logits=ids=>Float32Array.from(ids.flatMap(id=>[...vocab.keys()].map(i=>i===id?8:-15)));
test("prefix beam handles blank-separated repeat, unknown, and invalid shapes",()=>{
  const decode=ids=>decodeBeamCtc(logits(ids),[1,ids.length,vocab.size],vocab);
  assert.deepEqual(decode([0,5,5,0,5,4,6,6]),{text:"аа б",unknownTokens:0});
  assert.deepEqual(decode([0,0,0]),{text:"",unknownTokens:0});
  assert.deepEqual(decode([5,0,3]),{text:"а�",unknownTokens:1});
  assert.throws(()=>decodeBeamCtc([1],[1,1,7],vocab));
  assert.throws(()=>decodeBeamCtc(new Float32Array(7).fill(NaN),[1,1,7],vocab));
});
test("prefix beam sums multiple CTC paths instead of taking framewise argmax",()=>{
  // Both frames prefer blank, but paths (a,a), (a,blank), (blank,a)
  // combine into a more probable transcript than blank+blank.
  const data=Float32Array.from([0,-100,-100,-100,-100,-.2,-100,0,-100,-100,-100,-100,-.2,-100]);
  assert.deepEqual(decodeBeamCtc(data,[1,2,7],vocab),{text:"а",unknownTokens:0});
});
test("Hindi token constraint admits identifiers and Devanagari marks, rejects Arabic script",()=>{
  const hindiVocab=new Map([[0,"<s>"],[1,"<pad>"],[2,"</s>"],[3,"<unk>"],[4," "],
    [5,"पास"],[6,"़"],[7,"123"],[8,"AB"],[9,"م"],[10,"世界"]]);
  const allowed=allowedHindiTokens(hindiVocab);
  for(const id of [3,4,5,6,7,8])assert.ok(allowed.has(id));
  for(const id of [9,10])assert.ok(!allowed.has(id));
});

test("colored noise is deterministic and calibrated to the requested SNR",()=>{
  const signal=Float32Array.from({length:32000},(_,i)=>.1*Math.sin(i/12));
  const mixed=addColoredNoise(signal,10,42);
  assert.deepEqual(mixed,addColoredNoise(signal,10,42));
  assert.notDeepEqual(mixed,addColoredNoise(signal,10,43));
  const snr=20*Math.log10(rootMeanSquare(signal)/rootMeanSquare(mixed.map((v,i)=>v-signal[i])));
  assert.ok(Math.abs(snr-10)<.001);
});
