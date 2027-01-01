// Local, real model and rendered DOM A/B. No user microphone, transcript logs or external model fetches.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "../browser.mjs";
import { decodeWav } from "../asr-fleurs.mjs";

const [base = "http://127.0.0.1:3100", asr = "base", count = "2", folder] = process.argv.slice(2);
import { endpoint, perturb, summarize } from "../tinyasr/endpoint.mjs";
const root = process.env.ASAD_MODEL_ROOT;
const candidate = process.env.ASAD_AB_CANDIDATE;
const repeatStudy = process.env.ASAD_AB_REPEAT === "1";
const stock = process.env.ASAD_AB_STOCK === "1";
if (repeatStudy)
  assert.ok(
    asr === "tinyasr" &&
      !candidate &&
      !process.env.ASAD_AB_PREVIEW &&
      !process.env.ASAD_AB_LOAD &&
      !process.env.ASAD_AB_TEXT_FIRST,
  );
if (stock) assert.ok(candidate && (process.env.ASAD_AB_SCENARIO ?? "clean") === "clean");

const scenario = process.env.ASAD_AB_SCENARIO ?? "clean";
assert.ok(
  ["clean", "quiet", "noise", "echo", "fanout", "network", "adaptive", "continuous"].includes(scenario),
);
assert.ok(candidate || scenario === "clean");
const first = Number(process.env.ASAD_AB_FIRST ?? 0);
if (candidate) {
  assert.ok(asr === "tinyasr" && folder && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(candidate));
  assert.ok(Number.isInteger(first) && first >= 0 && first + Number(count) <= 100);
}
const finalPriority = asr === "tiny" && process.env.ASAD_AB_FINAL === "1";
assert.ok(root && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base));
assert.ok(["tiny", "base", "text", "tinyasr"].includes(asr));
const telegram = asr === "tinyasr";
const preview = telegram && process.env.ASAD_AB_PREVIEW === "1";
const reps = Number(count);
assert.ok(Number.isInteger(reps) && reps >= 1 && reps <= (candidate ? 100 : 24));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const clips = folder ? JSON.parse(await readFile(resolve(folder, "rows.json"))) : null;
const fixture = await readFile("public/offline-v2/ko-check.wav");
const files = new Map();
const { translation, speech } = JSON.parse(await readFile("src/providers/offline/models.json"));
for (const spec of [translation, speech, JSON.parse(await readFile("src/features/earbud/en-ko.json"))]) {
  for (const f of spec.files)
    files.set(
      "/" + spec.repo + "/resolve/" + spec.revision + "/" + f.path,
      resolve(root, spec.repo, spec.revision, f.path),
    );
}
if (telegram) {
  const assets = JSON.parse(await readFile("src/audience/tinyasr/assets.json"));
  for (const name of Object.keys(assets.assets)) {
    files.set(
      name.endsWith(".wasm")
        ? "/dkaraush/tinyasr/" + assets.code + "/web/" + name
        : "/TelegramMessenger/TinyASR/resolve/" + assets.revision + "/models/" + name,
      resolve(process.env.ASAD_TINY_ROOT, name),
    );
  }
}
const mirror = createServer((req, res) => {
  const path = files.get(req.url);
  if (!path) return res.writeHead(404).end();
  res.setHeader("Access-Control-Allow-Origin", "*");
  createReadStream(path)
    .on("error", () => res.destroy())
    .pipe(res);
});
const browser = await chromium.launch(
  chromiumLaunchOptions({
    args: [
      "--use-fake-device-for-media-stream",
      "--disable-background-networking",
      "--autoplay-policy=no-user-gesture-required",
    ],
  }),
);
const cdp = candidate ? await browser.newBrowserCDPSession() : null;
async function resources() {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const cpu = new Map(processInfo.map((p) => [p.id, p.cpuTime]));
  const rss = await Promise.all(
    processInfo.map(async (p) => {
      try {
        return (
          Number((await readFile("/proc/" + p.id + "/status", "utf8")).match(/VmRSS:\s+(\d+)/)[1]) / 1024
        );
      } catch {
        return 0;
      }
    }),
  );
  return { time: performance.now(), cpu, rss: rss.reduce((a, b) => a + b, 0) || null };
}
const workers = [];
try {
  await new Promise((r) => mirror.listen(0, "127.0.0.1", r));
  const context = await browser.newContext(
    repeatStudy ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {},
  );
  const unexpected = [];
  const local = (url) => ["localhost", "127.0.0.1", "127.0.0.2"].includes(url.hostname);
  const guard = (route) => {
    const u = new URL(route.request().url());
    if (local(u)) return route.continue();
    if (
      (u.origin === "https://huggingface.co" ||
        (telegram && u.origin === "https://raw.githubusercontent.com")) &&
      files.has(u.pathname)
    )
      return route.fulfill({
        status: 302,
        headers: {
          "access-control-allow-origin": "*",
          location: "http://127.0.0.1:" + mirror.address().port + u.pathname,
        },
      });
    unexpected.push(u.hostname);
    return route.abort();
  };
  await context.route("**/*", guard);
  await context.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data, ...rest) {
        if (window.trial && ["frame", "finish", "reset"].includes(data.action)) {
          const t = window.trial;
          t.maxQueue = Math.max(t.maxQueue ?? 0, ++t.depth);
          if (!this.measuring) {
            this.measuring = true;
            this.addEventListener("message", ({ data: r }) => {
              if (!r.ack || !window.trial) return;
              const t = window.trial;
              t.depth = Math.max(0, t.depth - 1);
              if (r.stats) {
                if (r.stats.stream !== undefined) t.streamMs = (t.streamMs ?? 0) + r.stats.stream;
                if (r.ack === "finish") {
                  t.workerWaitMs = r.stats.wait;
                  t.decodeMs = r.stats.decode;
                }
              }
            });
          }
        }
        if (window.trial && data.action === "finish") {
          const event = { kind: "tinyasr", start: Date.now() };
          window.trial.steps.push(event);
          const done = ({ data: r }) => {
            if (r.id !== data.id || (r.final === undefined && !r.error)) return;
            event.end = Date.now();
            event.failed = !!r.error;
            this.removeEventListener("message", done);
          };
          this.addEventListener("message", done);
        }
        if (window.trial && data.action === "run") {
          const t = window.trial;
          const kind =
            data.kind === "speech" ? "tiny" : data.spec.repo.startsWith("Xenova/") ? "forward" : "reverse";
          const event = { kind, start: Date.now() };
          t.steps.push(event);
          const done = ({ data: r }) => {
            if (r.id !== data.id || r.loading === false || r.ratio !== undefined) return;
            event.end = Date.now();
            event.compute = Math.round(r.ms ?? 0);
            event.failed = !!r.error;
            this.removeEventListener("message", done);
          };
          this.addEventListener("message", done);
        }
        return super.postMessage(data, ...rest);
      }
    };
    const raw = window.fetch.bind(window);
    window.fetch = async (url, options) => {
      const path = new URL(url instanceof Request ? url.url : url, location.href).pathname;
      if (
        window.trial &&
        path === "/api/audience" &&
        typeof options?.body === "string" &&
        JSON.parse(options.body).action === "publish"
      ) {
        const t = window.trial,
          start = Date.now();
        const response = await raw(url, options);
        t.publishMs = Date.now() - start;
        return response;
      }
      if (!window.trial || !["/api/audience/speech", "/api/audience/engine"].includes(path))
        return raw(url, options);
      const event = { kind: path.endsWith("speech") ? "base" : "native", start: Date.now() };
      window.trial.steps.push(event);
      try {
        const r = await raw(url, options);
        event.failed = !r.ok;
        return r;
      } catch (e) {
        event.failed = true;
        throw e;
      } finally {
        event.end = Date.now();
      }
    };
    const Capture = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Capture {
      constructor(...args) {
        super(...args);
        const t = window.trial;
        if (t && args[1] === "tong-yuck-capture")
          this.port.addEventListener("message", ({ data }) => {
            if (data instanceof Float32Array && data.some((x) => Math.abs(x) > 0.012)) t.voice = Date.now();
          });
      }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = (window.testAudio = new AudioContext());
      const track = audio.createBufferSource();
      const dest = audio.createMediaStreamDestination();
      const pcm = Uint8Array.from(atob(window.wave), (c) => c.charCodeAt(0));
      const buffer = audio.createBuffer(1, pcm.byteLength / 4, 16000);
      buffer.copyToChannel(new Float32Array(pcm.buffer), 0);
      track.buffer = buffer;
      track.connect(dest);
      await audio.resume();
      window.trial.playAt = Date.now() + 700;
      track.start(audio.currentTime + 0.7);
      return dest.stream;
    };
    document.addEventListener("DOMContentLoaded", () => {
      new MutationObserver(() => {
        if (
          window.trial &&
          !window.trial.draft &&
          document.querySelector('section[aria-label="검토 대기"] textarea')
        )
          window.trial.draft = Date.now();
      }).observe(document.body, { subtree: true, childList: true });
    });
  });
  async function setup(origin, low) {
    const h = await context.newPage();
    h.setDefaultTimeout(40000);
    h.on("pageerror", (e) => unexpected.push(e.name));
    const button = (name) => h.getByRole("button", { name, exact: typeof name === "string" });
    const ready = async (name, selector) => {
      await button(name).click();
      const alert = h.locator("main [role=alert]");
      await selector.or(alert).first().waitFor({ timeout: 200000 });
      if (await alert.count()) throw Error(await alert.first().innerText());
    };
    await h.goto(origin + "/audience/host?cpu=1");
    await h.waitForFunction(() => !!navigator.serviceWorker.controller);
    if (telegram) {
      if (low || repeatStudy) {
        await h.getByText("기기 성능 진단", { exact: true }).click();
        await h.getByLabel("진단 켜기", { exact: true }).check();
      }
      await button(/TinyASR 기기 음성인식 준비/).click();
      await button(/TinyASR 사용 중/).waitFor({ timeout: 180000 });
      if (low) {
        await h.getByText("TinyASR 지연 실험", { exact: true }).click();
        const toggle = h.getByLabel(
          scenario === "adaptive" ? "조용한 구간에서 종료 대기 단축" : "TinyASR 저부하 모드",
        );
        assert.equal(await toggle.isChecked(), false);
        await toggle.check();
      }
    }
    if (asr === "base") await ready(/Whisper Base 연결/, button(/Whisper Base 사용 중/));
    else if (asr === "tiny") await ready(/한국어 기기 음성 인식 준비/, button(/기기 음성 인식 사용 중/));
    const fast = h.getByRole("checkbox", { name: /한영 초안 가속/ });
    await ready(/로컬 번역팩/, fast);
    if (telegram) {
      const speculation = h.getByRole("checkbox", { name: /TinyASR 중간 원문 미리 번역/ });
      await speculation.waitFor();
      assert.equal(await speculation.isChecked(), false);
      if (preview) await speculation.check();
    }
    h.on("dialog", (d) => d.accept());
    return { h, fast, button, ready };
  }
  const control = await setup(base, false);
  const treatment = candidate ? await setup(candidate, !stock) : null;
  const { h, fast, button, ready } = control;
  const rows = [];
  // Optional separate, unloaded control before the voice runs. Split the two JSONL runs at their headers.
  if (asr !== "text" && process.env.ASAD_AB_TEXT_FIRST === "1") {
    console.log(
      JSON.stringify({
        asr: "text",
        load: 0,
        reps: 12,
        chromium: browser.version(),
        cores: await h.evaluate(() => navigator.hardwareConcurrency),
      }),
    );
    const { pairedText } = await import("./paired-text.mjs");
    await pairedText(h, fast, button, ready);
    assert.deepEqual(unexpected, []);
  }
  const load = Number(process.env.ASAD_AB_LOAD ?? 0);
  assert.ok(Number.isInteger(load) && load >= 0 && load <= 4);
  for (let i = 0; i < load; i++)
    workers.push(new Worker("let n=1;while(true){n=Math.sqrt(n+Math.random())}", { eval: true }));
  console.log(
    JSON.stringify({
      asr,
      load,
      reps,
      finalPriority,
      ...(telegram ? { preview } : {}),
      ...(candidate ? { scenario, first, stock } : {}),
      chromium: browser.version(),
      cores: await h.evaluate(() => navigator.hardwareConcurrency),
    }),
  );
  if (repeatStudy) {
    const { study } = await import("./repeat-study.mjs");
    await study(control, context);
    assert.deepEqual(unexpected, []);
  } else if (asr === "text") {
    const { pairedText } = await import("./paired-text.mjs");
    await pairedText(h, fast, button, ready);
    assert.deepEqual(unexpected, []);
  } else {
    for (let i = first; i < first + reps; i++) {
      const clip = clips?.[i];
      if (clips) assert.ok(clip && /^\d+\.wav$/.test(clip.path));
      const wav = clip ? await readFile(resolve(folder, clip.path)) : fixture;
      if (clip) assert.equal(sha(wav), clip.sha);
      let samples = decodeWav(wav);
      assert.ok(samples.length <= 14 * 16000);
      let reference = endpoint(samples);
      if (scenario === "continuous") {
        const other = clips[i + 1];
        assert.match(other.path, /^\d+\.wav$/);
        const raw = await readFile(resolve(folder, other.path));
        assert.equal(sha(raw), other.sha);
        const second = decodeWav(raw);
        const joined = new Float32Array(samples.length + second.length);
        joined.set(samples);
        joined.set(second, samples.length);
        samples = joined;
        reference = endpoint(samples);
      } else if (candidate) samples = perturb(samples, scenario, i);
      const pair = [];
      for (const accelerated of telegram && !candidate ? [false] : i % 2 ? [true, false] : [false, true]) {
        const { h, fast, button, ready } = treatment && accelerated ? treatment : control;
        await fast.setChecked(!candidate && accelerated);
        const review = h.getByRole("checkbox", { name: "송출 전 검토" });
        assert.ok(await review.isChecked());
        assert.equal(await review.isDisabled(), telegram || accelerated);
        await ready("동의하고 자막 공유 시작", h.locator("a[target=_blank]"));
        if (finalPriority) await h.getByRole("checkbox", { name: /확정 인식 우선/ }).setChecked(accelerated);
        const link = await h.locator("a[target=_blank]").getAttribute("href");
        assert.ok(local(new URL(link)));
        const openReader = async () => {
          const g = await browser.newPage({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
          await g.route("**/*", guard);
          if (candidate)
            await g.addInitScript(() => {
              const raw = window.fetch.bind(window);
              window.fetch = async (...args) => {
                const r = await raw(...args);
                if (String(args[0]).includes("/api/audience")) window.received = Date.now();
                return r;
              };
            });
          if (scenario === "network") {
            let poll = 0;
            await g.route("**/api/audience", async (route) => {
              const req = route.request().postDataJSON();
              if (req.action === "view") {
                await new Promise((resolve) => setTimeout(resolve, [60, 420, 180][poll++ % 3]));
                if (poll === 4) return route.abort();
              }
              return guard(route);
            });
          }
          await g.goto(link);
          await g.getByLabel("Language").selectOption("en-US");
          await g.evaluate(() => {
            const el = document.querySelector('section[aria-live="polite"]');
            new MutationObserver(() => {
              if (el.querySelector("small")?.textContent.trim() === "#1" && el.querySelector("div"))
                if (!window.arrived) {
                  window.arrived = Date.now();
                  window.renderMs = window.arrived - window.received;
                }
            }).observe(el, { childList: true, subtree: true, characterData: true });
          });
          return g;
        };
        const readers = await Promise.all(Array.from({ length: scenario === "fanout" ? 4 : 1 }, openReader));
        const g = readers[0];
        await h.evaluate(
          (wave) => {
            window.wave = wave;
            window.trial = { steps: [], depth: 0 };
          },
          Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64"),
        );
        const panel = h.locator('section[aria-label="검토 대기"]');
        const usage = candidate ? await resources() : null;
        const start = Date.now();
        await button("마이크 켜기").click();
        const seen = await panel.waitFor({ timeout: samples.length / 16 + 45000 }).then(
          () => true,
          (e) => {
            if (e.name === "TimeoutError") return false;
            throw e;
          },
        );
        // Never time an early fragment against an unfinished file.
        await h.waitForTimeout(Math.max(0, start + 850 + samples.length / 16 - Date.now()));
        if (await button("마이크 끄기").isVisible()) await button("마이크 끄기").click();
        const t = await h.evaluate(async () => {
          await window.testAudio.close();
          return window.trial;
        });
        const peak = t.voice;
        if (candidate) t.voice = reference.end === null ? null : t.playAt + reference.end;
        const row = {
          i,
          clip: sha(wav),
          accelerated,
          ...(candidate
            ? {
                durationMs: samples.length / 16,
                signal: reference.kind,
                peakOffset: peak && t.voice ? peak - t.voice : null,
                workerWaitMs: t.workerWaitMs,
                decodeMs: t.decodeMs,
                streamMs: t.streamMs,
                maxQueue: t.maxQueue,
              }
            : {}),
          steps: t.steps.map(({ kind, start, end, compute, failed }) => ({
            kind,
            offset: start - t.voice,
            ms: end ? end - start : null,
            compute,
            failed,
          })),
        };
        if (telegram && !preview && row.steps.filter((s) => s.kind === asr).length === 1) {
          const final = row.steps.find((s) => s.kind === asr);
          if (final.ms != null && final.offset != null)
            assert.ok(!row.steps.some((s) => s.kind === "forward" && s.offset < final.offset));
        }
        const approve = button("승인하고 보내기");
        const src = seen ? await panel.locator("textarea").first().inputValue() : "";
        const en = seen ? await panel.locator("textarea").last().inputValue() : "";
        pair.push({ src, en });
        for (const reader of readers) assert.ok(!(await reader.evaluate(() => window.arrived)));
        const finals = row.steps.filter((s) => s.kind === asr);
        const final = finals.at(-1);
        if (
          !seen ||
          !t.voice ||
          !t.draft ||
          t.draft < t.voice ||
          !final?.ms ||
          (telegram && (finals.length !== 1 || final.failed)) ||
          final.offset < 0 ||
          (asr === "base" && finals.length !== 1) ||
          (asr === "tiny" && (finals.length > 2 || (finals.length === 2 && finals[0].offset >= 0))) ||
          (finalPriority && accelerated && finals.length !== 1) ||
          (await h.locator("main [role=alert]").count())
        )
          row.status = !candidate
            ? "missing-or-ambiguous"
            : !t.voice
              ? reference.kind
              : !final
                ? "missing-asr"
                : finals.length !== 1
                  ? "multiple"
                  : final.offset < 0
                    ? "early"
                    : !seen
                      ? "missing-draft"
                      : "ambiguous";
        else {
          row.draftMs = t.draft - t.voice;
          if (candidate) {
            row.sealMs = final.offset;
            row.finalMs = final.offset + final.ms;
            row.translationMs = row.draftMs - row.finalMs;
          }
          if (!en || !(await approve.isEnabled())) row.status = "held";
          else {
            const before = Date.now();
            await approve.click();
            const arrivals = await Promise.all(
              readers.map(async (reader) => {
                await reader.waitForFunction(() => !!window.arrived);
                const actual = await reader.locator('section[aria-live="polite"] div').first().innerText();
                assert.ok(actual === en, "Unexpected caption");
                return reader.evaluate(() => window.arrived);
              }),
            );
            const arrival = Math.max(...arrivals);
            row.readerMs = arrival - t.voice;
            row.afterClickMs = arrival - before;
            row.status = "delivered";
            if (candidate) {
              row.peakReaderMs = peak && final.offset >= peak - t.voice ? arrival - peak : null;
              row.publishMs = await h.evaluate(() => window.trial.publishMs);
              row.readerRenderMs = await g.evaluate(() => window.renderMs);
            }
          }
        }
        if (pair.length === 2) {
          row.sameSource = !!src && pair[0].src === src;
          row.sameDraft = !!en && pair[0].en === en;
        }
        if (usage) {
          const end = await resources();
          row.cpuPercent =
            (100000 *
              [...end.cpu].reduce((a, [pid, v]) => a + Math.max(0, v - (usage.cpu.get(pid) ?? 0)), 0)) /
            (end.time - usage.time);
          row.rssMiB = end.rss;
          row.forwardRuns = row.steps.filter((s) => s.kind === "forward").length;
        }
        rows.push(row);
        console.log(JSON.stringify(row));
        await h.evaluate(() => {
          window.trial = null;
        });
        await button("공유 종료").click();
        await Promise.all(readers.map((reader) => reader.close()));
        await fast.waitFor();
        if (!candidate && rows.length % 12 === 0 && rows.length < reps * (telegram ? 1 : 2))
          await h.waitForTimeout(61000);
      }
    }
    assert.deepEqual(unexpected, []);
    if (candidate) {
      assert.equal(rows.length, 2 * reps);
      for (const arm of [false, true])
        console.log(
          JSON.stringify({ arm, load, first, ...summarize(rows.filter((r) => r.accelerated === arm)) }),
        );
    }
    for (const accelerated of candidate ? [] : telegram ? [false] : [false, true]) {
      const a = rows.filter((r) => r.accelerated === accelerated);
      const values = a.flatMap((r) => (r.status === "delivered" ? [r.readerMs] : [])).sort((x, y) => x - y);
      const n = values.length;
      console.log(
        JSON.stringify({
          accelerated,
          attempts: a.length,
          n,
          within2s: values.filter((x) => x <= 2000).length,
          p50: n ? (values[(n - 1) >> 1] + values[n >> 1]) / 2 : null,
          p95: values[Math.ceil(n * 0.95) - 1] ?? null,
          nativeOK: a.filter((r) => r.steps.some((s) => s.kind === "native" && !s.failed && s.ms != null))
            .length,
        }),
      );
    }
    if (!telegram)
      assert.ok(
        rows.some(
          (r) =>
            r.accelerated &&
            r.status === "delivered" &&
            r.steps.some((s) => s.kind === "native" && !s.failed),
        ),
      );
    if (telegram && !candidate) assert.equal(rows.length, reps);
    assert.ok(
      rows.some(
        (r) => !r.accelerated && r.status === "delivered" && r.steps.some((s) => s.kind === "forward"),
      ),
    );
  }
} finally {
  await Promise.all(workers.map((w) => w.terminate()));
  mirror.close();
  await browser.close();
}
