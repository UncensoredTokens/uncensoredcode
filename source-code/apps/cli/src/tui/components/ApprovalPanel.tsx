import { TextAttributes } from "@opentui/core";
import type { ApprovalRequest } from "@uncensoredcode/protocol";
import { summarizeToolArgs, truncate } from "../../format.ts";
import { theme } from "../theme.ts";

function compactArgs(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw));
  } catch {
    return raw.replace(/\s+/g, " ").trim();
  }
}

export function ApprovalPanel({ approval, width, modelId }: { approval: ApprovalRequest; width: number; modelId?: string }) {
  const summary = approval.summary?.trim() || summarizeToolArgs(approval.toolName, approval.arguments);
  const args = compactArgs(approval.arguments);
  const inner = Math.max(30, width - 4);
  const outside = approval.kind === "outside_workspace";
  const model = modelId?.trim() || "The model";

  if (outside) {
    const outsidePaths = approval.outsidePaths && approval.outsidePaths.length > 0 ? approval.outsidePaths : [];
    const folder = approval.outsideDirectory || outsidePaths[0] || summary;
    return (
      <box
        style={{
          flexDirection: "column",
          flexShrink: 0,
          backgroundColor: theme.bgElevated,
          border: ["top", "bottom"],
          borderColor: theme.amber,
          paddingX: 1,
        }}
      >
        <text wrapMode="none">
          <span fg={theme.amber} attributes={TextAttributes.BOLD}>
            ⚠ OUTSIDE FOLDER
          </span>
          <span fg={theme.textFaint}> · </span>
          <span fg={theme.textDim}>{approval.toolName}</span>
        </text>
        <text wrapMode="word">
          <span fg={theme.amber} attributes={TextAttributes.BOLD}>
            {model}
          </span>
          <span fg={theme.text}> wants to access a folder outside the workspace</span>
        </text>
        <text fg={theme.textDim} wrapMode="word">
          {truncate(`  → ${folder}`, inner)}
        </text>
        {outsidePaths.length > 0 && outsidePaths[0] !== folder ? (
          <text fg={theme.textFaint} wrapMode="word">
            {truncate(`  target: ${outsidePaths.join(", ")}`, inner)}
          </text>
        ) : null}
        <text wrapMode="none">
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            [A]
          </span>
          <span fg={theme.textDim}> allow folder </span>
          <span fg={theme.textFaint}>·</span>
          <span fg={theme.text} attributes={TextAttributes.BOLD}>
            {" "}
            [D]
          </span>
          <span fg={theme.textDim}> deny </span>
          <span fg={theme.textFaint}>{truncate("  (gives this session full access to the folder; revoke in /permissions)", Math.max(10, inner - 40))}</span>
        </text>
      </box>
    );
  }

  return (
    <box
      style={{
        flexDirection: "column",
        flexShrink: 0,
        backgroundColor: theme.bgElevated,
        border: ["top", "bottom"],
        borderColor: theme.gold,
        paddingX: 1,
      }}
    >
      <text>
        <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
          ⚠ APPROVAL NEEDED
        </span>
        <span fg={theme.textFaint}> · </span>
        <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
          {approval.toolName}
        </span>
        <span fg={theme.textDim}> {truncate(summary, Math.max(20, inner - approval.toolName.length - 24))}</span>
      </text>
      {args && args !== "{}" ? (
        <text fg={theme.textFaint} wrapMode="word">
          {truncate(args, inner * 2)}
        </text>
      ) : null}
      <text>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          [A]
        </span>
        <span fg={theme.textDim}> allow once </span>
        <span fg={theme.textFaint}>·</span>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          {" "}
          [S]
        </span>
        <span fg={theme.textDim}> allow for this session </span>
        <span fg={theme.textFaint}>·</span>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          {" "}
          [D]
        </span>
        <span fg={theme.textDim}> deny </span>
        <span fg={theme.textFaint}>·</span>
        <span fg={theme.text} attributes={TextAttributes.BOLD}>
          {" "}
          [F]
        </span>
        <span fg={theme.textDim}> full access </span>
        <span fg={theme.textFaint}>{truncate("  (empty composer; /allow /allow-session /deny /permissions)", Math.max(10, inner - 92))}</span>
      </text>
    </box>
  );
}
