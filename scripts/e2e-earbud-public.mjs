// Start a local production build with the mock public-free environment in
// docs/earbud-mode.md. Speech APIs and responses are simulated, never billed.
import { strict as assert } from "node:assert";
import { chromium, webkit, devices } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? chromiumLaunchOptions() : { executablePath: engine.executablePath() });
  try {
    const iphone = engine === webkit;
    const page = await browser.newPage({ ...(iphone ? devices["iPhone 15"] : {}), serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "ko-KR" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => {
      window.spoken = [];
      window.rates = [];
      window.routes = [];
      Object.defineProperty(navigator, "audioSession", { value: { type: "auto", state: "active" } });
      window.starts = 0;
      window.stops = 0;
      const recognition = class {
        start() {
          window.starts++;
          if (window.denyMic) return this.onerror({ error: "not-allowed" });
          window.mic = this;
          this.onstart();
        }
        stop() { window.stops++; window.mic = null; this.onend(); }
        emit(text, final = true) {
          this.onresult({ resultIndex: 0, results: [{ isFinal: final, length: 1, 0: { transcript: text, confidence: 0.99 } }] });
        }
      };
      Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: undefined });
      Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: recognition });
      Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {
        constructor(text) { this.text = text; }
      } });
      Object.defineProperty(window, "speechSynthesis", { value: {
        cancel() {}, resume() {}, getVoices: () => [{ lang: "ko-KR" }, { lang: "en-US" }],
        speak(u) {
          window.routes.push([navigator.audioSession.type, !!window.mic, u.voice?.lang]);
          if (window.failVoice) return u.onerror({error: "not-allowed"});
          window.spoken.push([u.text, u.lang]);
          window.rates.push(u.rate);
          setTimeout(() => { u.onstart?.(); u.onend?.(); }, 15);
        },
      } });
    });
    const sent = [];
    let tryAgain = false;
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/earbud/translate", async route => {
      const body = route.request().postDataJSON();
      if (body.prepare) return route.fulfill({ json: { ready: true } });
      sent.push(body);
      if (body.text === "Wait for me.") await hold;
      if (body.text === "Repeat the last sentence." && !tryAgain) {
        tryAgain = true;
        return route.fulfill({ status: 422, json: { error: "withheld" } });
      }
      const translation = body.text === "Repeat the last sentence." ? "마지막 문장을 반복해 주세요." :
        body.text === "Lost 25." ? "분실했어요." : body.target === "en-US" ? "Where is the station?" : "기차가 곧 와요.";
      await route.fulfill({ json: { translation, via: "ASAD" } }).catch(() => {});
    });
    const click = name => page.getByRole("button", { name, exact: true }).click();
    await page.goto(base + "/listen");
    const mic = "동의하고 마이크 켜기";
    const confirm = "이어폰에서 들렸어요 · 통역 시작";
    const test = "이어폰 소리 확인";
    await page.getByText(mic).waitFor();
    const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
    assert.doesNotMatch(viewport, /user-scalable=no|maximum-scale=1(?:,|$)/);
    const quip = page.getByText(/귀에 쏙, 구구/);
    await quip.waitFor();
    assert.equal(await page.evaluate(() => window.starts), 0);
    if (process.env.EARBUD_SCREENSHOT) await page.screenshot({ path: process.env.EARBUD_SCREENSHOT + engine.name() + ".png", fullPage: true });
    await click("큰 글씨");
    assert.equal(await page.getByRole("button", {name:"큰 글씨"}).getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await click("큰 글씨");
    await page.getByRole("button", { name: mic }).focus();
    await page.keyboard.press("Enter");
    await page.locator("h1:focus").waitFor();
    if (iphone) {
      await page.getByText("iPhone 마이크 + AirPods 설정 방법").waitFor();
      const detected = page.getByText("말소리 인식됨", { exact: true });
      const waiting = page.getByText("말소리 기다리는 중");
      await waiting.waitFor();
      await page.evaluate(() => window.mic.emit("Only testing the input."));
      await detected.waitFor();
      assert.equal(await page.getByText("Only testing the input.").count(), 0);
      await click("입력 다시 확인");
      await waiting.waitFor();
      await click(test);
      await page.getByText(confirm).waitFor();
      await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
      await waiting.waitFor();
      assert.equal(await page.getByText(confirm).count(), 0);
      assert.equal(await page.evaluate(() => window.starts), 1);
      await page.evaluate(() => window.mic.emit("Testing the new input."));
      await detected.waitFor();
      assert.equal(sent.length, 0);
      await page.evaluate(() => { window.routes = []; window.spoken = [];
      window.rates = []; });
    }
    await click(test);
    await page.getByText(confirm).waitFor();
    await page.evaluate(() => {
      window.mic.emit("Do not translate during the test.", false);
      window.mic.emit("Do not translate during the test.");
    });
    await page.waitForTimeout(250);
    assert.equal(sent.length, 0);
    assert.deepEqual(await page.evaluate(() => window.routes), [["play-and-record", true, "ko-KR"]]);
    await click(confirm);
    await quip.waitFor({ state: "detached" });
    await page.evaluate(() => window.mic.emit("The train", false));
    await page.waitForTimeout(1350);
    assert.equal(sent.length, 0);
    await page.evaluate(() => window.mic.emit("The train is coming soon."));
    await page.getByText("기차가 곧 와요.").waitFor();
    assert.deepEqual(sent, [{ source: "en-US", target: "ko-KR", text: "The train is coming soon." }]);
    assert.deepEqual(await page.evaluate(() => window.routes.at(-1)), ["play-and-record", true, "ko-KR"]);
    await page.evaluate(() => window.mic.emit("The train is coming soon."));
    await page.evaluate(() => window.mic.emit("Lost 25."));
    await page.getByText(/이 문장은 번역하지/).waitFor();
    assert.equal(sent.length, 2);
    assert.deepEqual(await page.evaluate(() => window.spoken.slice(1)), [["기차가 곧 와요.", "ko-KR"]]);
    const delayed = page.waitForRequest("**/api/earbud/translate");
    await page.evaluate(() => window.mic.emit("Wait for me."));
    await delayed;
    await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
    await page.getByText(/장치가 바뀌어 통역을 멈췄어요/).waitFor();
    assert.equal(await page.evaluate(() => navigator.audioSession.type), "auto");
    release();
    await quip.waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(await page.evaluate(() => [window.stops, window.spoken.length]), [1, 2]);
    await page.getByLabel("말하는 언어").selectOption("ko-KR");
    assert.equal(await page.getByLabel("들을 언어").inputValue(), "en-US");
    await click("직접 입력");
    await click("동의하고 이어폰 소리 확인");
    assert.equal(await page.getByText("iPhone 마이크 + AirPods 설정 방법").count(), 0);
    await click(confirm);
    assert.deepEqual(await page.evaluate(() => window.routes.at(-1)), ["playback", false, "en-US"]);
    const draft = page.getByLabel("번역할 문장");
    await page.locator("textarea:focus").waitFor();
    await draft.fill("Lost 25.");
    await click("번역하기");
    await page.getByText(/이 문장은 번역하지/).waitFor();
    assert.equal(await draft.inputValue(), "Lost 25.");
    await draft.fill("역이 어디예요?");
    await click("번역하기");
    await page.getByText("Where is the station?").waitFor();
    assert.equal(await draft.inputValue(), "");
    assert.equal(await page.evaluate(() => window.starts), 1);
    assert.deepEqual(await page.evaluate(() => window.spoken.at(-1)), ["Where is the station?", "en-US"]);
    await click("통역 종료");
    await click("마이크로 말하기");
    await page.evaluate(() => { window.failVoice = true; });
    await click(mic);
    await click(test);
    await page.getByText(/소리가 나지 않으면/).waitFor();
    assert.equal(await page.getByText(confirm).count(), 0);
    await click("소리 없이 자막만 보기");
    const count = await page.evaluate(() => window.routes.length);
    await page.evaluate(() => window.mic.emit("역이 어디예요?"));
    await page.getByText("Where is the station?").waitFor();
    assert.equal(await page.evaluate(() => window.routes.length), count);
    await click("통역 종료");
    await click("이어폰 음성 켜기");
    await page.evaluate(() => { window.denyMic = true; });
    await click(mic);
    await page.getByText(/브라우저 설정에서 마이크를 허용/).waitFor();
    await page.getByText("동의하고 이어폰 소리 확인").waitFor();
    assert.equal(await page.evaluate(() => navigator.audioSession.type), "auto");
    await page.evaluate(() => { window.failVoice = false; window.denyMic = false; });
    await page.reload();
    await click(mic);
    await click(test);
    await click(confirm);
    await page.getByLabel("읽는 속도").selectOption("0.8");
    const say = text => page.evaluate(line => window.mic.emit(line), text);
    await say("I have an appointment.");
    await page.getByText("예약이 있어요.", {exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.rates.at(-1)), 0.8);
    await say("Repeat the last sentence.");
    await page.getByText(/이 문장은 번역하지/).waitFor();
    await page.locator("summary").filter({ hasText: "최근 문장" }).click();
    const before = await page.evaluate(() => window.spoken.length);
    await click("다시 번역");
    await page.getByText("마지막 문장을 반복해 주세요.").waitFor();
    assert.equal(await page.evaluate(() => window.spoken.length), before);
    await click("최근 1번째 문장 다시 듣기");
    assert.equal(await page.evaluate(() => window.spoken.at(-1)[0]), "마지막 문장을 반복해 주세요.");
    await click("일시정지");
    assert.equal(await page.evaluate(() => !!window.mic), false);
    await click("통역 재개");
    await click(test);
    await click(confirm);
    await page.getByText("최근 문장 2개").waitFor();
    await click("내가 답하기");
    assert.equal(await page.evaluate(() => !!window.mic), false);
    assert.equal(await page.locator('[aria-label="통역 결과"], .gu-history').count(), 0);
    assert.equal(await page.getByText("마지막 문장을 반복해 주세요.").count(), 0);
    const voiceCount = await page.evaluate(() => window.spoken.length);
    await click("말로 입력하기");
    await say("여권을 잃어버렸어요.");
    await page.waitForFunction(() => !window.mic && document.querySelector("#reply-text")?.value);
    assert.equal(await page.locator("#reply-text").inputValue(), "여권을 잃어버렸어요.");
    assert.equal(await page.evaluate(() => !!window.mic), false);
    await click("번역해서 크게 보여주기");
    await page.locator('[data-rotate][lang="en-US"]').waitFor();
    assert.equal(await page.locator("[data-rotate]").textContent(), "I lost my passport.");
    await click("180° 돌리기");
    await page.locator('[data-rotate="true"]').waitFor();
    await click("다시 쓰기");
    await page.locator("#reply-text").fill("역이 어디예요?");
    await click("번역해서 크게 보여주기");
    await page.getByText("Where is the station?").waitFor();
    assert.deepEqual(sent.at(-1), { source:"ko-KR", target:"en-US", text:"역이 어디예요?" });
    assert.equal(await page.evaluate(() => window.spoken.length), voiceCount);
    await click("통역으로 돌아가기");
    await click(test);
    await click(confirm);
    await click("통역 종료");
    await click(mic);
    await click(test);
    await click(confirm);
    assert.equal(await page.getByText(/최근 문장/).count(), 0);
    await click("통역 종료");
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("여권")), false);
    console.log("PASS", engine.name(), "rate, missed turn, retry, pause, resume, voice draft, silent reverse answer and teardown");
    assert.deepEqual(errors, []);
    console.log("PASS", engine.name(), "mic-on check, confirmation, device change, cancellation, typing, captions and permission denial");
  } finally {
    await browser.close();
  }
}
