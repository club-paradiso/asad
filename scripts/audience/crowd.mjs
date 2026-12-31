// Actual local browser renderers. All translations are pre-supplied fixtures.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "../browser.mjs";
const base = process.argv[2] ?? "http://127.0.0.1:3100";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const n = 50,
  rounds = 10;
const post = async (command) => {
  const r = await fetch(base + "/api/audience", {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify(command),
  });
  assert.equal(r.status, 200);
  return r.json();
};
const browser = await chromium.launch(
  chromiumLaunchOptions({
    args: [
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  }),
);
const readers = [],
  errors = [],
  latencies = [];
const { room, host } = await post({ action: "create", source: "ko-KR", targets: ["en-US"] });
const ping = setInterval(
  () => post({ room, host, action: "inbox" }).catch((e) => errors.push(String(e))),
  18000,
);
try {
  for (let i = 0; i < n; i += 5) {
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const p = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
        p.setDefaultTimeout(40000);
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("crash", () => errors.push("crash"));
        p.on("response", (r) => {
          if (r.url().endsWith("/api/audience") && !r.ok()) errors.push(String(r.status()));
        });
        await p.goto(base + "/audience#" + room);
        await p.getByLabel("Language").selectOption("en-US");
        await p.evaluate(() => {
          const el = document.querySelector("section[aria-live=polite]");
          window.samples = {};
          new MutationObserver(() => {
            const text = el.querySelector("div")?.textContent;
            if (text) window.samples[text] ??= Date.now();
          }).observe(el, { subtree: true, childList: true, characterData: true });
        });
        readers.push(p);
      }),
    );
    console.log("connected", readers.length);
  }
  for (let seq = 1; seq <= rounds; seq++) {
    const text = "Caption " + seq;
    const start = Date.now();
    await post({
      room,
      host,
      action: "publish",
      line: { seq, revision: 1, original: "자막 " + seq, translations: { "en-US": text } },
    });
    await Promise.all(
      readers.map(async (p) => {
        await p.waitForFunction((t) => !!window.samples[t], text, { polling: 180, timeout: 20000 });
        const seen = await p.evaluate((t) => window.samples[t], text);
        assert.ok(seen >= start);
        latencies.push(seen - start);
      }),
    );
    // Vary inter-arrival times so reads don't always coincide with the poll boundary.
    await new Promise((r) => setTimeout(r, (seq * 487) % 1400));
  }
  for (const base of [0, 1])
    await post({
      action: "notice",
      room,
      host,
      base,
      check: true,
      details: {
        time: base ? "15:30" : "15:00",
        spot: base ? "east" : "main",
        date: "",
        desk: "",
        floor: "",
        won: "",
        noPhoto: false,
      },
    });
  const waitCounts = async (expected) => {
    for (let n = 0; n < 75; n++) {
      const { counts } = await post({ action: "inbox", room, host });
      if (Object.entries(expected).every(([k, v]) => counts[k] === v)) return counts;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw Error("Did not observe expected totals " + JSON.stringify(expected));
  };
  await waitCounts({ seen: n });
  await Promise.all(
    readers.map(async (p, i) => {
      if (i >= 42) return;
      await p.getByRole("button", { name: i < 30 ? /East gate/ : i < 37 ? /Main gate/ : /Not sure/ }).click();
    }),
  );
  const counts = await waitCounts({ new: 30, old: 7, unknown: 5, seen: 8 });
  const moved = readers.slice(-8);
  await Promise.all(moved.map((p) => p.getByLabel("Language").selectOption("ko-KR")));
  const waitGroup = async () => {
    for (let i = 0; i < 80; i++) {
      const { groups } = await post({ action: "inbox", room, host });
      if (groups.length === 2 && groups.find((g) => g.language === "ko-KR")?.counts.seen === 8) return groups;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw Error("Missing language updates");
  };
  const groups = await waitGroup();
  await post({ action: "remind", room, host, language: "ko-KR", round: 0, rev: 2 });
  await Promise.all(moved.map((p) => p.locator('[data-reminder="1"]').waitFor()));
  await Promise.all(
    readers.slice(0, 42).map(async (p) => assert.equal(await p.locator("[data-reminder]").count(), 0)),
  );
  await Promise.all(moved.map((p) => p.getByRole("button", { name: /15:30.*동문/ }).click()));
  const after = await waitCounts({ new: 38, old: 7, unknown: 5, seen: 0 });
  assert.deepEqual(errors, []);
  assert.equal(latencies.length, n * rounds);
  latencies.sort((a, b) => a - b);
  const pct = (q) => latencies[Math.ceil(q * latencies.length) - 1];
  console.log(
    JSON.stringify({
      contexts: n,
      rounds,
      counts,
      groups,
      after,
      events: latencies.length,
      medianMs: pct(0.5),
      p95Ms: pct(0.95),
      maxMs: pct(1),
      errors,
    }),
  );
} finally {
  clearInterval(ping);
  await post({ action: "end", room, host });
  await browser.close();
}
