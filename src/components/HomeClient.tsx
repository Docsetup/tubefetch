"use client";

import { useCallback, useEffect, useState } from "react";
import Downloader from "./Downloader";
import HistoryList, { type HistoryItem } from "./HistoryList";
import TunnelBanner from "./TunnelBanner";

export default function HomeClient({ initialHistory }: { initialHistory: HistoryItem[] }) {
  const [history, setHistory] = useState<HistoryItem[]>(initialHistory);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/history?limit=8");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.history)) {
        setHistory(
          data.history.map((h: Record<string, unknown>) => ({
            ...h,
            createdAt: String(h.createdAt ?? new Date().toISOString()),
          }))
        );
      }
    } catch {
      /* keep stale history on failure */
    }
  }, []);

  useEffect(() => {
    setHistory(initialHistory);
  }, [initialHistory]);

  return (
    <>
      <TunnelBanner />
      <Downloader onCompleted={() => void refreshHistory()} />
      <HistoryList items={history} />
    </>
  );
}