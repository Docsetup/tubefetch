import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { db } from "@/db";
import { downloads } from "@/db/schema";

export type JobStatus =
  | "queued"
  | "fetching"
  | "downloading"
  | "processing"
  | "ready"
  | "error";

export interface DownloadJob {
  id: string;
  videoId: string;
  url: string;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  durationSec: number | null;
  kind: "video" | "audio";
  quality: string;
  format: string;
  status: JobStatus;
  progressPct: number | null;
  speed: string | null;
  eta: string | null;
  fileSize: number | null;
  error: string | null;
  filePath: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface VideoInfo {
  videoId: string;
  title: string;
  channel: string | null;
  durationSec: number | null;
  thumbnail: string | null;
  viewCount: number | null;
  uploadDate: string | null;
  heights: number[];
  webpageUrl: string;
}

const TOOL_DIR = path.join(process.cwd(), "tools");

/**
 * Resolve a tool binary: explicit env var → vendored copy in ./tools
 * (survives environment resets) → system PATH.
 */
function resolveTool(vendoredName: string, envVar: string, pathName: string): string {
  const fromEnv = process.env[envVar];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const vendored = path.join(TOOL_DIR, vendoredName);
  if (fs.existsSync(vendored)) return vendored;
  return pathName;
}

const YT_DLP = resolveTool("yt-dlp", "YTDLP_PATH", "yt-dlp");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Point yt-dlp at the vendored ffmpeg/ffprobe when present. */
function ffmpegLocationArgs(): string[] {
  if (fs.existsSync(path.join(TOOL_DIR, "ffmpeg"))) {
    return ["--ffmpeg-location", TOOL_DIR];
  }
  return [];
}

const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2h
const MAX_JOBS = 60;
const INFO_TTL_MS = 10 * 60 * 1000;

/**
 * Resolves YouTube cookies for yt-dlp. `YTDLP_COOKIES` accepts EITHER:
 *   - a path to a Netscape-format cookies.txt file, or
 *   - the raw cookies.txt CONTENT pasted directly into the env var
 *     (for hosts without writable/persistent mounts, e.g. Render free tier).
 * Raw content is materialized once into a 0600 temp file and reused.
 */
let cachedCookiesPath: string | null = null;
export function cookiesFile(): string | null {
  const raw = process.env.YTDLP_COOKIES?.trim();
  if (!raw) return null;
  if (fs.existsSync(raw)) return raw; // looks like a path to an existing file
  if (cachedCookiesPath && fs.existsSync(cachedCookiesPath)) return cachedCookiesPath;
  try {
    const p = path.join(os.tmpdir(), "tubefetch-cookies.txt");
    fs.writeFileSync(p, raw.endsWith("\n") ? raw : `${raw}\n`, { mode: 0o600 });
    cachedCookiesPath = p;
    return p;
  } catch {
    return null;
  }
}

/**
 * PO-token provider wiring — the cookie-free fix for datacenter-IP bot checks.
 * Priority:
 *   1. POT_SERVER_URL — an external/sidecar provider (e.g. a separate Render
 *      service: "youtube-pot-provider:4416" or its public URL).
 *   2. BGUTIL_SERVER_HOME — the local server that pot-server.ts auto-starts on
 *      boot (the Docker image bakes it in at /opt/bgutil/server).
 * Returns the base URL for the bgutil yt-dlp plugin, or null when no provider
 * is configured (the plugin, if installed, then auto-discovers a server on
 * 127.0.0.1:4416 by itself).
 */
function potBaseUrl(): string | null {
  const external = process.env.POT_SERVER_URL?.trim();
  if (external) {
    return external.includes("://") ? external.replace(/\/+$/, "") : `http://${external}`;
  }
  if (process.env.BGUTIL_SERVER_HOME?.trim()) {
    return `http://127.0.0.1:${process.env.BGUTIL_PORT?.trim() || "4416"}`;
  }
  return null;
}

/**
 * Remote-agent mode — the guaranteed fix for a hard-flagged host IP with no
 * cookies and no paid proxy: a tiny yt-dlp agent (agent/remote-agent.py) runs
 * on a machine with a clean IP (your home connection, exposed via a free
 * Tailscale Funnel / Cloudflare tunnel). When YTDLP_REMOTE_URL +
 * YTDLP_REMOTE_SECRET are set, info and downloads are delegated to it; this
 * server keeps serving the UI and streaming the finished file to users.
 * YouTube only ever sees the AGENT's IP. Unset both vars = local engine.
 */
function remoteCfg(): { url: string; secret: string } | null {
  const url = process.env.YTDLP_REMOTE_URL?.trim();
  if (!url) return null;
  return { url: url.replace(/\/+$/, ""), secret: process.env.YTDLP_REMOTE_SECRET?.trim() ?? "" };
}

async function remoteFetch(
  pathName: string,
  init: RequestInit,
  cfg: { url: string; secret: string }
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cfg.secret) headers.set("X-Tubefetch-Secret", cfg.secret);
  return fetch(`${cfg.url}${pathName}`, { ...init, headers });
}

/**
 * Player-client fallback chain, tried in order by yt-dlp when a specific
 * chain is requested. `undefined` = let yt-dlp use its own tuned defaults
 * (richest format lists on clean IPs).
 */
function baseArgs(clientChain?: string): string[] {
  // `--js-runtimes node` lets yt-dlp solve YouTube's JS challenges (required by
  // recent yt-dlp releases; a Next.js server always has Node available).
  const args = ["--no-playlist", "--no-warnings", "--js-runtimes", "node", ...ffmpegLocationArgs()];
  // Point the bgutil plugin (pip: bgutil-ytdlp-pot-provider) at the PO-token
  // server. Covers custom ports and remote providers; harmless when the
  // plugin isn't installed.
  const pot = potBaseUrl();
  if (pot) {
    args.push("--extractor-args", `youtubepot-bgutilhttp:base_url=${pot}`);
  }
  // Optional browser TLS-fingerprint impersonation (requires curl_cffi —
  // baked into the Docker image). Set YTDLP_IMPERSONATE=chrome (or e.g.
  // "chrome-131", "safari") to make yt-dlp ride a real browser's handshake;
  // a free extra lever against fingerprint-based gating. Leave unset unless
  // experimenting: it changes very little on clean IPs.
  const impersonate = process.env.YTDLP_IMPERSONATE?.trim();
  if (impersonate) {
    args.push("--impersonate", impersonate);
  }
  // By default we let yt-dlp pick its tuned player-client chain (richest format
  // lists). Operators on heavily bot-checked IPs can force a specific chain,
  // e.g. YTDLP_PLAYER_CLIENTS="tv,mweb,android_vr".
  const playerClients = clientChain ?? process.env.YTDLP_PLAYER_CLIENTS;
  if (playerClients) {
    args.push("--extractor-args", `youtube:player_client=${playerClients}`);
  }
  // Optional operator-provided credentials / egress settings
  const cookies = cookiesFile();
  if (cookies) args.push("--cookies", cookies);
  const proxy = process.env.YTDLP_PROXY;
  if (proxy) args.push("--proxy", proxy);
  return args;
}

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  // NOTE: match precise phrases only — naive substrings like "age" also match
  // words such as "page" or "storage" and produce misleading messages.
  // IMPORTANT: account-gated videos ALSO say "Sign in to confirm your age",
  // which CONTAINS the bot-check marker "sign in to confirm" — so these must
  // be checked FIRST, or age-restricted videos get misreported as
  // datacenter-IP bot checks (they fail on ANY server without cookies).
  if (
    m.includes("private video") ||
    m.includes("members-only") ||
    m.includes("members only") ||
    m.includes("age-restricted") ||
    m.includes("age restricted") ||
    m.includes("confirm your age") ||
    m.includes("movie requires")
  ) {
    return "This video requires a signed-in account (private, age-restricted, or members-only) — it will not download on any server without cookies. To verify the server itself works, try: https://www.youtube.com/watch?v=jNQXAC9IVRw";
  }
  if (m.includes("sign in to confirm") || m.includes("not a bot") || m.includes("login_required")) {
    return "YouTube is currently challenging requests from this server's IP (bot check — common for datacenter hosts). TubeFetch has already retried with alternate player clients and proof-of-origin tokens; these challenges usually clear on their own within minutes, so try again shortly. If it persists for hours: redeploy in a different Render region (fresh egress IP), or — the guaranteed fix — run the free remote download agent on your own connection and set YTDLP_REMOTE_URL (DEPLOYMENT.md §3.1).";
  }
  // YouTube phrases this both ways ("Video unavailable" / "This video is
  // unavailable") — the old marker missed the second form entirely.
  if (m.includes("video unavailable") || m.includes("video is unavailable")) {
    return "This video is unavailable (private, deleted, or region-blocked).";
  }
  if (m.includes("page needs to be reloaded") || m.includes("refresh the page")) {
    return "YouTube returned a temporary error while preparing this video. Please try again in a minute.";
  }
  if (m.includes("unsupported url")) {
    return "That URL isn't supported. Paste a YouTube video link.";
  }
  return message;
}

const globalStore = globalThis as typeof globalThis & {
  __ytdlpJobs?: Map<string, DownloadJob>;
  __ytdlpInfoCache?: Map<string, { data: VideoInfo; ts: number }>;
  __ytdlpSwept?: boolean;
};

function jobs(): Map<string, DownloadJob> {
  if (!globalStore.__ytdlpJobs) globalStore.__ytdlpJobs = new Map();
  return globalStore.__ytdlpJobs;
}

function infoCache(): Map<string, { data: VideoInfo; ts: number }> {
  if (!globalStore.__ytdlpInfoCache) globalStore.__ytdlpInfoCache = new Map();
  return globalStore.__ytdlpInfoCache;
}

const VIDEO_ID_RE =
  /(?:youtube\.com(?:\/(?:watch\?(?:[^#]*&)?)?v=|\/embed\/|\/shorts\/|\/live\/|\/v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;

export function extractVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    const m = u.href.match(VIDEO_ID_RE);
    if (m) return m[1];
    const v = u.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  } catch {
    /* not a URL */
  }
  return null;
}

export function jobDir(jobId: string): string {
  return path.join(os.tmpdir(), "tubefetch-jobs", jobId);
}

function runYtdlp(
  args: string[],
  opts: { timeoutMs?: number } = {}
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(YT_DLP, args, {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(
      () => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        reject(new Error("yt-dlp timed out"));
      },
      opts.timeoutMs ?? 90_000
    );
    child.stdout.on("data", (d) => {
      if (stdout.length < 40_000_000) stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 200_000) stderr += d.toString();
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}

/** Log the engine version + POT provider once at boot — makes stale yt-dlp deploys obvious in Render logs. */
let versionLogged = false;
export async function logYtdlpVersion(): Promise<void> {
  if (versionLogged) return;
  versionLogged = true;
  const remote = remoteCfg();
  if (remote) {
    try {
      const res = await remoteFetch("/health", { signal: AbortSignal.timeout(15_000) }, remote);
      const j = (await res.json()) as { ok?: boolean; ytDlpVersion?: string; ffmpeg?: boolean; error?: string };
      if (res.ok && j.ok) {
        console.log(
          `[ytdlp] engine: REMOTE agent at ${remote.url} (yt-dlp ${j.ytDlpVersion ?? "?"}, ffmpeg ${j.ffmpeg ? "yes" : "no"})`
        );
      } else {
        console.error(`[ytdlp] remote agent at ${remote.url} configured but unhealthy: ${j.error ?? `HTTP ${res.status}`}`);
      }
    } catch (err) {
      console.error(`[ytdlp] remote agent at ${remote.url} unreachable: ${err instanceof Error ? err.message : err}`);
    }
    return;
  }
  try {
    const { stdout, code } = await runYtdlp(["--version"], { timeoutMs: 20_000 });
    console.log(
      `[ytdlp] engine: ${code === 0 ? stdout.trim() : "version check failed"} | POT provider: ${potBaseUrl() ?? "none configured"}`
    );
  } catch {
    /* best-effort */
  }
}

/**
 * Raw diagnostic probe behind /api/debug: runs the same yt-dlp call the info
 * step uses and returns the UNFILTERED verdict — raw error text, engine
 * version, POT provider wiring, deployed commit — so "flagged IP vs age-gate
 * vs stale deploy" can be answered from a browser without host-log spelunking.
 */
export async function probeYouTube(rawUrl: string): Promise<Record<string, unknown>> {
  const id = extractVideoId(rawUrl);
  const url = id ? `https://www.youtube.com/watch?v=${id}` : rawUrl;
  const started = Date.now();

  const remote = remoteCfg();
  if (remote) {
    let agent: Record<string, unknown>;
    try {
      const r = await remoteFetch("/health", { signal: AbortSignal.timeout(15_000) }, remote);
      agent = (await r.json()) as Record<string, unknown>;
    } catch (err) {
      agent = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    let rawError: string | null = null;
    if (agent.ok === true) {
      try {
        const res = await remoteFetch(
          "/info",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url }),
            signal: AbortSignal.timeout(120_000),
          },
          remote
        );
        const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!res.ok || !body?.ok) rawError = body?.error || `remote agent responded HTTP ${res.status}`;
      } catch (err) {
        rawError = err instanceof Error ? err.message : String(err);
      }
    }
    return {
      ok: rawError === null && agent.ok === true,
      engine: "remote",
      probedUrl: url,
      elapsedMs: Date.now() - started,
      agentUrl: remote.url,
      agent,
      renderCommit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
      friendly: rawError ? friendlyError(rawError) : null,
      rawError,
    };
  }

  const ver = await runYtdlp(["--version"], { timeoutMs: 15_000 });
  const { stdout, stderr, code } = await runYtdlp([...baseArgs(undefined), "-J", url], { timeoutMs: 90_000 });
  const clean = code === 0 ? null : cleanError(stderr);
  return {
    ok: code === 0,
    probedUrl: url,
    exitCode: code,
    elapsedMs: Date.now() - started,
    ytDlpVersion: ver.code === 0 ? ver.stdout.trim() : null,
    potProvider: potBaseUrl(),
    renderCommit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
    friendly: clean ? friendlyError(clean) : null,
    rawError: clean,
    rawStderrTail: stderr.slice(-2500),
    stdoutHead: code === 0 ? stdout.slice(0, 200) : null,
  };
}

function cleanError(stderr: string): string {
  const lines = stderr
    .split("\n")
    .map((l) => l.replace(/\u001b\[[0-9;]*m/g, "").trim())
    .filter((l) => l.length > 0 && !l.startsWith("[debug]"));
  const errors = lines.filter((l) => l.startsWith("ERROR:"));
  const chosen = errors.length > 0 ? errors[errors.length - 1] : lines[lines.length - 1] || "Unknown yt-dlp error";
  return chosen.replace(/^ERROR:\s*/, "").slice(0, 400);
}

/** Maps raw yt-dlp `-J` JSON into the app's VideoInfo shape (shared by local + remote modes). */
function buildVideoInfo(videoId: string, url: string, data: Record<string, unknown>): VideoInfo {
  const formats = Array.isArray(data.formats) ? (data.formats as Record<string, unknown>[]) : [];
  const heights = Array.from(
    new Set(
      formats
        .filter((f) => f.vcodec && f.vcodec !== "none" && typeof f.height === "number")
        .map((f) => f.height as number)
    )
  )
    .sort((a, b) => b - a)
    .slice(0, 8);

  return {
    videoId,
    title: String(data.title ?? "Untitled"),
    channel: data.uploader ? String(data.uploader) : data.channel ? String(data.channel) : null,
    durationSec: typeof data.duration === "number" ? data.duration : null,
    thumbnail:
      (data.thumbnail as string) ||
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    viewCount: typeof data.view_count === "number" ? data.view_count : null,
    uploadDate: data.upload_date ? String(data.upload_date) : null,
    heights,
    webpageUrl: url,
  };
}

export async function fetchVideoInfo(rawUrl: string): Promise<VideoInfo> {
  const videoId = extractVideoId(rawUrl);
  if (!videoId) {
    throw new Error("That doesn't look like a YouTube link. Paste a valid YouTube URL.");
  }
  const cached = infoCache().get(videoId);
  if (cached && Date.now() - cached.ts < INFO_TTL_MS) return cached.data;

  const url = `https://www.youtube.com/watch?v=${videoId}`;
  let data: Record<string, unknown>;
  const remote = remoteCfg();
  if (remote) {
    // Remote-agent mode: the agent on the clean IP does the fetching — this
    // host's IP reputation is irrelevant for info.
    try {
      const res = await remoteFetch(
        "/info",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
          signal: AbortSignal.timeout(120_000),
        },
        remote
      );
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        json?: Record<string, unknown>;
        error?: string;
      } | null;
      if (!res.ok || !body?.ok || !body.json) {
        throw new Error(body?.error || `remote agent responded HTTP ${res.status}`);
      }
      data = body.json;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      console.error(`[ytdlp] remote info fetch failed for ${videoId}: ${raw}`);
      throw new Error(friendlyError(raw) || "Could not fetch video information.");
    }
  } else {
    // Bot checks on datacenter IPs are often transient — retry with an alternate
    // player client (same idea as executeJob's fallback chain) before giving up,
    // so the UI doesn't die at the "fetching info" step. An operator-forced
    // client chain disables rotation (single attempt, as configured).
    const infoChain: (string | undefined)[] = process.env.YTDLP_PLAYER_CLIENTS ? [undefined] : [undefined, "android_vr"];
    let stdout = "";
    let stderr = "";
    let code: number | null = null;
    for (let attempt = 0; attempt < infoChain.length; attempt++) {
      if (attempt > 0) await sleep(3_000 * attempt);
      ({ stdout, stderr, code } = await runYtdlp([...baseArgs(infoChain[attempt]), "-J", url], { timeoutMs: 45_000 }));
      if (code === 0) break;
      if (!isRetryableBlock(stderr)) break; // non-block / account-gated errors won't improve on retry
    }
    if (code !== 0) {
      // Log the RAW verdict — without this, info-stage failures are invisible
      // in host logs (the "[ytdlp] job failed" line only covers download jobs).
      console.error(`[ytdlp] info fetch failed for ${videoId}: ${cleanError(stderr)}`);
      throw new Error(friendlyError(cleanError(stderr)) || "Could not fetch video information.");
    }
    try {
      data = JSON.parse(stdout);
    } catch {
      throw new Error("Failed to parse video information.");
    }
  }
  const info = buildVideoInfo(videoId, url, data);
  const cache = infoCache();
  cache.set(videoId, { data: info, ts: Date.now() });
  if (cache.size > 100) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  return info;
}

export interface StartJobParams {
  url: string;
  kind: "video" | "audio";
  quality: string; // "best" | "2160p" | ... | "mp3" | "m4a"
}

function buildFormatArgs(kind: "video" | "audio", quality: string): { args: string[]; format: string } {
  if (kind === "audio") {
    if (quality === "mp3") {
      return {
        args: ["-x", "-f", "bestaudio/best", "--audio-format", "mp3", "--audio-quality", "0"],
        format: "mp3",
      };
    }
    // m4a — YouTube always offers an m4a audio stream, so no conversion needed
    return {
      args: ["-f", "bestaudio[ext=m4a]/bestaudio/best"],
      format: "m4a",
    };
  }
  if (quality === "best") {
    return {
      args: ["-f", "bestvideo*+bestaudio/best", "--merge-output-format", "mp4"],
      format: "mp4",
    };
  }
  const h = parseInt(quality, 10);
  return {
    args: [
      "-f",
      `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}][ext=mp4]/best[height<=${h}]/best`,
      "--merge-output-format",
      "mp4",
    ],
    format: "mp4",
  };
}

const PROGRESS_RE =
  /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+(?:~\s*)?([\d.]+\w+)\s+at\s+([\d.]+\w+\/s)\s+ETA\s+(\S+)/;

export async function startDownloadJob(params: StartJobParams, info: VideoInfo): Promise<DownloadJob> {
  const id = crypto.randomUUID();
  const dir = jobDir(id);
  fs.mkdirSync(dir, { recursive: true });

  const job: DownloadJob = {
    id,
    videoId: info.videoId,
    url: info.webpageUrl,
    title: info.title,
    channel: info.channel,
    thumbnail: info.thumbnail,
    durationSec: info.durationSec,
    kind: params.kind,
    quality: params.quality,
    format: params.kind === "audio" ? (params.quality === "mp3" ? "mp3" : "m4a") : "mp4",
    status: "queued",
    progressPct: null,
    speed: null,
    eta: null,
    fileSize: null,
    error: null,
    filePath: null,
    createdAt: Date.now(),
    finishedAt: null,
  };

  const store = jobs();
  store.set(id, job);
  if (store.size > MAX_JOBS) {
    const sorted = [...store.values()].sort((a, b) => a.createdAt - b.createdAt);
    for (const old of sorted.slice(0, store.size - MAX_JOBS)) {
      if (old.status === "ready" || old.status === "error") {
        store.delete(old.id);
        void fs.promises.rm(path.dirname(jobDir(old.id)), { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  // Fire and forget — status is polled by the client.
  void executeJob(job, dir);
  return job;
}

/**
 * Player-client rotation for blocked/challenged IPs: if yt-dlp fails with a
 * block-style error (403, bot check, empty format list), the job is retried
 * with a different YouTube player client. `undefined` = yt-dlp defaults.
 */
const CLIENT_FALLBACKS: (string | undefined)[] = [undefined, "android_vr", "tv", "web", "mweb"];
const RETRYABLE_BLOCK_RE =
  /(HTTP Error 403|Forbidden|not a bot|sign in to confirm|login_required|no video formats|unavailable video formats|failed to extract any player response|page needs to be reloaded|requested format is not available|unable to download|timed out|connection reset)/i;

/**
 * True when retrying with another client/attempt could plausibly help.
 * Account-gated videos (age-restricted/private/members-only) say "sign in to
 * confirm your age", which matches the block regex — but no player client can
 * fix them, so exclude them to avoid burning five pointless attempts.
 */
function isRetryableBlock(stderr: string): boolean {
  const s = (stderr || "").toLowerCase();
  if (
    s.includes("confirm your age") ||
    s.includes("age-restricted") ||
    s.includes("age restricted") ||
    s.includes("private video") ||
    s.includes("members-only") ||
    s.includes("members only")
  ) {
    return false;
  }
  return RETRYABLE_BLOCK_RE.test(stderr);
}
const JOB_DEADLINE_MS = 20 * 60 * 1000;

function executeJob(job: DownloadJob, dir: string, attempt = 0): void {
  const remote = remoteCfg();
  if (remote) {
    void executeRemoteJob(job, dir, remote);
    return;
  }
  const { args: formatArgs, format } = buildFormatArgs(job.kind, job.quality);
  job.format = format;
  const chain = CLIENT_FALLBACKS[attempt];
  const args = [
    ...baseArgs(chain),
    "--newline",
    ...formatArgs,
    "-P",
    dir,
    "-o",
    "%(id)s.%(ext)s",
    job.url,
  ];

  const child = spawn(YT_DLP, args, { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let stderrBuf = "";
  job.status = "downloading";

  const remainingMs = Math.max(job.createdAt + JOB_DEADLINE_MS - Date.now(), 30_000);
  const killTimer = setTimeout(() => {
    if (job.status !== "ready" && job.status !== "error") {
      job.error = "Download timed out after 20 minutes.";
      job.status = "error";
      job.finishedAt = Date.now();
      child.kill("SIGKILL");
    }
  }, remainingMs);

  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    stderrBuf += text;
    if (stderrBuf.length > 100_000) stderrBuf = stderrBuf.slice(-50_000);
    for (const rawLine of text.split("\n")) {
      const line = rawLine.replace(/\u001b\[[0-9;]*m/g, "").trim();
      if (!line) continue;
      const m = line.match(PROGRESS_RE);
      if (m) {
        job.status = "downloading";
        job.progressPct = parseFloat(m[1]);
        job.speed = m[3];
        job.eta = m[4];
      } else if (line.startsWith("[Merger]") || line.startsWith("[ExtractAudio]") || line.startsWith("[Metadata]") || line.startsWith("[VideoMerge]") || line.startsWith("[AudioMerge]") || line.includes("Post-process")) {
        job.status = "processing";
      }
    }
  });

  child.on("error", (err) => {
    clearTimeout(killTimer);
    job.status = "error";
    job.error = `Failed to start yt-dlp: ${err.message}`;
    job.finishedAt = Date.now();
  });

  child.on("close", (code) => {
    clearTimeout(killTimer);
    if (job.status === "error") return; // killed by deadline timer
    if (code !== 0) {
      const hasOperatorOverride = Boolean(process.env.YTDLP_PLAYER_CLIENTS);
      const retryable = isRetryableBlock(stderrBuf);
      const deadlineOk = Date.now() < job.createdAt + JOB_DEADLINE_MS;
      if (!hasOperatorOverride && retryable && deadlineOk && attempt + 1 < CLIENT_FALLBACKS.length) {
        console.log(`[ytdlp] job ${job.id} attempt ${attempt} blocked; retrying with client "${CLIENT_FALLBACKS[attempt + 1] ?? "default"}"`);
        try {
          for (const f of fs.readdirSync(dir)) {
            fs.rmSync(path.join(dir, f), { force: true });
          }
        } catch {
          /* dir should exist */
        }
        // Brief pause before the retry: challenges are often rate-window based
        // and hammering the same IP instantly tends to prolong them.
        setTimeout(() => executeJob(job, dir, attempt + 1), 4_000);
        return;
      }
      const raw = cleanError(stderrBuf);
      console.error(`[ytdlp] job ${job.id} failed after ${attempt + 1} attempt(s): ${raw}`);
      job.status = "error";
      job.error = friendlyError(raw);
      job.finishedAt = Date.now();
      void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
      return;
    }
    // Find the produced file in the job dir
    try {
      markReady(job, dir);
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : "Failed to locate output file.";
      job.finishedAt = Date.now();
    }
  });
}

/** Marks a job ready from the file it produced in its dir (local + remote paths). */
function markReady(job: DownloadJob, dir: string): void {
  const files = fs.readdirSync(dir).filter((f) => !f.endsWith(".part") && !f.endsWith(".ytdl"));
  if (files.length === 0) throw new Error("No output file was produced.");
  const filePath = path.join(dir, files[0]);
  job.filePath = filePath;
  job.fileSize = fs.statSync(filePath).size;
  const actualExt = path.extname(filePath).replace(".", "").toLowerCase();
  if (actualExt) job.format = actualExt;
  job.progressPct = 100;
  job.status = "ready";
  job.finishedAt = Date.now();
  void db
    .insert(downloads)
    .values({
      videoId: job.videoId,
      url: job.url,
      title: job.title,
      channel: job.channel,
      thumbnail: job.thumbnail,
      durationSec: job.durationSec,
      kind: job.kind,
      quality: job.quality,
      format: job.format,
      fileSizeBytes: job.fileSize,
      status: "ready",
    })
    .then(() => {})
    .catch((err) => console.error("Failed to record download history:", err));
}

/**
 * Remote-agent download: the agent (on the clean IP) runs yt-dlp and streams
 * the finished file back; we pipe it straight to disk, so this host's RAM is
 * untouched. "processing" = the agent is fetching/merging on its side;
 * "downloading" = bytes flowing back (progress from Content-Length).
 */
async function executeRemoteJob(job: DownloadJob, dir: string, cfg: { url: string; secret: string }): Promise<void> {
  const { args: formatArgs, format } = buildFormatArgs(job.kind, job.quality);
  job.format = format;
  job.status = "processing";
  const ac = new AbortController();
  const remainingMs = Math.max(job.createdAt + JOB_DEADLINE_MS - Date.now(), 60_000);
  const killTimer = setTimeout(() => {
    if (job.status !== "ready" && job.status !== "error") {
      job.error = "Download timed out after 20 minutes.";
      job.status = "error";
      job.finishedAt = Date.now();
      ac.abort();
    }
  }, remainingMs);
  try {
    const res = await remoteFetch(
      "/download",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: job.url, args: formatArgs }),
        signal: ac.signal,
      },
      cfg
    );
    if (!res.ok || !res.body) {
      let msg = `remote agent responded HTTP ${res.status}`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j.error) msg = j.error;
      } catch {
        /* not JSON */
      }
      throw new Error(msg);
    }
    const cd = res.headers.get("content-disposition") ?? "";
    const nameMatch = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
    const ext = (nameMatch ? path.extname(nameMatch[1]) : "") || ".bin";
    const outPath = path.join(dir, `${job.videoId}${ext}`);
    const total = Number(res.headers.get("content-length")) || null;
    const ws = fs.createWriteStream(outPath);
    let received = 0;
    job.status = "downloading";
    for await (const chunk of Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream)) {
      received += (chunk as Buffer).length;
      if (total) job.progressPct = Math.min(99, Math.max(1, Math.round((received / total) * 100)));
      if (!ws.write(chunk)) await new Promise<void>((resolve) => ws.once("drain", () => resolve()));
    }
    await new Promise<void>((resolve, reject) => {
      ws.on("error", reject);
      ws.on("finish", () => resolve());
      ws.end();
    });
    markReady(job, dir);
  } catch (err) {
    // (cast: the deadline timer can flip status inside its own closure)
    if ((job.status as JobStatus) === "error") return; // deadline timer already reported
    const raw = err instanceof Error ? err.message : String(err);
    console.error(`[ytdlp] remote job ${job.id} failed: ${raw}`);
    job.status = "error";
    job.error = /unauthorized|HTTP 401|forbidden/i.test(raw)
      ? "The remote agent rejected TubeFetch's secret — make sure YTDLP_REMOTE_SECRET on this server matches the agent's --secret."
      : /fetch failed|ECONNREFUSED|ENOTFOUND|aborted|timed out|network/i.test(raw)
        ? `Could not reach the remote agent at ${cfg.url}. Is the agent running and its tunnel up?`
        : friendlyError(raw);
    job.finishedAt = Date.now();
    void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  } finally {
    clearTimeout(killTimer);
  }
}

export function getJob(id: string): DownloadJob | undefined {
  return jobs().get(id);
}

export function publicJob(job: DownloadJob) {
  return {
    id: job.id,
    videoId: job.videoId,
    title: job.title,
    channel: job.channel,
    thumbnail: job.thumbnail,
    kind: job.kind,
    quality: job.quality,
    format: job.format,
    status: job.status,
    progressPct: job.progressPct,
    speed: job.speed,
    eta: job.eta,
    fileSize: job.fileSize,
    error: job.error,
    ready: job.status === "ready",
  };
}

export function cleanupJobFiles(job: DownloadJob): void {
  if (job.filePath) {
    const dir = path.dirname(job.filePath);
    void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    job.filePath = null;
  }
}

/** Remove job files/dirs older than the TTL. Called opportunistically. */
export function sweepOldJobs(): void {
  if (globalStore.__ytdlpSwept) return;
  globalStore.__ytdlpSwept = true;
  const root = path.join(os.tmpdir(), "tubefetch-jobs");
  try {
    const entries = fs.readdirSync(root);
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const entry of entries) {
      const full = path.join(root, entry);
      try {
        const stat = fs.statSync(full);
        if (stat.mtimeMs < cutoff) {
          fs.rmSync(full, { recursive: true, force: true });
          const job = jobs().get(entry);
          if (job) {
            job.filePath = null;
            if (job.status === "ready") job.status = "error", (job.error = "Temporary files expired.");
          }
        }
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* dir may not exist */
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[i]}`;
}