import { fetchVideoInfo } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as { url?: string } | null;
    const url = body?.url;
    if (!url || typeof url !== "string") {
      return Response.json({ error: "Missing YouTube URL." }, { status: 400 });
    }
    const info = await fetchVideoInfo(url);
    return Response.json({ info });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch video info.";
    return Response.json({ error: message }, { status: 422 });
  }
}