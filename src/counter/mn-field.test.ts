import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
import {hasConversationMismatch} from "./integrity";
import {hasNegation} from "./negation";

const rows = readFileSync("benchmarks/asr/mn-field.tsv","utf8").trim().split("\n").slice(1)
  .map(line=>line.split("\t"));
describe("Mongolian field prompts (text-only, no ASR claims)",()=>{
  it("has distinct development and evaluation phrases",()=>{
    expect(rows).toHaveLength(50);
    expect(new Set(rows.map(row=>row[2])).size).toBe(50);
    expect(new Set(rows.map(row=>row[1])).size).toBe(10);
    expect(rows.filter(row=>row[0]==="holdout")).toHaveLength(20);
  });
  it.each(rows)("preserves critical values in %s %s %s",(_split,_topic,mn,ko)=>{
    expect(hasConversationMismatch(mn,ko,"mn-MN","ko-KR")).toBe(false);
    expect(hasConversationMismatch(ko,mn,"ko-KR","mn-MN")).toBe(false);
    if (/\d/.test(ko)) expect(hasConversationMismatch(mn,ko.replace(/\d/,d=>d==="9"?"8":"9"),"mn","ko")).toBe(true);
    if (hasNegation(mn,"mn")) expect(hasConversationMismatch(mn,"확인했습니다.","mn","ko")).toBe(true);
  });
  it("distinguishes lexical -гүй and бү- from negation",()=>{
    for(const text of ["Хариуцсан ажилтан удахгүй ирнэ.","Үнэ төлбөргүй үйлчилгээ","Миний гэр бүл","Бүртгэл","Шаардлагатай бичиг баримт"]){
      expect(hasNegation(text,"mn")).toBe(false);
    }
    for(const text of ["Би явахгүй.","Энд тамхи бүү тат.","Миний паспорт биш.","Тэр ирээгүй."]){
      expect(hasNegation(text,"mn")).toBe(true);
    }
  });
});
