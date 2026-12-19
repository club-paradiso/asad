// Deterministic stress inputs, never counted as new speakers or field evidence.
export function whiteNoise(length, rms, seed) {
  let state = seed >>> 0;
  const samples = Float32Array.from({length}, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  });
  const gain = rms / rootMeanSquare(samples);
  return samples.map(value => value * gain);
}

export function rootMeanSquare(samples) {
  return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
}

export function addNoise(samples, snrDb, seed) {
  const noise = whiteNoise(samples.length, rootMeanSquare(samples) / 10 ** (snrDb / 20), seed);
  const mixed = samples.map((value, i) => value + noise[i]);
  const peak = mixed.reduce((max, value) => Math.max(max, Math.abs(value)), 1);
  return mixed.map(value => value / peak);
}
