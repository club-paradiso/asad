import { afterEach, expect, it, vi } from "vitest";
import { validTranslation } from "./validated";
import { ListenSession, type Turn } from "./listen-session";
import { conversationalPhrase, inferScene, type Scene } from "./conversation";
import { updateTurns } from "./TurnHistory";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each([
  ["Two tickets please.", "표 세 장 주세요."],
  ["Two people are waiting.", "세 사람이 기다리고 있어요."],
  ["I need two tickets.", "표 한 매가 필요해요."],
  ["It takes five minutes.", "삼 분 걸려요."],
  ["Please wait fifteen minutes.", "오십 분 기다려 주세요."],
  ["Meet me at Seoul Station.", "부산역에서 만나요."],
  ["Gimpo Airport", "인천국제공항"],
  ["I booked.", "예약 안 했어요."],
  ["My flight is KE123.", "제 항공편은 OZ123입니다."],
  ["The fee is 20 dollars.", "수수료는 20원입니다."],
  ["The appointment is on May 15.", "예약은 5월 16일입니다."],
])("rejects changed values in both directions for %s", (en, ko) => {
  expect(validTranslation(en, ko, "en-US", "ko-KR")).toBe(false);
  expect(validTranslation(ko, en, "ko-KR", "en-US")).toBe(false);
});

it.each([
  ["Two tickets please.", "표 두 장 주세요."],
  ["Two people are waiting.", "두 사람이 기다리고 있어요."],
  ["I need two tickets.", "표 두 매가 필요해요."],
  ["It takes five minutes.", "오 분 걸려요."],
  ["Two passengers.", "승객 두 분."],
  ["Two bags.", "가방 두 개."],
  ["Please wait fifteen minutes.", "15분 기다려 주세요."],
  ["I didn't book.", "예약 안 했어요."],
  ["My flight is KE123.", "제 항공편은 KE123입니다."],
  ["Meet me at Seoul Station.", "서울역에서 만나요."],
])("keeps equivalent translations of %s", (en, ko) => {
  expect(validTranslation(en, ko, "en-US", "ko-KR")).toBe(true);
  expect(validTranslation(ko, en, "ko-KR", "en-US")).toBe(true);
});

it.each<[Scene, string, string]>([
  ["auto", "My name is Jade Palmer.", "제 이름은 Jade Palmer입니다."],
  ["everyday", "The gate?", "대문이요?"], ["travel", "The gate?", "탑승구요?"],
  ["business", "The minutes?", "회의록이요?"], ["counter", "The original?", "원본이요?"],
  ["worship", "Let us pray.", "기도하겠습니다."], ["auto", "I’m gonna be late.", "늦을 것 같아요."],
])("matches the whole phrase in %s", (scene, en, ko) => {
  expect(conversationalPhrase(en, "en-US", "ko-KR", scene)).toBe(ko);
  expect(validTranslation(en, ko, "en-US", "ko-KR")).toBe(true);
  expect(conversationalPhrase(en + " 50", "en-US", "ko-KR", scene)).toBeUndefined();
  expect(conversationalPhrase(en, "fr-FR", "ko-KR", scene)).toBeUndefined();
});

it("uses just the prior topic locally, never sending earlier turns", async () => {
  expect(inferScene("church meeting")).toBe("auto");
  const network = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ translation: "비행기입니다." }));
  vi.stubGlobal("fetch", network);
  const ui = { result: vi.fn(), warning: vi.fn(), failed: vi.fn(), status: vi.fn(), partial: vi.fn() };
  const session = new ListenSession("en-US", "ko-KR", ui);
  session.submit("It's a flight.");
  session.submit("The gate?");
  await vi.waitFor(() => expect(ui.result).toHaveBeenCalledTimes(2));
  expect(ui.result.mock.calls[1][0].translation).toBe("탑승구요?");
  expect(network).toHaveBeenCalledOnce();
  session.submit("The gate?");
  await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(2));
  expect(JSON.parse(network.mock.calls[1][1].body as string))
    .toEqual({ source: "en-US", target: "ko-KR", text: "The gate?" });
  session.stop();
});

it("bounds the queue, keeps stale rows recoverable and retries in place without replaying over live audio", async () => {
  vi.useFakeTimers();
  const run = vi.fn().mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve("안녕하세요."), 8100)))
    .mockResolvedValue("다시 만나요.");
  let rows: Turn[] = [];
  const ui = { result: vi.fn(), warning: vi.fn(), failed: vi.fn(), status: vi.fn(), partial: vi.fn(),
    turn: (row: Turn) => { rows = updateTurns(rows, row); } };
  const session = new ListenSession("en-US", "ko-KR", ui, run);
  for (const line of ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"]) session.submit(line);
  await vi.advanceTimersByTimeAsync(8200);
  expect(rows.map(row => row.original)).toEqual(["Sixth", "Fifth", "Fourth", "Third", "Second"]);
  expect(rows.every(row => row.state === "missed")).toBe(true);
  session.submit("Second", rows[4]);
  await vi.advanceTimersByTimeAsync(10);
  expect(rows[4].answer?.translation).toBe("다시 만나요.");
  expect(ui.result).toHaveBeenCalledOnce();
  session.stop();
});

it("keeps the middle of a three-part utterance", async () => {
  const run = vi.fn().mockResolvedValue("번역했어요.");
  const ui = { result: vi.fn(), warning: vi.fn(), failed: vi.fn(), status: vi.fn(), partial: vi.fn() };
  const session = new ListenSession("en-US", "ko-KR", ui, run);
  const input = ["First", "Second", "Third"];
  input.forEach(line => session.submit(line));
  await vi.waitFor(() => expect(ui.result).toHaveBeenCalledTimes(3));
  expect(ui.result.mock.calls.map(([result]) => result.original)).toEqual(input);
  session.stop();
});
