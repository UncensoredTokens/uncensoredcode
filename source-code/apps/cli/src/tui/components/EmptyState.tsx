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
  const cardWidth = Math.max(36, Math.min(76, width - 6));

  const statusLabel = hasProvider ? "● Connected" : "○ No provider yet";
  const statusColor = hasProvider ? theme.leaf : theme.amber;
  const statusText = hasProvider
    ? `${providers.map((provider) => provider.name).join(", ")} · ${modelLabel}`
    : "Connect a provider with /connect to start chatting.";

  return (
    <box style={{ flexDirection: "column", alignItems: "center", paddingTop: 2 }}>
      <text fg={theme.textFaint} attributes={TextAttributes.ITALIC}>
        a little grain spirit for your codebase
      </text>
      <box
        style={{
          flexDirection: "column",
          marginTop: 1,
          width: cardWidth,
          border: ["left"],
          borderColor: hasProvider ? theme.gold : theme.amber,
          backgroundColor: theme.bgPanel,
          paddingX: 2,
          paddingY: 1,
        }}
      >
        <text wrapMode="word">
          <span fg={statusColor} attributes={TextAttributes.BOLD}>
            {statusLabel}
          </span>
          <span fg={theme.textFaint}>{" · "}</span>
          <span fg={theme.textDim}>{statusText}</span>
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} attributes={TextAttributes.BOLD}>
          Things to try
        </text>
        <text wrapMode="word">
          <span fg={theme.textFaint}>{"→ "}</span>
          <span fg={theme.text}>explain this codebase and suggest three improvements</span>
        </text>
        <text wrapMode="word">
          <span fg={theme.textFaint}>{"→ "}</span>
          <span fg={theme.amber}>/plan</span>
          <span fg={theme.text}> then describe a feature to design before building</span>
        </text>
        <text wrapMode="word">
          <span fg={theme.textFaint}>{"→ "}</span>
          <span fg={theme.leaf}>/swarm</span>
          <span fg={theme.text}> refactor the parser and add tests in parallel</span>
        </text>
        <box style={{ height: 1 }} />
        <text wrapMode="word">
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            /connect
          </span>
          <span fg={theme.textFaint}> providers  </span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            /model
          </span>
          <span fg={theme.textFaint}> model  </span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            /sessions
          </span>
          <span fg={theme.textFaint}> history  </span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            /help
          </span>
          <span fg={theme.textFaint}> all commands</span>
        </text>
      </box>
    </box>
  );
}
