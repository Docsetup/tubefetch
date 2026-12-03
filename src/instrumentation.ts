/**
 * Next.js instrumentation hook — runs once when the server boots.
 *
 * Node-only work is deferred behind dynamic imports guarded by NEXT_RUNTIME
 * so the Edge bundle never sees Node APIs. Each step is independent: a
 * failure in one must not prevent the others from running.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { ensureSchema } = await import("./lib/db-init");
  await ensureSchema().catch((err) =>
    console.error("[instrumentation] Schema bootstrap failed:", err instanceof Error ? err.message : err)
  );

  const { ensurePotServer } = await import("./lib/pot-server");
  await ensurePotServer().catch((err) =>
    console.error("[instrumentation] POT server start failed:", err instanceof Error ? err.message : err)
  );

  const { logYtdlpVersion } = await import("./lib/ytdlp");
  await logYtdlpVersion().catch((err) =>
    console.error("[instrumentation] yt-dlp version check failed:", err instanceof Error ? err.message : err)
  );

  const { ensureTunnel } = await import("./lib/public-tunnel");
  await ensureTunnel().catch((err) =>
    console.error("[instrumentation] Public tunnel start failed:", err instanceof Error ? err.message : err)
  );
}