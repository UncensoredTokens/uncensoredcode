import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionChanges } from "@uncensoredcode/protocol";

/** Structural client shape needed for loading changes (the desktop app talks to the daemon over HTTP). */
export interface SessionChangesClient {
  getSessionChanges(id: string, scope?: "session" | "run"): Promise<SessionChanges>;
}

export interface SessionChangesState {
  changes: SessionChanges | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Load the changed files/diffs for the selected session from its checkpoints.
 * Refetches when the session id, its change version, or the requested scope changes.
 */
export function useSessionChanges(
  client: SessionChangesClient | null,
  sessionId: string | null,
  version: string,
  scope: "session" | "run",
): SessionChangesState {
  const [changes, setChanges] = useState<SessionChanges | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!client || !sessionId) {
      setChanges(null);
      setLoading(false);
      setError(null);
      return;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    client
      .getSessionChanges(sessionId, scope)
      .then((next) => {
        if (seq !== requestSeq.current) return;
        setChanges(next);
      })
      .catch((err: unknown) => {
        if (seq !== requestSeq.current) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (seq === requestSeq.current) setLoading(false);
      });
  }, [client, sessionId, version, scope, tick]);

  const refresh = useCallback(() => setTick((value) => value + 1), []);

  return { changes, loading, error, refresh };
}
