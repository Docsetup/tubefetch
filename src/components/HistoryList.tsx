"use client";

import { useCopy } from "@/lib/use-copy";

interface HistoryItem {
  id: number;
  videoId: string;
  title: string;
  channel: string | null;
  thumbnail: string | null;
  durationSec: number | null;
  kind: string;
  quality: string;
  format: string;
  fileSizeBytes: number | null;
  createdAt: string;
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

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function HistoryList({ items }: { items: HistoryItem[] }) {
  const { copiedKey, copy } = useCopy();
  if (items.length === 0) return null;
  return (
    <section className="mt-16">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-zinc-500">Recent downloads</h2>
        <span className="text-xs text-zinc-600">{items.length} saved</span>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="group flex gap-3.5 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 transition hover:border-white/15 hover:bg-white/[0.05]"
          >
            <div className="relative h-[68px] w-28 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
              {item.thumbnail && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
              )}
              <span
                className={`absolute left-1 top-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                  item.kind === "video" ? "bg-sky-500/90 text-white" : "bg-violet-500/90 text-white"
                }`}
              >
                {item.kind === "video" ? "Video" : "Audio"}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <a
                href={`https://www.youtube.com/watch?v=${item.videoId}`}
                target="_blank"
                rel="noreferrer"
                className="line-clamp-2 text-[13px] font-medium leading-snug text-zinc-200 hover:text-white"
                title={item.title}
              >
                {item.title}
              </a>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-500">
                <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-semibold text-zinc-400">
                  {item.format.toUpperCase()}
                  {item.kind === "video" && item.quality !== "best" ? ` · ${item.quality}` : ""}
                </span>
                {item.fileSizeBytes != null && <span className="tabular-nums">{formatBytes(item.fileSizeBytes)}</span>}
                <span>{timeAgo(item.createdAt)}</span>
                <button
                  onClick={() =>
                    void copy(`https://www.youtube.com/watch?v=${item.videoId}`, `yt-${item.id}`)
                  }
                  title="Copy the YouTube link (in case opening it here is blocked)"
                  className="ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 transition hover:bg-white/10 hover:text-zinc-300"
                >
                  {copiedKey === `yt-${item.id}` ? "✓ copied" : "copy link"}
                </button>
              </div>
              {item.channel && <p className="mt-1 truncate text-[11px] text-zinc-600">{item.channel}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type { HistoryItem };