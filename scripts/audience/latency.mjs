import { chromium } from "playwright";
import { chromiumLaunchOptions } from "../browser.mjs";
import assert from "node:assert/strict";

const base = process.argv[2] ?? "http://127.0.0.1:3100";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const browser = await chromium.launch(chromiumLaunchOptions());
const click = (p, name) => {
  console.log("click", name);
  return p.getByRole("button", { name }).click({ timeout: 15000 });
};
try {
  const h = await browser.newPage({ viewport: { width: 1000, height: 900 }, serviceWorkers: "block" });
  await h.goto(base + "/audience/host");
  await h.locator("summary").filter({ hasText: "M2M-100" }).click();
  await click(h, /로컬 엔진 추가/);
  await h.getByRole("button", { name: /English ×/ }).waitFor();
  await click(h, "동의하고 자막 공유 시작");
  const a = await browser.newPage({ viewport: { width: 375, height: 812 }, serviceWorkers: "block" });
  await a.goto(await h.locator("a[target=_blank]").getAttribute("href"));
  await a.getByLabel("Language").selectOption("en-US");
  const times = [],
    models = [];
  const texts = [
    "오늘은 날씨가 좋아서 산책하기 좋습니다.",
    "다음 순서는 음악 공연입니다.",
    "도서관 앞에서 기다리고 있습니다.",
    "휴게실은 복도 끝에 있습니다.",
    "저희 팀이 여러분을 안내하겠습니다.",
    "잠시 후 행사를 시작하겠습니다.",
    "건물 안쪽으로 들어오세요.",
    "이곳은 작은 마을입니다.",
    "지금부터 발표를 시작하겠습니다.",
    "준비된 좌석에 앉아 주세요.",
    "자료를 읽고 질문해 주세요.",
    "이것으로 모든 순서를 마치겠습니다.",
  ];
  for (const [ix, s] of texts.entries()) {
    await h.getByLabel("직접 보낼 문장").fill(s);
    const now = Date.now();
    const wait = h
      .waitForResponse(
        (r) => r.url().endsWith("/api/audience/engine") && r.request().postDataJSON().text === s,
        { timeout: 5000 },
      )
      .then((r) => (r.ok() ? Date.now() - now : null))
      .catch(() => null);
    await h.getByRole("button", { name: "전송", exact: true }).click();
    const current = a.locator("section[aria-live=polite]");
    const target = current
      .locator("small")
      .filter({ hasText: new RegExp("#" + (times.length + 1) + "(?![0-9])") });
    while (!(await target.isVisible()) && !(await h.locator('section[aria-label="검토 대기"]').isVisible())) {
      if (Date.now() - now > 20000) throw Error("timeout");
      await a.waitForTimeout(25);
    }
    if (await h.locator('section[aria-label="검토 대기"]').isVisible()) {
      console.log("operator review", ix);
      await click(h, "건너뛰기");
      await wait;
      continue;
    }
    const ms = Date.now() - now,
      model = await wait;
    console.log(ix, model, ms, await current.locator("div").first().innerText());
    times.push(ms);
    if (model) models.push(model);
    await new Promise((resolve) => setTimeout(resolve, (ix * 241) % 1400));
  }
  const stats = (t) => {
    t.sort((a, b) => a - b);
    return [
      t.length,
      (t[Math.floor((t.length - 1) / 2)] + t[Math.ceil((t.length - 1) / 2)]) / 2,
      t[Math.ceil(t.length * 0.95) - 1],
    ];
  };
  assert.ok(times.length > 0 && models.length > 0);
  console.log("click-render", stats(times), "model API response", stats(models));
  await click(h, "공유 종료");
} finally {
  await browser.close();
}
