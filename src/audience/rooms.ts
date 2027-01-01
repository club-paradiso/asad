import "server-only";
import { totals, needsReminder, type Counts, type Reply } from "./check";
import { normaliseCode } from "@/counter/codes";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { resolveCounterRedisConfig } from "@/counter/store";
import { secretsMatch } from "@/lib/guard";
import {
  AudienceError,
  HISTORY,
  languages,
  MAX_TARGETS,
  type Caption,
  type Question,
  type View,
} from "./protocol";

import { spots, type Notice } from "./notice";
const idle = 90_000;
const lifetime = 4 * 3600_000;
const token = () => randomBytes(24).toString("base64url");
const secret = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const language = z.string().refine((code) => languages.some((l) => l.id === code));
const text = z.string().trim().min(1).max(1200);
const sequence = z.int().min(1).max(1000000);
const auth = { room: secret, host: secret };
const details = z.strictObject({
  time: z.union([z.literal(""), z.iso.time({ precision: -1 })]),
  date: z.union([z.literal(""), z.iso.date()]),
  spot: z.union([z.literal(""), z.enum(spots)]),
  won: z.string().regex(/^\d{0,11}$/),
  floor: z.string().regex(/^(B?\d{1,3})?$/),
  desk: z.string().regex(/^\d{0,4}$/),
  noPhoto: z.boolean(),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    source: language,
    targets: z.array(language).max(MAX_TARGETS),
  }),
  z.strictObject({
    action: z.literal("view"),
    room: secret,
    language: language.optional(),
    version: z.int().optional(),
  }),
  z.strictObject({
    action: z.literal("notice"),
    ...auth,
    base: z.int().nonnegative(),
    details,
    seq: sequence.optional(),
    check: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal("remind"),
    ...auth,
    rev: sequence,
    language,
    round: z.int().min(0).max(19),
  }),
  z.strictObject({
    action: z.literal("reply"),
    language: language.optional(),
    order: sequence.optional(),
    room: secret,
    rev: sequence,
    token: secret,
    value: z.enum(["seen", "new", "old", "unknown"]),
  }),
  z.strictObject({
    action: z.literal("invite"),
    ...auth,
    id: secret,
    code: z
      .string()
      .length(4)
      .refine((v) => normaliseCode(v) === v),
  }),
  z.strictObject({ action: z.literal("collect"), room: secret, id: secret }),
  z.strictObject({ action: z.literal("ask"), room: secret, language, text: text.max(300) }),
  z.strictObject({ action: z.literal("inbox"), ...auth }),
  z.strictObject({ action: z.literal("dismiss"), ...auth, id: secret }),
  z.strictObject({
    action: z.literal("publish"),
    ...auth,
    line: z.strictObject({
      seq: sequence,
      revision: sequence,
      original: text.max(500),
      translations: z.record(language, text),
    }),
  }),
  z.strictObject({ action: z.literal("end"), ...auth }),
]);

type Room = {
  host: string;
  source: string;
  languages: string[];
  version: number;
  notice?: Notice;
  replies?: Record<string, Reply>;
  locales?: Record<string, string>;
  orders?: Record<string, number>;
  reminders?: Record<string, { round: number; before: Counts }>;
  invites?: Record<string, string>;
  until: number;
  active: number;
  lines: Caption[];
  inbox: Question[];
};
function inbox(room: Room) {
  const groups = room.languages
    .map((language) => {
      const counts = totals();
      for (const [id, v] of Object.entries(room.replies ?? {}))
        if ((room.locales?.[id] ?? room.source) === language) counts[v]++;
      return {
        language,
        counts,
        round: room.reminders?.[language]?.round ?? 0,
        before: room.reminders?.[language]?.before,
      };
    })
    .filter((g) => g.round || Object.values(g.counts).some(Boolean));
  return { questions: room.inbox, counts: totals(room.replies), groups, revision: room.notice?.revision };
}
type Entry = { key: string; value: Room };
type Write = (key: string, before: Entry | undefined, after?: Room) => Promise<boolean>;
const memory = new Map<string, Entry>();
// Only the in-process store can notify local readers. Never attach
// listeners to a Redis deployment or wake them on private inbox changes.
const listeners = new Map<string, Set<() => void>>();
let pending = 0;
function changed(key: string) {
  for (const finish of listeners.get(key) ?? []) finish();
}
function waitForChange(key: string, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const room = listeners.get(key) ?? new Set<() => void>();
    const finish = () => {
      if (!room.delete(finish)) return;
      pending--;
      if (!room.size) listeners.delete(key);
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 3000);
    room.add(finish);
    listeners.set(key, room);
    pending++;
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
const expired = (room: Room, now: number) => room.until <= now || room.active + idle <= now;
function sweep() {
  for (const [key, entry] of memory)
    if (expired(entry.value, Date.now())) {
      memory.delete(key);
      changed(key);
    }
}
const local = {
  read(key: string) {
    return memory.get(key);
  },
  async write(key, before, after) {
    if (memory.get(key) !== before) return false;
    if (!after) memory.delete(key);
    else {
      if (!before) {
        sweep();
        if (memory.size >= 64) throw new AudienceError(503);
        if (!memory.size) {
          const timer = setInterval(() => {
            sweep();
            if (!memory.size) clearInterval(timer);
          }, 15000);
          timer.unref?.();
        }
      }
      memory.set(key, { key: token(), value: after });
    }
    if (!after || after.version !== before?.value.version) changed(key);
    return true;
  },
} satisfies { read(key: string): Entry | undefined; write: Write };

// Multi-instance storage is opt-in. A local demo never touches Counter's quota.
// Compare an opaque revision rather than serialising the room twice per write.
const cas = `
local current = redis.call('GET', KEYS[1])
if current then
  if cjson.decode(current).key ~= ARGV[1] then return 0 end
elseif ARGV[1] ~= '' then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1])
else redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) end
return 1`;
function storage() {
  if (process.env.ASAD_AUDIENCE_REDIS !== "1") {
    if (process.env.VERCEL) throw new AudienceError(503);
    return local;
  }
  const config = resolveCounterRedisConfig();
  if (!config) throw new AudienceError(503);
  const { url, token: bearer } = config;
  async function redis(args: (string | number)[]) {
    const response = await fetch(url, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
      headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new AudienceError(503);
    const result = await response.json();
    if (result.error) throw new AudienceError(503);
    return result.result;
  }
  const write: Write = async (key, before, after) => {
    const ttl = after ? Math.min(after.until, after.active + idle) - Date.now() : 1;
    if (ttl < 1) throw new AudienceError(410);
    return (
      (await redis([
        "EVAL",
        cas,
        1,
        key,
        before?.key ?? "",
        after ? JSON.stringify({ key: token(), value: after }) : "",
        ttl,
      ])) === 1
    );
  };
  return {
    async read(key: string): Promise<Entry | undefined> {
      const raw = await redis(["GET", key]);
      return raw ? JSON.parse(raw) : undefined;
    },
    write,
  };
}

type ResponseCommand = Extract<z.infer<typeof command>, { action: "reply" }>;
function recordReply(current: Room, next: Room, cmd: ResponseCommand) {
  if (cmd.language && !current.languages.includes(cmd.language)) return new AudienceError(400);
  if (!current.notice?.check || current.notice.revision !== cmd.rev) return new AudienceError(409);
  const old = next.replies ?? {};
  const order = next.orders?.[cmd.token] ?? 0;
  if (order && (cmd.order ?? 0) <= order) return;
  const locale = cmd.language ?? next.locales?.[cmd.token] ?? current.source;
  const value = cmd.value === "seen" && old[cmd.token] ? old[cmd.token] : cmd.value;
  if (!cmd.order && old[cmd.token] === value && locale === next.locales?.[cmd.token]) return;
  if (!old[cmd.token] && Object.keys(old).length >= 500) return new AudienceError(429);
  // Copy-on-first-write. A failed CAS never mutates the initial snapshot.
  if (next.replies === current.replies) {
    next.replies = { ...old };
    next.orders = { ...current.orders };
    next.locales = { ...current.locales };
  }
  next.replies![cmd.token] = value;
  next.locales![cmd.token] = locale;
  if (cmd.order) next.orders![cmd.token] = cmd.order;
}

type ResponseRequest = {
  cmd: ResponseCommand;
  resolve: (v: { ok: true }) => void;
  reject: (e: unknown) => void;
};
const batches = new Map<string, ResponseRequest[]>();
async function flushReplies(key: string, store: ReturnType<typeof storage>, jobs: ResponseRequest[]) {
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const entry = await store.read(key);
      if (!entry || expired(entry.value, Date.now())) throw new AudienceError(410);
      const current = entry.value,
        next = { ...current };
      const results = jobs.map(({ cmd }) => recordReply(current, next, cmd));
      if (next.replies === current.replies || (await store.write(key, entry, next))) {
        jobs.forEach(({ resolve, reject }, i) => (results[i] ? reject(results[i]) : resolve({ ok: true })));
        return;
      }
      // Re-read the entire revision on contention with another server or
      // the host. A newly corrected notice invalidates the old batch.
      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20 * (attempt + 1)));
    }
    throw new AudienceError(503);
  } catch (e) {
    for (const job of jobs) job.reject(e);
  }
}

// A burst shares one read and CAS per room per instance. Do not acknowledge a
// queued response until the backing store accepted that exact room revision.
function batchReply(key: string, store: ReturnType<typeof storage>, cmd: ResponseCommand) {
  let jobs = batches.get(key);
  if (!jobs) {
    if (batches.size >= 128) throw new AudienceError(429);
    const batch: ResponseRequest[] = [];
    jobs = batch;
    batches.set(key, batch);
    setTimeout(() => {
      batches.delete(key);
      void flushReplies(key, store, batch);
    }, 12);
  }
  if (jobs.length >= 500) throw new AudienceError(429);
  const queue = jobs;
  return new Promise<{ ok: true }>((resolve, reject) => queue.push({ cmd, resolve, reject }));
}

export async function operate(input: unknown, watch?: AbortSignal) {
  const parsed = command.safeParse(input);
  if (!parsed.success) throw new AudienceError(400);
  const cmd = parsed.data;
  const store = storage();
  const room = cmd.action === "create" ? token() : cmd.room;
  const key = "asad:audience:v1:" + room;
  if (store !== local && cmd.action === "reply") return batchReply(key, store, cmd);
  if (cmd.action === "create") {
    const host = token();
    const now = Date.now();
    if (
      !(await store.write(key, undefined, {
        host,
        source: cmd.source,
        languages: [...new Set([cmd.source, ...cmd.targets])],
        version: 0,
        until: now + lifetime,
        active: now,
        lines: [],
        inbox: [],
      }))
    )
      throw new AudienceError(503);
    return { room, host };
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    // An await on a resolved local read lets every same-tick reply see
    // the same room version. Complete the in-memory mutation synchronously
    // up to the first write. Remote stores still use their atomic CAS.
    const entry = store === local ? local.read(key) : await store.read(key);
    const now = Date.now();
    if (!entry || expired(entry.value, now)) throw new AudienceError(410);
    const current = entry.value;
    if ("host" in cmd && !secretsMatch(cmd.host, current.host)) throw new AudienceError(403);
    if ("language" in cmd && cmd.language && !current.languages.includes(cmd.language))
      throw new AudienceError(400);
    if (cmd.action === "view") {
      const { source, languages, version } = current;
      const language = cmd.language ?? source;
      const result: View = { source, languages, version };
      if (watch && store === local && pending < 1024 && (listeners.get(key)?.size ?? 0) < 256) {
        if (cmd.version === version) {
          // Register synchronously after the version check. Re-read after
          // waking so expiration, deletion and language filtering still apply.
          await waitForChange(key, watch);
          const refreshed: View = (await operate(input)) as View;
          refreshed.watch = true;
          return refreshed;
        }
        result.watch = true;
      }
      if (current.notice) result.notice = current.notice;
      const reminder = current.reminders?.[language]?.round;
      if (reminder) result.reminder = reminder;
      if (cmd.version !== version)
        result.lines = current.lines.map(({ seq, revision, original, translations }) => ({
          seq,
          revision,
          original,
          text: language === source ? original : (translations[language] ?? ""),
        }));
      return result;
    }
    if (cmd.action === "end") {
      if (await store.write(key, entry, undefined)) return { ok: true };
      continue;
    }
    if (cmd.action === "collect") {
      if (!current.inbox.some((q) => q.id === cmd.id)) throw new AudienceError(410);
      return { code: current.invites?.[cmd.id] ?? null };
    }
    const next = { ...current };
    if (cmd.action === "reply") {
      const failure = recordReply(current, next, cmd);
      if (failure) throw failure;
      if (next.replies === current.replies) return { ok: true };
    } else if (cmd.action === "ask") {
      if (current.inbox.length >= 32) throw new AudienceError(429);
      next.inbox = [...current.inbox, { id: token(), language: cmd.language, text: cmd.text }];
    } else {
      if (cmd.action === "inbox" && now - current.active < 15000) return inbox(current);
      next.active = now;
      if (cmd.action === "remind") {
        const group = inbox(current).groups.find((g) => g.language === cmd.language);
        if (
          !current.notice?.check ||
          current.notice.revision !== cmd.rev ||
          !group ||
          group.round !== cmd.round ||
          !needsReminder(group.counts)
        )
          throw new AudienceError(409);
        next.reminders = {
          ...current.reminders,
          [cmd.language]: { round: group.round + 1, before: group.counts },
        };
        next.version++;
      }
      if (cmd.action === "notice") {
        const old = current.notice;
        if ((old?.revision ?? 0) !== cmd.base) throw new AudienceError(409);
        if (cmd.seq && !current.lines.some((l) => l.seq === cmd.seq)) throw new AudienceError(409);
        if (!Object.values(cmd.details).some(Boolean)) throw new AudienceError(400);
        const replaced = [...(old?.replaced ?? [])];
        if (old?.seq && old.seq !== cmd.seq) replaced.push(old.seq);
        next.replies = {};
        next.locales = {};
        next.orders = {};
        next.reminders = {};
        next.notice = {
          check: !!(cmd.check && old),
          revision: cmd.base + 1,
          details: cmd.details,
          previous: old?.details,
          seq: cmd.seq,
          replaced: replaced.slice(-HISTORY),
        };
        next.version++;
      }
      if (cmd.action === "invite") {
        if (!current.inbox.some((q) => q.id === cmd.id)) throw new AudienceError(410);
        next.invites = { ...current.invites, [cmd.id]: cmd.code };
      }
      if (cmd.action === "dismiss") {
        next.inbox = current.inbox.filter((q) => q.id !== cmd.id);
        next.invites = { ...current.invites };
        delete next.invites[cmd.id];
      }
      if (cmd.action === "publish") {
        const line = cmd.line;
        if (
          Object.keys(line.translations).some(
            (lang) => !current.languages.includes(lang) || lang === current.source,
          )
        ) {
          throw new AudienceError(400);
        }
        const old = current.lines.find((l) => l.seq === line.seq);
        if (old && old.revision >= line.revision) return { ok: true };
        if (!old && line.seq !== (current.lines.at(-1)?.seq ?? 0) + 1) throw new AudienceError(409);
        next.lines = old
          ? current.lines.map((l) => (l === old ? line : l))
          : [...current.lines, line].slice(-HISTORY);
        next.version++;
      }
    }
    if (await store.write(key, entry, next)) {
      if (cmd.action === "ask") return { id: next.inbox.at(-1)!.id };
      return cmd.action === "inbox"
        ? inbox(next)
        : cmd.action === "notice"
          ? { notice: next.notice }
          : { ok: true };
    }
  }
  throw new AudienceError(503);
}
