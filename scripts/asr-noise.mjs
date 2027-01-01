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

// Deterministic coloured rumble/hum with changing amplitude. This is a
// synthetic stress condition, not a recording from an actual service desk.
export function addColoredNoise(samples,snrDb,seed) {
  const white=whiteNoise(samples.length,1,seed);
  let low=0;
  const noise=white.map((value,i)=>{
    low=.96*low+.04*value;
    const envelope=.6+.4*Math.sin(2*Math.PI*i/(16000*1.7))**2;
    return envelope*(2.6*low+.06*Math.sin(2*Math.PI*50*i/16000)+.09*value);
  });
  const gain=rootMeanSquare(samples)/10**(snrDb/20)/Math.max(rootMeanSquare(noise),1e-12);
  const mixed=samples.map((x,i)=>x+noise[i]*gain);
  const peak=mixed.reduce((max,x)=>Math.max(max,Math.abs(x)),1);
  return mixed.map(x=>x/peak);
}
