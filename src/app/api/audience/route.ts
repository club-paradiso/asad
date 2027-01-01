import { lanOrigin } from "@/audience/lan";
import { AudienceError } from "@/audience/protocol";
import { operate } from "@/audience/rooms";
import { clientAddress, hasAccess, isSameOrigin, readJsonBody } from "@/lib/guard";
import { RequestRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
const perMinute = (limit: number) => new RequestRateLimiter({ windowMs: 60000, limit });
const create = perMinute(12);
const ask = perMinute(40);
const general = perMinute(6000); // Many listeners can share one venue IP.
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request) || !request.headers.get("content-type")?.startsWith("application/json")) {
      return reply({}, 403);
    }
    const address = clientAddress(request);
    if (!general.check(address).allowed) return reply({}, 429);
    const body = await readJsonBody(request, 48 * 1024);
    if (!body.ok) return reply({}, body.status);
    const action = (body.value as { action?: unknown } | null)?.action;
    if (action === "create") {
      if (!hasAccess(request)) return reply({}, 403);
      if (!create.check(address).allowed) return reply({}, 429);
    }
    if (action === "ask" && !ask.check(address).allowed) return reply({}, 429);
    const result = await operate(
      body.value,
      action === "view" && request.headers.get("x-asad-watch") === "1" ? request.signal : undefined,
    );
    const viewerOrigin =
      action === "create" &&
      !process.env.VERCEL &&
      process.env.ASAD_AUDIENCE_REDIS !== "1" &&
      lanOrigin(process.env.ASAD_LAN_ORIGIN);
    return reply(viewerOrigin ? { ...result, viewerOrigin } : result);
  } catch (error) {
    return reply({}, error instanceof AudienceError ? error.status : 503);
  }
}
