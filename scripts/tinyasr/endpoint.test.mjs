import test from "node:test";
import assert from "node:assert/strict";
import { endpoint, summarize } from "./endpoint.mjs";
test("quiet speech is measurable below the peak threshold, sparse clicks are not speech", () => {
  const pcm = new Float32Array(16000);
  assert.deepEqual(endpoint(pcm), { kind: "silence", end: null });
  pcm[15000] = 0.8;
  assert.equal(endpoint(pcm).end, null);
  pcm[15000] = 0;
  pcm.fill(0.004, 320, 8000);
  assert.deepEqual(endpoint(pcm), { kind: "quiet", end: 500 });
});
test("all failed, held and early cases remain in the denominator", () => {
  const result = summarize([
    { status: "delivered", readerMs: 1500 },
    { status: "delivered", readerMs: 3000 },
    { status: "early" },
    { status: "held" },
    { status: "ambiguous" },
  ]);
  assert.equal(result.within[2000], 0.2);
  assert.equal(result.stages.readerMs.p50, 2250);
  assert.equal(result.stages.readerMs.p99, 3000);
  assert.equal(result.rate, 0.4);
  assert.equal(summarize([{ status: "held" }]).stages.readerMs.p50, null);
});
