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
      expect(new Set(examples).size).toBe(30);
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
