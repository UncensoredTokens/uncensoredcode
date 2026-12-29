import type { ModelInfo, ModelListResult, ProviderSummary } from "@uncensoredcode/protocol";

export function minimalModel(provider: ProviderSummary, id: string): ModelInfo {
  return {
    id,
    name: id,
    providerId: provider.id,
    providerLabel: provider.name,
    contextWindow: 128000,
    capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
  };
}

export function modelsForProvider(provider: ProviderSummary, info?: ModelListResult): ModelInfo[] {
  const list = info?.models ?? [];
  if (list.length > 0) return list;
  return provider.models.map((id) => minimalModel(provider, id));
}

export function supportsSearch(model: ModelInfo): boolean {
  if (model.tags?.some((tag) => /search|web|browse|grounding/i.test(tag))) return true;
  return /search|sonar|perplexity/i.test(`${model.id} ${model.name}`);
}

export function modelById(provider: ProviderSummary | undefined, info: ModelListResult | undefined, modelId?: string | null): ModelInfo | undefined {
  if (!provider || !modelId) return undefined;
  return modelsForProvider(provider, info).find((model) => model.id === modelId);
}
