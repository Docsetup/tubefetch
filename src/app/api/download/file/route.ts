import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { getJob } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  opus: "audio/opus",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[^\p{L}\p{N} ._\-()[\]]+/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "download"
  );
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get("jobId");
  if (!jobId) {
    return Response.json({ error: "Missing jobId." }, { status: 400 });
  }
  const job = getJob(jobId);
  if (!job) {
    return Response.json({ error: "Job not found. It may have expired." }, { status: 404 });
  }
  if (job.status !== "ready" || !job.filePath) {
    return Response.json(
      { error: "File is not ready yet.", status: job.status },
      { status: 409 }
    );
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(job.filePath);
  } catch {
    return Response.json({ error: "File no longer exists. Please start a new download." }, { status: 410 });
  }

  const ext = path.extname(job.filePath).replace(".", "").toLowerCase();
  const base = sanitizeFilename(job.title).slice(0, 100);
  const filename = `${base}${job.kind === "audio" ? ` (${job.quality.toUpperCase()})` : ` (${job.quality})`}.${ext}`;

  const webStream = Readable.toWeb(fs.createReadStream(job.filePath)) as unknown as ReadableStream<Uint8Array>;

  return new Response(webStream, {
    headers: {
      "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
      "Content-Length": String(stat.size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}