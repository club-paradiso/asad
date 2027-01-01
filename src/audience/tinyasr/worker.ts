import { engine, collect, wordsText, type State } from "../../../public/tinyasr/engine.mjs";
import { reduceEcho } from "@/providers/offline/echo";

let decoder: ReturnType<typeof engine>;
let state: State = { words: [], partial: "" };
let last = "";
const unpack = async (data: ArrayBuffer) =>
  new Uint8Array(
    await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
  );

self.onmessage = async ({ data }) => {
  const { id, action, at } = data;
  const begin = at === undefined ? 0 : performance.now();
  const stats =
    at === undefined
      ? undefined
      : {
          at,
          wait: Math.max(0, performance.timeOrigin + begin - at),
          n: data.samples?.length ?? data.buffered?.length ?? 0,
          stream: undefined as number | undefined,
          decode: undefined as number | undefined,
          echo: undefined as number | undefined,
          bytes: undefined as number | undefined,
        };
  try {
    if (action === "prepare") {
      decoder = engine(data.wasm, await unpack(data.weights), await unpack(data.vad), data.lang);
    } else if (action === "frame") {
      collect(state, decoder.push(data.samples, data.lowCpu));
      if (stats) stats.stream = performance.now() - begin;
      if (state.partial && state.partial !== last) {
        last = state.partial;
        self.postMessage({ id, partial: last });
      }
    } else if (action === "finish") {
      // Optional echo removal needs the entire segment, so it cannot run on partials.
      if (data.buffered) {
        const pcm = reduceEcho(data.buffered);
        if (stats) stats.echo = performance.now() - begin;
        for (let i = 0; i < pcm.length; i += 800)
          collect(state, decoder.push(pcm.subarray(i, i + 800), data.lowCpu));
      }
      const finalStart = stats ? performance.now() : 0;
      if (stats && data.buffered) stats.stream = finalStart - begin - (stats.echo ?? 0);
      collect(state, decoder.finish());
      if (stats) {
        stats.decode = performance.now() - finalStart;
        stats.bytes = decoder.memoryBytes();
      }
      self.postMessage({ id, final: wordsText(state.words) });
    } else if (action !== "reset") throw Error();
    if (action === "reset" || action === "finish") {
      decoder.reset();
      state = { words: [], partial: "" };
      last = "";
    }
    self.postMessage({ id, ack: action, stats });
  } catch {
    self.postMessage({ id, error: true });
  }
};
