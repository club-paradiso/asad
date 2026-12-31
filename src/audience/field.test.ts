// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { translate } from "./publisher";
describe("reserve routing", () => {
  it("calls a second model only for missing or unsafe results", async () => {
    const b = vi.fn(async () => "Please pay 3,000 won.");
    expect(
      await translate(async () => "Please pay 5,000 won.", "3,000원을 결제하세요.", "ko-KR", "en-US", b),
    ).toBe("Please pay 3,000 won.");
    expect(await translate(async () => "See you soon", "이따 봐요", "ko-KR", "en-US", b)).toBe(
      "See you soon",
    );
    expect(b).toHaveBeenCalledTimes(1);
    expect(await translate(async () => "", "5,000원을 결제하세요.", "ko-KR", "en-US", b)).toBe("");
  });
});
