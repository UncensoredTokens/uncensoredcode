import { useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Brain, Check, ChevronDown, Lock, Search, ShieldCheck, Wrench } from "lucide-react";
import { resolveModelBrand } from "@uncensoredcode/protocol";
import type { ModelInfo, ModelListResult, ProviderSummary } from "@uncensoredcode/protocol";
import { formatPrice, formatTokens, hostOf } from "../lib/format";
import { modelById, modelsForProvider, supportsSearch } from "../lib/models";
import { ModelBrandLabel, ModelIcon } from "./ModelIcon";
import { ProviderMonogram } from "./ProviderIcon";
import { Badge, cx } from "./ui";

export interface ModelPickerProps {
  providers: ProviderSummary[];
  modelInfo: Record<string, ModelListResult>;
  selectedProviderId?: string | null;
  selectedModelId?: string | null;
  onSelectModel: (providerId: string, modelId: string) => void;
  onSelectLockedModel?: (providerId: string, model: ModelInfo) => void;
  onManageProviders: () => void;
  pickerRequest: { nonce: number; query: string };
}

function modelBadges(model: ModelInfo) {
  return (
    <>
      {model.isFree && <Badge tone="green">FREE</Badge>}
      {model.locked && (
        <Badge tone="amber" icon={<Lock size={10} />}>
          {model.lockReason === "quota_exhausted" ? "Daily cap" : "Locked"}
        </Badge>
      )}
      {model.privacy?.tee && (
        <Badge tone="blue" icon={<ShieldCheck size={10} />}>
          TEE
        </Badge>
      )}
      {model.privacy?.zdr && <Badge tone="green">ZDR</Badge>}
      {model.isFree && !model.privacy?.tee && !model.privacy?.zdr && <Badge tone="neutral">Standard</Badge>}
      {model.capabilities.tools && (
        <Badge tone="neutral" icon={<Wrench size={10} />}>
          Tools
        </Badge>
      )}
      {model.capabilities.reasoning && (
        <Badge tone="violet" icon={<Brain size={10} />}>
          Reasoning
        </Badge>
      )}
      {supportsSearch(model) && <Badge tone="blue">Search</Badge>}
    </>
  );
}

export function ModelPicker({
  providers,
  modelInfo,
  selectedProviderId,
  selectedModelId,
  onSelectModel,
  onSelectLockedModel,
  onManageProviders,
  pickerRequest,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    const timer = window.setTimeout(() => searchRef.current?.focus(), 40);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  useEffect(() => {
    if (!pickerRequest.nonce) return;
    setQuery(pickerRequest.query);
    setOpen(true);
  }, [pickerRequest]);

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderId);
  const selectedModelName = selectedModelId || (selectedProvider ? "Choose a model" : "No provider");
  const selectedModel = modelById(selectedProvider, selectedProvider ? modelInfo[selectedProvider.id] : undefined, selectedModelId);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return providers
      .map((provider) => {
        const models = modelsForProvider(provider, modelInfo[provider.id]);
        const filtered = needle
          ? models.filter(
              (model) =>
                model.id.toLowerCase().includes(needle) ||
                model.name.toLowerCase().includes(needle) ||
                provider.name.toLowerCase().includes(needle),
            )
          : models;
        return { provider, models: filtered };
      })
      .filter((group) => group.models.length > 0 || !needle);
  }, [providers, modelInfo, query]);

  const buttonLabel = selectedProvider ? `${selectedProvider.name}: ${selectedModelName}` : "Choose a model provider";
  const selectedBrand = resolveModelBrand(selectedModelId, selectedProvider?.preset);

  return (
    <div className="model-picker" ref={rootRef}>
      <button
        type="button"
        className={cx("model-button", open && "is-open")}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={buttonLabel}
        title={buttonLabel}
      >
        {selectedProvider && selectedBrand ? (
          <ModelIcon modelId={selectedModelId} preset={selectedProvider.preset} size={18} className="model-button-icon" />
        ) : selectedProvider ? (
          <ProviderMonogram preset={selectedProvider.preset} name={selectedProvider.name} size="sm" />
        ) : (
          <span className="provider-monogram tone-neutral size-sm">
            <Boxes size={13} aria-hidden="true" />
          </span>
        )}
        <span className="model-button-model">{selectedModelName}</span>
        <ChevronDown size={14} className={cx("model-button-chevron", open && "is-open")} aria-hidden="true" />
      </button>

      {open && (
        <div className="model-popover" role="dialog" aria-label="Choose a model">
          <div className="model-popover-head">
            <div>
              <div className="model-popover-title">Provider &amp; model</div>
              <div className="model-popover-sub">Applies to this session</div>
            </div>
            <button type="button" className="model-popover-close" onClick={() => setOpen(false)} aria-label="Close model picker">
              <ChevronDown size={16} className="is-open" />
            </button>
          </div>
          {providers.length > 0 && (
            <div className="model-search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter models and providers"
                aria-label="Filter models"
                spellCheck={false}
              />
            </div>
          )}
          <div className="model-popover-list" role="listbox">
            {groups.length === 0 && (
              <div className="model-popover-empty">
                {providers.length === 0 ? "No providers connected yet." : "No models match your filter."}
              </div>
            )}
            {groups.map(({ provider, models }) => {
              const groupModelId = models[0]?.id ?? provider.defaultModel ?? provider.models[0];
              const groupBrand = resolveModelBrand(groupModelId, provider.preset);
              return (
                <div key={provider.id} className="model-group">
                  <div className="model-group-head">
                    {groupBrand ? (
                      <ModelIcon modelId={groupModelId} preset={provider.preset} size={18} />
                    ) : (
                      <ProviderMonogram preset={provider.preset} name={provider.name} size="sm" />
                    )}
                    <span className="model-group-name">{provider.name}</span>
                    {groupBrand && <ModelBrandLabel modelId={groupModelId} preset={provider.preset} />}
                    {provider.kind === "mock" && <Badge tone="amber">Demo</Badge>}
                    {provider.kind === "uncensoredtokens" && (
                      <Badge tone="blue" icon={<ShieldCheck size={10} />}>
                        TEE · ZDR
                      </Badge>
                    )}
                    {provider.kind === "openai-compatible" && <Badge tone="neutral">{hostOf(provider.baseUrl)}</Badge>}
                  </div>
                  {models.length === 0 && <div className="model-group-empty">No models discovered yet.</div>}
                  {models.map((model) => {
                    const selected = provider.id === selectedProviderId && model.id === selectedModelId;
                    const brand = resolveModelBrand(model.id, provider.preset);
                    return (
                      <button
                        key={`${provider.id}:${model.id}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        aria-disabled={model.locked ? true : undefined}
                        className={cx("model-item", selected && "is-selected", model.locked && "is-locked")}
                        onClick={() => {
                          if (model.locked) {
                            setOpen(false);
                            onSelectLockedModel?.(provider.id, model);
                            return;
                          }
                          onSelectModel(provider.id, model.id);
                          setOpen(false);
                        }}
                      >
                        <span className="model-item-check">
                          {model.locked ? <Lock size={12} aria-hidden="true" /> : selected && <Check size={13} aria-hidden="true" />}
                        </span>
                        <ModelIcon modelId={model.id} preset={provider.preset} size={18} className="model-item-icon" />
                        <span className="model-item-body">
                          <span className="model-item-head">
                            <span className="model-item-id">{model.id}</span>
                            {brand && <ModelBrandLabel modelId={model.id} />}
                          </span>
                          {model.name && model.name !== model.id && <span className="model-item-name">{model.name}</span>}
                          <span className="model-item-badges">
                            {modelBadges(model)}
                            {model.contextWindow > 0 && <span className="model-item-ctx">{formatTokens(model.contextWindow)} ctx</span>}
                            {model.inputPrice !== undefined && (
                              <span className="model-item-price">
                                {formatPrice(model.inputPrice)} in{model.outputPrice !== undefined ? ` · ${formatPrice(model.outputPrice)} out` : ""}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div className="model-popover-foot">
            <span className="model-popover-hint">
              {selectedModel && selectedModel.contextWindow > 0 ? `${formatTokens(selectedModel.contextWindow)} context` : "Switches this session's model"}
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setOpen(false);
                onManageProviders();
              }}
            >
              Manage providers
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default ModelPicker;
