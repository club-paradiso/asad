// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { POST } from "@/app/api/audience/route";
import { operate } from "./rooms";
import { HISTORY, type Keys, type View, type Caption } from "./protocol";
import { Publisher, translate } from "./publisher";

const create = () =>
  operate({ action: "create", source: "ko-KR", targets: ["en-US", "ja-JP"] }) as Promise<Keys>;
const view = (room: string, language = "en-US", version?: number) =>
  operate({ action: "view", room, language, version }) as Promise<View>;
const publish = (keys: Keys, seq: number, revision = 1) =>
  operate({
    ...keys,
    action: "publish",
    line: {
      seq,
      revision,
      original: "안녕",
      translations: { "en-US": "Hello " + revision, "ja-JP": "こんにちは" },
    },
  });
const ask = (room: string, text = "Why?") => operate({ room, action: "ask", text, language: "en-US" });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Audience rooms", () => {
  it("isolates private questions and returns only the requested language to 50 readers", async () => {
    const keys = await create();
    await Promise.all([publish(keys, 1), ask(keys.room), ask(keys.room, "When?")]);
    const listeners = await Promise.all(
      Array.from({ length: 50 }, (_, i) => view(keys.room, i % 2 ? "ja-JP" : "en-US")),
    );
    for (const [index, page] of listeners.entries()) {
      expect(page.lines).toEqual([
        { seq: 1, revision: 1, original: "안녕", text: index % 2 ? "こんにちは" : "Hello 1" },
      ]);
      expect(JSON.stringify(page)).not.toContain(keys.host);
      expect(page).not.toHaveProperty("inbox");
    }
    expect(await operate({ action: "inbox", ...keys })).toMatchObject({
      questions: [{ text: "Why?" }, { text: "When?" }],
    });
    expect((await view(keys.room, "ko-KR")).lines?.[0].text).toBe("안녕");
    expect((await view(keys.room, "en-US", 1)).lines).toBeUndefined();
  });
  it("rejects invalid host capabilities and concealed or excessive inputs", async () => {
    const keys = await create();
    for (const action of ["end", "inbox"]) {
      await expect(operate({ ...keys, host: keys.room, action })).rejects.toMatchObject({ status: 403 });
    }
    await expect(publish({ ...keys, host: keys.room }, 1)).rejects.toMatchObject({ status: 403 });
    await expect(ask(keys.room, "x".repeat(301))).rejects.toMatchObject({ status: 400 });
    await expect(view(keys.room, "fr-FR")).rejects.toMatchObject({ status: 400 });
    await expect(
      operate({
        ...keys,
        action: "publish",
        line: { seq: 1, revision: 1, original: "A", translations: {}, partial: "B" },
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(publish(keys, 2)).rejects.toMatchObject({ status: 409 });
  });
  it("keeps bounded history, updates in place and rejects replay after closure", async () => {
    const keys = await create();
    for (let seq = 1; seq <= HISTORY + 1; seq++) await publish(keys, seq);
    await publish(keys, 2, 3);
    await publish(keys, 2, 2);
    const result = await view(keys.room);
    expect(result.lines).toHaveLength(HISTORY);
    expect(result.lines?.[0].text).toBe("Hello 3");
    expect(result.version).toBe(HISTORY + 2);
    await operate({ ...keys, action: "end" });
    await expect(view(keys.room)).rejects.toMatchObject({ status: 410 });
    await expect(publish(keys, HISTORY + 2)).rejects.toMatchObject({ status: 410 });
  });
  it("requires a host heartbeat even when attendees remain active", async () => {
    vi.useFakeTimers();
    const { room } = await create();
    vi.advanceTimersByTime(80000);
    await ask(room);
    vi.advanceTimersByTime(10001);
    await expect(view(room)).rejects.toMatchObject({ status: 410 });
  });
  it("never implicitly enables shared storage on Vercel", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ASAD_AUDIENCE_REDIS", "0");
    await expect(create()).rejects.toMatchObject({ status: 503 });
  });
  it("protects the HTTP endpoint and applies the existing host access gate", async () => {
    const request = (origin: string, body: string) =>
      POST(
        new Request("https://asad.test/api/audience", {
          method: "POST",
          headers: { origin, host: "asad.test", "content-type": "application/json" },
          body,
        }),
      );
    expect((await request("https://outside.test", "{}")).status).toBe(403);
    expect((await request("https://asad.test", "a".repeat(50000))).status).toBe(413);
    vi.stubEnv("APP_ACCESS_KEY", "local-test-only");
    expect(
      (await request("https://asad.test", JSON.stringify({ action: "create", source: "ko-KR", targets: [] })))
        .status,
    ).toBe(403);
  });
});

describe("host-side fanout", () => {
  it("does one translation per language, ignores pre-consent history and propagates corrections", async () => {
    const keys = await create();
    const forward = vi.fn(async (text: string) => "EN " + text);
    const channels = new Map([["en-US", { forward, reverse: forward, dispose: vi.fn() }]]);
    const push = vi.fn((line: Caption) => operate({ action: "publish", ...keys, line }));
    const publisher = new Publisher(keys, channels, 1, vi.fn(), "ko-KR", push);
    const data = [
      { id: "before", text: "private", at: 1 },
      { id: "after", text: "안녕", at: 2 },
    ];
    publisher.ingest(data);
    publisher.ingest(data);
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    await Promise.all(Array.from({ length: 100 }, () => view(keys.room)));
    expect(forward).toHaveBeenCalledTimes(1);
    expect((await view(keys.room)).lines?.[0].text).toBe("EN 안녕");
    publisher.ingest([data[0], { ...data[1], text: "환영합니다" }]);
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(2));
    publisher.correct(1, "Welcome", "en-US");
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(3));
    expect(forward).toHaveBeenCalledTimes(2);
    expect((await view(keys.room)).lines).toEqual([
      { seq: 1, revision: 3, original: "환영합니다", text: "Welcome" },
    ]);
    publisher.close();
  });
  it("never transmits obsolete translations or queued work after close", async () => {
    const keys = await create();
    let resolve!: (value: string) => void;
    const wait = new Promise<string>((r) => {
      resolve = r;
    });
    const forward = vi.fn(async () => "fresh").mockReturnValueOnce(wait);
    const push = vi.fn(async (_line: Caption) => {});
    const publisher = new Publisher(
      keys,
      new Map([["en-US", { forward, reverse: forward, dispose: vi.fn() }]]),
      0,
      vi.fn(),
      "ko-KR",
      push,
    );
    publisher.add("먼저");
    publisher.correct(1, "새로");
    resolve("stale");
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push.mock.calls[0][0].translations["en-US"]).toBe("fresh");
    publisher.add("끝");
    publisher.close();
    await new Promise((r) => setTimeout(r, 20));
    expect(push).toHaveBeenCalledTimes(1);
  });
  it("withholds changed amounts and status codes for interpreter review", async () => {
    expect(await translate(async () => "Pay 15,000 won.", "150,000원을 내세요.", "ko-KR", "en-US")).toBe("");
    expect(await translate(async () => "Visa F-7", "비자 E-7", "ko-KR", "en-US")).toBe("");
  });
  it("rejects stale approvals and never publishes excluded speech", async () => {
    const keys = await create();
    const push = vi.fn(async (_line: Caption) => {});
    const updates = vi.fn();
    const publisher = new Publisher(keys, new Map(), 0, updates, "ko-KR", push, true);
    publisher.add("secret");
    publisher.add("public");
    await vi.waitFor(() => expect(updates.mock.lastCall?.[0].draft).toBeDefined());
    const stale = updates.mock.lastCall?.[0].draft;
    publisher.correct(1, "still secret");
    publisher.decide(stale, {});
    await vi.waitFor(() => expect(updates.mock.lastCall?.[0].draft?.original).toBe("still secret"));
    publisher.decide(updates.mock.lastCall?.[0].draft);
    await vi.waitFor(() => expect(updates.mock.lastCall?.[0].draft?.original).toBe("public"));
    expect(push).not.toHaveBeenCalled();
    publisher.decide(updates.mock.lastCall?.[0].draft, {});
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push.mock.calls[0][0]).toMatchObject({ seq: 1, original: "public" });
    publisher.close();
  });
  it("reuses only whole prepared phrases and withholds document mistranslations", async () => {
    const engine = vi.fn(async () => "Prepare your passport source.");
    expect(await translate(engine, "잠시만 기다려 주세요.", "ko-KR", "en-US")).toBe("One moment, please.");
    expect(engine).not.toHaveBeenCalled();
    expect(await translate(engine, "여권 원본을 준비해 주세요.", "ko-KR", "en-US")).toBe("");
  });
  it("retries a lost response without repeating the translation", async () => {
    const keys = await create();
    vi.useFakeTimers();
    const forward = vi.fn(async () => "Hello");
    const result = vi.fn();
    const push = vi.fn(async (line: Caption) => {
      await operate({ action: "publish", ...keys, line });
      if (push.mock.calls.length === 1) throw new Error("response lost");
    });
    const publisher = new Publisher(
      keys,
      new Map([["en-US", { forward, reverse: forward, dispose: vi.fn() }]]),
      0,
      result,
      "ko-KR",
      push,
    );
    publisher.add("안녕하세요");
    await vi.advanceTimersByTimeAsync(3000);
    expect(push).toHaveBeenCalledTimes(2);
    expect(forward).toHaveBeenCalledTimes(1);
    expect((await view(keys.room)).lines).toHaveLength(1);
    publisher.close();
  });
  it("does not label errors or simple echoes as translations", async () => {
    expect(await translate(async (text) => text, "A", "en-US", "ko-KR")).toBe("");
    expect(
      await translate(
        async () => {
          throw new Error();
        },
        "A",
        "en-US",
        "ko-KR",
      ),
    ).toBe("");
  });
});
