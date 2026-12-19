import { describe, expect, it } from "vitest";
import { isDegenerateTranscript } from "./degenerate";

describe("degenerate Whisper output", () => {
  it("flags a repetition loop seen on a Mongolian clip", () => {
    expect(isDegenerateTranscript("Та перимеджүдэг харамхээд үүмдээдэгээээээээээээээээээээээ")).toBe(true);
    expect(isDegenerateTranscript("네네네네네네네네네네네네")).toBe(true);
    expect(isDegenerateTranscript("hahahahahahahahahaha")).toBe(true);
    expect(isDegenerateTranscript("паспорт авчирсан, ".repeat(4))).toBe(true);
  });

  it("keeps ordinary sentences in the eight counter languages", () => {
    for (const text of [
      "그녀의 첫번째 경기는 활강 경기였는데 1회전에서 결승전을 통과하지 못했습니다.",
      "Local authorities are warning residents to stay indoors.",
      "在冰雪覆盖的路面上摩擦力很小你不能像在光街的柏油路上一样开车",
      "Пожалуйста, относитесь к этому месту со всем достоинством.",
      "Та пирамидуудыг харанхуйд харж болох ба шоу эхлэхээс өмнө",
      "Điều lệ cần có sự nhất trí từ tất cả các bang trước khi sửa đổi.",
      "Pasien tersebut pernah berada di Nigeria.",
      "अर्जेंटीना दुनिया में सबसे अच्छी पोलो टीम के लिए जाना जाता है।",
      "2026년 12월 18일 오전 9시 30분",
      "1111-2222",
      "111111111111",
      "passport number 123 passport number 456 passport number 789 passport number 012",
    ]) expect(isDegenerateTranscript(text)).toBe(false);
  });
});
