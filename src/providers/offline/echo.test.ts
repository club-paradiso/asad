// @vitest-environment node
import { it, expect } from "vitest";
import { echoEstimate, reduceEcho } from "./echo";

function noise() {
  let seed = 271;
  return Float32Array.from({ length: 48000 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2147483648 - 1) * 0.25;
  });
}
const mse = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length;
it("reduces a stable delayed copy at several offsets", () => {
  const dry = noise();
  for (const delay of [881, 1920, 3157]) {
    const echoed = dry.map((v, i) => v + 0.4 * (dry[i - delay] ?? 0));
    const next = reduceEcho(echoed);
    expect(echoEstimate(echoed)?.delay).toBe(delay);
    expect(mse(next, dry)).toBeLessThan(mse(echoed, dry) / 10);
    expect(next).not.toBe(echoed);
  }
});
it("bypasses silence, short buffers, ambiguous periodic sound, noise and a changing delay", () => {
  const dry = noise();
  const moving = dry.map((x, i) => x + 0.4 * (dry[i - (i < 24000 ? 1311 : 2840)] ?? 0));
  for (const x of [
    dry,
    new Float32Array(20000),
    dry.subarray(0, 5000),
    dry.map((_, i) => Math.sin((i * Math.PI) / 16)),
    moving,
  ])
    expect(reduceEcho(x)).toBe(x);
});
