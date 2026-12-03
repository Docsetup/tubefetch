"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCopy } from "@/lib/use-copy";

interface VideoInfo {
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

interface PublicJob {
  id: string;
  title: string;
  kind: "video" | "audio";
  quality: string;
  format: string;
  status: "queued" | "fetching" | "downloading" | "processing" | "ready" | "error";
  progressPct: number | null;
  speed: string | null;
  eta: string | null;
  fileSize: number | null;
  error: string | null;
  ready: boolean;
}

type Phase = "idle" | "fetching" | "ready" | "downloading" | "done" | "error";

const VIDEO_QUALITIES = ["2160p", "1440p", "1080p", "720p", "480p", "360p"] as const;

function formatDuration(sec: number | null): string {
  if (sec == null) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

function formatViews(n: number | null): string {
  if (n == null) return "";
  return new Intl.NumberFormat("en", { notation: "compact" }).format(n);
}

function formatBytes(bytes: number | null): string {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

export default function Downloader({ onCompleted }: { onCompleted?: () => void }) {
  const [url, setUrl] = useState("");
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [kind, setKind] = useState<"video" | "audio">("video");
  const [quality, setQuality] = useState("best");
  const [audioFormat, setAudioFormat] = useState<"mp3" | "m4a">("mp3");
  const [phase, setPhase] = useState<Phase>("idle");
  const [job, setJob] = useState<PublicJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const { copiedKey, copy } = useCopy();
  const [inIframe, setInIframe] = useState(false);
  const [blobState, setBlobState] = useState<{ jobId: string; pct: number } | null>(null);
  const [altError, setAltError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setInIframe(window.self !== window.top);
    } catch {
      setInIframe(true);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearTimeout(pollRef.current);
    };
  }, []);

  const maxHeight = info && info.heights.length > 0 ? Math.max(...info.heights) : 0;
  const availableQualities = ["best", ...VIDEO_QUALITIES.filter((q) => parseInt(q, 10) <= maxHeight)];

  useEffect(() => {
    if (info && kind === "video" && !availableQualities.includes(quality)) {
      setQuality("best");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, kind]);

  const resetForNewUrl = () => {
    setInfo(null);
    setPhase("idle");
    setJob(null);
    setError(null);
    setQuality("best");
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
        resetForNewUrl();
      }
    } catch {
      /* clipboard permission denied — ignore */
    }
  };

  const fetchInfo = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!url.trim()) return;
    setPhase("fetching");
    setError(null);
    setInfo(null);
    setJob(null);
    try {
      const res = await fetch("/api/info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to fetch video info.");
      setInfo(data.info as VideoInfo);
      setPhase("ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setPhase("error");
    }
  };

  const stopPolling = () => {
    if (pollRef.current) {
      window.clearTimeout(pollRef.current);
      pollRef.current = null;
    }
  };

  const pollStatus = useCallback(
    (jobId: string) => {
      pollRef.current = window.setTimeout(async () => {
        try {
          const res = await fetch(`/api/download/status?jobId=${encodeURIComponent(jobId)}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? "Lost track of the download.");
          const j = data.job as PublicJob;
          setJob(j);
          if (j.status === "ready") {
            triggerBrowserDownload(jobId);
            setPhase("done");
            onCompleted?.();
            return;
          }
          if (j.status === "error") {
            setError(j.error ?? "The download failed.");
            setPhase("error");
            return;
          }
          pollStatus(jobId);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Something went wrong.");
          setPhase("error");
        }
      }, 700);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onCompleted]
  );

  const triggerBrowserDownload = async (jobId: string) => {
    const fileUrl = `/api/download/file?jobId=${encodeURIComponent(jobId)}`;
    // Probe first so an expired/missing file surfaces a real error message
    // instead of the browser saving a JSON error payload. The probe is
    // deliberately lenient: only definitive "file gone" statuses block the
    // download, because some preview proxies mishandle HEAD requests.
    const probe = await fetch(fileUrl, { method: "HEAD" }).catch(() => null);
    if (probe && (probe.status === 404 || probe.status === 409 || probe.status === 410)) {
      let msg = "The saved file is no longer available on the server. Please download it again.";
      try {
        const data = await probe.json();
        if (data && typeof data.error === "string") msg = data.error;
      } catch {
        /* non-JSON error body */
      }
      setError(msg);
      setPhase("error");
      return;
    }
    const a = document.createElement("a");
    a.href = fileUrl;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const absoluteFileUrl = (jobId: string) =>
    `${window.location.origin}/api/download/file?jobId=${encodeURIComponent(jobId)}`;

  /**
   * Compatibility save method: fetch the file into a Blob in the page and
   * download the object URL. Some embedded preview windows block navigation
   * downloads but still allow same-origin blob downloads.
   */
  const saveViaBlob = async (j: PublicJob) => {
    setAltError(null);
    const BLOB_LIMIT = 300 * 1024 * 1024;
    if (j.fileSize && j.fileSize > BLOB_LIMIT) {
      setAltError("File is too large for the in-page method — use “Save file” or “Copy link”.");
      return;
    }
    const fileUrl = `/api/download/file?jobId=${encodeURIComponent(j.id)}`;
    setBlobState({ jobId: j.id, pct: 0 });
    try {
      const res = await fetch(fileUrl);
      if (!res.ok) throw new Error(`server responded ${res.status}`);
      const total = Number(res.headers.get("content-length")) || j.fileSize || 0;
      let blob: Blob;
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            if (total) setBlobState({ jobId: j.id, pct: Math.min(99, Math.round((received / total) * 100)) });
          }
        }
        blob = new Blob(chunks as BlobPart[]);
      } else {
        blob = await res.blob();
      }
      let filename = `download.${j.format}`;
      const disp = res.headers.get("content-disposition") ?? "";
      const mUtf = disp.match(/filename\*=UTF-8''([^;]+)/i);
      const mSimple = disp.match(/filename="?([^";]+)"?/i);
      if (mUtf) {
        try {
          filename = decodeURIComponent(mUtf[1]);
        } catch {
          /* keep default */
        }
      } else if (mSimple) {
        filename = mSimple[1];
      }
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    } catch {
      setAltError("In-page save failed — use “Save file” (or open this app in a full browser tab).");
      window.setTimeout(() => setAltError(null), 8000);
    } finally {
      setBlobState(null);
    }
  };

  const startDownload = async () => {
    if (!info) return;
    setPhase("downloading");
    setError(null);
    setJob(null);
    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          kind,
          quality: kind === "audio" ? audioFormat : quality,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to start the download.");
      pollStatus(data.jobId as string);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setPhase("error");
    }
  };

  const statusLabel = (() => {
    if (!job) return "Starting…";
    switch (job.status) {
      case "queued":
        return "Queued…";
      case "fetching":
        return "Fetching video…";
      case "downloading":
        return job.kind === "audio" ? "Downloading audio…" : "Downloading video…";
      case "processing":
        return job.format === "mp3" ? "Converting to MP3…" : "Merging video & audio…";
      case "ready":
        return "Ready!";
      default:
        return "Working…";
    }
  })();

  const pct = job?.progressPct ?? null;
  const indeterminate = job != null && pct == null && (job.status === "queued" || job.status === "fetching" || job.status === "processing");

  return (
    <div className="w-full">
      {/* URL input */}
      <form onSubmit={fetchInfo} className="relative">
        <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.06] p-2 shadow-[0_8px_40px_rgba(0,0,0,0.35)] backdrop-blur transition focus-within:border-red-500/50 focus-within:bg-white/[0.08]">
          <button
            type="button"
            onClick={pasteFromClipboard}
            title="Paste from clipboard"
            className="hidden shrink-0 items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-400 transition hover:bg-white/10 hover:text-zinc-200 sm:flex"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="8" y="2" width="8" height="4" rx="1" />
              <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
            </svg>
            Paste
          </button>
          <input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (info || phase !== "idle") resetForNewUrl();
            }}
            placeholder="Paste a YouTube link — e.g. https://www.youtube.com/watch?v=…"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-[15px] text-zinc-100 placeholder-zinc-500 outline-none"
          />
          <button
            type="submit"
            disabled={phase === "fetching" || !url.trim()}
            className="shrink-0 rounded-xl bg-gradient-to-r from-red-600 to-rose-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-red-900/40 transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {phase === "fetching" ? (
              <span className="flex items-center gap-2">
                <Spinner className="h-4 w-4" /> Loading
              </span>
            ) : (
              "Fetch"
            )}
          </button>
        </div>
      </form>

      {/* Embedded-preview warning */}
      {inIframe && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200/90">
          <svg className="mt-0.5 shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          <span>
            You&apos;re viewing an <strong>embedded preview</strong> — preview windows often block file
            downloads. If <strong>Save file</strong> does nothing, open this app in a full browser tab,
            or use <strong>Save (in-page)</strong> / <strong>Copy link</strong> below after a download finishes.
          </span>
        </div>
      )}

      {/* Error banner */}
      {phase === "error" && error && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 8v4M12 16h.01" />
          </svg>
          <span>{error}</span>
        </div>
      )}

      {/* Loading skeleton while fetching info */}
      {phase === "fetching" && (
        <div className="mt-6 animate-pulse rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <div className="flex gap-4">
            <div className="h-24 w-40 shrink-0 rounded-xl bg-white/10" />
            <div className="flex-1 space-y-3 py-1">
              <div className="h-4 w-3/4 rounded bg-white/10" />
              <div className="h-3 w-1/3 rounded bg-white/10" />
              <div className="h-3 w-1/4 rounded bg-white/10" />
            </div>
          </div>
        </div>
      )}

      {/* Video card + options */}
      {info && phase !== "fetching" && (
        <div className="mt-6 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] backdrop-blur">
          <div className="flex flex-col gap-5 p-5 sm:flex-row">
            <div className="relative h-44 w-full shrink-0 overflow-hidden rounded-xl bg-zinc-900 sm:h-28 sm:w-48">
              {info.thumbnail && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={info.thumbnail} alt="" className="h-full w-full object-cover" />
              )}
              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">
                {formatDuration(info.durationSec)}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug text-zinc-100">{info.title}</h2>
              <p className="mt-1.5 text-sm text-zinc-400">{info.channel}</p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
                {info.viewCount != null && <span>{formatViews(info.viewCount)} views</span>}
                {maxHeight > 0 && <span>Up to {maxHeight}p</span>}
                <a
                  href={info.webpageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline"
                >
                  Watch on YouTube ↗
                </a>
              </div>
            </div>
          </div>

          {/* Kind tabs */}
          <div className="border-t border-white/10 px-5 py-4">
            <div className="flex gap-2">
              {(["video", "audio"] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setKind(k)}
                  disabled={phase === "downloading" || phase === "done"}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed ${
                    kind === k
                      ? "bg-white/15 text-white shadow-inner"
                      : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                  }`}
                >
                  {k === "video" ? (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m22 8-6 4 6 4V8Z" />
                      <rect x="2" y="6" width="14" height="12" rx="2" />
                    </svg>
                  ) : (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 18V5l12-2v13" />
                      <circle cx="6" cy="18" r="3" />
                      <circle cx="18" cy="16" r="3" />
                    </svg>
                  )}
                  {k === "video" ? "Video" : "Audio"}
                </button>
              ))}
            </div>

            {/* Quality / format options */}
            {kind === "video" ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {availableQualities.map((q) => (
                  <button
                    key={q}
                    onClick={() => setQuality(q)}
                    disabled={phase === "downloading" || phase === "done"}
                    className={`rounded-lg border px-3.5 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed ${
                      quality === q
                        ? "border-red-500/60 bg-red-500/15 text-red-200"
                        : "border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-zinc-200"
                    }`}
                  >
                    {q === "best" ? "Best" : q}
                    {q === "best" && <span className="ml-1.5 text-[10px] uppercase tracking-wide text-zinc-500">auto</span>}
                  </button>
                ))}
                <span className="ml-1 self-center text-xs text-zinc-600">saves as MP4</span>
              </div>
            ) : (
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {(
                  [
                    { id: "mp3", label: "MP3", desc: "Converted, works everywhere" },
                    { id: "m4a", label: "M4A", desc: "Original quality, no re-encode" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setAudioFormat(opt.id)}
                    disabled={phase === "downloading" || phase === "done"}
                    className={`rounded-xl border px-4 py-3 text-left transition disabled:cursor-not-allowed ${
                      audioFormat === opt.id
                        ? "border-red-500/60 bg-red-500/10"
                        : "border-white/10 bg-white/[0.03] hover:border-white/25"
                    }`}
                  >
                    <span className={`block text-sm font-semibold ${audioFormat === opt.id ? "text-red-200" : "text-zinc-200"}`}>
                      {opt.label}
                    </span>
                    <span className="mt-0.5 block text-xs text-zinc-500">{opt.desc}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Action area */}
            <div className="mt-5">
              {phase === "done" && job ? (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-4 text-center sm:flex-row sm:text-left">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-300">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-emerald-200">Download complete</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-emerald-200/70">
                      <span className="block truncate">
                        {job.title} · {job.format.toUpperCase()}
                        {job.fileSize ? ` · ${formatBytes(job.fileSize)}` : ""}
                      </span>
                      Your browser should have saved it automatically. If nothing arrived (embedded
                      preview windows sometimes block downloads), use <strong>Save file</strong> below.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-center gap-2">
                    {/* Real anchor: a user-initiated click is the most reliable
                        way to save the file across sandboxed preview iframes. */}
                    <a
                      href={`/api/download/file?jobId=${encodeURIComponent(job.id)}`}
                      download
                      className="flex items-center gap-1.5 rounded-lg bg-emerald-500/25 px-3.5 py-2 text-xs font-semibold text-emerald-100 ring-1 ring-inset ring-emerald-400/40 transition hover:bg-emerald-400/30"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <path d="m7 10 5 5 5-5" />
                        <path d="M12 15V3" />
                      </svg>
                      Save file
                    </a>
                    <button
                      onClick={() => void saveViaBlob(job)}
                      disabled={blobState != null}
                      className="rounded-lg border border-emerald-400/25 px-3 py-2 text-xs font-medium text-emerald-200/80 transition hover:bg-emerald-400/10 disabled:cursor-wait disabled:opacity-70"
                      title="Alternative: fetch the file into the page, then save it (works in some embedded previews)"
                    >
                      {blobState?.jobId === job.id ? `Fetching… ${blobState.pct}%` : "Save (in-page)"}
                    </button>
                    <button
                      onClick={() => void copy(absoluteFileUrl(job.id), `file-${job.id}`)}
                      className="rounded-lg border border-emerald-400/25 px-3 py-2 text-xs font-medium text-emerald-200/80 transition hover:bg-emerald-400/10"
                      title="Copy the direct file link — paste it in a new browser tab if the button above is blocked"
                    >
                      {copiedKey === `file-${job.id}` ? "Copied!" : "Copy link"}
                    </button>
                    <button
                      onClick={() => {
                        resetForNewUrl();
                        setUrl("");
                      }}
                      className="rounded-lg bg-white/10 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/20"
                    >
                      New video
                    </button>
                  </div>
                  {altError && (
                    <p className="w-full text-center text-[11px] text-amber-300/90 sm:text-right">{altError}</p>
                  )}
                </div>
              ) : phase === "downloading" ? (
                <div className="rounded-xl border border-white/10 bg-black/30 px-4 py-4">
                  <div className="flex items-center justify-between gap-4">
                    <p className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                      <Spinner className="h-4 w-4 text-red-400" />
                      {statusLabel}
                    </p>
                    <span className="text-sm font-semibold tabular-nums text-zinc-300">
                      {pct != null ? `${pct.toFixed(1)}%` : indeterminate ? "…" : ""}
                    </span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
                    {pct != null ? (
                      <div
                        className="progress-glow h-full rounded-full bg-gradient-to-r from-red-600 via-rose-500 to-orange-400 transition-[width] duration-500"
                        style={{ width: `${Math.max(pct, 2)}%` }}
                      />
                    ) : (
                      <div className="shimmer-bar h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-rose-500/70 to-transparent" />
                    )}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums text-zinc-500">
                    {job?.speed && <span>⚡ {job.speed}</span>}
                    {job?.eta && job.eta !== "--:--" && <span>ETA {job.eta}</span>}
                    {job?.fileSize != null && <span>{formatBytes(job.fileSize)}</span>}
                    <span className="text-zinc-600">
                      {kind === "audio" ? `Audio · ${audioFormat.toUpperCase()}` : `Video · ${quality}`}
                    </span>
                  </div>
                </div>
              ) : (
                <button
                  onClick={startDownload}
                  className="group flex w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-500 px-6 py-3.5 text-[15px] font-semibold text-white shadow-lg shadow-red-900/40 transition hover:brightness-110 active:scale-[0.99]"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="transition group-hover:translate-y-0.5">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M12 15V3" />
                  </svg>
                  Download {kind === "audio" ? audioFormat.toUpperCase() : quality === "best" ? "video (best)" : `video ${quality}`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Empty idle hint */}
      {phase === "idle" && !info && !error && (
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          {[
            { n: "1", t: "Paste a link", d: "Any public YouTube video, Shorts or Live replay." },
            { n: "2", t: "Pick a format", d: "MP4 video up to 4K, or MP3 / M4A audio." },
            { n: "3", t: "Save it", d: "Downloaded on the server, streamed straight to you." },
          ].map((s) => (
            <div key={s.n} className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-4">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-red-500/15 text-xs font-bold text-red-300">{s.n}</span>
              <p className="mt-2.5 text-sm font-semibold text-zinc-200">{s.t}</p>
              <p className="mt-1 text-xs leading-relaxed text-zinc-500">{s.d}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Spinner({ className }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className ?? ""}`} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z" />
    </svg>
  );
}