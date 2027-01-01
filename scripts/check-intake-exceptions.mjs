// Offline pure rule checks; browser-level checks live in e2e-intake-standalone.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const html=readFileSync("apps/visitor-intake/index.html","utf8");
const scripts=Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),m=>m[1]);
assert.equal(scripts.length,2);
for(const source of scripts)new Function(source);
const context={window:{},Date};
runInNewContext(scripts[0],context);
context.DATA=context.window.ASAD_OFFLINE_DATA;
const start=scripts[1].indexOf("/* Jeju counter pilot:");
const end=scripts[1].indexOf("var PHONE_NOTES=",start);
assert.ok(start>=0 && end>start);
context.state={booking:"no",exception:""};
context.temporaryUntil="";
runInNewContext(scripts[1].slice(start,end),context);
const langs=Object.keys(context.DATA.locales);
assert.equal(langs.length,15);
for(const lang of langs){
  assert.equal(context.EX[lang].length,28,lang);
  assert.equal(context.CHECKLIST_UI[lang].length,6,lang);
  assert.ok(context.CHECKLIST_UI[lang].every(v=>typeof v==="string"&&v.trim()),lang);
  assert.ok(context.EX[lang].every(v=>typeof v==="string"&&v.trim()),lang);
  for(const reason of ["today","deferred","passport","employment","permitLate","reportLate","personal","none","unsure","temporary","address","reissue"]){
    assert.ok(context.reasonText(lang,reason),lang+":"+reason);
    context.state.exception=reason;
    assert.ok(context.exceptionText(lang),lang+":"+reason);
  }
}
assert.deepEqual(Array.from(context.CHECKLIST_WORK),["deferred","today","passport","address","employment","reissue","permitLate","reportLate"]);
for(const [booking,target] of [["no","checklist"],["yes","services"],["other","services"],["unsure","services"]])assert.equal(context.initialBookingTarget(booking),target);
context.state.exception="personal";
assert.equal(context.resultTone(),"needs-review");
context.state.exception="today";
assert.equal(context.resultTone(),"possible");
for(let service=0;service<20;service++){
  const reasons=Array.from(context.relevantReasons(service));
  for(const common of ["permitLate","reportLate","personal","none","unsure"])assert.ok(reasons.includes(common));
  assert.equal(new Set(reasons).size,reasons.length);
}
for(const [service,reason] of [[0,"today"],[0,"deferred"],[2,"passport"],[7,"employment"],[4,"temporary"]])assert.ok(context.relevantReasons(service).includes(reason));
assert.ok(!context.relevantReasons(19).includes("passport"));
context.state.exception="temporary";
assert.equal(context.exceptionText("KO"),context.EX.KO[20]);
context.temporaryUntil="9999-12-31";
assert.equal(context.exceptionText("KO"),context.EX.KO[27]);
context.temporaryUntil="2000-01-01";
assert.equal(context.exceptionText("KO"),context.EX.KO[20]);
context.state.booking="yes";
assert.equal(context.exceptionText("KO"),context.EX.KO[26]);
// Exercise the real continuation entry point, including booking validation.
const contStart=scripts[1].indexOf("function continueSummary(doc)");
const contEnd=scripts[1].indexOf("function renderView",contStart);
assert.ok(contStart>=0 && contEnd>contStart);
context.R={validate:()=>""};
let next,selected;
context.change=(stage)=>{next=stage;};
context.finishException=(reason)=>{selected=reason;next="summary";};
const doc={getElementById:()=>({focus(){}})};
context.render=()=>{};
runInNewContext(scripts[1].slice(contStart,contEnd),context);
for(const [booking,service,wanted,reason] of [
  ["yes",0,"summary"],["unsure",0,"summary"],["no",1,"summary","address"],
  ["no",5,"summary","reissue"],["other",0,"exception"],["no",4,"exception"],
  ["no",2,"exception"],["no",7,"exception"],["no",19,"exception"]
]){
  next=selected=undefined;
  context.state={booking,service,reservation:{},exception:"stale"};
  context.continueSummary(doc);
  assert.equal(next,wanted,booking+service);
  assert.equal(selected,reason);
  assert.equal(context.state.exception,"");
}
next=undefined;
context.state={booking:"other",service:0,reservation:{}};
context.R.validate=()=>"date";
context.continueSummary(doc);
assert.equal(next,undefined);
assert.equal(context.state.reservation.error,"date");
assert.ok(!/fetch\s*\(|XMLHttpRequest\s*\(|WebSocket\s*\(|localStorage|sessionStorage|indexedDB/.test(scripts[1]));
assert.ok(!/<script[^>]+src=|<link[^>]+rel=["']stylesheet|<img[^>]+src=["']https?:/i.test(html));
console.log("PASS: 15 locales, 12 reasons, 20 service routes, temporary period and offline constraints");
