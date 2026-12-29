import { TextAttributes } from "@opentui/core";
import type { ProviderSummary } from "@uncensoredcode/protocol";
import { theme } from "../theme.ts";

export interface EmptyStateProps {
  providers: ProviderSummary[];
  modelLabel: string;
  width: number;
}

export function EmptyState({ providers, modelLabel, width }: EmptyStateProps) {
  const hasProvider = providers.length > 0;
  const cardWidth = Math.max(40, Math.min(88, width - 6));
  const inner = cardWidth - 6;

  const statusLabel = hasProvider ? "● Connected" : "○ No provider yet";
  const statusColor = hasProvider ? theme.leaf : theme.goldBright;
  const statusText = hasProvider
    ? `${providers.map((provider) => provider.name).join(", ")} · ${modelLabel}`
    : "No providers are configured yet. Pick a preset to get started.";
  const banner = hasProvider
    ? ""
    : "Quick start: run /connect and choose a preset. Local servers (Ollama, LM Studio, llama.cpp, vLLM) need no API key.";

  return (
    <box style={{ flexDirection: "column", alignItems: "center", paddingTop: 1 }}>
      <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
        a little grain spirit for your codebase
      </text>
      <box
        style={{
          flexDirection: "column",
          marginTop: 1,
          width: cardWidth,
          border: true,
          borderStyle: "rounded",
          borderColor: hasProvider ? theme.border : theme.goldDim,
          backgroundColor: theme.bgPanel,
          paddingX: 2,
        }}
      >
        <text wrapMode="word">
          <span fg={statusColor} attributes={TextAttributes.BOLD}>
            {statusLabel}
          </span>
          <span fg={theme.textFaint}>{" · "}</span>
          <span fg={theme.textDim}>{statusText}</span>
        </text>
        {banner ? (
          <text fg={theme.textDim} wrapMode="word">
            {banner}
          </text>
        ) : null}
        <box style={{ height: 1 }} />
        <text fg={theme.gold} attributes={TextAttributes.BOLD}>
          Things to try
        </text>
        <text wrapMode="word">
          <span fg={theme.goldBright}>❯ </span>
          <span fg={theme.text}>explain this codebase and suggest three improvements</span>
        </text>
        <text wrapMode="word">
          <span fg={theme.goldBright}>❯ </span>
          <span fg={theme.textDim}>/plan</span>
          <span fg={theme.text}> then describe a feature to design before building</span>
        </text>
        <text wrapMode="word">
          <span fg={theme.goldBright}>❯ </span>
          <span fg={theme.textDim}>/swarm</span>
          <span fg={theme.text}> refactor the parser and add tests in parallel</span>
        </text>
        <box style={{ height: 1 }} />
        <text wrapMode="word">
          <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            /connect
          </span>
          <span fg={theme.textDim}> providers </span>
          <span fg={theme.textFaint}>· </span>
          <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            /model
          </span>
          <span fg={theme.textDim}> pick a model </span>
          <span fg={theme.textFaint}>· </span>
          <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            /sessions
          </span>
          <span fg={theme.textDim}> history </span>
          <span fg={theme.textFaint}>· </span>
          <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
            /help
          </span>
          <span fg={theme.textDim}> everything</span>
        </text>
      </box>
      {inner < 20 ? <box style={{ height: 1 }} /> : null}
    </box>
  );
}
