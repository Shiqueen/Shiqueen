"use client";

import { startTransition, useEffect, useRef } from "react";

const POLL_MS = 30000;

/**
 * Keeps an open order page current: runs the server check on load, every 30s and
 * when the tab becomes visible again. The server action refreshes the page only
 * if something changed.
 */
export default function TrackingAutoRefresh({
  orderId,
  snapshot,
  action,
}: {
  orderId: string;
  snapshot: string;
  action: (orderId: string, seen: string) => Promise<void>;
}) {
  const seen = useRef(snapshot);
  useEffect(() => {
    seen.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    let busy = false;
    const check = () => {
      if (document.hidden || busy) return;
      busy = true;
      startTransition(async () => {
        try {
          await action(orderId, seen.current);
        } catch {
          // Network blip: try again on the next tick.
        } finally {
          busy = false;
        }
      });
    };
    check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [orderId, action]);

  return null;
}
