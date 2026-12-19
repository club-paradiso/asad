import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeGreedyCtc } from "./whisper-mn-ctc.mjs";

const vocab = new Map([[0, "<s>"], [1, "<pad>"], [2, "</s>"], [3, "<unk>"], [4, " "], [5, "а"], [6, "б"]]);
function decode(ids) {
  const logits = Float32Array.from(ids.flatMap(id => [...vocab.keys()].map(i => i === id ? 3 : -3)));
  return decodeGreedyCtc(logits, [1, ids.length, vocab.size], vocab);
}
test("greedy CTC collapses contiguous repeats, preserves repeats separated by blanks, strips blank and pad", () => {
  assert.deepEqual(decode([1, 5, 5, 0, 5, 0, 4, 4, 6, 6, 2]), { text: "аа б", unknownTokens: 0 });
});
test("unknown tokens are surfaced, not replaced with plausible words", () => {
  assert.deepEqual(decode([0, 3, 3, 0, 3, 5]), { text: "��а", unknownTokens: 2 });
});
test("malformed or non-finite logits fail closed", () => {
  assert.throws(() => decodeGreedyCtc([1, 2], [1, 1, 7], vocab));
  assert.throws(() => decodeGreedyCtc([1, 2, 3, 4, 5, 6, NaN], [1, 1, 7], vocab));
});
