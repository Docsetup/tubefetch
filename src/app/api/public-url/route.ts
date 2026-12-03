import { getTunnelInfo } from "@/lib/public-tunnel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { url, provider } = getTunnelInfo();
  return Response.json({ url, provider });
}