import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTER_PREFERENCES_STORAGE_KEY } from "@/features/counter/preferences";
import { HomeScreen } from "./HomeScreen";

beforeEach(() => {
  window.localStorage.clear();
});

describe("HomeScreen", () => {
  it("puts the working routes before the single-device desk", () => {
    render(<HomeScreen />);

    expect(screen.getByRole("heading", { level: 1, name: "아무튼 서로 알아들었으면 된 거 아닌가요?" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /방문객과 대화 시작/ }).getAttribute("href")).toBe("/counter");
    expect(screen.getByRole("link", { name: /실시간 통역 보조/ }).getAttribute("href")).toBe("/live");
    expect(document.querySelector("#modes a")?.getAttribute("href")).toBe("/counter");
    expect(screen.getByRole("link", { name: /이어폰으로 듣기/ }).getAttribute("href")).toBe("/listen");
    expect(screen.getByText(/반드시 사람이 확인하세요/)).toBeTruthy();

    const desk = screen.getByRole("region", { name: "한마디 특급" });
    const modes = document.querySelector("#modes")!;
    expect(modes.compareDocumentPosition(desk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: "한마디 특급" }).getAttribute("href")).toBe("#express");
  });

  it("keeps the pigeon joke on the launcher and out of the phrase", () => {
    render(<HomeScreen />);
    fireEvent.click(screen.getByRole("button", { name: /구 대리/ }));
    expect(screen.getByText("Coo coo.")).toBeTruthy();
    expect(screen.getByText("Do you have an appointment?", { selector: "p[aria-live]" })).toBeTruthy();
  });

  it("offers only complete packs and handles RTL answers locally, resetting on reopen", () => {
    render(<HomeScreen />);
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
      expect(inside.getByText("잠시만 기다려 주세요.")).toBeTruthy();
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

  it("retains direct routes to preparation, equipment check, and sessions", () => {
    render(<HomeScreen />);

    const links = screen.getAllByRole("link");
    for (const href of ["/prep", "/booth-preflight", "/sessions"]) {
      expect(links.some((link) => link.getAttribute("href") === href)).toBe(true);
    }
  });

  it("persists the selected language for Counter Mode", () => {
    render(<HomeScreen />);

    const picker = screen.getByRole("combobox", { name: "기본 언어 선택" }) as HTMLSelectElement;
    expect(picker.value).toBe("ko-KR");

    fireEvent.change(picker, { target: { value: "fr-FR" } });

    expect(picker.value).toBe("fr-FR");
    expect(
      screen.getByText("1:1 대화 통역의 직원 언어: 프랑스어 · 발표 통역 언어는 통역 보조 화면에서 선택"),
    ).toBeTruthy();

    expect(JSON.parse(window.localStorage.getItem(COUNTER_PREFERENCES_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ hostLang: "fr-FR" });
  });
});
