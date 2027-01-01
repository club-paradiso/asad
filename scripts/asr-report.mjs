// Re-score original transcripts after scorer changes, without inferring new speech.
import {readFile,writeFile} from "node:fs/promises";
import {LANGUAGES,evaluateLanguage,isReleased,releasedTags} from "./whisper-turbo-quality.mjs";
import {verifyFixture} from "./asr-fleurs.mjs";
import {pathToFileURL} from "node:url";

import {isDeepStrictEqual} from "node:util";
import {turboDecodeOptions} from "../public/offline-v2/whisper-quality.mjs";

const json = async name => JSON.parse(await readFile(new URL(name,import.meta.url),"utf8"));
const {speechTurbo:turbo} = await json("../src/providers/offline/models.json");
const {omni} = await json("./whisper-mn-experimental-models.json");
const weights = await json("./asr-weights.json");

export function verifyModel(report) {
  if (report.incomplete || report.loadError || report.pinError || report.diagnosticOnly) throw Error("Incomplete model report");
  if (report.scope === "paired" || report.scope === "all") {
    const pin = report.mode === "fp32" ? omni.files[0] : weights[report.mode];
    if (!pin?.sha256 || !isDeepStrictEqual(pin,report.pin)) throw Error("Candidate model pin mismatch");
    return;
  }
  if (report.scope !== undefined || report.pinned !== true ||
      report.model !== turbo.repo || report.revision !== turbo.revision ||
      !isDeepStrictEqual(report.dtype,turbo.dtype) ||
      !isDeepStrictEqual(report.files,turbo.files.map(({path,bytes,sha256})=>({path,bytes,sha256,ok:true})))) {
    throw Error("Expected a complete pinned Turbo report");
  }
  for (const {code} of LANGUAGES) {
    if (!isDeepStrictEqual(report.decodeOptions?.[code],turboDecodeOptions(code))) throw Error("Decoder mismatch for "+code);
  }
}

export function checkRegression(actual, baseline){
  // Provisional tolerances in absolute percentage points: CER +2, WER +5.
  const reasons=[];
  for(const [key,tolerance] of [["meanCer",.02],["corpusCer",.02],["wer",.05]]){
    if(!Number.isFinite(actual[key]) || !Number.isFinite(baseline[key]) ||
        actual[key]>baseline[key]+tolerance) reasons.push(key+" missing or regressed");
  }
  return reasons;
}

// Absolute quality ceilings. For a Turbo language the app keeps blocked these
// are reported, not binding; baseline regressions and integrity stay binding.
const CEILING=/^(Mean CER|Corpus CER|Worst utterance CER|Corpus WER) exceeds ceiling|empty or repetitive transcripts$|^Unexpected transcript script|^Unknown token$/;

/** Keep integrity and baseline-regression reasons binding for every language. */
export function releaseScope(evaluated, tag, released=releasedTags()){
  if(!Array.isArray(released)||isReleased(tag,released))return {...evaluated,released:true};
  const reasons=evaluated.reasons.filter(reason=>!CEILING.test(reason));
  return {...evaluated,released:false,reasons,blockedReasons:evaluated.reasons.filter(reason=>CEILING.test(reason)),passed:reasons.length===0};
}

export function rescore(report, baseline, released=releasedTags()){
  const paired=report.scope==="paired";
  verifyModel(report);
  if(!paired&&!Array.isArray(released))throw Error("Qualification revision does not match the pinned Turbo model");
  const policies=LANGUAGES.filter(p=>!paired||p.code==="mn");
  const results=policies.map(policy=>{
    const entries=report.languages.filter(l=>l.code===policy.code);
    if(entries.length!==1)throw Error("missing or duplicate language "+policy.code);
    const {rows,failure}=entries[0];
    verifyFixture(paired?"paired":policy.code,rows);
    const evaluated=evaluateLanguage(policy,rows,failure);
    if(baseline){
      const prior=baseline[policy.code];
      if(!prior)throw Error("missing baseline "+policy.code);
      evaluated.reasons.push(...checkRegression(evaluated,prior));
      evaluated.passed=evaluated.reasons.length===0;
    }
    return {...(paired?evaluated:releaseScope(evaluated,policy.tag,released)),code:policy.code};
  });
  if(report.languages.length!==results.length)throw Error("Incomplete model report");
  return results;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,output,prior]=process.argv.slice(2);
  const read=async name=>JSON.parse(await readFile(name,"utf8"));
  const report=await read(file);
  const metrics=rescore(report,prior?await read(prior):undefined);
  await writeFile(output,JSON.stringify(metrics,null,2));
  if(metrics.some(m=>!m.passed))process.exitCode=1;
}
