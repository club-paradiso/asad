import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CopyText } from "./CopyText";

afterEach(() => vi.unstubAllGlobals());

it("lets the user select the complete text when clipboard access is denied", async () => {
  const writeText = vi.fn().mockRejectedValue(new Error("denied"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const value = "여권을 잃어버렸어요.";
  render(<CopyText label="번역 복사" value={value} />);
  fireEvent.click(screen.getByRole("button", { name: "번역 복사" }));
  const field = await screen.findByRole("textbox") as HTMLTextAreaElement;
  expect(writeText).toHaveBeenCalledWith(value);
  expect(field.value).toBe(value);
  expect(field.readOnly).toBe(true);
  field.focus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, value.length]);
  expect(screen.queryByText("복사했어요")).toBeNull();
});
