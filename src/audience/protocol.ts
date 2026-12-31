import { LANGUAGES } from "@/lib/languages";

export const languages = LANGUAGES.filter((item) => item.translator);
export const MAX_TARGETS = 8;
export const HISTORY = 24;
export type Keys = { room: string; host: string };
export type Caption = {
  seq: number;
  revision: number;
  original: string;
  translations: Record<string, string>;
};
export type Question = { id: string; language: string; text: string };
export type View = {
  watch?: true;
  reminder?: number;
  notice?: import("./notice").Notice;
  source: string;
  languages: string[];
  version: number;
  lines?: { seq: number; revision: number; original: string; text: string }[];
};

export class AudienceError extends Error {
  constructor(readonly status: number) {
    super("Audience " + status);
  }
}

export async function send<T>(body: object, keepalive = false, watch?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch("/api/audience", {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(watch ? { "x-asad-watch": "1" } : {}) },
    body: JSON.stringify(body),
    signal: watch && typeof AbortSignal.any === "function" ? AbortSignal.any([watch, timeout]) : timeout,
    keepalive,
  });
  if (!response.ok) throw new AudienceError(response.status);
  return response.json();
}
