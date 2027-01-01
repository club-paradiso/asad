// Diagnostic candidate gate, separate from release model qualification.
// A failed noise/control check must make CI red; never accept development rows.
import {readFile,writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {fixtureDigest,verifyFixture} from "./asr-fleurs.mjs";
import {evaluateLanguage,LANGUAGES} from "./whisper-turbo-quality.mjs";
import {checkRegression} from "./asr-report.mjs";

const {dynamic:pin}=JSON.parse(await readFile(new URL("./asr-weights.json",import.meta.url)));
const policy=LANGUAGES.find(p=>p.code==="mn");
const heldout="6f04d7f0de12cf723f80fdc1a5ab11290eb17dbac9c465a9e175e016979308bf";
const scopes={"paired-holdout":["clean","noisy"],all:["clean","noisy"],colored:["colored"]};
const expectedControls=[1,4,12].flatMap(seconds=>[false,true].map(noise=>({seconds,noise})));

export function verifyControls(controls){
  if(!Array.isArray(controls)||controls.length!==expectedControls.length)throw Error("Incomplete silence/noise controls");
  for(const [i,{seconds,noise}] of expectedControls.entries()){
    const row=controls[i];
    if(row.seconds!==seconds||row.noise!==noise||typeof row.beam?.text!=="string"||
      row.beam.unknownTokens!==0||row.beam.text.trim()!=="")
      throw Error("Failed or missing silence/noise control "+seconds+"s noise="+noise);
  }
}

export function evaluateStress(report,expectedScope,baseline){
  if(!Object.hasOwn(scopes,expectedScope)||report.scope!==expectedScope||report.code!=="mn"||
    report.complete!==true||report.diagnosticOnly!==true||report.profile!=="normal"||report.decoder!=="beam"||
    !isDeepStrictEqual(report.pin,pin))throw Error("Incomplete, unpinned or wrong candidate stress run");
  const conditions=scopes[expectedScope];
  if(!isDeepStrictEqual(Object.keys(report.cases??{}).sort(),[...conditions].sort()))throw Error("Wrong stress conditions");
  const reasons=[];
  try{verifyControls(report.controls);}catch(error){reasons.push(error.message);}
  const results=conditions.map(condition=>{
    const rows=report.cases[condition];
    const n=expectedScope==="paired-holdout"?16:policy.minimum;
    if(!Array.isArray(rows)||rows.length!==n)throw Error("Incomplete stress fixture");
    if(expectedScope==="paired-holdout"){
      if(fixtureDigest(rows)!==heldout)throw Error("Holdout fixture changed");
    }else verifyFixture("mn",rows);
    const metrics=evaluateLanguage({...policy,minimum:n},rows.map(row=>{
      if(typeof row.beam?.text!=="string"||!Number.isInteger(row.beam.unknownTokens)||
        row.beam.unknownTokens<0||!isDeepStrictEqual(row.beam,row.chosen))throw Error("Missing selected decoder evidence");
      return {...row,output:row.beam.text,unknownTokens:row.beam.unknownTokens};
    }));
    // A noisy or held-out cohort cannot replace clean release evidence.
    if(expectedScope==="all"&&condition==="clean"){
      if(!baseline)throw Error("Missing clean release baseline");
      metrics.reasons.push(...checkRegression(metrics,baseline));
      metrics.passed=metrics.reasons.length===0;
    }
    reasons.push(...metrics.reasons.map(reason=>condition+": "+reason));
    return {condition,...metrics};
  });
  return {scope:expectedScope,passed:reasons.length===0,results,reasons};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [root,output]=process.argv.slice(2);
  if(!root||!output)throw Error("Usage: asr-noise-gate.mjs WORKDIR METRICS.json");
  const baseline=JSON.parse(await readFile(new URL("./asr-mn-stress-baseline.json",import.meta.url)));
  const reports=[];
  for(const scope of Object.keys(scopes)){
    const report=JSON.parse(await readFile(root+"/noise-ab-"+scope+"-normal-beam.json","utf8"));
    reports.push(evaluateStress(report,scope,baseline));
  }
  await writeFile(output,JSON.stringify(reports,null,2));
  if(reports.some(r=>!r.passed))process.exitCode=1;
}
