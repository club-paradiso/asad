// Opt-in real OPUS inference. ASAD_MODEL_ROOT mirrors <repo>/<revision>/<path>.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { track, stream } from "./audience/stream.mjs";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:3000";
const speech = process.env.ASAD_SPEECH_TEST === "1";
const cpu = speech && process.env.ASAD_NATIVE_TEST === "1";
const longTest = speech && process.env.ASAD_STREAM_AUDIO;
if (longTest) {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
  assert.ok(process.env.ASAD_MODEL_ROOT);
}
const folder = speech ? await mkdtemp(resolve(tmpdir(), "asad-speech-")) : null;
if (folder) {
  // Lead and trailing silence protect the fixture when browser microphone
  // permission and worklet attachment race. Do not repeat the same utterance.
  const src = await readFile("public/offline-v2/ko-check.wav");
  assert.equal(src.toString("ascii", 36, 40), "data");
  assert.equal(src.readUInt32LE(28), 32000);
  const padded = longTest
    ? await track(longTest, src)
    : Buffer.concat([src.subarray(0, 44), Buffer.alloc(32000), src.subarray(44), Buffer.alloc(64000)]);
  padded.writeUInt32LE(padded.length - 8, 4);
  padded.writeUInt32LE(padded.length - 44, 40);
  await writeFile(resolve(folder, "one.wav"), padded);
}
const browser = await chromium.launch(
  chromiumLaunchOptions(
    speech
      ? {
          args: [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--disable-background-networking",
            "--use-file-for-fake-audio-capture=" + resolve(folder, "one.wav") + "%noloop",
          ],
        }
      : {},
  ),
);
let mirror;
try {
  const context = await browser.newContext();
  const files = new Map();
  for (const path of ["src/providers/offline/models.json", "src/features/earbud/en-ko.json"]) {
    const json = JSON.parse(await readFile(path, "utf8"));
    for (const model of speech && json.speech ? [json.speech, json.translation] : [json.translation ?? json])
      for (const file of model.files)
        files.set(
          "https://huggingface.co/" + model.repo + "/resolve/" + model.revision + "/" + file.path,
          [model.repo, model.revision, file.path].join("/"),
        );
  }
  if (process.env.ASAD_MODEL_ROOT) {
    // Stream real weights. Base64-encoding an entire graph in the browser
    // control protocol can overflow the process on low-memory machines.
    mirror = createServer((request, response) => {
      const key = files.get("https://huggingface.co" + request.url);
      if (!key) return response.writeHead(404).end();
      console.log("loading", key);
      response.setHeader("access-control-allow-origin", "*");
      createReadStream(resolve(process.env.ASAD_MODEL_ROOT, key))
        .on("error", () => response.destroy())
        .pipe(response);
    });
    await new Promise((r) => mirror.listen(0, "127.0.0.1", r));
    await context.route("https://huggingface.co/**", (route) =>
      route.fulfill({
        status: 302,
        headers: {
          "access-control-allow-origin": "*",
          location: "http://127.0.0.1:" + mirror.address().port + new URL(route.request().url()).pathname,
        },
      }),
    );
  }
  if (speech)
    await context.addInitScript(() => {
      if (!window.AudioWorkletNode) return;
      const Capture = window.AudioWorkletNode;
      window.AudioWorkletNode = class extends Capture {
        constructor(...args) {
          super(...args);
          if (args[1] === "tong-yuck-capture")
            this.port.addEventListener("message", ({ data }) => {
              if (data instanceof Float32Array && data.some((n) => Math.abs(n) > 0.012)) {
                window.lastVoiceAt = Date.now();
                if (window.monitor) {
                  const { start, slot, last } = window.monitor;
                  last[Math.floor((window.lastVoiceAt - start) / slot)] = window.lastVoiceAt;
                }
              }
            });
        }
      };
    });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 160));
  });
  await page.goto(base + "/audience/host" + (cpu ? "?cpu=1" : ""));
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  const alert = page.locator("main [role=alert]");
  const blocked = [];
  const blockExternal = async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "127.0.0.2", "localhost"].includes(url.hostname)) return route.continue();
    blocked.push(url.host);
    return route.abort();
  };
  if (speech) {
    if (!process.env.ASAD_MODEL_ROOT) throw Error("Mirror required");
    await page
      .getByRole("button", { name: cpu ? /이 컴퓨터의 Whisper Base 연결/ : /한국어 기기 음성 인식 준비/ })
      .click();
    await page
      .getByRole("button", { name: cpu ? /Whisper Base 사용 중/ : /기기 음성 인식 사용 중/ })
      .or(alert)
      .waitFor({ timeout: 150000 });
    if (await alert.isVisible()) throw Error(await alert.innerText());
  }
  await page.getByRole("button", { name: /로컬 번역팩/ }).click();
  await page
    .getByText("동의하고 자막 공유 시작", { exact: true })
    .or(page.locator("main [role=alert]"))
    .waitFor({ timeout: 300000 });
  if (await alert.isVisible()) throw new Error(await alert.innerText());
  assert.equal(await page.getByRole("checkbox", { name: "송출 전 검토" }).isChecked(), true);
  if (speech) {
    await context.unroute("https://huggingface.co/**");
    await context.route("**/*", blockExternal);
    mirror.close();
    mirror = undefined;
  }
  await page.getByText("동의하고 자막 공유 시작", { exact: true }).click();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const link = await page.locator("a[target=_blank]").getAttribute("href");
  if (speech) {
    if (process.env.ASAD_LAN_ORIGIN) assert.equal(new URL(link).origin, process.env.ASAD_LAN_ORIGIN);
    await guest.route("**/*", blockExternal);
  }
  await guest.goto(link);
  await guest.getByLabel("Language").selectOption("en-US");
  if (longTest) {
    await stream({ browser, page, guest, link, blockExternal });
    assert.deepEqual(blocked, []);
  } else if (speech) {
    const started = Date.now();
    await page.getByRole("button", { name: "마이크 켜기" }).click();
    const draft = page.locator("section[aria-label='검토 대기'] textarea");
    await draft.first().or(alert).waitFor({ timeout: 60000 });
    if (await alert.isVisible()) throw Error(await alert.innerText());
    await page.getByRole("button", { name: "마이크 끄기" }).click();
    const voiceAt = await page.evaluate(() => window.lastVoiceAt);
    assert.ok(voiceAt >= started);
    console.log("Last voiced buffer to draft (ms)", Date.now() - voiceAt);
    const src = await draft.first().inputValue();
    const en = await draft.last().inputValue();
    console.log("Whisper to OPUS draft", Date.now() - started, src, en);
    assert.match(src, /공평|확실히/);
    assert.ok(en);
    await page.getByRole("button", { name: "승인하고 보내기" }).click();
    await guest.locator("section[aria-live=polite]").getByText(en, { exact: true }).waitFor();
    console.log("Last voiced buffer to reader including approval (ms)", Date.now() - voiceAt);
    console.log("Speech to LAN reader", Date.now() - started, "ms");
    assert.deepEqual(blocked, []);
  }
  const t = Date.now();
  await page.getByLabel("직접 보낼 문장").fill("지하철역이 어디인가요?");
  await page.getByRole("button", { name: "검토 대기열에 추가", exact: true }).click();
  await page.getByRole("button", { name: "승인하고 보내기" }).click();
  const caption = guest.locator("section[aria-live=polite]");
  await caption.getByText(/subway/i).waitFor();
  console.log("ko → en", Date.now() - t, "ms", await caption.innerText());
  await guest.locator("summary").click();
  await guest.locator("textarea").fill("What time does the bus leave?");
  const q = Date.now();
  await guest.getByRole("button", { name: "Send" }).click();
  const question = page.locator("article b").first();
  await page.locator("article b").filter({ hasText: /버스/ }).waitFor();
  const result = await question.innerText();
  assert.match(result, /버스/);
  console.log("en → ko", Date.now() - q, "ms", result);
  await page.getByRole("button", { name: "공유 종료" }).click();
  if (speech) assert.deepEqual(blocked, []);
  console.log("Real OPUS round trip passed");
} finally {
  mirror?.close();
  await browser.close();
  if (folder) await rm(folder, { recursive: true, force: true });
}
