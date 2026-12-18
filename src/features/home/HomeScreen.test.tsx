import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./HomeScreen";

beforeEach(() => {
  window.localStorage.clear();
  history.replaceState(null, "", "/");
});

describe("HomeScreen", () => {
  it("offers four concrete actions without a setup form", () => {
    render(<HomeScreen />);
    expect(screen.getByRole("heading", { level: 1, name: "아무튼 서로 알아들었으면 된 거 아닌가요?" })).toBeTruthy();
    const modes = screen.getByRole("navigation", { name: "통역 방식" });
    expect(within(modes).getAllByRole("link").map((link) => link.getAttribute("href")))
      .toEqual(["/listen", "/counter", "#express", "/live"]);
    expect(screen.getByRole("link", { name: /이어폰 통역/ }).getAttribute("href")).toBe("/listen");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(document.querySelector("details[open]")).toBeNull();
    expect(screen.getByText(/상대방의 말을 내 언어로/)).toBeTruthy();
  });

  it("remembers the reader's text size and allows returning to normal", () => {
    const { unmount } = render(<HomeScreen />);
    const toggle = () => screen.getByRole("button", { name: "큰 글씨" });
    fireEvent.click(toggle());
    unmount();
    render(<HomeScreen />);
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the pigeon joke on the launcher and out of the phrase", () => {
    render(<HomeScreen />);
    const bird = screen.getByRole("button", { name: /구 대리/ });
    expect(bird.textContent).toContain("구 대리 출근.");
    for (const line of ["Coo coo.", "ポッポ。", "퇴근 좀.", "아직도요?", "고소한다.", "구구.", "구 대리 출근."]) {
      fireEvent.click(bird);
      expect(bird.textContent).toContain(line);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers only complete packs and handles RTL answers locally, resetting on reopen", () => {
    history.replaceState(null, "", "/#express");
    render(<HomeScreen />);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByText(/목 아끼세구/)).toBeTruthy();
    const language = screen.getByRole("combobox", { name: "상대방 언어" });
    expect(within(language).getAllByRole("option")).toHaveLength(17);
    expect(within(language).queryByText(/크메르어/)).toBeNull();
    fireEvent.change(language, { target: { value: "ar-SA" } });
    fireEvent.change(screen.getByLabelText("보여줄 한국어 문장"), { target: { value: "wait-moment" } });
    const dialog = document.querySelector("dialog")!;
    // jsdom versions without native modal support still exercise the controls.
    dialog.showModal ??= () => dialog.setAttribute("open", "");
    dialog.close ??= () => dialog.removeAttribute("open");
    const open = screen.getByRole("button", { name: /크게 보여주고/ });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      fireEvent.click(open);
      const inside = within(dialog);
      expect(inside.queryByText(/목 아끼세구/)).toBeNull();
      const next = inside.getByLabelText("다음 질문 고르기") as HTMLSelectElement;
      expect(next.value).toBe("wait-moment");
      expect(inside.getByText("잠시만 기다려 주세요.", { selector: "span" })).toBeTruthy();
      const no = inside.getByRole("button", { name: "لا." });
      const surface = no.closest("[dir]")!;
      expect(surface.getAttribute("dir")).toBe("rtl");
      expect(surface.getAttribute("lang")).toBe("ar-SA");
      fireEvent.click(inside.getByRole("button", { name: /180°/ }));
      expect(surface.getAttribute("data-flipped")).toBe("true");
      fireEvent.click(no);
      expect(inside.getByRole("status").textContent).toContain("아니요.");
      fireEvent.click(inside.getByRole("button", { name: "نعم." }));
      expect(inside.getByRole("status").textContent).toContain("네.");
      fireEvent.change(next, { target: { value: "show-id" } });
      expect(next.value).toBe("show-id");
      expect(surface.getAttribute("data-flipped")).toBe("true");
      expect(inside.getByRole("status").textContent).not.toContain("상대방 답변");
      expect(no.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(no);
      fireEvent.click(inside.getByRole("button", { name: "닫기" }));
      fireEvent.click(open);
      expect(inside.getByRole("status").textContent).not.toContain("상대방 답변");
      expect(surface.getAttribute("data-flipped")).toBe("false");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(window.localStorage.length).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("keeps presentation tools off the home screen", () => {
    render(<HomeScreen />);
    expect(screen.queryByText("통역 준비 · 기록")).toBeNull();
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    for (const href of ["/prep", "/booth-preflight", "/sessions"]) {
      expect(links).not.toContain(href);
    }
  });

  it("returns from the offline shortcut without keeping the last selection", () => {
    history.replaceState(null, "", "/#express");
    render(<HomeScreen />);
    fireEvent.change(screen.getByLabelText("상대방 언어"), { target: { value: "ar-SA" } });
    history.replaceState(null, "", "/#modes");
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(screen.getByRole("navigation")).toBeTruthy();
    history.replaceState(null, "", "/#express");
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect((screen.getByLabelText("상대방 언어") as HTMLSelectElement).value).toBe("en-US");
  });
});
