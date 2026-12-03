import { useCallback, useRef, useState } from "react";

/** Small clipboard hook with a legacy fallback and per-key "copied!" feedback. */
export function useCopy(timeout = 2000) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const copy = useCallback(
    async (text: string, key: string) => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand("copy");
          ta.remove();
        } catch {
          ok = false;
        }
      }
      if (ok) {
        setCopiedKey(key);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopiedKey(null), timeout);
      }
      return ok;
    },
    [timeout]
  );

  return { copiedKey, copy };
}