// No accounts, provider keys or external model calls. Only the browser APIs
// are simulated. Room API, QR, session isolation, rendering and retries are real.
import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";
import { chooseRecogniser, start } from "./launcher.mjs";
import { createRequire } from "node:module";

const base = process.argv[2] ?? "http://127.0.0.1:3000";
const engine = process.argv[3] ?? "chromium";
const browser = engine === "webkit" ? await webkit.launch() : await chromium.launch(chromiumLaunchOptions());
const errors = [];
const page = async (width = 390) => {
  const p = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: "block" });
  p.setDefaultTimeout(15000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    window.translations = [];
    window.played = [];
    Object.defineProperty(window, "Translator", {
      configurable: true,
      value: {
        async create({ sourceLanguage, targetLanguage }) {
          return {
            async translate(text) {
              window.translations.push([sourceLanguage, targetLanguage, text]);
              return targetLanguage + " / " + text;
            },
            destroy() {},
          };
        },
      },
    });
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: class {
        start() {
          window.rec = this;
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {}
      },
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: class {
        constructor(text) {
          this.text = text;
        }
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => [{ lang: "en-US", localService: true }],
        speak: (message) => window.played.push(message.text),
        cancel() {},
      },
    });
  });
  return p;
};
const button = (p, name) => p.getByRole("button", { name, exact: true }).click();
const visible = (p, text) => p.getByText(text, { exact: true }).first().waitFor();
const fit = async (p) =>
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
try {
  const host = await page(1024);
  await host.goto(base + "/audience/host");
  await host.getByLabel("추가 언어").selectOption("en-US");
  await button(host, "언어 추가");
  await host.getByLabel("추가 언어").selectOption("ja-JP");
  await button(host, "언어 추가");
  await button(host, "동의하고 자막 공유 시작");
  const link = await host.locator("a[target=_blank]").getAttribute("href");
  await host.addScriptTag({ path: createRequire(import.meta.url).resolve("jsqr") });
  const decoded = await host.locator("svg[aria-label='청중 참여 QR']").evaluate(async (svg) => {
    const image = new Image();
    image.src =
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await image.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 600;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 600, 600);
    ctx.drawImage(image, 0, 0, 600, 600);
    return window.jsQR(ctx.getImageData(0, 0, 600, 600).data, 600, 600)?.data;
  });
  assert.equal(decoded, link);
  console.log(engine, "QR decoded");
  const readers = await Promise.all(
    ["en-US", "en-US", "ja-JP"].map(async (lang, index) => {
      const p = await page(index === 0 ? 320 : 390);
      await p.goto(decoded);
      await p.getByLabel("Language").selectOption(lang);
      await fit(p);
      return p;
    }),
  );
  const [a, b, c] = readers;
  await button(a, "Read aloud");
  await button(host, "마이크 켜기");
  const say = (text, isFinal) =>
    host.evaluate(
      ([transcript, isFinal]) => {
        window.rec.onresult({
          resultIndex: 0,
          results: [{ isFinal, length: 1, 0: { transcript, confidence: 1 } }],
        });
      },
      [text, isFinal],
    );
  await say("비공개 임시 문장", false);
  await host.waitForTimeout(1600);
  assert.deepEqual(await host.evaluate(() => window.translations), []);
  await say("안녕하세요", true);
  await Promise.all([
    visible(a, "en / 안녕하세요"),
    visible(b, "en / 안녕하세요"),
    visible(c, "ja / 안녕하세요"),
  ]);
  assert.equal((await host.evaluate(() => window.translations)).length, 2);
  await a.waitForFunction(() => window.played.includes("en / 안녕하세요"));
  assert.deepEqual(await b.evaluate(() => window.played), []);
  console.log(engine, "3 readers, 2 translations, final-only speech, opt-in TTS");
  await a.locator("summary").click();
  await a.locator("textarea").fill("Private question");
  await button(a, "Send");
  await visible(host, "ko / Private question");
  assert.ok(!(await b.innerText("body")).includes("Private question"));
  await button(host, "확인 완료");
  await host.getByRole("button", { name: "교정", exact: true }).nth(1).click();
  await host.locator("textarea").fill("Welcome");
  await button(host, "교정 반영");
  await Promise.all([visible(a, "Welcome"), visible(b, "Welcome"), visible(c, "ja / 안녕하세요")]);
  assert.ok(!(await a.evaluate(() => window.played)).includes("Welcome"));
  await c.getByLabel("Language").selectOption("en-US");
  await visible(c, "Welcome");
  await b.context().setOffline(true);
  await visible(b, "Reconnecting…");
  await host.getByLabel("직접 보낼 문장").fill("다음 문장");
  await button(host, "전송");
  await b.context().setOffline(false);
  await visible(b, "en / 다음 문장");
  await fit(a);
  await fit(host);
  await button(host, "공유 종료");
  await Promise.all(readers.map((p) => visible(p, "Session ended")));
  console.log(engine, "private questions, edits, reconnect, language changes, shutdown");
  await host.getByRole("checkbox", { name: "송출 전 검토" }).check();
  await button(host, "동의하고 자막 공유 시작");
  await a.goto(await host.locator("a[target=_blank]").getAttribute("href"));
  await a.getByLabel("Language").selectOption("en-US");
  await b.goto(await host.locator("a[target=_blank]").getAttribute("href"));
  await visible(b, "발표를 기다리고 있어요.");
  for (const text of ["보내지 않는 문장", "둘째 문장"]) {
    await host.getByLabel("직접 보낼 문장").fill(text);
    await button(host, "검토 대기열에 추가");
  }
  await button(host, "건너뛰기");
  await host.getByRole("textbox", { name: "English", exact: true }).fill("Interpreter approved");
  await host.waitForTimeout(1800);
  assert.equal(await a.locator("section[aria-live=polite] small").count(), 0);
  await button(host, "승인하고 보내기");
  await visible(a, "Interpreter approved");
  await visible(b, "둘째 문장");
  await button(host, "공유 종료");
  await visible(b, "종료된 발표예요.");
  assert.ok(!(await b.innerText("body")).includes("둘째 문장"));
  console.log(engine, "review, private discard and presenter approval");
  const live = await page(840);
  await live.goto(base + "/live");
  await chooseRecogniser(live, "demo");
  await start(live);
  await button(live, "청중 QR");
  await button(live, "동의하고 원문만 공유 시작");
  const joined = await live.locator("dialog a[target=_blank]").getAttribute("href");
  await button(live, "콘솔로 돌아가기");
  await a.goto(joined);
  // The demo may already be naming a pastor or citing a passage when
  // sharing starts. Exercise the actual approval gate without auto-publishing.
  const current = a.locator("section[aria-live=polite] small");
  const pending = live.getByRole("button", { name: "검토 대기", exact: true });
  await Promise.any([pending.waitFor({ timeout: 30000 }), current.waitFor({ timeout: 30000 })]);
  if (!(await current.isVisible())) {
    await pending.click();
    const held = await live.getByLabel("발표 원문").inputValue();
    assert.match(held, /목사|전서|말씀|교회|\d|않|아니/);
    assert.ok(!(await a.innerText("body")).includes(held));
    await button(live, "승인하고 보내기");
    await current.waitFor({ timeout: 15000 });
    assert.ok((await a.innerText("body")).includes(held));
    console.log(engine, "reviewed named speaker or passage in Live");
  }
  assert.ok((await a.locator("section[aria-live=polite]").innerText()).match(/[가-힣]/));
  assert.deepEqual(errors, []);
  console.log(engine, "Live console demo streamed to guest");
} finally {
  await browser.close();
}
