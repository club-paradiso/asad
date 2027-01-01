import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {evaluateStress,verifyControls} from "./asr-noise-gate.mjs";
const {dynamic:pin}=JSON.parse(await readFile(new URL("./asr-weights.json",import.meta.url)));
const controls=()=>[1,4,12].flatMap(seconds=>[false,true].map(noise=>({seconds,noise,beam:{text:"",unknownTokens:0}})));
test("noise candidate cannot pass with hallucinated speech, replacement token or missing controls",()=>{
  assert.doesNotThrow(()=>verifyControls(controls()));
  for(const text of ["n","�","123","..."]){
    const rows=controls();rows[4].beam.text=text;
    assert.throws(()=>verifyControls(rows));
  }
  assert.throws(()=>verifyControls(controls().slice(0,5)));
  const rows=controls();rows[0].beam.unknownTokens=1;
  assert.throws(()=>verifyControls(rows));
});
test("stress gate rejects development, incomplete, wrong-decoder and changed fixture reports",()=>{
  const valid={scope:"all",code:"mn",complete:true,diagnosticOnly:true,profile:"normal",decoder:"beam",pin,controls:controls(),cases:{clean:[],noisy:[]}};
  for(const diff of [{complete:false},{scope:"dev"},{profile:"raw"},{decoder:"greedy"},{pin:{}},{cases:{clean:[]}}]){
    assert.throws(()=>evaluateStress({...valid,...diff},"all"));
  }
  assert.throws(()=>evaluateStress(valid,"all"),/Incomplete stress fixture/);
  assert.throws(()=>evaluateStress({...valid,cases:{clean:Array(24).fill({}),noisy:Array(24).fill({})}},"all"),/fixture changed/);
});
