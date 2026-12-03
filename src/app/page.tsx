import { db } from "@/db";
import { downloads } from "@/db/schema";
import { desc } from "drizzle-orm";
import HomeClient from "@/components/HomeClient";
import type { HistoryItem } from "@/components/HistoryList";

export const dynamic = "force-dynamic";

async function getInitialHistory(): Promise<{ rows: HistoryItem[]; dbUp: boolean }> {
  try {
    const rows = await db
      .select({
        id: downloads.id,
        videoId: downloads.videoId,
        title: downloads.title,
        channel: downloads.channel,
        thumbnail: downloads.thumbnail,
        durationSec: downloads.durationSec,
        kind: downloads.kind,
        quality: downloads.quality,
        format: downloads.format,
        fileSizeBytes: downloads.fileSizeBytes,
        createdAt: downloads.createdAt,
      })
      .from(downloads)
      .orderBy(desc(downloads.createdAt))
      .limit(8);
    return { rows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), dbUp: true };
  } catch {
    return { rows: [], dbUp: false };
  }
}

export default async function HomePage() {
  const { rows: initialHistory, dbUp } = await getInitialHistory();

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#08080d] text-zinc-100">
      {/* Decorative background */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 h-[480px] w-[820px] -translate-x-1/2 rounded-full bg-red-600/[0.14] blur-[130px]" />
        <div className="absolute -top-24 left-[12%] h-[300px] w-[380px] rounded-full bg-rose-500/[0.08] blur-[110px]" />
        <div className="absolute right-[8%] top-24 h-[260px] w-[340px] rounded-full bg-orange-500/[0.06] blur-[110px]" />
        <div className="absolute inset-0 bg-grid opacity-[0.5]" />
      </div>

      <div className="relative mx-auto w-full max-w-3xl px-5 pb-20 pt-8 sm:px-8">
        {/* Header */}
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-red-500 to-rose-600 shadow-lg shadow-red-900/50">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v12" />
                <path d="m7 10 5 5 5-5" />
                <path d="M5 21h14" />
              </svg>
            </span>
            <span className="text-lg font-bold tracking-tight">
              Tube<span className="text-red-400">Fetch</span>
            </span>
          </div>
          <span className="hidden rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-zinc-400 sm:block">
            Powered by yt-dlp + ffmpeg
          </span>
        </header>

        {!dbUp && (
          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
            <svg className="mt-0.5 shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
              <path d="M12 9v4M12 17h.01" />
            </svg>
            <span>
              <strong>Database not connected.</strong> Downloads still work, but history is unavailable.
              Set a valid <code className="font-mono">DATABASE_URL</code> environment variable on the host
              and redeploy.
            </span>
          </div>
        )}

        {/* Hero */}
        <section className="mt-14 text-center sm:mt-20">
          <p className="mx-auto w-fit rounded-full border border-red-500/25 bg-red-500/10 px-3.5 py-1 text-xs font-medium tracking-wide text-red-300">
            Free · No sign-up · No limits
          </p>
          <h1 className="mx-auto mt-5 max-w-xl text-balance text-[clamp(2rem,6vw,3.4rem)] font-extrabold leading-[1.06] tracking-tight">
            Save any YouTube video{" "}
            <span className="bg-gradient-to-r from-red-400 via-rose-400 to-orange-300 bg-clip-text text-transparent">
              or audio
            </span>{" "}
            in seconds
          </h1>
          <p className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-zinc-400">
            Paste a link, choose MP4 video or MP3 / M4A audio, and grab the file — up to 4K quality.
          </p>
        </section>

        {/* App */}
        <section className="mt-10">
          <HomeClient initialHistory={initialHistory} />
        </section>

        {/* Footer */}
        <footer className="mt-20 border-t border-white/[0.06] pt-6 text-center text-xs leading-relaxed text-zinc-600">
          <p>
            <a
              href="/api/export"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 font-medium text-zinc-400 transition hover:border-white/25 hover:text-zinc-200"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <path d="m7 10 5 5 5-5" />
                <path d="M12 15V3" />
              </svg>
              Download project source (.tar.gz) — for GitHub / any server
            </a>
          </p>
          <p className="mt-4">
            TubeFetch is meant for personal use and content you have the rights to save.
            <br className="hidden sm:block" /> Please respect YouTube&apos;s Terms of Service and applicable copyright laws.
          </p>
        </footer>
      </div>
    </main>
  );
}