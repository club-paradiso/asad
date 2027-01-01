// Local paired typed phrases only. Every repeat has to reach a fresh review panel.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
export async function study({ h, ready, button, fast }, context) {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(h.url()).hostname));
  const groups = [
    [
      "오늘은 오래된 골목에서 작은 꽃집을 발견했습니다.",
      "산책을 마친 강아지가 현관에서 낮잠을 잡니다.",
      "내일 아침 출발 시간은 8시로 변경되었습니다.",
    ],
    [
      "천장에 달린 작은 별이 빛나고 있어요.",
      "아이들이 바닷가에서 조개껍데기를 모으고 있어요.",
      "비가 오면 잔디밭에 들어가지 마세요.",
    ],
  ];
  const panel = h.locator('section[aria-label="검토 대기"]');
  const pairs = new Map();
  let total = 0,
    approved = 0;
  for (let g = 0; g < 2; g++)
    for (const enabled of g ? [true, false] : [false, true]) {
      await fast.setChecked(false);
      await h.getByLabel(/직전 승인 문장/).setChecked(enabled);
      await ready("동의하고 자막 공유 시작", h.locator("a[target=_blank]"));
      for (const [idx, source] of groups[g].entries())
        for (let round = 0; round < 2; round++) {
          await h.getByLabel("직접 보낼 문장").fill(source);
          await h.evaluate(() => {
            window.trial = { steps: [], start: Date.now() };
          });
          await button("검토 대기열에 추가").click();
          await panel.waitFor();
          const { start, draft, steps } = await h.evaluate(() => window.trial);
          const en = await panel.locator("textarea").last().inputValue();
          const ok = !!en && (await button("승인하고 보내기").isEnabled());
          const i = g * 3 + idx;
          total++;
          if (ok) approved++;
          if (!pairs.has(i)) pairs.set(i, en);
          console.log(
            JSON.stringify({
              i,
              enabled,
              round,
              ok,
              equal: !!en && pairs.get(i) === en,
              ms: draft - start,
              forward: steps.filter((s) => s.kind === "forward").length,
              reverse: steps.filter((s) => s.kind === "reverse").length,
            }),
          );
          await button(ok ? "승인하고 보내기" : "건너뛰기").click();
          await panel.waitFor({ state: "detached" });
          if (ok) await h.waitForFunction(() => window.trial.publishMs !== undefined);
          await h.evaluate(() => {
            window.trial = null;
          });
        }
      await button("공유 종료").click();
      await fast.waitFor();
    }
  if (!(await button("JSON 내보내기").isVisible()))
    await h.getByText("기기 성능 진단", { exact: true }).click();
  await context.setOffline(true);
  await button("JSON 내보내기").waitFor();
  const download = h.waitForEvent("download", { timeout: 60000 });
  await button("JSON 내보내기").click();
  const record = JSON.parse(await readFile(await (await download).path(), "utf8"));
  for (const r of Object.values(record.stats)) assert.ok(Object.values(r).every(Number.isFinite));
  assert.equal(total, 24);
  assert.equal(record.stats.forward.n, total);
  assert.equal(record.stats.publishRoundTrip.n, approved);
  assert.equal(record.stats.safety.n, total);
  console.log(JSON.stringify(record));
}
