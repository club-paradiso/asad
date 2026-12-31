// Use only against a local Next production build. No accounts or paid providers.
import { chromium, webkit } from "playwright";
import { chromiumLaunchOptions } from "../browser.mjs";
import assert from "node:assert/strict";
const [base = "http://127.0.0.1:3100", engine = "chromium"] = process.argv.slice(2);
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const browser = engine === "webkit" ? await webkit.launch() : await chromium.launch(chromiumLaunchOptions());
const errors = [];
const open = async (url, width = 390) => {
  const page = await browser.newPage({ serviceWorkers: "block", viewport: { width, height: 844 } });
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  return page;
};
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const expand = (p, name) => p.locator("summary").filter({ hasText: name }).click();
const enter = async (p, value) => {
  await p.getByLabel("직접 보낼 문장").fill(value);
  await click(p, "전송");
};
const room = async (host) => {
  await click(host, "동의하고 자막 공유 시작");
  return await host.locator("a[target=_blank]").getAttribute("href");
};
const join = async (url, width) => {
  const p = await open(url, width);
  await p.getByLabel("Language").selectOption("en-US");
  return p;
};
try {
  const h = await open(base + "/audience/host", 980);
  await click(h, "통역사 직접 입력으로 추가");
  await expand(h, "조직별 표현");
  await h.getByLabel("조직 이름").fill("Demo");
  await click(h, "불러오기");
  await h.getByLabel("검수한 표현", { exact: true }).fill("나눔관입니다 | This is Nanum Hall.");
  await click(h, "검수한 표현 저장");
  await h.getByText("이 기기에 저장됨").waitFor();
  await h.reload();
  await click(h, "통역사 직접 입력으로 추가");
  await expand(h, "조직별 표현");
  await h.getByLabel("조직 이름").fill("Demo");
  await click(h, "불러오기");
  await h.getByText(/사용 중 · Demo/).waitFor();
  await expand(h, "발표 원고");
  await h
    .getByPlaceholder(/문장마다/)
    .fill("환영합니다 | Welcome here.\n질문하세요 | Questions?\n다음입니다 | Next item.");
  await click(h, "검수한 원고 적용");
  const url = await room(h);
  const [a, b] = await Promise.all([join(url, 320), join(url, 390)]);
  const draft = h.locator("section[aria-label='검토 대기'] textarea").last();
  const current = a.locator("section[aria-live=polite]");
  for (const [ko, en, mode] of [
    ["환영합니다", "Welcome here.", "원고 1 / 3"],
    ["나눔관입니다", "This is Nanum Hall.", "즉흥 발언"],
    ["다음입니다", "Next item.", "원고 3 / 3"],
    ["환영합니다", "Welcome here.", "원고 1 / 3"],
    ["긴급 공지", "One update", "즉흥 발언"],
  ]) {
    await enter(h, ko);
    await draft.waitFor();
    assert.equal(await draft.inputValue(), ko === "긴급 공지" ? "" : en);
    if (ko === "긴급 공지") {
      assert.equal(await h.getByRole("button", { name: "승인하고 보내기" }).isDisabled(), true);
      await draft.fill(en);
      await a.waitForTimeout(1800);
      assert.ok(!(await a.innerText("body")).includes(ko));
    }
    await h.getByText(mode, { exact: false }).waitFor();
    await click(h, "승인하고 보내기");
    await current.getByText(en, { exact: true }).waitFor();
  }
  console.log(engine, "memory reload, script jumps, ad lib, repeat, operator review passed");
  await expand(h, "중요 안내 고정");
  const board = h.locator("details").filter({ hasText: "중요 안내 고정" });
  await board.locator("input[type=time]").fill("15:00");
  await board.locator("select").selectOption("main");
  await click(h, "고정 승인");
  await a.locator("aside strong").filter({ hasText: "Main gate" }).waitFor();
  await board.locator("input[type=time]").fill("15:30");
  await board.locator("select").selectOption("east");
  await click(h, "정정 승인");
  await a.locator("aside del").filter({ hasText: "Main gate" }).waitFor();
  await a.getByRole("button", { name: /15:30.*East gate/ }).click();
  await h.getByText(/최신 안내 선택 1.*미응답 1/).waitFor();
  await b.getByRole("button", { name: /15:00.*Main gate/ }).click();
  await h.getByText(/최신 안내 선택 1.*예전 안내 1.*미응답 0/).waitFor();
  await click(b, "Not sure");
  await h.getByText(/최신 안내 선택 1.*예전 안내 0.*모름 1/).waitFor();
  await b.getByLabel("Language").selectOption("ko-KR");
  await h.getByText(/한국어 · 최신 0 · 이전 0 · 모름 1/).waitFor();
  await click(a, "Not sure");
  await h.getByText(/English · 최신 0 · 이전 0 · 모름 1/).waitFor();
  await click(h, "English에만 최신 안내 다시 보내기");
  const reminder = a.locator("[data-reminder]");
  await reminder.getByText("East gate").waitFor();
  assert.ok(!(await reminder.innerText()).includes("Main gate"));
  assert.equal(await b.locator("[data-reminder]").count(), 0);
  await a.getByRole("button", { name: /15:30.*East gate/ }).click();
  await h.getByText(/English · 최신 1 · 이전 0 · 모름 0/).waitFor();
  await b.getByLabel("Language").selectOption("en-US");
  await h.getByText(/English · 최신 1 · 이전 0 · 모름 1/).waitFor();
  console.log(engine, "targeted guidance, response revisions and language switches passed");
  await a.locator("summary").click();
  await a.locator("textarea").fill("Private help please");
  await click(a, "Send");
  await expand(h, "이 질문자와");
  await h.getByLabel("새 대화 코드").fill("AS-AHCD");
  await click(h, "초대 보내기");
  await a.locator('a[href="/c/AHCD"]').waitFor();
  assert.equal(await b.locator('a[href="/c/AHCD"]').count(), 0);
  assert.ok(!(await b.innerText("body")).includes("Private help"));
  for (const p of [h, a, b])
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "overflow " + p.viewportSize().width,
    );
  await click(h, "확인 완료");
  await a.locator('a[href="/c/AHCD"]').waitFor({ state: "detached" });
  await click(h, "공유 종료");
  console.log(engine, "notice correction, nonresponse, revision counts, private invite, layout passed");
  const clinic = await open(base + "/audience/host", 375);
  await clinic.getByLabel("발표 분야").selectOption("medical");
  const gate = clinic.getByRole("checkbox", { name: "송출 전 검토" });
  assert.ok((await gate.isChecked()) && (await gate.isDisabled()));
  await click(clinic, "동의하고 원문만 공유 시작");
  const med = await open(await clinic.locator("a[target=_blank]").getAttribute("href"), 320);
  await clinic.getByLabel("직접 보낼 문장").fill("대기실로 이동합니다");
  await click(clinic, "검토 대기열에 추가");
  const consent = clinic.getByRole("checkbox", { name: /의료진 또는 담당/ });
  const send = clinic.getByRole("button", { name: "승인하고 보내기" });
  await consent.waitFor();
  assert.ok(await send.isDisabled());
  assert.ok(!(await med.innerText("body")).includes("대기실"));
  await clinic.getByText(/대기실 → waiting room/).waitFor();
  await consent.check();
  await send.click();
  await med.getByText("대기실로 이동합니다", { exact: true }).first().waitFor();
  assert.ok(!(await med.innerText("body")).includes("waiting room"));
  await click(clinic, "공유 종료");
  console.log(engine, "medical approval and operator-only terminology passed");
  await med.close();
  await clinic.close();
  if (process.env.ASAD_FIELD_TOKEN) {
    await h.reload();
    await expand(h, "M2M-100");
    await h.getByRole("button", { name: /로컬 엔진 추가/ }).click();
    await h
      .getByRole("button", { name: /English ×/ })
      .or(h.locator("main [role=alert]"))
      .waitFor();
    assert.equal(await h.locator("main [role=alert]").count(), 0);
    const g = await join(await room(h));
    const t = Date.now();
    await enter(h, "도서관 앞에서 기다리고 있습니다.");
    const line = g.locator("section[aria-live=polite]");
    await line.getByText(/librar/i).waitFor();
    console.log("Local M2M-100 to browser", Date.now() - t, await line.innerText());
    await enter(h, "오후 3시 30분에 동문 앞에서 만납시다.");
    await draft.waitFor();
    await g.waitForTimeout(1800);
    assert.match(await line.innerText(), /librar/i);
    await draft.fill("Meet at the east gate at 4:30 pm.");
    const approve = h.getByRole("button", { name: "승인하고 보내기" });
    assert.equal(await approve.isDisabled(), true);
    await h.getByRole("checkbox", { name: /숫자 표기/ }).check();
    assert.equal(await approve.isEnabled(), true);
    await draft.fill("Meet at the east gate at 3:30 pm.");
    assert.equal(await approve.isEnabled(), true);
    await click(h, "건너뛰기");
    await click(h, "공유 종료");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
