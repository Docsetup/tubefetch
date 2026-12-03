import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

/**
 * Optionally starts the bgutil PO-token provider server (used by the
 * bgutil-ytdlp-pot-provider yt-dlp plugin to generate proof-of-origin tokens,
 * which make requests to YouTube look more legitimate — the cookie-free fix
 * for datacenter-IP bot checks).
 *
 * Enable by setting BGUTIL_SERVER_HOME to the directory containing
 * `build/main.js`. The project's Docker image bakes it in at
 * /opt/bgutil/server, so on Render/Docker this works out of the box.
 * (Alternatively, run a provider elsewhere and set POT_SERVER_URL — see
 * src/lib/ytdlp.ts.)
 */
export async function ensurePotServer(): Promise<void> {
  const home = process.env.BGUTIL_SERVER_HOME;
  if (!home) return;

  const mainJs = path.join(home, "build", "main.js");
  if (!fs.existsSync(mainJs)) {
    console.warn(`[pot-server] BGUTIL_SERVER_HOME set but ${mainJs} not found — skipping.`);
    return;
  }

  const port = parseInt(process.env.BGUTIL_PORT ?? "4416", 10);
  if (await isPortOpen("127.0.0.1", port)) {
    console.log(`[pot-server] Already running on port ${port}.`);
    return;
  }

  try {
    const child = spawn(
      process.execPath,
      // The server reads its bind address from CLI args (not the PORT env
      // var), so pass them explicitly — otherwise a non-default BGUTIL_PORT
      // would silently mismatch the plugin's base_url.
      [mainJs, "--host", "127.0.0.1", "--port", String(port)],
      {
        detached: true,
        stdio: "ignore",
        cwd: home,
        env: { ...process.env, PORT: String(port) },
      }
    );
    child.unref();
    console.log(`[pot-server] Starting bgutil POT server (pid ${child.pid}) on 127.0.0.1:${port}…`);
    // Wait until it accepts connections (first token generation can take
    // 30–60 s on low-CPU free tiers) so the first download doesn't race it.
    const ready = await waitForPort("127.0.0.1", port, 90_000);
    console.log(
      ready
        ? `[pot-server] bgutil POT server is up on 127.0.0.1:${port}.`
        : `[pot-server] WARNING: POT server not accepting connections after 90 s — downloads will proceed without PO tokens.`
    );
  } catch (err) {
    console.error("[pot-server] Failed to start:", err);
  }
}

function isPortOpen(host: string, port: number, timeoutMs = 700): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

function waitForPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = async (): Promise<void> => {
      if (await isPortOpen(host, port, 1000)) {
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(() => void tick(), 2000);
    };
    void tick();
  });
}