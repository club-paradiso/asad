// No captions are approved. Measure the exact same typed source twice in counterbalanced groups.
import assert from "node:assert/strict";
const corpus = [
  "천장에 달린 작은 별이 빛나고 있어요.",
  "오늘은 오래된 골목에서 작은 꽃집을 발견했습니다.",
  "내일 아침 출발 시간은 8시로 변경되었습니다.",
  "신청인 2명과 보호자 3명이 모였습니다.",
  "아이들이 바닷가에서 조개껍데기를 모으고 있어요.",
  "비가 오면 잔디밭에 들어가지 마세요.",
  "이쪽 길은 생각보다 꽤 가파르네요.",
  "산책을 마친 강아지가 현관에서 낮잠을 잡니다.",
  "신분증을 가져온 경우에만 입장할 수 있습니다.",
  "먼 산 위로 희미한 무지개가 떠올랐습니다.",
  "어른은 7000원이고 어린이는 4000원입니다.",
  "지난해에 심은 나무가 벌써 제 키만큼 자랐습니다.",
];
export async function pairedText(h, fast, button, ready) {
  const pairs = new Map();
  const panel = h.locator('section[aria-label="검토 대기"]');
  for (let group = 0; group < 2; group++) {
    for (const accelerated of group ? [true, false] : [false, true]) {
      await fast.setChecked(accelerated);
      await ready("동의하고 자막 공유 시작", h.locator("a[target=_blank]"));
      for (let i = group * 6; i < (group + 1) * 6; i++) {
        await h.getByLabel("직접 보낼 문장").fill(corpus[i]);
        await h.evaluate(() => {
          window.trial = { steps: [] };
        });
        await button("검토 대기열에 추가").click();
        await panel.waitFor();
        const t = await h.evaluate(() => window.trial);
        const en = await panel.locator("textarea").last().inputValue();
        const steps = t.steps.map(({ kind, start, end, failed }) => ({ kind, ms: end - start, failed }));
        const first = steps[0];
        assert.equal(first?.kind, accelerated ? "native" : "forward");
        assert.ok(first.ms > 0 && !first.failed && t.draft >= t.steps[0].start);
        const blocked = !(await button("승인하고 보내기").isEnabled());
        const row = {
          i,
          accelerated,
          steps,
          blocked,
          empty: !en,
          modelStartToDraftMs: t.draft - t.steps[0].start,
        };
        if (pairs.has(i)) row.sameNonEmpty = !!en && pairs.get(i) === en;
        else pairs.set(i, en);
        console.log(JSON.stringify(row));
        await button("건너뛰기").click();
        await panel.waitFor({ state: "detached" });
        await h.evaluate(() => {
          window.trial = null;
        });
      }
      await button("공유 종료").click();
      await fast.waitFor();
    }
  }
}
