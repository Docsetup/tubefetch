import { spawn } from "node:child_process";
import { Readable } from "node:stream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Streams a tar.gz of the project source (no secrets, no binaries, no build
 * artifacts) so the whole app can be downloaded from the running instance
 * and moved to GitHub / any server.
 */
export async function GET() {
  const child = spawn(
    "tar",
    [
      "-czf",
      "-",
      "--exclude=./node_modules",
      "--exclude=./.next",
      "--exclude=./tools",
      "--exclude=./.git",
      "--exclude=./.env",
      "--exclude=./.access-key",
      "--exclude=./.public-url",
      "--exclude=*.log",
      "-C",
      process.cwd(),
      ".",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  if (!child.stdout) {
    return Response.json({ error: "tar unavailable on this host." }, { status: 500 });
  }

  const body = Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": 'attachment; filename="tubefetch-source.tar.gz"',
      "Cache-Control": "no-store",
    },
  });
}