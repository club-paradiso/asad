// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { ListenSession } from "@/features/earbud/listen-session";
import type { MicrophoneCaptureOptions } from "@/providers/stt/audio";
import { TinyPack } from "./provider";

const capture = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  input: undefined as MicrophoneCaptureOptions | undefined,
}));
vi.mock("@/providers/stt/audio", () => ({
  MicrophoneCapture: class {
    constructor(options: MicrophoneCaptureOptions) {
      capture.input = options;
    }
    start = capture.start;
    stop = capture.stop;
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  capture.input = undefined;
});

function setup(tag = "en-US", installed = true) {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: vi.fn() };
  const tiny = new TinyPack(tag, worker as unknown as Worker);
  const network = vi.fn();
  const browser = vi.fn();
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("SpeechRecognition", browser);
  const translate = vi.fn(async () => {
    throw Error("Unavailable");
  });
  const ui = {
    inputDetected: vi.fn(),
    result: vi.fn(),
    warning: vi.fn(),
    partial: vi.fn(),
    status: vi.fn(),
    failed: vi.fn(),
  };
  const session = new ListenSession(
    "en-US",
    "ko-KR",
    ui,
    installed ? translate : undefined,
    false,
    "auto",
    tiny,
  );
  return { worker, network, browser, translate, ui, session };
}

it("discards check audio, isolates private interim results, and never uploads on local pack failure", async () => {
  const { worker, network, browser, translate, ui, session } = setup();
  session.start({ checkOutput: true });
  await vi.waitFor(() => expect(ui.status).toHaveBeenCalledWith("듣는 중"));
  const frame = () => capture.input!.onFrame(new Int16Array(800).fill(1700).buffer);
  frame();
  expect(ui.inputDetected).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
  session.confirmOutput();
  frame();
  const id = worker.postMessage.mock.calls[0][0].id;
  worker.onmessage({ data: { id, partial: "Birds and flowers" } });
  expect(ui.partial).toHaveBeenCalledWith("Birds and flowers");
  expect(translate).not.toHaveBeenCalled();
  worker.onmessage({ data: { id, final: "Birds and flowers near the bridge." } });
  await vi.waitFor(() => expect(ui.warning).toHaveBeenCalledOnce());
  expect(translate).toHaveBeenCalledOnce();
  expect(ui.result).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(browser).not.toHaveBeenCalled();
  session.stop();
  await vi.waitFor(() => expect(capture.stop).toHaveBeenCalledOnce());
  worker.onmessage({ data: { id, final: "Another sentence." } });
  expect(translate).toHaveBeenCalledOnce();
});
it.each([
  ["ko-KR", true],
  ["en-US", false],
] as const)("refuses a mismatched or absent translation pack (%s, %s)", (tag, installed) => {
  const { session, network, browser, ui } = setup(tag, installed);
  session.start();
  expect(ui.failed).toHaveBeenCalledOnce();
  expect(capture.start).not.toHaveBeenCalled();
  expect(browser).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  session.stop();
});
