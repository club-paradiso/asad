// Start a local production build with the mock public-free environment in
// docs/earbud-mode.md. Speech APIs and responses are simulated, never billed.
import { strict as assert } from "node:assert";
import { chromium, webkit } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? chromiumLaunchOptions() : { executablePath: engine.executablePath() });
  try {
    const page = await browser.newPage({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "ko-KR" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => {
      window.spoken = [];
      window.starts = 0;
      window.stops = 0;
      const recognition = class {
        start() { window.starts++; window.mic = this; this.onstart(); }
        stop() { window.stops++; this.onend(); }
        emit(text, final = true) {
          this.onresult({ resultIndex: 0, results: [{ isFinal: final, length: 1, 0: { transcript: text, confidence: 0.99 } }] });
        }
      };
      Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: recognition });
      Object.defineProperty(window, "SpeechSynthesisUtterance", { value: class {
        constructor(text) { this.text = text; }
      } });
      Object.defineProperty(window, "speechSynthesis", { value: {
        cancel() {}, resume() {}, getVoices: () => [],
        speak(u) {
          window.spoken.push([u.text, u.lang]);
          setTimeout(() => { u.onstart?.(); u.onend?.(); }, 15);
        },
      } });
    });
    const sent = [];
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/earbud/translate", async route => {
      const body = route.request().postDataJSON();
      if (body.prepare) return route.fulfill({ json: { ready: true } });
      sent.push(body);
      if (body.text === "Wait for me.") await hold;
      const translation = body.text === "Lost 25." ? "분실했어요." : body.target === "en-US" ? "Where is the station?" : "기차가 곧 와요.";
      await route.fulfill({ json: { translation, via: "ASAD" } }).catch(() => {});
    });
    const click = name => page.getByRole("button", { name, exact: true }).click();
    await page.goto(base + "/listen");
    await page.getByText("이어폰 소리 확인").waitFor();
    const quip = page.getByText(/저도 귀는 있어요/);
    await quip.waitFor();
    assert.equal(await page.evaluate(() => window.starts), 0);
    if (process.env.EARBUD_SCREENSHOT) await page.screenshot({ path: process.env.EARBUD_SCREENSHOT + engine.name() + ".png", fullPage: true });
    await click("이어폰 소리 확인");
    await page.getByRole("checkbox").check();
    await page.waitForTimeout(3600);
    await click("동의하고 통역 시작");
    await quip.waitFor({ state: "detached" });
    await page.evaluate(() => window.mic.emit("The train", false));
    await page.waitForTimeout(1350);
    assert.equal(sent.length, 0);
    await page.evaluate(() => window.mic.emit("The train is coming soon."));
    await page.getByText("기차가 곧 와요.").waitFor();
    assert.deepEqual(sent, [{ source: "en-US", target: "ko-KR", text: "The train is coming soon." }]);
    await page.evaluate(() => window.mic.emit("The train is coming soon."));
    await page.evaluate(() => window.mic.emit("Lost 25."));
    await page.getByText(/번역을 확인하기/).waitFor();
    assert.equal(sent.length, 2);
    assert.deepEqual(await page.evaluate(() => window.spoken.slice(1)), [["기차가 곧 와요.", "ko-KR"]]);
    const delayed = page.waitForRequest("**/api/earbud/translate");
    await page.evaluate(() => window.mic.emit("Wait for me."));
    await delayed;
    await click("통역 종료");
    release();
    await quip.waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(await page.evaluate(() => [window.stops, window.spoken.length]), [1, 2]);
    await page.getByLabel("말하는 언어").selectOption("ko-KR");
    assert.equal(await page.getByLabel("들을 언어").inputValue(), "en-US");
    await click("직접 입력");
    await click("이어폰 소리 확인");
    await page.getByRole("checkbox").check();
    await click("동의하고 통역 시작");
    await page.getByLabel("번역할 문장").fill("역이 어디예요?");
    await click("번역하기");
    await page.getByText("Where is the station?").waitFor();
    assert.equal(await page.evaluate(() => window.starts), 1);
    assert.deepEqual(await page.evaluate(() => window.spoken.at(-1)), ["Where is the station?", "en-US"]);
    await click("통역 종료");
    assert.deepEqual(errors, []);
    console.log("PASS", engine.name(), "permission, final speech, deduplication, unsafe output, cancellation, typing and speech locale");
  } finally {
    await browser.close();
  }
}
