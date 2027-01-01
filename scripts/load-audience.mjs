// Local-only transport check. No microphone, translation engine or third-party service.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const targets = ["en-US", "ja-JP", "zh-CN", "vi-VN", "fr-FR", "es-ES", "ar-SA", "de-DE"];
async function post(body) {
  const response = await fetch(new URL("/api/audience", base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200);
  return response.json();
}
const keys = await post({ action: "create", source: "ko-KR", targets });
const times = [];
try {
  for (let seq = 1; seq <= 12; seq++) {
    const translations = Object.fromEntries(targets.map((lang) => [lang, lang + " " + seq]));
    await post({
      action: "publish",
      ...keys,
      line: { seq, revision: 1, original: "문장 " + seq, translations },
    });
    await Promise.all(
      Array.from({ length: 100 }, async (_, i) => {
        const language = targets[i % targets.length];
        const started = performance.now();
        const data = await post({ action: "view", language, room: keys.room, version: seq - 1 });
        times.push(performance.now() - started);
        assert.equal(data.lines.at(-1).text, translations[language]);
        assert.equal(data.lines.length, seq);
        assert.equal(data.version, seq);
        assert.ok(!data.host && !data.inbox);
      }),
    );
  }
  times.sort((a, b) => a - b);
  console.log(
    "Local reads",
    times.length,
    "median / p95 ms",
    ...[0.5, 0.95].map((q) => times[Math.floor(times.length * q)].toFixed(1)),
  );
} finally {
  await post({ action: "end", ...keys });
}
