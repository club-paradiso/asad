// Check the first decision and the escape routes on a fresh phone-sized screen.
import { strict as assert } from "node:assert";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
const browser = await chromium.launch(chromiumLaunchOptions());

async function visibleOnArrival(locator) {
  await locator.waitFor();
  const box = await locator.boundingBox();
  const { width, height } = locator.page().viewportSize();
  assert.ok(box && box.y >= 0 && box.y + box.height <= height &&
    box.x >= 0 && box.x + box.width <= width, JSON.stringify({ width, height, box, locator: String(locator) }));
}

try {
  for (const [width, height] of [[320, 568], [390, 844]]) {
    const page = await browser.newPage({ locale: "ko-KR", isMobile: true, hasTouch: true, viewport: { width, height } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.recognitions = 0;
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        start() { window.recognitions++; }
      };
    });
    await page.goto(base);
    const modes = page.getByRole("navigation", { name: "통역 방식" });
    await visibleOnArrival(modes);
    assert.equal(await modes.getByRole("link").count(), 4);
    await visibleOnArrival(modes.getByRole("link", { name: /이어폰 통역/ }));
    // Large text must not shrink the already oversized visitor display.
    const questionSize = async () => {
      await modes.getByText("한 화면으로 대화하기").click();
      await page.getByRole("button", { name: "크게 보여주고 답 받기" }).click();
      const question = page.getByRole("dialog").locator("[dir] p").first();
      const size = await question.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
      await page.getByRole("button", { name: "닫기" }).click();
      await page.getByRole("link", { name: "다른 방식 선택" }).click();
      return size;
    };
    const regular = await questionSize();
    const largeText = page.getByRole("button", { name: "큰 글씨" });
    await largeText.click();
    const enlarged = await questionSize();
    assert.ok(enlarged > regular, JSON.stringify({ width, regular, enlarged }));
    await largeText.click();
    await modes.getByText("QR로 대화하기").click();
    await visibleOnArrival(page.getByRole("button", { name: "QR 코드 띄우기" }));
    await page.getByRole("link", { name: /QR 없이/ }).click();
    await visibleOnArrival(page.getByRole("button", { name: "크게 보여주고 답 받기" }));
    await page.getByRole("link", { name: "다른 방식 선택" }).click();
    await modes.waitFor();
    await page.goBack();
    await page.getByLabel("상대방 언어").waitFor();
    await page.goForward();
    await modes.getByText("발표 통역하기").click();
    const start = page.getByRole("button", { name: "개인정보 확인하고 시작" });
    await visibleOnArrival(start);
    assert.equal(await page.getByRole("dialog").count(), 0);
    const target = page.getByLabel("통역할 언어", { exact: true });
    await target.selectOption("ja-JP");
    await start.click();
    await page.getByRole("dialog").getByText("설정으로 돌아가기").click();
    assert.equal(await target.inputValue(), "ja-JP");
    assert.equal(await page.evaluate(() => window.recognitions), 0);
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS mobile start, navigation and consent cancellation", width, height);
  }
} finally {
  await browser.close();
}
