import { hasAccess, isSameOrigin, readJsonBody } from "@/lib/guard";
import { languages } from "@/audience/protocol";
import { RequestRateLimiter } from "@/lib/rate-limit";
import { z } from "zod";

export const runtime = "nodejs";
const limit = new RequestRateLimiter({ windowMs: 60000, limit: 180 });
const tag = z.string().refine((t) => languages.some((l) => l.id === t));
const schema = z.strictObject({ source: tag, target: tag, text: z.string().trim().min(1).max(500) });
const fail = (status: number) => Response.json({}, { status });
export async function POST(request: Request) {
  const token = process.env.ASAD_FIELD_TOKEN;
  if (process.env.VERCEL || !token || token.length < 32) return fail(503);
  const opus = request.headers.has("x-asad-opus");
  if (opus && (process.env.ASAD_LOCAL_OPUS !== "1" || request.headers.get("x-asad-opus") !== "local"))
    return fail(503);
  const origin = request.headers.get("origin");
  if (
    !origin ||
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    !isSameOrigin(request) ||
    !hasAccess(request) ||
    !request.headers.get("content-type")?.startsWith("application/json")
  )
    return fail(403);
  if (!limit.check("local").allowed) return fail(429);
  const input = await readJsonBody(request, 8192);
  if (!input.ok) return fail(input.status);
  const parsed = schema.safeParse(input.value);
  if (!parsed.success) return fail(400);
  const { text, source, target } = parsed.data;
  if (opus && (source !== "ko-KR" || target !== "en-US")) return fail(400);
  const from = source.split("-")[0],
    to = target.split("-")[0];
  if (from === to || target === "zh-TW") return fail(400);
  try {
    const endpoint = opus ? "http://127.0.0.1:18733/translate" : "http://127.0.0.1:18731/translate";
    const r = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ text, source: from, target: to }),
      signal: opus ? AbortSignal.any([request.signal, AbortSignal.timeout(4400)]) : AbortSignal.timeout(14000),
    });
    if (!r.ok) return fail(503);
    const { result } = await r.json();
    if (typeof result !== "string" || !result.trim() || result.length > 1200) return fail(503);
    return Response.json({ result }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return fail(503);
  }
}
