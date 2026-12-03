import { getJob, publicJob } from "@/lib/ytdlp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  return Response.json({ job: publicJob(job) });
}