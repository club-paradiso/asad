import { hasAccess, isSameOrigin } from "@/lib/guard";
import { RequestRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
const maximum = 14 * 16000 * 4;
const limit = new RequestRateLimiter({ windowMs: 60000, limit: 90 });
const headers = { "cache-control": "private, no-store" };
const fail = (status: number) => Response.json({}, { status, headers });

// No public ASR service. This route only exists for a local presenter who
// explicitly selected the CPU decoder. Room storage never sees a waveform.
export async function POST(request: Request) {
  const token = process.env.ASAD_FIELD_TOKEN;
  if (process.env.VERCEL || process.env.ASAD_LOCAL_SPEECH !== "1" || !token || token.length < 32)
    return fail(503);
  const origin = request.headers.get("origin");
  if (
    !origin ||
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    !isSameOrigin(request) ||
    !hasAccess(request) ||
    request.headers.get("content-type") !== "application/octet-stream" ||
    request.headers.get("x-asad-speech") !== "ko-16000-f32le" ||
    request.headers.has("content-encoding")
  )
    return fail(403);
  const length = request.headers.get("content-length");
  if (length === null || !/^\d+$/.test(length) || Number(length) % 4) return fail(400);
  const size = Number(length);
  if (size > maximum) return fail(413);
  if (!limit.check("local").allowed) return fail(429);
  try {
    const samples = new Uint8Array(size);
    const reader = request.body?.getReader();
    let offset = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length + offset > size) {
        void reader.cancel().catch(() => {});
        return fail(413);
      }
      samples.set(value, offset);
      offset += value.length;
    }
    if (offset !== size) return fail(400);
    const r = await fetch("http://127.0.0.1:18732/speech", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      body: samples,
      headers: { "Content-Type": "application/octet-stream", Authorization: "Bearer " + token },
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
    });
    if (!r.ok) return fail(503);
    const { text } = await r.json();
    if (typeof text !== "string" || text.length > 500 || (!size && text !== "")) return fail(503);
    return Response.json({ text }, { headers });
  } catch {
    return fail(503);
  }
}
