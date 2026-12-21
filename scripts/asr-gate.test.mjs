import {test} from "node:test";
import assert from "node:assert/strict";
import {evaluateLanguage, wordScore, LANGUAGES} from "./whisper-turbo-quality.mjs";
import {fixtureDigest,verifyFixture} from "./asr-fleurs.mjs";
test("word loss is independently gated even with low character error",()=>{
  const rows = Array.from({length:12},(_,index)=>({index,audioSha256:index.toString(16).padStart(64,"0"),
    reference:"application statement passport "+index, output:"applicatiom statemenx passpord "+index}));
  const result=evaluateLanguage(LANGUAGES.find(p=>p.code==="en"),rows);
  assert.ok(result.meanCer<0.15);
  assert.ok(result.wer>result.maxWer);
  assert.equal(result.passed,false);
});
test("Mandarin reference character spacing does not inflate WER",()=>{
  assert.equal(wordScore("护 照 号 码","护照号码","zh").wordEdits,0);
  assert.ok(wordScore("护 照 号 码","签证号码","zh").wordEdits>0);
});
test("fixture pins cover reference, order, ID and the audio bytes",()=>{
  const row={index:1,id:20,reference:"hello",audioSha256:"e".repeat(64)};
  for(const field of Object.keys(row)) assert.notEqual(fixtureDigest([row]),fixtureDigest([{...row,[field]:"different"}]));
  assert.throws(()=>verifyFixture("mn",[row]));
});
test("Hindi script substitution is rejected while Latin IDs survive", async () => {
  const {wrongTranscriptScript} = await import("../public/offline-v2/whisper-quality.mjs");
  assert.equal(wrongTranscriptScript("دنیا میں سبسے اچھی","hi"),true);
  assert.equal(wrongTranscriptScript("John Smith AB4042731","hi"),false);
  assert.equal(wrongTranscriptScript("पासपोर्ट नंबर AB4042731","hi"),false);
});
test("regression ceilings reject missing evidence and worsening WER independently",async()=>{
  const {checkRegression,rescore}=await import("./asr-report.mjs");
  const base={meanCer:.10,corpusCer:.11,wer:.20};
  assert.equal(checkRegression(base,base).length,0);
  for(const diff of [{meanCer:.13},{corpusCer:.15},{wer:.26},{wer:null}]){
    assert.ok(checkRegression({...base,...diff},base).length);
  }
  assert.throws(()=>rescore({scope:"all",languages:[]}));
  assert.throws(()=>rescore({scope:"pilot",languages:[]}));
});
test("noise diagnostics are repeatable at the requested SNR and keep source samples intact", async () => {
  const {addNoise,rootMeanSquare} = await import("./asr-noise.mjs");
  const input = Float32Array.from({length:16000},(_,i)=>Math.sin(i/12)*.3);
  const before = input.slice();
  const mixed = addNoise(input,10,123);
  assert.deepEqual(mixed,addNoise(input,10,123));
  assert.deepEqual(input,before);
  const snr = 20*Math.log10(rootMeanSquare(input)/rootMeanSquare(mixed.map((x,i)=>x-input[i])));
  assert.ok(Math.abs(snr-10)<.001);
});

test("reports require verified model and decoder evidence and reject stress or partial runs",async()=>{
  const {verifyModel}=await import("./asr-report.mjs");
  const {readFile}=await import("node:fs/promises");
  const pins=JSON.parse(await readFile(new URL("./asr-weights.json",import.meta.url)));
  const valid={scope:"paired",mode:"dynamic",pin:pins.dynamic};
  assert.doesNotThrow(()=>verifyModel(valid));
  for (const diff of [{pin:pins.q4},{scope:"stress"},{incomplete:true},{diagnosticOnly:true},{mode:"unknown"}]) {
    assert.throws(()=>verifyModel({...valid,...diff}));
  }
  assert.throws(()=>verifyModel({pinned:true}));
});

test("auto-selection is restricted to pinned language baselines below every release ceiling",async()=>{
  const {readFile}=await import("node:fs/promises");
  const read=async path=>JSON.parse(await readFile(new URL(path,import.meta.url)));
  const selection=await read("../src/providers/offline/asr-qualification.json");
  const {speechTurbo}=await read("../src/providers/offline/models.json");
  const baseline=await read("./asr-turbo-baseline.json");
  assert.equal(selection.revision,speechTurbo.revision);
  assert.deepEqual(Object.keys(baseline).sort(),LANGUAGES.map(p=>p.code).sort());
  assert.ok(selection.qualified.includes("ko-KR"),"Korean is required for setup self-test");
  for(const tag of selection.qualified) {
    const policy=LANGUAGES.find(p=>p.tag===tag);
    assert.ok(policy);
    const result=baseline[policy.code];
    assert.equal(result.passed,true);
    assert.equal(result.count,policy.minimum);
    assert.ok(result.meanCer<=policy.maxCer && result.corpusCer<=policy.maxCer);
    assert.ok(result.wer<=result.maxWer && result.worstCer<=.8 && result.rejected===0);
  }
});

test("blocked Turbo languages report ceilings but stay bound by integrity and baseline regressions",async()=>{
  const {releaseScope}=await import("./asr-report.mjs");
  const released=["ko-KR","en-US","ru-RU","vi-VN","id-ID"];
  const ceiling={passed:false,reasons:["Mean CER exceeds ceiling or is missing","Corpus WER exceeds ceiling or is missing"]};
  assert.equal(releaseScope(ceiling,"mn-MN",released).passed,true);
  assert.deepEqual(releaseScope(ceiling,"mn-MN",released).blockedReasons,ceiling.reasons);
  assert.equal(releaseScope(ceiling,"ko-KR",released).passed,false);
  assert.equal(releaseScope(ceiling,"mn-MN",[...released,"mn-MN"]).passed,false);
  for(const binding of ["wer missing or regressed","Expected 24 rows, got 23","Missing or duplicate audio hash","decoder crashed"]){
    assert.equal(releaseScope({passed:false,reasons:[...ceiling.reasons,binding]},"mn-MN",released).passed,false,binding);
  }
  assert.equal(releaseScope(ceiling,"mn-MN",null).passed,false);
});
