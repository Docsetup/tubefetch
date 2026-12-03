import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

/**
 * Anonymous public tunneling so the app can be reached outside the sandbox.
 *
 * Provider order (first one to hand back a URL wins):
 *   1. Cloudflare quick tunnel (vendored `tools/cloudflared`) — best, but
 *      account-less tunnels are sometimes refused from datacenter IPs.
 *   2. localhost.run (SSH based, `ssh -R 80:localhost:<port> nokey@…`) —
 *      free anonymous tunnels; the domain rotates periodically and the free
 *      tier is throttled, but it works from most networks.
 *
 * The tunnel auto-reconnects: if a provider drops or fails, the sequence
 * retries with a delay (bounded). The live URL is cached in `.public-url`
 * (git-ignored) and served by /api/public-url — the homepage banner shows
 * it. This is a convenience bridge, NOT permanent hosting; see DEPLOYMENT.md.
 */

const CF_TOOL = path.join(process.cwd(), "tools", "cloudflared");
const URL_FILE = path.join(process.cwd(), ".public-url");
const CF_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const LHR_URL_RE = /(https:\/\/[a-z0-9.-]+\.lhr\.life)|([a-z0-9]+\.app\.lhr\.life)/;
const MAX_ATTEMPTS = 60;
const RETRY_DELAY_MS = 10_000;

const store = globalThis as typeof globalThis & {
  __tunnelUrl?: string;
  __tunnelProvider?: string;
  __tunnelStarted?: boolean;
  __tunnelAttempts?: number;
};

export function getTunnelInfo(): { url: string | null; provider: string | null } {
  if (store.__tunnelUrl) {
    return { url: store.__tunnelUrl, provider: store.__tunnelProvider ?? null };
  }
  try {
    const v = fs.readFileSync(URL_FILE, "utf8").trim();
    return v ? { url: v, provider: "cached" } : { url: null, provider: null };
  } catch {
    return { url: null, provider: null };
  }
}

/** Wait for a URL matching `re` in the child's output, or resolve null on timeout. */
function waitForUrl(child: ChildProcess, re: RegExp, timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    let buf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString();
      if (buf.length > 120_000) buf = buf.slice(-30_000);
      if (settled) return;
      const m = buf.match(re);
      if (m) {
        settled = true;
        clearTimeout(timer);
        // Group 1 (if present) is a full URL; group 2 is a bare hostname;
        // regexes without groups yield the whole match in m[0].
        const url = m[1] ?? (m[2] ? `https://${m[2]}` : m[0]);
        resolve(url);
      }
    };
    child.stderr?.on("data", onData);
    child.stdout?.on("data", onData);
  });
}

function markTunnelAlive(child: ChildProcess, url: string, provider: string, port: string): void {
  store.__tunnelUrl = url;
  store.__tunnelProvider = provider;
  try {
    fs.writeFileSync(URL_FILE, `${url}\n`);
  } catch {
    /* best effort */
  }
  console.log(`[tunnel] PUBLIC URL (${provider}): ${url}`);
  child.on("exit", (code) => {
    console.warn(`[tunnel] ${provider} exited (code ${code}) — URL is dead.`);
    if (store.__tunnelUrl === url) {
      store.__tunnelUrl = undefined;
      store.__tunnelProvider = undefined;
      try {
        fs.unlinkSync(URL_FILE);
      } catch {
        /* ignore */
      }
    }
    scheduleRetry(port, `${provider} exited (code ${code})`);
  });
}

function killChild(child: ChildProcess): void {
  try {
    child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
}

function scheduleRetry(port: string, reason: string): void {
  if (store.__tunnelUrl) return; // a live tunnel exists (race) — nothing to do
  const attempts = (store.__tunnelAttempts ?? 0) + 1;
  store.__tunnelAttempts = attempts;
  if (attempts > MAX_ATTEMPTS) {
    console.warn(`[tunnel] giving up after ${attempts} attempts (last reason: ${reason}).`);
    return;
  }
  console.log(`[tunnel] retrying in ${RETRY_DELAY_MS / 1000}s (attempt ${attempts}/${MAX_ATTEMPTS}; ${reason})`);
  setTimeout(() => {
    void runSequence(port).catch((err) =>
      console.error("[tunnel] retry error:", err instanceof Error ? err.message : err)
    );
  }, RETRY_DELAY_MS);
}

async function runSequence(port: string): Promise<void> {
  // Remove any stale URL from a previous life before trying.
  try {
    fs.unlinkSync(URL_FILE);
  } catch {
    /* ignore */
  }

  // --- Provider 1: Cloudflare quick tunnel ---
  if (fs.existsSync(CF_TOOL)) {
    const cf = spawn(CF_TOOL, ["tunnel", "--no-autoupdate", "--url", `http://localhost:${port}`], {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    console.log("[tunnel] trying Cloudflare quick tunnel…");
    const cfUrl = await waitForUrl(cf, CF_URL_RE, 40_000);
    if (cfUrl) {
      cf.unref();
      markTunnelAlive(cf, cfUrl, "cloudflare", port);
      return;
    }
    killChild(cf);
    console.log("[tunnel] Cloudflare quick tunnel unavailable (registration refused/timeout).");
  }

  // --- Provider 2: localhost.run (SSH) ---
  const ssh = spawn(
    "ssh",
    [
      "-n",
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=accept-new",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=4",
      "-o", "ConnectTimeout=10",
      "-R", `80:localhost:${port}`,
      "nokey@localhost.run",
    ],
    { stdio: ["ignore", "pipe", "pipe"], env: process.env }
  );
  console.log("[tunnel] trying localhost.run SSH tunnel…");
  const sshUrl = await waitForUrl(ssh, LHR_URL_RE, 45_000);
  if (sshUrl) {
    ssh.unref();
    markTunnelAlive(ssh, sshUrl, "localhost.run", port);
    return;
  }
  killChild(ssh);
  scheduleRetry(port, "no provider succeeded");
}

export async function ensureTunnel(): Promise<void> {
  if (process.env.ENABLE_PUBLIC_TUNNEL === "0") return;
  if (store.__tunnelStarted) return;
  store.__tunnelStarted = true;
  store.__tunnelAttempts = 0;
  const port = process.env.PORT ?? "3000";
  // Run in the background — server boot must not wait for tunnel providers.
  void runSequence(port).catch((err) =>
    console.error("[tunnel] sequence error:", err instanceof Error ? err.message : err)
  );
}