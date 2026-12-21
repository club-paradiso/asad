import {describe,expect,it} from "vitest";
import {counterRoute} from "./asr-router";
import {localRuntime} from "./runtime";
const base = localRuntime.serverSnapshot();
const ready = {status:"ready" as const,samples:[]};
const both = {...base,speech:ready,speechTurbo:ready};
describe("counter local ASR routing",()=>{
  it("prefers verified Turbo and prevents low-memory fallback to unqualified Korean Tiny",()=>{
    expect(counterRoute("ko-KR",both,false,8)).toMatchObject({model:"speechTurbo",backend:"webgpu"});
    expect(counterRoute("ko",both,true,2)).toMatchObject({kind:"text"});
    expect(counterRoute("ru-RU",both,true,2).kind).toBe("text");
  });
  it("will not guess a foreign language with a Korean-only model",()=>{
    expect(counterRoute("mn-MN",both,true)).toEqual({kind:"text",reason:"quality"});
    expect(counterRoute("zh-TW",both,true)).toEqual({kind:"text",reason:"quality"});
    expect(counterRoute("fr-FR",both,false).kind).toBe("text");
    expect(counterRoute("mn-MN",base,true).kind).toBe("consent");
  });
  it("never substitutes an external request on setup or inference failure",()=>{
    for (const status of ["loading","downloading"] as const) {
      expect(counterRoute("vi-VN",{...base,speechTurbo:{status,samples:[]}},true).kind).toBe("text");
    }
    expect(counterRoute("ru",{...base,speechTurbo:{...base.speechTurbo,error:"GPU lost"}},true).kind).toBe("text");
    expect(counterRoute("en",base,false).kind).toBe("text");
  });
});
