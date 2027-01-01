// node --import tsx scripts/audience/replay.mjs /path/to/evaluation
// Replay only outputs, never references. The independent scorer reads the latter.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { translate } from "../../src/audience/publisher.ts";
const root = process.argv[2];
const read = (f) =>
  readFileSync(root + "/" + f, "utf8")
    .trimEnd()
    .split("\n");
const source = read("src");
assert.equal(source.length, 1000);
const load = (files) => {
  const rows = files.flatMap((f) => read(f).map((row) => JSON.parse(row))).sort((a, b) => a.id - b.id);
  assert.equal(rows.length, 1000);
  rows.forEach((r, i) => assert.equal(r.id, i));
  return rows;
};
const opus = load(["opus0", "opus1", "opus2"]),
  m2m = load(["results-m2m"]);
let fallback = 0;
const cases = [];
for (const [id, text] of source.entries()) {
  const a = async () => opus[id].text;
  const b = async () => m2m[id].text;
  const single = await translate(a, text, "ko-KR", "en-US");
  const other = await translate(b, text, "ko-KR", "en-US");
  const hybrid = await translate(a, text, "ko-KR", "en-US", () => {
    fallback++;
    return b();
  });
  assert.equal(hybrid, single || other);
  cases.push({ id, opus: opus[id].text, m2m: m2m[id].text, checkedOpus: single, checkedM2m: other, hybrid });
}
writeFileSync(root + "/routes.json", JSON.stringify(cases));
console.log("reserve calls", fallback);
