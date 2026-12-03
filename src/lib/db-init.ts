import { db } from "@/db";
import { sql } from "drizzle-orm";

/**
 * Idempotent schema bootstrap so a fresh deployment works without running
 * `drizzle-kit push` manually. Mirrors src/db/schema.ts.
 * (drizzle-kit push remains the canonical path during development.)
 */
export async function ensureSchema(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "downloads" (
      "id" serial PRIMARY KEY,
      "video_id" text NOT NULL,
      "url" text NOT NULL,
      "title" text NOT NULL,
      "channel" text,
      "thumbnail" text,
      "duration_sec" integer,
      "kind" text NOT NULL,
      "quality" text NOT NULL,
      "format" text NOT NULL,
      "file_size_bytes" bigint,
      "status" text NOT NULL,
      "error" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);
}