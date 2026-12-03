import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "TubeFetch — Download YouTube videos & audio",
  description:
    "Paste a YouTube link and save it as MP4 video (up to 4K) or MP3 / M4A audio. Free, fast, no sign-up.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}