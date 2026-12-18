import "server-only";
import { appEnv } from "@/lib/env";
import { createProvider } from "@/providers/llm/factory";
import { publicFreeOpenRouterFallbackModels, restorePublicFreeOpenRouter } from "@/providers/llm/public-free";

// Use exactly the same public, no-collection, free-only exception as Counter.
// Calling the general live router here would also allow its recovery providers.
export function publicEarbudProvider() {
  const env = restorePublicFreeOpenRouter(appEnv());
  const primary = env.llm.providers.openrouter;
  if (env.llm.routingMode === "local" || !primary.configured ||
      primary.model !== env.llm.openrouter.primaryModel ||
      !publicFreeOpenRouterFallbackModels(env).length) return null;
  return createProvider("openrouter", env);
}
