import {test} from "node:test";
import assert from "node:assert/strict";
import {inspectSpeech} from "./asr-vad.mjs";
class Tensor{
  constructor(type,data,dims){Object.assign(this,{type,data,dims});}
  dispose(){this.disposed=true;}
}
function mockSession(probabilities){
  let i=0;
  const inputs=[];
  return {inputs,async run(tensors){
    inputs.push(tensors);
    return {output:new Tensor("float32",Float32Array.of(probabilities[i++]),[1,1]),
      stateN:new Tensor("float32",new Float32Array(256).fill(i),[2,1,128])};
  }};
}
test("VAD requires sustained speech, preserves recurrent state and resets each utterance",async()=>{
  const audio=new Float32Array(512*5).fill(.01);
  const isolated=mockSession([.7,.2,.8,.1,.8]);
  assert.equal((await inspectSpeech(audio,isolated,Tensor)).voice,false);
  const sustained=mockSession([.1,.8,.8,.8,.1]);
  assert.equal((await inspectSpeech(audio,sustained,Tensor)).voice,true);
  assert.equal(sustained.inputs[0].state.data[0],0);
  assert.equal(sustained.inputs[1].state.data[0],1);
  assert.equal(sustained.inputs[1].input.data[0],Math.fround(.01));
  assert.ok(sustained.inputs.every(t=>Object.values(t).every(v=>v.disposed)));
  const fresh=mockSession([.1,.1,.1,.1,.1]);
  await inspectSpeech(audio,fresh,Tensor);
  assert.equal(fresh.inputs[0].state.data[0],0);
});
test("invalid PCM and invalid model results fail closed rather than fabricating speech",async()=>{
  assert.deepEqual(await inspectSpeech(new Float32Array(0),mockSession([]),Tensor),{voice:false,peak:0,maxRun:0});
  await assert.rejects(inspectSpeech(Float32Array.of(NaN),mockSession([]),Tensor));
  await assert.rejects(inspectSpeech(Float32Array.of(2),mockSession([]),Tensor));
  await assert.rejects(inspectSpeech(new Float32Array(512),mockSession([NaN]),Tensor));
});
