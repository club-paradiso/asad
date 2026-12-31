// Explicit opt-in for a trusted, isolated Wi-Fi network. Build first.
import { networkInterfaces } from "node:os";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { lanOrigin } from "../../src/audience/lan.ts";
const [, , host, port = "3000"] = process.argv;
const origin = lanOrigin("http://" + host + ":" + port);
if (
  !origin ||
  host.startsWith("127.") ||
  +port < 1024 ||
  !Object.values(networkInterfaces())
    .flat()
    .some((i) => !i.internal && i.address === host)
) {
  throw new Error(
    "Use node --import tsx scripts/audience/lan.mjs <private IPv4 of this computer> [port >= 1024]",
  );
}
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
console.log(
  "Host http://127.0.0.1:" +
    port +
    "/audience/host · Audience " +
    origin +
    " · Unencrypted. Use an isolated network.",
);
const child = spawn(process.execPath, [next, "start", "-H", "0.0.0.0", "-p", port], {
  stdio: "inherit",
  env: { ...process.env, ASAD_LAN_ORIGIN: origin, ASAD_AUDIENCE_REDIS: "0", NEXT_TELEMETRY_DISABLED: "1" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
