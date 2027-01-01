// ASAD bindings for TinyASR's public C API (Apache-2.0). A worker owns one
// model and at most one utterance. Copy borrowed strings before the next call.
export function wordsText(words) {
  return words
    .map((w, i) => (i && !w.join ? " " : "") + w.text)
    .join("")
    .trim();
}

export function engine(wasm, weights, vad, lang) {
  const api = new WebAssembly.Instance(new WebAssembly.Module(wasm), {
    env: { now: () => performance.now() / 1000 },
  }).exports;
  const heap = () => new Uint8Array(api.memory.buffer);
  function string(ptr) {
    if (!ptr) throw Error("TinyASR response missing");
    const bytes = heap();
    const end = bytes.indexOf(0, ptr);
    if (end < 0) throw Error("Invalid TinyASR response");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(ptr, end));
  }
  function using(data, fn) {
    const ptr = api.tinyasr_alloc(data.byteLength);
    if (!ptr) throw Error("Out of memory");
    try {
      heap().set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), ptr);
      return fn(ptr, data.byteLength);
    } finally {
      api.tinyasr_dealloc(ptr, data.byteLength);
    }
  }
  const checked = (fn) =>
    using(new Uint8Array(512), (ptr, size) => {
      const result = fn(ptr, size);
      if (!result) throw Error(string(ptr));
      return result;
    });
  const model = using(weights, (a, an) =>
    using(vad, (b, bn) => checked((e, n) => api.tinyasr_load(a, an, b, bn, e, n))),
  );
  const language = new TextEncoder().encode(lang + "\0");
  let session = 0;
  function reset() {
    if (session) api.tinyasr_session_free(session);
    session = 0;
  }
  function push(pcm) {
    if (!session)
      session = using(language, (l) =>
        checked((e, n) => api.tinyasr_session_new(model, l, api.tinyasr_clock(), 1, 0, e, n)),
      );
    return using(pcm, (p) => JSON.parse(string(api.tinyasr_session_push(session, p, pcm.length))));
  }
  function finish() {
    if (!session) return [];
    try {
      return JSON.parse(string(api.tinyasr_session_finish(session)));
    } finally {
      reset();
    }
  }
  return { push, finish, reset };
}

// Never promote a partial, including at the end of an empty/failed session.
// A replace event supersedes earlier commits for this *private* segment.
export function collect(state, events) {
  for (const event of events) {
    if (event.type === "commit" || event.type === "replace") {
      if (event.type === "replace") state.words.length = 0;
      state.words.push(...event.words);
      state.partial = "";
    } else if (event.type === "partial") {
      state.partial = wordsText([...state.words, ...event.open, ...event.tail]);
    }
  }
}
