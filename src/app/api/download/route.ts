import { fetchVideoInfo, startDownloadJob, sweepOldJobs } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_QUALITIES = new Set(["best", "2160p", "1440p", "1080p", "720p", "480p", "360p", "mp3", "m4a"]);

export async function POST(req: Request) {
  try {
    sweepOldJobs();
    const body = (await req.json().catch(() => null)) as {
      url?: string;
      kind?: string;
      quality?: string;
    } | null;

    const url = body?.url;
    const kind = body?.kind === "audio" ? "audio" : body?.kind === "video" ? "video" : null;
    const quality = body?.quality ?? (kind === "audio" ? "mp3" : "best");

    if (!url || typeof url !== "string") {
      return Response.json({ error: "Missing YouTube URL." }, { status: 400 });
    }
    if (!kind) {
      return Response.json({ error: "Invalid download kind." }, { status: 400 });
    }
    if (!VALID_QUALITIES.has(quality)) {
      return Response.json({ error: "Invalid quality option." }, { status: 400 });
    }
    if (kind === "video" && !["best", "2160p", "1440p", "1080p", "720p", "480p", "360p"].includes(quality)) {
      return Response.json({ error: "Invalid video quality." }, { status: 400 });
    }
    if (kind === "audio" && !["mp3", "m4a"].includes(quality)) {
      return Response.json({ error: "Invalid audio format." }, { status: 400 });
    }

    const info = await fetchVideoInfo(url);
    const job = await startDownloadJob({ url, kind, quality }, info);

    return Response.json({ jobId: job.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start download.";
    return Response.json({ error: message }, { status: 422 });
  }
}