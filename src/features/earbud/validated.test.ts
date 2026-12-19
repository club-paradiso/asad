import { describe, expect, it } from "vitest";
import { knownPhrase, preparedExamples } from "@/counter/phrase-match";
import { LIVE_SOURCE_LANGUAGES } from "@/lib/languages";
import { validTranslation } from "./validated";

describe("spoken and offline translations", () => {
  it.each([
    ["I am going to New York at 3 PM.", "오전 3시에 뉴욕에 가요."],
    ["You can enter.", "입장할 수 없습니다."],
    ["I didn’t pay.", "결제했어요."],
    ["Come at 3:30 PM.", "오전 3시 30분에 오세요."],
    ["Please wait 5 minutes.", "5일 후에 오세요."],
    ["It costs 12,000 won.", "12,000달러입니다."],
  ])("rejects a change in meaning for %s", (en, ko) => {
    expect(validTranslation(en, ko, "en-US", "ko-KR")).toBe(false);
    expect(validTranslation(ko, en, "ko-KR", "en-US")).toBe(false);
  });
  it.each([
    ["I am going to New York.", "뉴욕에 가고 있어요."],
    ["My name is John Smith.", "제 이름은 존 스미스입니다."],
    ["Please go to City Hall.", "시청으로 가 주세요."],
    ["Come at 15:30.", "오후 3시 30분에 오세요."],
    ["Come at 3:30 PM.", "오후 3시 30분에 오세요."],
    ["I paid KRW 15000.", "총 15,000원을 냈습니다."],
    ["I paid 15,000 Korean won.", "총 15,000원을 냈습니다."],
  ])("accepts equivalent formats for %s", (en, ko) => {
    expect(validTranslation(en, ko, "en-US", "ko-KR")).toBe(true);
    expect(validTranslation(ko, en, "ko-KR", "en-US")).toBe(true);
  });
  it("can present every ready-made sentence in both directions", () => {
    for (const [source, target] of [["en-US", "ko-KR"], ["ko-KR", "en-US"]]) {
      const examples = preparedExamples(source, target);
      expect(new Set(examples).size).toBe(70);
      for (const text of examples) {
        const answer = knownPhrase(text, source, target)!;
        expect(knownPhrase(answer, target, source)).toBe(text);
        expect(validTranslation(text, answer, source, target), text).toBe(true);
      }
    }
  });
  it("supports the prepared answers for every available input language, including Spanish No", () => {
    for (const { id } of LIVE_SOURCE_LANGUAGES) {
      for (const target of ["en-US", "ko-KR"]) {
        if (id === target) continue;
        for (const original of preparedExamples(id, target)) {
          expect(validTranslation(original, knownPhrase(original, id, target)!, id, target), original).toBe(true);
        }
      }
    }
    expect(validTranslation("La calle", "La calle", "es-ES", "en-US")).toBe(false);
  });
  it("only normalizes presentation differences", () => {
    const match = (text: string) => knownPhrase(text, "en-US", "ko-KR");
    expect(match("I DON’T have  an appointment!")).toBe("예약이 없어요.");
    expect(match("I have an appointment at 12.")).toBeUndefined();
    expect(match("I have an appointment. I can't come.")).toBeUndefined();
  });
});

describe("boarding gate vs. boarding pass", () => {
  it.each([
    ["탑승구가 어디예요?", "Where is the boarding gate?"],
    ["탑승구는 어디에 있나요?", "Where is the boarding gate?"],
    ["17번 탑승구는 어디예요?", "Where is gate 17?"],
    ["B12번 탑승구에서 만나요.", "Let's meet at gate B12."],
    ["탑승권을 다시 발급해 주세요.", "Please reissue my boarding pass."],
    ["탑승구까지 얼마나 걸려요?", "How long does it take to get to the boarding gate?"],
  ])("recognizes %s as a complete turn", (ko, en) => {
    expect(knownPhrase(ko, "ko-KR", "en-US")).toBe(en);
    expect(validTranslation(ko, en, "ko-KR", "en-US")).toBe(true);
    expect(knownPhrase(ko + " 아니고 8번이요.", "ko-KR", "en-US")).toBeUndefined();
  });
  it("preserves the number and rejects confusions in both directions", () => {
    expect(knownPhrase("Where is gate number 17?", "en-US", "ko-KR")).toBe("17번 탑승구가 어디예요?");
    expect(validTranslation("탑승구가 어디예요?", "Where's the boarding pass?", "ko-KR", "en-US")).toBe(false);
    expect(validTranslation("탑승구가 어디예요?", "Where's the boarding?", "ko-KR", "en-US")).toBe(false);
    expect(validTranslation("Show your boarding pass.", "탑승구를 보여 주세요.", "en-US", "ko-KR")).toBe(false);
    expect(knownPhrase("Where is gate 2, not 17?", "en-US", "ko-KR")).toBeUndefined();
  });
});

describe("spoken destination and Mongolian meaning checks",()=>{
  it("blocks a known destination substitution in either direction",()=>{
    expect(validTranslation("I am going to New York.","보스턴에 갑니다.","en-US","ko-KR")).toBe(false);
    expect(validTranslation("보스턴에 갑니다.","I am going to New York.","ko-KR","en-US")).toBe(false);
    expect(validTranslation("I am going to New York.","뉴욕에 갑니다.","en-US","ko-KR")).toBe(true);
  });
  it.each([
    ["Би явахгүй.","저는 갑니다."],
    ["Би 60000 вон төлсөн.","60000원을 내지 않았습니다."],
    ["Миний паспортын дугаар AB4042731.","제 여권 번호는 AC4042731입니다."],
    ["Би Улаанбаатар руу явна.","서울에 갑니다."],
  ])("does not speak a changed fact for %s",(source,target)=>{
    expect(validTranslation(source,target,"mn-MN","ko-KR")).toBe(false);
  });
  it("allows a faithful Mongolian negative and a transliterated city",()=>{
    expect(validTranslation("Би явахгүй.","저는 가지 않습니다.","mn-MN","ko-KR")).toBe(true);
    expect(validTranslation("Би Улаанбаатар руу явна.","울란바토르에 갑니다.","mn-MN","ko-KR")).toBe(true);
  });
});
