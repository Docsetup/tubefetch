import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";

/**
 * Optionally starts the bgutil PO-token provider server (used by the
 * bgutil-ytdlp-pot-provider yt-dlp plugin to generate proof-of-origin tokens,
 * which help YouTube requests look more legitimate).
 *
 * Enable by setting BGUTIL_SERVER_HOME to the directory containing
 * `build/main.js` (e.g. a clone of Brainicism/bgutil-ytdlp-pot-provider).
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
    const child = spawn(process.execPath, [mainJs], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, PORT: String(port) },
    });
    child.unref();
    console.log(`[pot-server] Started bgutil POT server (pid ${child.pid}) on port ${port}.`);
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