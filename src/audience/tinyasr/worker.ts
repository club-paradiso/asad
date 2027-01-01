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
  const { id, action } = data;
  try {
    if (action === "prepare") {
      decoder = engine(data.wasm, await unpack(data.weights), await unpack(data.vad), data.lang);
    } else if (action === "frame") {
      collect(state, decoder.push(data.samples));
      if (state.partial && state.partial !== last) {
        last = state.partial;
        self.postMessage({ id, partial: last });
      }
    } else if (action === "finish") {
      // Optional echo removal needs the entire segment, so it cannot run on partials.
      if (data.buffered) {
        const pcm = reduceEcho(data.buffered);
        for (let i = 0; i < pcm.length; i += 800) collect(state, decoder.push(pcm.subarray(i, i + 800)));
      }
      collect(state, decoder.finish());
      self.postMessage({ id, final: wordsText(state.words) });
    } else if (action !== "reset") throw Error();
    if (action === "reset" || action === "finish") {
      decoder.reset();
      state = { words: [], partial: "" };
      last = "";
    }
    self.postMessage({ id, ack: action });
  } catch {
    self.postMessage({ id, error: true });
  }
};
