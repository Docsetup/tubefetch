"use client";

import { useEffect, useState } from "react";

/**
 * Shows the current public tunnel URL (when the anonymous Cloudflare quick
 * tunnel is active). Polls a few times after boot because the URL appears
 * shortly after the server starts.
 */
export default function TunnelBanner() {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let tries = 0;
    let timer: number | undefined;
    const poll = async () => {
      tries++;
      try {
        const res = await fetch("/api/public-url");
        if (res.ok) {
          const data = await res.json();
          if (data.url) {
            setUrl(data.url);
            return;
          }
        }
      } catch {
        /* keep polling */
      }
      if (tries < 10) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  if (!url) return null;

  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-4 py-3 text-center sm:flex-row sm:text-left">
      <svg className="shrink-0 text-sky-300" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
      <p className="min-w-0 flex-1 text-xs leading-relaxed text-sky-200/90">
        <strong>Live on the internet:</strong>{" "}
        <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono underline underline-offset-2">
          {url}
        </a>
        <span className="block text-sky-200/60">
          Shareable while this sandbox runs (URL changes after a restart). Visitors need the access key from
          the server&apos;s <code className="font-mono">.env</code> — appended once as <code className="font-mono">?key=…</code>.
        </span>
      </p>
      <button
        onClick={() => {
          void navigator.clipboard?.writeText(url).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          });
        }}
        className="shrink-0 rounded-lg border border-sky-400/30 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-400/10"
      >
        {copied ? "Copied!" : "Copy URL"}
      </button>
    </div>
  );
}