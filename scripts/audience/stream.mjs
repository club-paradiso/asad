// Only for the local end-to-end fixture, with non-personal public audio.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { webkit, devices } from "playwright";
import assert from "node:assert/strict";
import { decodeWav } from "../asr-fleurs.mjs";
const slot = 36000;
const digest = (data) => createHash("sha256").update(data).digest("hex");
export async function track(folder, header) {
  const meta = await readFile(resolve(folder, "rows.json"));
  assert.equal(digest(meta), "90155b11ef9c2acce19ef779610cb65c56edc4090831bf52977d81055a851651");
  const rows = JSON.parse(meta);
  assert.equal(rows.length, 24);
  // Allow the device to keep playing silence while Playwright completes its
  // final wait and turns the microphone off. End-of-file is not a 25th clip.
  const result = Buffer.alloc(44 + (slot * rows.length + 12000) * 32);
  header.copy(result, 0, 0, 44);
  for (const [i, row] of rows.entries()) {
    const b = await readFile(resolve(folder, row.path));
    assert.equal(digest(b), row.sha);
    const samples = decodeWav(b);
    assert.ok(samples.length <= 14 * 16000);
    for (let j = 0; j < samples.length; j++) {
      result.writeInt16LE(
        Math.round(Math.min(1, Math.max(-1, samples[j])) * 32767),
        44 + 32 * (slot * i + 2000) + j * 2,
      );
    }
  }
  return result;
}
export async function stream({ browser, page, guest, link, blockExternal }) {
  const mobile = await webkit.launch();
  const errors = [],
    readers = [guest],
    events = [],
    drafts = [];
  try {
    for (let i = 1; i < 50; i += 5) {
      await Promise.all(
        Array.from({ length: Math.min(5, 50 - i) }, async (_, j) => {
          const phone = i + j <= 5;
          const p = await (phone ? mobile : browser).newPage({
            ...(phone ? devices["iPhone 13"] : { viewport: { width: 390, height: 844 } }),
            serviceWorkers: "block",
          });
          p.setDefaultTimeout(50000);
          await p.route("**/*", blockExternal);
          assert.equal((await p.goto(link))?.status(), 200);
          await p.getByLabel("Language").selectOption("en-US");
          readers.push(p);
        }),
      );
      console.log("stream readers", readers.length);
    }
    assert.equal(readers.length, 50);
    for (const p of [page, ...readers]) {
      p.on("crash", () => errors.push("crash"));
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("response", (r) => {
        if (r.url().includes("/api/audience") && !r.ok()) errors.push(r.status());
      });
    }
    await Promise.all(
      readers.map((p) =>
        p.evaluate(() => {
          const el = document.querySelector("section[aria-live=polite]");
          window.observed = [];
          new MutationObserver(() => {
            const n = parseInt(el.querySelector("small")?.textContent?.slice(1), 10);
            if (n > 0) window.observed[n] ??= { at: Date.now(), text: el.querySelector("div")?.textContent };
          }).observe(el, { subtree: true, childList: true, characterData: true });
        }),
      ),
    );
    const panel = page.locator("section[aria-label='검토 대기']");
    const start = await page.evaluate((slot) => {
      window.monitor = { start: Date.now(), slot, last: {} };
      return window.monitor.start;
    }, slot);
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    while (Date.now() - start < 24 * slot) {
      const ready = await panel.waitFor({ timeout: 1200 }).then(
        () => true,
        (e) => {
          if (e.name === "TimeoutError") return false;
          throw e;
        },
      );
      if (!ready) {
        assert.ok(await page.getByRole("button", { name: "마이크 끄기" }).isVisible());
        continue;
      }
      const draft = Date.now();
      const voice = await page.evaluate(() => window.lastVoiceAt);
      assert.ok(voice >= start);
      const n = Math.floor((voice - start) / slot);
      const en = await panel.locator("textarea").last().inputValue();
      const button = panel.getByRole("button", { name: "승인하고 보내기" });
      const held = !(await button.isEnabled());
      const row = { slot: n, at: draft, held };
      drafts.push(row);
      if (held) {
        await panel.getByRole("button", { name: "건너뛰기" }).click();
        console.log("held", JSON.stringify(row));
        continue;
      }
      const before = Date.now(),
        seq = events.length + 1;
      await button.click();
      await Promise.all(
        readers.map((p) =>
          p.waitForFunction((k) => !!window.observed[k], seq, { polling: 250, timeout: 20000 }),
        ),
      );
      const deliveries = await Promise.all(
        readers.map(async (p) => {
          const observed = await p.evaluate((k) => window.observed[k], seq);
          assert.equal(observed.text, en);
          return observed.at;
        }),
      );
      const event = {
        row,
        deliveries,
        approvalToScreenMs: deliveries.map((t) => t - before),
      };
      events.push(event);
      console.log("approved", seq, "slot", n, "delivery", Math.max(...event.approvalToScreenMs));
    }
    await page.getByRole("button", { name: "마이크 끄기" }).click();
    // A clip may be split at pauses. Count every delivery, but only the
    // last draft after each clip's final voiced buffer can measure tail latency.
    const last = await page.evaluate(() => window.monitor.last);
    const windowKeys = Object.keys(last).map(Number);
    const captured = windowKeys.filter((n) => n >= 0 && n < 24);
    const final = [...new Map(drafts.map((d) => [d.slot, d])).values()];
    const measurable = final.filter((d) => d.slot >= 0 && d.slot < 24 && d.at >= last[d.slot]);
    const delivered = events.filter((e) => measurable.includes(e.row));
    const pressure = await page.locator("main [role=alert]").allTextContents();
    const pct = (a, q) => a.sort((x, y) => x - y)[Math.ceil(q * a.length) - 1];
    const timings = (a) => ({
      n: a.length,
      p50: pct(a, 0.5),
      p95: pct(a, 0.95),
      max: pct(a, 1),
      within2s: a.filter((t) => t <= 2000).length,
    });
    const stats = {
      elapsedMs: Date.now() - start,
      clips: 24,
      chromium: 45,
      webkitMobile: 5,
      drafts: drafts.length,
      withVoice: captured.length,
      outsideWindow: windowKeys.filter((n) => n < 0 || n >= 24),
      lastBufferOffsetsMs: captured.map((n) => last[n] - start - slot * n),
      withoutPostVoiceDraft: 24 - measurable.length,
      lastDraftHeld: measurable.filter((d) => d.held).length,
      measuredFinalCaptions: delivered.length,
      slotsWithDraft: new Set(drafts.map((d) => d.slot)).size,
      slotsWithApproval: new Set(events.map((e) => e.row.slot)).size,
      draftMs: timings(measurable.map((e) => e.at - last[e.slot])),
      approved: events.length,
      readerMs: timings(delivered.flatMap((e) => e.deliveries.map((t) => t - last[e.row.slot]))),
      approvalToScreenMs: timings(events.flatMap((e) => e.approvalToScreenMs)),
      pressure,
      errors,
    };
    console.log(JSON.stringify(stats));
    assert.deepEqual(errors, []);
    // Require every intended clip window, not merely 24 distinct keys.
    assert.deepEqual(
      captured,
      Array.from({ length: 24 }, (_, i) => i),
    );
    assert.ok(drafts.every((d) => d.slot >= 0 && d.slot < 24));
    assert.ok(stats.readerMs.n > 0);
    assert.ok(stats.readerMs.n === 50 * stats.measuredFinalCaptions);
    assert.equal(stats.approvalToScreenMs.n, 50 * stats.approved);
  } finally {
    await mobile.close();
    await Promise.all(
      readers.filter((p) => p !== guest && p.context().browser() === browser).map((p) => p.context().close()),
    );
  }
}
