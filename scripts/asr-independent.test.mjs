import {test} from "node:test";
import assert from "node:assert/strict";
import {independentPins,verifyIndependent,checkDisjoint} from "./asr-independent.mjs";
test("independent cohorts have fixed per-language sizes and unique indices",()=>{
  for(const [code,pin]of Object.entries(independentPins)){
    assert.equal(pin.indices.length,code==="mn"?24:12);
    assert.equal(new Set(pin.indices).size,pin.indices.length);
    assert.match(pin.fixtureDigest,/^[a-f0-9]{64}$/);
    assert.throws(()=>verifyIndependent(code,[]));
  }
});
test("held-out evidence rejects prior sentence IDs, audio hashes and equivalent references",()=>{
  const prior=[{id:1,audioSha256:"a",reference:"Өдөр 123!"}];
  const clean={id:2,audioSha256:"b",reference:"паспорт 234"};
  assert.doesNotThrow(()=>checkDisjoint([clean],prior));
  for(const diff of [{id:1},{audioSha256:"a"},{reference:"өдөр123"}]){
    assert.throws(()=>checkDisjoint([{...clean,...diff}],prior));
  }
});
