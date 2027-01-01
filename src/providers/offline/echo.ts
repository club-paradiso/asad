/**
 * Detect a single delayed copy on the 16 kHz input. This is not a general
 * dereverberator. Leave ambiguous, tonal, very short and moving echoes alone.
 */
export function echoEstimate(samples: Float32Array) {
  const low = 640,
    high = 4000;
  if (samples.length < 16000) return;
  // Pre-emphasise and limit isolated impulses before estimating the lag.
  const x = new Float32Array(samples.length);
  let sum = 0;
  for (let i = 1; i < samples.length; i++) {
    x[i] = samples[i] - 0.95 * samples[i - 1];
    sum += x[i] * x[i];
  }
  const limit = 3 * Math.sqrt(sum / x.length);
  if (limit < 0.00003) return;
  for (let i = 0; i < x.length; i++) x[i] = Math.min(limit, Math.max(-limit, x[i]));
  function correlation(lag: number, start: number, end: number, step: number) {
    let a = 0,
      b = 0,
      c = 0;
    for (let i = start; i < end; i += step) {
      const now = x[i],
        before = x[i - lag];
      a += now * now;
      b += before * before;
      c += now * before;
    }
    return a * b > 1e-20 ? c / Math.sqrt(a * b) : 0;
  }
  const step = Math.max(3, Math.ceil((x.length - high) / 3600));
  const values = new Float32Array(high + 1);
  let best = low;
  for (let lag = low; lag <= high; lag++) {
    values[lag] = correlation(lag, high, x.length, step);
    if (values[lag] > values[best]) best = lag;
  }
  if (values[best] < 0.19) return;
  for (let lag = low; lag <= high; lag++)
    if (Math.abs(lag - best) > 12 && values[lag] > values[best] * 0.8) return;
  const half = Math.floor((best + x.length) / 2);
  const first = correlation(best, best, half, 1),
    last = correlation(best, half, x.length, 1);
  if (Math.min(first, last) < 0.16 || Math.abs(first - last) > 0.15) return;
  const r = correlation(best, best, x.length, 1);
  if (r < 0.2 || r > 0.47) return;
  // r = gain / (1 + gain²) for a single independent delayed copy.
  return { delay: best, gain: Math.min(0.56, (2 * r) / (1 + Math.sqrt(1 - 4 * r * r))) };
}

export function reduceEcho(input: Float32Array) {
  const echo = echoEstimate(input);
  if (!echo) return input;
  const result = input.slice();
  for (let i = echo.delay; i < result.length; i++)
    result[i] = Math.min(1, Math.max(-1, input[i] - echo.gain * result[i - echo.delay]));
  return result;
}
