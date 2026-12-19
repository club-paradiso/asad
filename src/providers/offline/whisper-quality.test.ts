import { afterEach, describe, expect, it, vi } from "vitest";
import { localRuntime } from "./runtime";

afterEach(() => vi.restoreAllMocks());

describe("local Whisper Turbo output safety", () => {
  const audio = new Float32Array(1600);
  it("rejects unknown language before creating a worker", async () => {
    const request = vi.spyOn(localRuntime, "request");
    for (const language of [undefined, "mn-MN", "xx"]) {
      await expect(localRuntime.run("speechTurbo", audio, undefined, { language })).rejects.toThrow();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects unqualified Mongolian, Mandarin and Hindi Turbo before requesting the worker", async () => {
    const request = vi.spyOn(localRuntime, "request");
    for (const language of ["mn", "zh", "hi"]) {
      await expect(localRuntime.run("speechTurbo", audio, undefined, { language })).rejects.toThrow(/정확도 검증/);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects repetition without invalidating the verified model", async () => {
    const before = localRuntime.snapshot();
    const request = vi.spyOn(localRuntime, "request").mockResolvedValue({
      id: 1, result: "принёс паспорт ".repeat(4),
    });
    await expect(localRuntime.run("speechTurbo", audio, undefined, { language: "ru" })).rejects.toThrow(/다시 말해/);
    expect(request).toHaveBeenCalledWith("speechTurbo", "run", audio, undefined, undefined, { language: "ru" });
    expect(localRuntime.snapshot()).toBe(before);
  });

  it("keeps valid document numbers and transforms punctuation-only output into no speech", async () => {
    const request = vi.spyOn(localRuntime, "request").mockResolvedValueOnce({ id: 1, result: "111111111111" })
      .mockResolvedValueOnce({ id: 2, result: "..." });
    await expect(localRuntime.run("speechTurbo", audio, undefined, { language: "ru" })).resolves.toMatchObject({ text: "111111111111" });
    await expect(localRuntime.run("speechTurbo", audio, undefined, { language: "ru" })).resolves.toMatchObject({ text: "" });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

it("rejects Arabic script on an explicitly Russian turn",async()=>{
  vi.spyOn(localRuntime,"request").mockResolvedValue({id:1,result:"دنیا میں سبسے اچھی"});
  await expect(localRuntime.run("speechTurbo",new Float32Array(1000),undefined,{language:"ru"})).rejects.toThrow(/다시 말해/);
});

it.each(["паспорт �", "�"])("rejects Unicode replacement in Turbo output: %s", async result => {
  const before = localRuntime.snapshot();
  vi.spyOn(localRuntime, "request").mockResolvedValue({id: 1, result});
  await expect(localRuntime.run("speechTurbo", new Float32Array(1000), undefined, {language: "ru"})).rejects.toThrow(/다시 말해/);
  expect(localRuntime.snapshot()).toBe(before);
});
