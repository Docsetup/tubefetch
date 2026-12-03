import { pgTable, serial, text, integer, bigint, timestamp } from "drizzle-orm/pg-core";

export const downloads = pgTable("downloads", {
  id: serial("id").primaryKey(),
  videoId: text("video_id").notNull(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  channel: text("channel"),
  thumbnail: text("thumbnail"),
  durationSec: integer("duration_sec"),
  kind: text("kind").notNull(), // "video" | "audio"
  quality: text("quality").notNull(), // e.g. "1080p", "best", "mp3", "m4a"
  format: text("format").notNull(), // file extension: mp4 / mp3 / m4a / ...
  fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
  status: text("status").notNull(), // "ready" | "error"
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type DownloadRow = typeof downloads.$inferSelect;