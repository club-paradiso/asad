export function enabledHere() {
  return (
    ["localhost", "127.0.0.1"].includes(location.hostname) &&
    new URLSearchParams(location.search).get("cpu") === "1"
  );
}

export async function recognizeHere(samples: Float32Array, signal: AbortSignal): Promise<string> {
  if (!enabledHere() || samples.length > 14 * 16000) throw new Error("Local microphone unavailable");
  // Explicit little-endian bytes across browser/server architectures.
  const data = new DataView(new ArrayBuffer(samples.length * 4));
  for (let i = 0; i < samples.length; i++) data.setFloat32(i * 4, samples[i], true);
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 17000);
  try {
    const r = await fetch("/api/audience/speech", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
      headers: { "content-type": "application/octet-stream", "x-asad-speech": "ko-16000-f32le" },
      signal: controller.signal,
      body: data.buffer,
    });
    if (!r.ok) throw new Error("Local microphone unavailable");
    const { text } = await r.json();
    if (typeof text !== "string" || text.length > 500) throw new Error("Invalid result");
    return text;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
