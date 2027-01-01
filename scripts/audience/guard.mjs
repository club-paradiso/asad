// Fault injection on deterministic amount fixtures. No inference, no reference corpus.
import { translate } from "../../src/audience/publisher.ts";
import assert from "node:assert/strict";
const label = (n) => n.toLocaleString("en-US");
let accepted = 0,
  blocked = 0;
for (let i = 0; i < 1000; i++) {
  const won = 1100 + i * 119;
  const attempt = (value) =>
    translate(
      async () => "Please pay " + label(value) + " won.",
      label(won) + "원을 결제하세요.",
      "ko-KR",
      "en-US",
    );
  if (await attempt(won)) accepted++;
  if (!(await attempt(won + 1))) blocked++;
}
console.log({ accepted, blocked });
assert.equal(accepted, 1000);
assert.equal(blocked, 1000);
