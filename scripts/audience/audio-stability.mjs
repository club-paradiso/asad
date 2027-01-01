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
const cdp = telegram ? await browser.newBrowserCDPSession() : null;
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
  const context = await browser.newContext();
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
      if (telegram) {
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

  const low = process.env.SOAK_LOW==="1";
  const {h,ready,button,fast}=await setup(base,low);
  await fast.setChecked(false);
  await ready("동의하고 자막 공유 시작",h.locator("a[target=_blank]"));
  const chunks=[];
  for(const clip of clips.slice(0,36)){
   const bytes=await readFile(resolve(folder,clip.path));
   assert.equal(sha(bytes),clip.sha);
   const pcm=decodeWav(bytes);
   chunks.push(Buffer.from(pcm.buffer,pcm.byteOffset,pcm.byteLength),Buffer.alloc(8000*4));
  }
  const combined=Buffer.concat(chunks);
  const ms=combined.length/64;
  await h.evaluate((wave)=>{
    window.wave=wave;
    window.trial={steps:[],depth:0,skipped:0};
    setInterval(()=>{
      const b=Array.from(document.querySelectorAll("button")).find(el=>el.textContent.trim()==="건너뛰기");
      if(b&&!b.disabled){b.click(); window.trial.skipped++}
    },150);
  },combined.toString("base64"));
  const initial=await resources();
  await button("마이크 켜기").click();
  await h.waitForFunction(()=>!!window.trial.playAt);
  const t0=await h.evaluate(()=>window.trial.playAt);
  const samples=[];
  while(Date.now()-t0<ms+10000){
   await h.waitForTimeout(10000);
   const r=await resources();
   samples.push({at:Date.now()-t0,rss:r.rss});
   console.log("progress",samples.at(-1).at);
  }
  assert.ok(await button("마이크 끄기").isVisible());
  await button("마이크 끄기").click();
  const end=await resources();
  await h.waitForTimeout(2500);
  const summary=await h.evaluate(async()=>{
    await window.testAudio.close();
    const t=window.trial;
    return {skipped:t.skipped,maxQueue:t.maxQueue,finish:t.steps.filter(s=>s.kind==="tinyasr").length,
        incomplete:t.steps.filter(s=>!s.end).length,failures:t.steps.filter(s=>s.failed).length,sent:!!t.publishMs};
  });
  console.log(JSON.stringify({stability:summary,elapsed:ms,low,samples}));
  if(!await button("JSON 내보내기").isVisible())await h.getByText("기기 성능 진단",{exact:true}).click();
  await button("JSON 내보내기").waitFor();
  const dl=h.waitForEvent("download");
  await button("JSON 내보내기").click();
  const meter=JSON.parse(await readFile(await (await dl).path(),"utf8"));
  for(const v of Object.values(meter.stats))assert.ok(Object.values(v).every(Number.isFinite));
  const cpuPercent=100000*[...end.cpu].reduce((sum,[pid,v])=>sum+Math.max(0,v-(initial.cpu.get(pid)??0)),0)/(end.time-initial.time);
  console.log(JSON.stringify({low,ms,samples,cpuPercent,summary,meter}));
  assert.deepEqual(unexpected,[]);
  assert.ok(!summary.sent&&summary.skipped&&summary.finish&&meter.stats.forward.n);
  await button("공유 종료").click();
}finally{mirror.close();await browser.close()}
