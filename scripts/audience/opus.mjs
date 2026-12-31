// Run with a verified local copy of the same q8 model as the browser host.
import { pipeline, env } from "@huggingface/transformers";
import { resolve } from "node:path";
import { readFileSync, appendFileSync } from "node:fs";
const [weights, input, output, offset = "0", step = "1"] = process.argv.slice(2);
env.allowRemoteModels = false;
const run = await pipeline("translation", resolve(weights), {
  device: "cpu",
  dtype: "q8",
  local_files_only: true,
  session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
});
const lines = readFileSync(input, "utf8").trimEnd().split("\n");
for (let i = Number(offset); i < lines.length; i += Number(step)) {
  const t = performance.now();
  const [value] = await run(lines[i], { max_new_tokens: 160, truncation: true });
  appendFileSync(
    output,
    JSON.stringify({ id: i, text: value.translation_text, ms: Math.round(performance.now() - t) }) + "\n",
  );
}
await run.dispose();
