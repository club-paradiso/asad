// node --import tsx scripts/audience/replay.mjs /path/to/evaluation
// Replay only outputs, never references. The independent scorer reads the latter.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { translate } from "../../src/audience/publisher.ts";
import { warnings, discrepancies } from "../../src/audience/verify.ts";
const expected = process.argv.includes("--5k") ? 5000 : 1000;
const root = process.argv[2];
const read = (f) =>
  readFileSync(root + "/" + f, "utf8")
    .trimEnd()
    .split("\n");
const source = read("src");
assert.equal(source.length, expected);
const load = (files) => {
  const rows = files.flatMap((f) => read(f).map((row) => JSON.parse(row))).sort((a, b) => a.id - b.id);
  assert.equal(rows.length, expected);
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
  // Single-sentence selective gate only. No prior context or human input.
  const review = !!(!single || warnings(text).length || discrepancies(text, hybrid, "ko-KR", "en-US").length);
  cases.push({
    ...(expected === 5000 ? { review, unattended: review ? "" : hybrid } : {}),
    id,
    opus: opus[id].text,
    m2m: m2m[id].text,
    checkedOpus: single,
    checkedM2m: other,
    hybrid,
  });
}
writeFileSync(root + "/routes.json", JSON.stringify(cases));
console.log("reserve calls", fallback);
