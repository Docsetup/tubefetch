import { db } from "@/db";
import { downloads } from "@/db/schema";
import { desc } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const limit = Math.min(Math.max(parseInt(searchParams.get("limit") ?? "12", 10) || 12, 1), 50);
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
        status: downloads.status,
        createdAt: downloads.createdAt,
      })
      .from(downloads)
      .orderBy(desc(downloads.createdAt))
      .limit(limit);
    return Response.json({ history: rows });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load history.";
    return Response.json({ error: message, history: [] }, { status: 500 });
  }
}