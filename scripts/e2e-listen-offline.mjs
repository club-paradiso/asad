// Use a production build with public listening enabled. An optional local
// HTTPS mirror can stream the exact upstream paths without putting hundreds
// of megabytes into a single browser automation protocol message.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
const mirror = process.env.ASAD_MODEL_MIRROR;
if (mirror) assert.match(mirror, /^https:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch(chromiumLaunchOptions());
const context = await browser.newContext({ ignoreHTTPSErrors: !!mirror, viewport: { width: 320, height: 568 } });
let page = await context.newPage();
const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
const result = () => page.locator('[aria-label="통역 결과"] p[aria-live]');
const requests = [];
let local = false;
context.on("request", request => {
  const url = new URL(request.url());
  if (local && (url.pathname.startsWith("/api/") || url.origin !== new URL(base).origin)) requests.push(url.pathname);
});
async function reopenOffline(path) {
  await page.close();
  local = true;
  await context.setOffline(true);
  page = await context.newPage();
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
}
try {
  if (mirror) await context.route("https://huggingface.co/**", route => {
    if (local) return route.abort();
    return route.continue({ url: mirror + new URL(route.request().url()).pathname });
  });
  await page.goto(base + "/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await reopenOffline("/");
  await page.getByRole("link", { name: /글로 번역하기/ }).click();
  await button("준비된 문장 고르기").click();
  await button("I don't have an appointment.").click();
  await result().filter({ hasText: "예약이 없어요." }).waitFor();
  await context.setOffline(false);
  await page.getByText(/종료할 때까지 기기에서만/).waitFor();
  await button("I have an appointment.").click();
  await result().filter({ hasText: "예약이 있어요." }).waitFor();
  assert.deepEqual(requests, []);
  console.log("PASS first visit → offline home → prepared sentences → local-only reconnect");
  local = false;
  await button("통역 종료").click();
  if (!process.argv.includes("--phrases-only")) {
    for (const language of ["en-US", "ko-KR"]) {
      await page.getByRole("combobox").first().selectOption(language);
      await page.locator("summary").filter({ hasText: "인터넷 없이 번역하려면" }).click();
      await button(/기기 번역팩 설치/).click();
      const installed = page.getByText("✓ 이 기기에서 번역 중");
      await installed.or(page.getByRole("alert").filter({ hasText: "번역팩을 열지 못했어요" })).first().waitFor({ timeout: 140000 });
      assert.ok(await installed.isVisible(), "Translation pack did not finish");
      console.log("PASS pack installation", language);
    }
    await reopenOffline("/listen");
    for (const [language, sample, expected] of [
      ["en-US", "Please close the window.", /창문/],
      ["ko-KR", "창문을 닫아 주세요.", /close the window/i],
    ]) {
      await page.getByRole("combobox").first().selectOption(language);
      await button("글로 번역하기").click({ timeout: 60000 });
      await page.locator("#listen-text").fill(sample);
      await button("번역하기").click();
      await result().filter({ hasText: expected }).waitFor();
      console.log("PASS offline", language, await result().textContent());
      await button("통역 종료").click();
    }
    assert.deepEqual(requests, []);
  }
} catch (error) {
  console.error(page.url(), (await page.locator("body").innerText().catch(() => "")).slice(0, 750), requests);
  throw error;
} finally {
  await browser.close();
}
