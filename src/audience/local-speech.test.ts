// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/audience/speech/route";
import { recognizeHere } from "./local-speech";
const host = "http://127.0.0.1:3100";
const token = "A".repeat(48);
const relay = vi.fn(async () => Response.json({ text: "테스트" }));
const request = (headers: Record<string, string> = {}, size = 4) =>
  new Request(host + "/api/audience/speech", {
    method: "POST",
    body: new Uint8Array(size),
    headers: {
      origin: host,
      "content-type": "application/octet-stream",
      "content-length": String(size),
      "x-asad-speech": "ko-16000-f32le",
      ...headers,
    },
  });
beforeEach(() => {
  vi.stubEnv("ASAD_FIELD_TOKEN", token);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("ASAD_LOCAL_SPEECH", "1");
  vi.stubGlobal("fetch", relay);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("only relays a local opt-in request to the fixed address and never returns the credential", async () => {
  const r = await POST(request());
  expect(r.status).toBe(200);
  expect(r.headers.get("Cache-Control")).toContain("no-store");
  expect(await r.json()).toEqual({ text: "테스트" });
  expect(relay).toHaveBeenCalledWith(
    "http://127.0.0.1:18732/speech",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer " + token }),
      redirect: "error",
    }),
  );
});
it("fails closed on hosted, disabled, unauthenticated and nonlocal input", async () => {
  const cases: Record<string, string>[] = [
    { origin: "https://example.com" },
    { origin: "http://localhost:3100" },
    { origin: "" },
    { "x-asad-speech": "" },
    { "content-type": "text/plain" },
  ];
  for (const headers of cases) {
    expect((await POST(request(headers))).status).toBe(403);
  }
  for (const [name, value] of [
    ["VERCEL", "1"],
    ["ASAD_LOCAL_SPEECH", "0"],
    ["ASAD_FIELD_TOKEN", ""],
  ]) {
    const was = process.env[name];
    vi.stubEnv(name, value);
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv(name, was);
  }
  expect(relay).not.toHaveBeenCalled();
});
it("rejects oversized, truncated, misaligned and understated data before recognition", async () => {
  for (const [n, code] of [
    [896004, 413],
    [5, 400],
    [0, 413],
    [8, 400],
  ]) {
    expect((await POST(request({ "content-length": String(n) }))).status).toBe(code);
  }
  expect(relay).not.toHaveBeenCalled();
});
it("permits an empty probe, never echoes unexpected data or model errors", async () => {
  relay.mockResolvedValueOnce(Response.json({ text: "" }));
  expect((await POST(request({}, 0))).status).toBe(200);
  expect((await POST(request({}, 0))).status).toBe(503);
  relay.mockResolvedValueOnce(Response.json({ text: "원".repeat(501) }));
  expect((await POST(request())).status).toBe(503);
  relay.mockRejectedValueOnce(new Error("private data"));
  expect(await (await POST(request())).json()).toEqual({});
});
it("requires a loopback presenter page and explicit CPU selection before making a request", async () => {
  const s = new AbortController();
  for (const loc of [
    { hostname: "example.com", search: "?cpu=1" },
    { hostname: "localhost", search: "" },
  ]) {
    vi.stubGlobal("location", loc);
    await expect(recognizeHere(new Float32Array(3), s.signal)).rejects.toThrow();
  }
  expect(relay).not.toHaveBeenCalled();
  vi.stubGlobal("location", { hostname: "localhost", search: "?cpu=1" });
  await expect(recognizeHere(new Float32Array([0.5]), s.signal)).resolves.toBe("테스트");
  expect(relay).toHaveBeenCalledWith(
    "/api/audience/speech",
    expect.objectContaining({ mode: "same-origin", redirect: "error" }),
  );
});
