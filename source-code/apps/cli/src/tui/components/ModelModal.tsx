import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TextAttributes, type InputRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { errorMessage, type UncensoredCodeClient } from "@uncensoredcode/client";
import { resolveModelBrand } from "@uncensoredcode/protocol";
import type { ModelInfo, ProviderSummary } from "@uncensoredcode/protocol";
import {
  formatContextWindow,
  formatPrice,
  truncate,
  visibleLength,
} from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { spinnerFrame } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";

export interface ModelModalProps {
  client: UncensoredCodeClient;
  providers: ProviderSummary[];
  initialProviderId?: string;
  initialModelId?: string;
  initialQuery?: string;
  viewport: Viewport;
  onSelect: (providerId: string, model: ModelInfo) => void | Promise<void>;
  onLoaded: (providerId: string, models: ModelInfo[]) => void;
  onClose: () => void;
}

function capabilities(model: ModelInfo): string {
  const parts: string[] = [];
  if (model.capabilities.tools) parts.push("tools");
  if (model.capabilities.reasoning) parts.push("reasoning");
  if (model.capabilities.vision) parts.push("vision");
  return parts.join(" ");
}

function filterModels(models: ModelInfo[], rawQuery: string): ModelInfo[] {
  const needle = rawQuery.trim().toLowerCase();
  if (!needle) return models;
  return models.filter((model) => {
    const haystacks = [model.id, model.name, ...(model.tags ?? []), model.description ?? ""];
    return haystacks.some((value) => value.toLowerCase().includes(needle));
  });
}

export function ModelModal({
  client,
  providers,
  initialProviderId,
  initialModelId,
  initialQuery,
  viewport,
  onSelect,
  onLoaded,
  onClose,
}: ModelModalProps) {
  const initialProviderIndex = Math.max(
    0,
    providers.findIndex((provider) => provider.id === initialProviderId),
  );
  const [providerIndex, setProviderIndex] = useState(initialProviderIndex);
  const [query, setQuery] = useState(initialQuery ?? "");
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [source, setSource] = useState<string | undefined>(undefined);
  const [warning, setWarning] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const requestRef = useRef(0);
  const inputRef = useRef<InputRenderable | null>(null);
  const queryRef = useRef(query);
  const visibleRef = useRef<ModelInfo[]>([]);
  const indexRef = useRef(0);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  queryRef.current = query;
  indexRef.current = index;
  const provider = providers[providerIndex];
  const providerId = provider?.id;
  const tick = useTicker(models === null, 100);

  useLayoutEffect(() => {
    if (selecting) return;
    inputRef.current?.focus();
  }, [selecting, providerId]);

  useEffect(() => {
    if (selecting) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [selecting, providerId]);

  useEffect(() => {
    if (!providerId) return;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setModels(null);
    setError(null);
    setWarning(undefined);
    setSource(undefined);
    setIndex(0);
    client
      .listProviderModels(providerId)
      .then((result) => {
        if (requestRef.current !== requestId) return;
        setModels(result.models);
        setSource(result.source);
        setWarning(result.warning);
        onLoadedRef.current(providerId, result.models);
        const visible = filterModels(result.models, queryRef.current);
        const preferred = providerId === initialProviderId ? initialModelId : undefined;
        const found = preferred ? visible.findIndex((model) => model.id === preferred) : -1;
        indexRef.current = found >= 0 ? found : 0;
        setIndex(found >= 0 ? found : 0);
      })
      .catch((loadError: unknown) => {
        if (requestRef.current !== requestId) return;
        setModels([]);
        setError(errorMessage(loadError));
      });
  }, [client, providerId, initialProviderId, initialModelId, reloadKey]);

  const cycleProvider = (direction: number) => {
    if (providers.length <= 1) return;
    setProviderIndex((current) => (current + direction + providers.length) % providers.length);
    indexRef.current = 0;
    setIndex(0);
  };

  const choose = (model: ModelInfo | undefined) => {
    if (!provider || !model || selecting) return;
    if (model.locked) {
      setError(
        model.lockReason === "quota_exhausted"
          ? "Free daily tokens used up. Subscribe at uncensoredtokens.com/#/subscription (from $12/mo) to unlock 250+ private models."
          : `${model.id} requires a subscription or wallet balance. Subscribe at uncensoredtokens.com/#/subscription (from $12/mo) to unlock.`,
      );
      return;
    }
    setSelecting(true);
    Promise.resolve(onSelect(provider.id, model)).catch((selectError: unknown) => {
      setError(errorMessage(selectError));
      setSelecting(false);
    });
  };

  const handleQueryInput = (value: string) => {
    queryRef.current = value;
    setQuery(value);
    indexRef.current = 0;
    setIndex(0);
  };

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.name === "tab") {
      key.preventDefault();
      cycleProvider(key.shift ? -1 : 1);
      return;
    }
    if (key.ctrl || key.meta || key.option) {
      if (key.ctrl && key.name === "r") {
        key.preventDefault();
        setReloadKey((value) => value + 1);
      }
      return;
    }
    const count = visibleRef.current.length;
    if (key.name === "up") {
      key.preventDefault();
      setIndex((value) => Math.max(0, Math.min(value - 1, Math.max(0, count - 1))));
      return;
    }
    if (key.name === "down") {
      key.preventDefault();
      setIndex((value) => Math.min(Math.max(0, count - 1), value + 1));
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      const current = visibleRef.current[Math.min(indexRef.current, Math.max(0, count - 1))];
      choose(current);
    }
  });

  const width = modalCardWidth(viewport, 94);
  const inner = Math.max(24, width - 6);
  const maxRows = Math.max(3, Math.min(9, viewport.height - 15));
  const list = filterModels(models ?? [], query);
  visibleRef.current = list;
  const { start, end } = windowRange(list.length, index, maxRows);
  const selected = list[index];
  const providerLabel = provider ? `${provider.name}` : "No providers";
  const trimmedQuery = query.trim();
  const filterEmpty = models !== null && models.length > 0 && list.length === 0;
  const footer =
    providers.length > 1
      ? "type to filter · ↑/↓ choose · enter use model · tab switch provider · ctrl+r reload · esc close"
      : "type to filter · ↑/↓ choose · enter use model · ctrl+r reload · esc close";

  return (
    <ModalFrame
      title="Models"
      subtitle={provider ? `${providerIndex + 1}/${providers.length} · ${provider.id}` : undefined}
      viewport={viewport}
      preferredWidth={94}
      footer={footer}
    >
      <box style={{ height: 1 }} />
      {!provider ? (
        <box style={{ flexDirection: "column" }}>
          <text fg={theme.goldBright}>No providers configured yet.</text>
          <text fg={theme.textDim}>Close this dialog and run /connect to add one.</text>
        </box>
      ) : (
        <box style={{ flexDirection: "column" }}>
          <text wrapMode="none">
            <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
              {providers.length > 1 ? "‹ " : ""}
              {providerLabel}
              {providers.length > 1 ? " ›" : ""}
            </span>
            <span fg={theme.textFaint}>{" · " + provider.kind + " · " + truncate(provider.baseUrl, Math.max(12, inner - providerLabel.length - 24))}</span>
          </text>
          <box style={{ flexDirection: "row", backgroundColor: theme.bgElevated, paddingX: 1, marginTop: 1 }}>
            <text fg={theme.goldBright} attributes={TextAttributes.BOLD}>
              filter{" "}
            </text>
            <box style={{ flexGrow: 1 }}>
              <input
                ref={inputRef}
                key={`model-filter-${providerId}`}
                value={query}
                focused={!selecting}
                onInput={handleQueryInput}
                placeholder="Type to filter models…"
                placeholderColor={theme.textFaint}
                textColor={theme.text}
                backgroundColor={theme.bgElevated}
                focusedBackgroundColor={theme.bgElevated}
                focusedTextColor={theme.text}
                cursorColor={theme.goldBright}
                selectionBg={theme.border}
                selectionFg={theme.text}
              />
            </box>
          </box>
          <box style={{ height: 1 }} />
          {models === null ? (
            <text fg={theme.textDim}>
              {spinnerFrame(tick, reducedMotion())} Loading models from {provider.name}…
            </text>
          ) : error ? (
            <box style={{ flexDirection: "column" }}>
              <text fg={theme.red} wrapMode="word">
                {truncate(error, inner * 2)}
              </text>
              <text fg={theme.textFaint}>Press ctrl+r to retry, tab to switch provider, or esc to close.</text>
            </box>
          ) : filterEmpty ? (
            <box style={{ flexDirection: "column" }}>
              <text fg={theme.textDim} wrapMode="word">
                {truncate(`No models match "${trimmedQuery}" on ${provider.name}.`, inner * 2)}
              </text>
              <text fg={theme.textFaint}>Edit the filter, press tab to switch provider, or esc to close.</text>
            </box>
          ) : list.length === 0 ? (
            <box style={{ flexDirection: "column" }}>
              <text fg={theme.textDim}>This provider did not report any models.</text>
              {warning ? <text fg={theme.gold} wrapMode="word">{truncate(warning, inner * 2)}</text> : null}
              <text fg={theme.textFaint}>Press ctrl+r to retry, tab to switch provider, or esc to close.</text>
            </box>
          ) : (
            <box style={{ flexDirection: "column" }}>
              {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
              {list.slice(start, end).map((model, offset) => {
                const rowIndex = start + offset;
                const isSelected = rowIndex === index;
                const currentChoice = model.id === initialModelId && provider.id === initialProviderId;
                const meta = formatContextWindow(model.contextWindow);
                const price = formatPrice(model.inputPrice, model.outputPrice);
                const caps = capabilities(model);
                const trailing = [meta, price !== "—" ? price : "", caps].filter(Boolean).join(" · ");
                const brand = resolveModelBrand(model.id, provider.preset);
                const brandTag = brand ? `[${brand.label}] ` : "";
                const tierTag = model.locked ? "[LOCKED] " : model.isFree ? "[FREE] " : "";
                const idMax = Math.max(12, inner - visibleLength(trailing) - 10 - brandTag.length - tierTag.length);
                return (
                  <box key={model.id} style={{ backgroundColor: isSelected ? theme.bgElevated : undefined }}>
                    <text wrapMode="none">
                      <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                        {isSelected ? "❯ " : "  "}
                      </span>
                      <span fg={currentChoice ? theme.leaf : theme.textFaint}>{currentChoice ? "● " : "  "}</span>
                      {tierTag ? (
                        <span fg={model.locked ? theme.gold : theme.leaf} attributes={TextAttributes.BOLD}>
                          {tierTag}
                        </span>
                      ) : null}
                      {brand ? (
                        <span fg={brand.color} attributes={TextAttributes.BOLD}>
                          {brandTag}
                        </span>
                      ) : null}
                      <span
                        fg={model.locked ? theme.textFaint : isSelected ? theme.text : theme.textDim}
                        attributes={isSelected && !model.locked ? TextAttributes.BOLD : undefined}
                      >
                        {truncate(model.id, idMax).padEnd(idMax)}
                      </span>
                      <span fg={theme.textFaint}> {trailing}</span>
                    </text>
                  </box>
                );
              })}
              {end < list.length ? <text fg={theme.textFaint}>{`  ↓ ${list.length - end} more`}</text> : null}
            </box>
          )}
          {warning && models && list.length > 0 ? (
            <text fg={theme.gold} wrapMode="word">
              {truncate(warning, inner * 2)}
            </text>
          ) : null}
          {selected ? (
            <box style={{ flexDirection: "column", marginTop: 0 }}>
              <text fg={theme.textFaint} wrapMode="none">
                {truncate(
                  [
                    `context ${formatContextWindow(selected.contextWindow)}`,
                    selected.maxOutputTokens ? `max out ${formatContextWindow(selected.maxOutputTokens)}` : "",
                    selected.description ? selected.description : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  inner * 2,
                )}
              </text>
              {error ? (
                <text fg={theme.red} wrapMode="word">
                  {truncate(error, inner * 2)}
                </text>
              ) : null}
            </box>
          ) : null}
          <box style={{ height: 1 }} />
          <text fg={theme.textFaint} wrapMode="none">
            {truncate(`source ${source ?? "—"} · ● marks the current model · selection applies to this session and becomes your default`, inner)}
          </text>
        </box>
      )}
    </ModalFrame>
  );
}
