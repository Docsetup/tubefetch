import { probeYouTube } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Diagnostic endpoint: GET /api/debug?url=<youtube-url>
 *
 * Returns yt-dlp's raw verdict for THIS host: unfiltered error text, engine
 * version, PO-token provider status, and the deployed commit
 * (RENDER_GIT_COMMIT). Use it to settle "is this an IP bot check, an
 * age-gated video, or a stale deploy?" in one browser hit.
 *
 * Gated by PUBLIC_ACCESS_KEY like every other /api/* route:
 *   /api/debug?url=...&key=YOUR_ACCESS_KEY   (or open the app once with ?key=
 *   to set the access cookie, then just /api/debug?url=...)
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const url = searchParams.get("url");
  if (!url || typeof url !== "string") {
    return Response.json({ error: "Missing ?url=<youtube-url>" }, { status: 400 });
  }
  try {
    return Response.json(await probeYouTube(url));
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "probe failed" },
      { status: 500 }
    );
  }
}