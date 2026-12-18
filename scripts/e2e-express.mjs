// Run after a production build with a server on localhost (or pass its URL).
import { strict as assert } from "node:assert";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
const browser = await chromium.launch(chromiumLaunchOptions());
try {
  const context = await browser.newContext({ locale: "ko-KR", viewport: { width: 390, height: 844 } });
  const first = await context.newPage();
  await first.goto(base);
  await first.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await first.close();

  // A fresh tab excludes both React state and an already hydrated document.
  await context.setOffline(true);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const api = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) api.push(request.url());
  });
  await page.goto(base + "/");
  await page.getByRole("button", { name: /구 대리/ }).click();
  await page.getByText("Coo coo.").waitFor();
  await page.getByRole("link", { name: /한 화면으로 대화하기/ }).click();
  await page.reload();
  const language = page.getByLabel("상대방 언어");
  const phrase = page.getByLabel("보여줄 한국어 문장");
  for (const [name, id] of [["신분증", "show-id"], ["대기", "wait-moment"], ["작성", "write-it"], ["예약", "appointment"]]) {
    const shortcut = page.getByRole("button", { name, exact: true });
    await shortcut.click();
    assert.equal(await shortcut.getAttribute("aria-pressed"), "true");
    assert.equal(await phrase.inputValue(), id);
  }
  const open = page.getByRole("button", { name: "크게 보여주고 답 받기" });
  const dialog = page.getByRole("dialog");
  const options = await language.locator("option").evaluateAll((items) => items.map((item) => item.value));
  assert.equal(options.length, 17);
  for (const [width, height] of [[320, 568], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    for (const code of options) {
      await language.selectOption(code);
      await phrase.selectOption("appointment");
      await open.click();
      const panel = dialog.locator("[data-flipped]");
      assert.equal(await panel.getAttribute("lang"), code);
      assert.equal(await panel.getAttribute("data-flipped"), "false");
      assert.equal(await panel.getAttribute("dir"), ["ar-SA", "ug-CN"].includes(code) ? "rtl" : "ltr");
      assert.equal(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
      assert.doesNotMatch(await dialog.getByRole("status").innerText(), /상대방 답변/);
      await dialog.getByText("180° 돌리기").click();
      assert.equal(await panel.getAttribute("data-flipped"), "true");
      const answers = panel.getByRole("button");
      assert.equal(await answers.count(), 7);
      await answers.first().click();
      assert.match(await dialog.getByRole("status").innerText(), /네\./);
      await answers.nth(1).click();
      assert.match(await dialog.getByRole("status").innerText(), /아니요\./);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
    console.log("Offline Express passed", width, height, options.length);
  }
  assert.deepEqual(api, []);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
} finally {
  await browser.close();
}
