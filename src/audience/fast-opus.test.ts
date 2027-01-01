// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/audience/engine/route";
import { fastOpus } from "./fast-opus";
import { Publisher, type Channel, type Publication } from "./publisher";
import type { Mode } from "./modes";
import { Booth } from "./memory";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const text = "마을에서 기다리고 있습니다.";
const english = "I am waiting in the village.";
function session(review = true, mode: Mode = "general", fast = true, booth = new Booth()) {
  const push = vi.fn(async () => {});
  const channel: Channel = {
    reviewedOpus: vi.fn(async () => english),
    forward: vi.fn(async () => english),
    reverse: vi.fn(async () => text),
    dispose() {},
  };
  let last: Publication;
  const p = new Publisher(
    { host: "", room: "" },
    new Map([["en-US", channel]]),
    0,
    (v) => {
      last = v;
    },
    "ko-KR",
    push,
    review,
    true,
    [],
    booth,
    mode,
    fast,
  );
  const draft = async () => {
    await vi.waitFor(() => expect(last.draft).toBeDefined());
    return last.draft!;
  };
  return { p, channel, push, draft, status: () => last };
}

it("never publishes a quick draft without its own approval, including after correction", async () => {
  const { p, channel, push, draft } = session();
  p.add(text);
  const first = await draft();
  expect(channel.reviewedOpus).toHaveBeenCalledOnce();
  expect(channel.forward).not.toHaveBeenCalled();
  p.correct(1, "다른 마을에서 기다리고 있습니다.");
  const next = await draft();
  p.decide(first, first.translations);
  expect(push).not.toHaveBeenCalled();
  p.decide(next, next.translations);
  await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
  p.close();
});
it("keeps comparison, reverse and number checks private", async () => {
  const { p, channel, push, draft, status } = session();
  channel.reviewedOpus = vi.fn(async () => "Adults 3, children 2");
  channel.reserve = { ...channel, forward: vi.fn(async () => "Adults 2, children 3") };
  p.add("어른 2명, 어린이 3명");
  await draft();
  expect(channel.reverse).toHaveBeenCalledOnce();
  expect(channel.reserve.forward).toHaveBeenCalledOnce();
  expect(status().comparisons?.[0].reasons).toContain("대상별 수량·단위 대조");
  expect(push).not.toHaveBeenCalled();
  p.close();
});
it("rejects altered money and runs original OPUS then reserve if needed", async () => {
  const { p, channel, push, draft, status } = session();
  channel.reviewedOpus = vi.fn(async () => "The fee is 6000 won.");
  channel.forward = vi.fn(async () => "");
  channel.reserve = { ...channel, forward: vi.fn(async () => "The fee is 5000 won.") };
  p.add("수수료는 5000원입니다.");
  const d = await draft();
  expect(d.translations["en-US"]).toMatch(/5000/);
  expect(channel.forward).toHaveBeenCalledOnce();
  expect(channel.reserve.forward).toHaveBeenCalledOnce();
  expect(status().comparisons?.[0].reasons.join()).toMatch(/보조 엔진 사용/);
  expect(push).not.toHaveBeenCalled();
  p.close();
});
it("falls back to browser on service failure and never forwards cancelled work", async () => {
  const { p, channel, push, draft } = session();
  channel.reviewedOpus = vi.fn(async () => {
    throw Error("offline");
  });
  p.add(text);
  expect((await draft()).translations["en-US"]).toEqual(english);
  expect(channel.forward).toHaveBeenCalledOnce();
  p.close();
  const b = session();
  let stopped = false;
  b.channel.reviewedOpus = (_, s) =>
    new Promise((resolve) =>
      s.addEventListener("abort", () => {
        stopped = true;
        resolve("");
      }),
    );
  b.p.add(text);
  b.p.close();
  await new Promise((r) => setTimeout(r, 10));
  expect(stopped).toBe(true);
  expect(b.channel.forward).not.toHaveBeenCalled();
  expect(b.push).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});
it.each([
  [true, "medical", true],
  [true, "immigration", true],
  [false, "general", true],
  [true, "general", false],
] as const)("skips acceleration for review=%s mode=%s fast=%s", async (review, mode, fast) => {
  const { p, channel, push, draft } = session(review, mode, fast);
  p.add(text);
  if (review) {
    await draft();
    expect(push).not.toHaveBeenCalled();
  } else await vi.waitFor(() => expect(push).toHaveBeenCalledOnce());
  expect(channel.forward).toHaveBeenCalledOnce();
  expect(channel.reviewedOpus).not.toHaveBeenCalled();
  p.close();
});
it("respects assigned interpreters", async () => {
  const booth = new Booth();
  booth.human.add("en-US");
  const { p, channel, draft } = session(true, "general", true, booth);
  p.add(text);
  expect((await draft()).translations).toEqual({});
  expect(channel.reviewedOpus).not.toHaveBeenCalled();
  p.close();
});
it("restricts the optional route and preserves the default M2M address", async () => {
  const origin = "http://127.0.0.1:3100";
  const relay = vi.fn(async () => Response.json({ result: english }));
  vi.stubGlobal("fetch", relay);
  vi.stubEnv("ASAD_FIELD_TOKEN", "x".repeat(42));
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("ASAD_LOCAL_OPUS", undefined);
  const request = (target = "en-US", address = origin, quick = true) =>
    new Request(origin + "/api/audience/engine", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: address,
        ...(quick ? { "x-asad-opus": "local" } : {}),
      },
      body: JSON.stringify({ source: "ko-KR", target, text }),
    });
  expect((await POST(request())).status).toBe(503);
  vi.stubEnv("ASAD_LOCAL_OPUS", "1");
  expect((await POST(request("ja-JP"))).status).toBe(400);
  expect((await POST(request("en-US", "https://example.org"))).status).toBe(403);
  vi.stubEnv("VERCEL", "1");
  expect((await POST(request())).status).toBe(503);
  vi.stubEnv("VERCEL", undefined);
  expect(relay).not.toHaveBeenCalled();
  const r = await POST(request());
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(await r.json()).toEqual({ result: english });
  expect(relay).toHaveBeenCalledWith(
    "http://127.0.0.1:18733/translate",
    expect.objectContaining({ redirect: "error" }),
  );
  await POST(request("en-US", origin, false));
  expect(relay).toHaveBeenLastCalledWith("http://127.0.0.1:18731/translate", expect.anything());
});
it("never invokes a remote or non-opted-in presenter endpoint", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const [hostname, search] of [
    ["localhost", ""],
    ["example.org", "?cpu=1"],
  ]) {
    vi.stubGlobal("location", { hostname, search });
    await expect(fastOpus(text, new AbortController().signal)).rejects.toThrow();
  }
  expect(fetch).not.toHaveBeenCalled();
});
