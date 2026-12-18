import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetEnvCache } from "@/lib/env";
import { GET } from "../status/route";
import { POST } from "./route";

const guard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/guard", () => ({ guardInferenceRoute: guard }));
const upstream = vi.fn();
const text = "Please come to room 12.";
const request = () => new Request("https://example.org/api/earbud/translate", { method: "POST" });
function reply(translation: string) {
  upstream.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({ translation }) } }] }));
}
describe("public earbud translation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("LLM_ROUTING_MODE", "reliable");
    vi.stubEnv("LLM_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_PRIMARY_MODEL", "nex-agi/nex-n2.5-mini:free");
    vi.stubEnv("OPENROUTER_DATA_COLLECTION", "deny");
    vi.stubEnv("OPENROUTER_API_KEY", "unit-test-fake-key");
    vi.stubGlobal("fetch", upstream);
    __resetEnvCache();
    guard.mockResolvedValue({ ok: true, body: { source: "en-US", target: "ko-KR", text } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    __resetEnvCache();
  });

  it("routes a single utterance to free models only, separately from private probes", async () => {
    const status = await (await GET()).json();
    expect(status.publicTranslation.available).toBe(true);
    expect(status.translation.available).toBe(false);
    expect(status.index.available).toBe(false);
    expect(JSON.stringify(status)).not.toContain("unit-test-fake-key");
    reply("12번 방으로 오세요.");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ translation: "12번 방으로 오세요." });
    const body = JSON.parse(upstream.mock.calls[0][1].body);
    expect([body.model, ...body.models].every((model: string) => model.endsWith(":free") || model === "openrouter/free")).toBe(true);
    expect(body.provider.data_collection).toBe("deny");
    expect(guard).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ requireSession: true }));
  });

  it.each([["OPENROUTER_PRIMARY_MODEL","openrouter/auto"],["OPENROUTER_DATA_COLLECTION","allow"],
    ["LLM_ALLOW_PAID_FALLBACK","true"],["APP_ACCESS_KEY","private-testing-deployment"],["OPENROUTER_API_KEY",""]])(
    "fails closed for %s", async (key, value) => {
      vi.stubEnv(key, value);
      expect((await (await GET()).json()).publicTranslation.available).toBe(false);
      expect((await POST(request())).status).toBe(503);
      expect(upstream).not.toHaveBeenCalled();
    });
  it("honors a refused session", async () => {
    guard.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await POST(request())).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each(["방으로 오세요.", text, "<script>12번 방</script>", ""])("withholds unsafe output %s", async (answer) => {
    reply(answer);
    expect((await POST(request())).status).toBe(422);
  });
  it("does not call a second service on quota errors", async () => {
    upstream.mockResolvedValueOnce(new Response("Rate limit", { status: 429 }));
    expect((await POST(request())).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
