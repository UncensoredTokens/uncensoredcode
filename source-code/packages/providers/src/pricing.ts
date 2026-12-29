import type { ModelInfo, Usage } from "@uncensoredcode/protocol";

export function estimateCostUsd(
  model: Pick<ModelInfo, "inputPrice" | "outputPrice"> | undefined,
  usage: Pick<Usage, "inputTokens" | "outputTokens">,
): number | undefined {
  if (!model) return undefined;
  const { inputPrice, outputPrice } = model;
  if (inputPrice === undefined && outputPrice === undefined) return undefined;
  const cost = (usage.inputTokens * (inputPrice ?? 0) + usage.outputTokens * (outputPrice ?? 0)) / 1_000_000;
  if (!Number.isFinite(cost)) return undefined;
  return Math.round(cost * 1e10) / 1e10;
}
