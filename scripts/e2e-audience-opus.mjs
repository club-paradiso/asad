// Opt-in real OPUS inference. ASAD_MODEL_ROOT mirrors <repo>/<revision>/<path>.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:3000";
const browser = await chromium.launch(chromiumLaunchOptions());
let mirror;
try {
  const context = await browser.newContext();
  const files = new Map();
  for (const path of ["src/providers/offline/models.json", "src/features/earbud/en-ko.json"]) {
    const json = JSON.parse(await readFile(path, "utf8"));
    const model = json.translation ?? json;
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
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 160));
  });
  await page.goto(base + "/audience/host");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await page.getByRole("button", { name: /로컬 번역팩/ }).click();
  await page
    .getByText("동의하고 자막 공유 시작", { exact: true })
    .or(page.locator("main [role=alert]"))
    .waitFor({ timeout: 300000 });
  const alert = page.locator("main [role=alert]");
  if (await alert.isVisible()) throw new Error(await alert.innerText());
  assert.equal(await page.getByRole("checkbox", { name: "송출 전 검토" }).isChecked(), true);
  await page.getByText("동의하고 자막 공유 시작", { exact: true }).click();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto(await page.locator("a[target=_blank]").getAttribute("href"));
  await guest.getByLabel("Language").selectOption("en-US");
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
  console.log("Real OPUS round trip passed");
} finally {
  mirror?.close();
  await browser.close();
}
