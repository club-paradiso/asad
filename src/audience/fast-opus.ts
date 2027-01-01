import { enabledHere } from "./local-speech";
import type { Translate } from "./publisher";

// The presenter must opt in. Only the verified local pack is eligible.
export const fastOpus: Translate = async (text, signal) => {
  if (!enabledHere()) throw new Error("Loopback only");
  const r = await fetch("/api/audience/engine", {
    method: "POST",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "content-type": "application/json", "x-asad-opus": "local" },
    body: JSON.stringify({ text, source: "ko-KR", target: "en-US" }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(4600)]),
  });
  if (!r.ok) throw new Error("Local pack unavailable");
  const { result } = await r.json();
  if (typeof result !== "string" || /[<>]/.test(result)) throw new Error("Invalid result");
  return result;
};
