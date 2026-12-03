import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Liveness probe: returns 200 whenever the server itself is alive, so a
 * missing/misconfigured DATABASE_URL doesn't make the host mark the deploy
 * as failed (and crash-loop it). Database state is reported in the payload
 * and surfaced in the UI banner instead.
 */
export async function GET() {
  let dbUp = false;
  try {
    await db.execute(sql`select 1`);
    dbUp = true;
  } catch {
    dbUp = false;
  }
  return Response.json({ ok: true, db: dbUp ? "up" : "down", time: new Date().toISOString() });
}