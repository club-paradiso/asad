/**
 * The desk device's behaviour when a consultation ends.
 *
 * Covers the wiring rather than the mechanism: the visitor hanging up must take
 * the staff screen back to the app on its own, while "다음 손님" — which ends the
 * same session — must leave the staff member exactly where they are.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

// Spread the real module and override only what touches `navigator`. A
// hand-listed factory breaks the moment a component imports one more thing
// from this module, which is a test failure that says nothing about the
// behaviour under test.
vi.mock("@/providers/stt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/stt")>()),
  prefetchSttCredentials: vi.fn(async () => {}),
  getMicrophonePermissionState: vi.fn(async () => "prompt"),
  ensureMicrophonePermission: vi.fn(async () => "granted"),
}));

vi.mock("./useVoiceInput", () => ({
  useVoiceInput: () => ({
    supported: false,
    languageUnsupported: false,
    phase: "unavailable",
    listening: false,
    active: false,
    partial: "",
    failure: null,
    usedFallback: false,
    start: vi.fn(),
    stop: vi.fn(),
    dismissError: vi.fn(),
  }),
}));

import { CounterHostScreen } from "./CounterHostScreen";
import { clearHostResume } from "./resume";

const originalFetch = globalThis.fetch;

const sessionView = (overrides: Record<string, unknown> = {}) => ({
  code: "AC34",
  state: "active",
  hostLang: "ko-KR",
  guestLang: null,
  guestPresent: false,
  messages: [],
  seq: 0,
  ...overrides,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** POST creates a session; GET polls it; the poll body is swappable per test. */
function mockCounterApi(poll: () => Response) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/config")) return json({ counter: { provider: "Test" } });
    if (init?.method === "POST") {
      return json({ session: sessionView(), participantToken: "host-token" });
    }
    if (init?.method === "DELETE") return json({ ended: true });
    return poll();
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const openSession = async () => {
  render(<CounterHostScreen />);
  await act(async () => {
    // The label depends on whether this browser has been set up before.
    fireEvent.click(screen.getByRole("button", { name: /QR 코드 띄우기|새 민원 시작/ }));
  });
};

beforeEach(() => {
  replace.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
  // The resume store caches its snapshot; clear it through its own API so a
  // session opened by an earlier test is not adopted by the next render.
  clearHostResume();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

it.each([false, true])("keeps the provider in the QR privacy details and flags training when applicable (%s)", async (mayTrain) => {
  globalThis.fetch = async () => json({ counter: { provider: "OpenRouter", mayTrain, note: "Provider policy" } });
  render(<CounterHostScreen />);
  const summary = await screen.findByText(/외부 번역 및 개인정보 안내/);
  const details = summary.closest("details")!;
  expect(details.open).toBe(false);
  expect(summary.textContent).not.toContain("OpenRouter");
  expect(summary.textContent?.includes("학습에 사용될 수 있어요")).toBe(mayTrain);
  expect(screen.queryByText(/대화 내용이 OpenRouter로 전송돼요/)).toBeNull();
  fireEvent.click(summary);
  expect(details.open).toBe(true);
  expect(details.textContent).toContain("OpenRouter");
  expect(details.textContent).toContain("Provider policy");
});

it("keeps every staff language available without opening the optional settings", async () => {
  mockCounterApi(() => json({ session: sessionView() }));
  render(<CounterHostScreen />);
  const picker = screen.getByRole("combobox", { name: "내가 쓰는 언어" }) as HTMLSelectElement;
  fireEvent.change(picker, { target: { value: "vi-VN" } });
  expect(picker.value).toBe("vi-VN");
  expect(screen.getByRole("link", { name: /한 화면으로/ }).getAttribute("href")).toBe("/#express");
  expect(document.querySelector("details[open]")).toBeNull();
  expect(screen.getByRole("button", { name: /QR 코드 띄우기/ })).toBeTruthy();
  fireEvent.change(picker, { target: { value: "ko-KR" } });
});

describe("Counter Mode, staff side, when the conversation ends", () => {
  it("returns to the app by itself once the visitor has hung up", async () => {
    mockCounterApi(() => json({ error: "Session not found or expired." }, 404));

    await openSession();

    await screen.findByText("방문객과의 대화가 종료되었습니다");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("stays put when the staff member ends the session to take the next visitor", async () => {
    mockCounterApi(() => json({ session: sessionView() }));

    await openSession();
    await screen.findByText("QR 코드를 스캔해 주세요");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음 손님" }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    expect(replace).not.toHaveBeenCalled();
  });
});

describe("Counter Mode, staff side, on a private deployment", () => {
  it("asks for the access key once, then opens the session", async () => {
    let unlocked = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/config")) return json({ counter: { provider: "Test" } });
      if (url === "/api/session" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { accessKey?: string };
        unlocked = body.accessKey === "desk-key-1234";
        return json({ ok: unlocked }, unlocked ? 200 : 401);
      }
      if (url === "/api/counter/session" && init?.method === "POST") {
        return unlocked
          ? json({ session: sessionView(), participantToken: "host-token" }, 201)
          : json({ error: "This deployment is private." }, 401);
      }
      return json({ session: sessionView() });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await openSession();
    const input = await screen.findByLabelText("접근 키를 입력해 주세요");

    // A wrong key says so and keeps the prompt.
    fireEvent.change(input, { target: { value: "wrong-key" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "확인" }));
    });
    await screen.findByText("키가 맞지 않습니다. 관리자에게 확인해 주세요.");

    fireEvent.change(input, { target: { value: "desk-key-1234" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "확인" }));
    });

    await screen.findByText("QR 코드를 스캔해 주세요");
    expect(screen.queryByLabelText("접근 키를 입력해 주세요")).toBeNull();
  });
});

it("offers a separate offline conversation without losing the current QR session", async () => {
  mockCounterApi(() => json({ session: sessionView() }));
  await openSession();
  await screen.findByText("QR 코드를 스캔해 주세요");
  const connection = vi.spyOn(window.navigator, "onLine", "get");
  try {
    connection.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    const alternative = screen.getByRole("link", { name: /한 화면으로 대화하기/ });
    expect(alternative.getAttribute("href")).toBe("/#express");
    expect(alternative.getAttribute("target")).toBe("_blank");
    connection.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    expect(screen.queryByRole("link", { name: /한 화면으로 대화하기/ })).toBeNull();
    expect(screen.getByText("QR 코드를 스캔해 주세요")).toBeTruthy();
  } finally {
    connection.mockRestore();
  }
});
