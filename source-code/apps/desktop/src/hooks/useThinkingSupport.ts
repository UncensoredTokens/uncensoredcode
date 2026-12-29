import { useEffect, useRef, useState } from "react";
import type { ThinkingSupport } from "@uncensoredcode/protocol";

export interface ThinkingSupportClient {
  getThinkingSupport(providerId: string, modelId?: string): Promise<{ support: ThinkingSupport; modelId: string }>;
}

export interface ThinkingSupportState {
  support: ThinkingSupport;
  checking: boolean;
}

/**
 * Resolve whether the selected model supports thinking controls. Known provider metadata is used
 * immediately; unknown OpenAI-compatible models are checked through the daemon's cached probe.
 */
export function useThinkingSupport(
  client: ThinkingSupportClient | null,
  providerId: string | null | undefined,
  modelId: string | null | undefined,
  known: ThinkingSupport,
  providerKind: string | undefined,
): ThinkingSupportState {
  const [state, setState] = useState<ThinkingSupportState>({ support: known, checking: false });
  const seq = useRef(0);

  useEffect(() => {
    const current = ++seq.current;
    if (!providerId || !modelId) {
      setState({ support: "unknown", checking: false });
      return;
    }
    if (known !== "unknown") {
      setState({ support: known, checking: false });
      return;
    }
    if (!client || providerKind !== "openai-compatible") {
      setState({ support: "unknown", checking: false });
      return;
    }
    setState({ support: "unknown", checking: true });
    client
      .getThinkingSupport(providerId, modelId)
      .then((result) => {
        if (current !== seq.current) return;
        setState({ support: result.support, checking: false });
      })
      .catch(() => {
        if (current !== seq.current) return;
        setState({ support: "unknown", checking: false });
      });
  }, [client, providerId, modelId, known, providerKind]);

  return state;
}
