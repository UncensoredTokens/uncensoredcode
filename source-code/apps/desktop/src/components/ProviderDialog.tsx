import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowLeft,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardPaste,
  Cloud,
  Eye,
  EyeOff,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  Plug,
  PlugZap,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import { PROVIDER_PRESETS, detectProviderPresetForKey } from "@uncensoredcode/protocol";
import type {
  ChatGptAuthFlowResponse,
  ModelInfo,
  ModelListResult,
  ProviderCategory,
  ProviderPreset,
  ProviderPresetInfo,
  ProviderSummary,
  ProviderTestResult,
} from "@uncensoredcode/protocol";
import { PRESET_DISPLAY, errorMessage, normalizeModelList, openExternal, presetInfo } from "../api";
import type { CreateProviderInput, UncensoredCodeClient, UpdateProviderInput } from "../api";
import type { ToastKind } from "../hooks/useUncensoredCode";
import { isTopEscapeLayer, popEscapeLayer, pushEscapeLayer } from "../lib/escapeStack";
import { formatPrice, formatTokens, hostOf } from "../lib/format";
import { minimalModel, supportsSearch } from "../lib/models";
import { ProviderMonogram } from "./ProviderIcon";
import { Badge, Field, IconButton, Spinner, cx } from "./ui";

type BusyKind = "save" | "discover" | "test" | null;
type DialogView = "list" | "setup";
type ListFilter = "all" | "cloud" | "local" | "connected";

interface CatalogFilters {
  tee: boolean;
  zdr: boolean;
  tools: boolean;
  reasoning: boolean;
  search: boolean;
}

const EMPTY_FILTERS: CatalogFilters = { tee: false, zdr: false, tools: false, reasoning: false, search: false };

const FILTERS: Array<{ id: ListFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "cloud", label: "Cloud" },
  { id: "local", label: "Local" },
  { id: "connected", label: "Connected" },
];

export interface ProviderDialogProps {
  open: boolean;
  provider: ProviderSummary | null;
  initialPreset: ProviderPreset | null;
  presets: ProviderPresetInfo[];
  providers: ProviderSummary[];
  client: UncensoredCodeClient | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onToast: (kind: ToastKind, title: string, message?: string) => void;
}

function kindLabel(kind: ProviderSummary["kind"]): string {
  if (kind === "uncensoredtokens") return "UncensoredTokens catalog";
  if (kind === "openai-chatgpt") return "ChatGPT plan";
  if (kind === "anthropic") return "Anthropic Messages API";
  if (kind === "mock") return "Built-in offline demo";
  return "OpenAI-compatible";
}

function categoryTone(category: ProviderCategory | undefined): "cloud" | "local" | "demo" {
  if (category === "demo") return "demo";
  if (category === "local") return "local";
  return "cloud";
}

function presetCategory(preset: ProviderPresetInfo): ProviderCategory {
  return preset.category ?? (preset.id === "mock" ? "demo" : preset.id === "custom" || categoryTone(PRESET_DISPLAY[preset.id]?.tone) === "local" ? "local" : "cloud");
}

function isMockProvider(provider: ProviderSummary): boolean {
  return provider.kind === "mock" || provider.preset === "mock";
}

function pickDefaults(
  discovered: ModelInfo[],
  currentDefault?: string,
  preferred: string[] = [],
): { models: string[]; defaultModel: string } {
  if (discovered.length === 0) {
    const kept = preferred.length > 0 ? preferred : currentDefault ? [currentDefault] : [];
    return { models: kept, defaultModel: currentDefault ?? kept[0] ?? "" };
  }
  const available = new Set(discovered.map((model) => model.id));
  const preferredValid = preferred.filter((id) => available.has(id));
  let ids: string[];
  if (preferredValid.length > 0) {
    ids = preferredValid;
  } else if (discovered.length <= 8) {
    ids = discovered.map((model) => model.id);
  } else {
    const first = discovered[0].id;
    const picked = discovered.filter(
      (model, index) => index < 6 || model.id === currentDefault || model.id === first || model.privacy?.tee || model.privacy?.zdr,
    );
    ids = picked.slice(0, 8).map((model) => model.id);
    if (currentDefault && available.has(currentDefault) && !ids.includes(currentDefault)) ids.push(currentDefault);
    if (!ids.includes(first)) ids.unshift(first);
  }
  const defaultModel = currentDefault && ids.includes(currentDefault) ? currentDefault : ids[0] ?? discovered[0].id;
  return { models: Array.from(new Set(ids)), defaultModel };
}

function clipboardKey(text: string): string {
  return text.replace(/\s+/g, "").slice(0, 500);
}

function providerDescription(provider: ProviderSummary): string {
  if (isMockProvider(provider)) return "Offline demo model";
  if (provider.kind === "openai-chatgpt") return `ChatGPT plan - ${provider.accountLabel ?? provider.name}`;
  if (provider.kind === "uncensoredtokens") return "Connected · live catalog";
  const host = hostOf(provider.baseUrl) || "Local server";
  const count = provider.models.length;
  return count > 0 ? `${host} · ${count} model${count === 1 ? "" : "s"}` : host;
}

export function ProviderDialog({
  open,
  provider,
  initialPreset,
  presets,
  providers,
  client,
  onClose,
  onChanged,
  onToast,
}: ProviderDialogProps) {
  const [view, setView] = useState<DialogView>("list");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [stagedKey, setStagedKey] = useState("");
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [utFreeBusy, setUtFreeBusy] = useState(false);
  const [utFreeConnectError, setUtFreeConnectError] = useState<string | null>(null);
  const utPollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (utPollRef.current !== null) window.clearInterval(utPollRef.current);
    };
  }, []);

  const handleUtFreeConnect = async () => {
    if (!client) return;
    setUtFreeConnectError(null);
    setUtFreeBusy(true);
    try {
      const started = await client.startUtConnect({ mode: "pkce", clientLabel: "UncensoredCode Desktop" });
      await openExternal(started.authorizeUrl);
      if (utPollRef.current !== null) window.clearInterval(utPollRef.current);
      utPollRef.current = window.setInterval(async () => {
        try {
          const st = await client.utConnectStatus(started.flowId);
          if (st.status === "completed") {
            if (utPollRef.current !== null) {
              window.clearInterval(utPollRef.current);
              utPollRef.current = null;
            }
            setUtFreeBusy(false);
            await onChanged();
            onToast(
              "success",
              "Connected to UncensoredTokens",
              st.hasSignInKey
                ? `Signed in as ${st.username || st.accountId}. Sign-In Key saved safely in your OS keychain.`
                : `Signed in as ${st.username || st.accountId}.`,
            );
            onClose();
          } else if (st.status === "failed" || st.status === "expired") {
            if (utPollRef.current !== null) {
              window.clearInterval(utPollRef.current);
              utPollRef.current = null;
            }
            setUtFreeBusy(false);
            setUtFreeConnectError(st.error || "Connection expired or failed. Try again.");
          }
        } catch {
          void 0;
        }
      }, 1500);
    } catch (err) {
      setUtFreeBusy(false);
      setUtFreeConnectError(errorMessage(err));
    }
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<ProviderPreset>("uncensoredtokens");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [removeKey, setRemoveKey] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [discovered, setDiscovered] = useState<ModelInfo[]>([]);
  const [source, setSource] = useState<ModelListResult["source"]>("preset");
  const [warning, setWarning] = useState<string | undefined>(undefined);
  const [filters, setFilters] = useState<CatalogFilters>(EMPTY_FILTERS);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [busy, setBusy] = useState<BusyKind>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [keySuggestion, setKeySuggestion] = useState<ProviderPresetInfo | null>(null);
  const [authFlow, setAuthFlow] = useState<{ flowId: string; url: string; expiresAt: string } | null>(null);
  const [authStarting, setAuthStarting] = useState(false);
  const [authWaiting, setAuthWaiting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInput, setAuthInput] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  const busyRef = useRef(busy);
  const authFlowRef = useRef<{ flowId: string } | null>(null);
  const clientRef = useRef<UncensoredCodeClient | null>(null);
  const layerRef = useRef<symbol>(Symbol("provider-dialog"));
  openRef.current = open;
  busyRef.current = busy;
  authFlowRef.current = authWaiting && authFlow ? { flowId: authFlow.flowId } : null;
  clientRef.current = client;

  useEffect(() => {
    return () => {
      const flow = authFlowRef.current;
      const target = clientRef.current;
      if (flow && target) void target.cancelChatGptAuth(flow.flowId).catch(() => undefined);
    };
  }, []);

  const presetList = useMemo(() => {
    const fallback = new Map(PROVIDER_PRESETS.map((item) => [item.id, item]));
    const order = new Map(PROVIDER_PRESETS.map((item, index) => [item.id, index]));
    const base = presets.length > 0 ? presets : PROVIDER_PRESETS;
    return base
      .map((item) => {
        const known = fallback.get(item.id);
        return {
          ...known,
          ...item,
          category: item.category ?? known?.category ?? "cloud",
          allowBlankKey: item.allowBlankKey ?? known?.allowBlankKey ?? false,
          requiresApiKey: item.requiresApiKey ?? known?.requiresApiKey ?? false,
          baseUrl: item.baseUrl ?? known?.baseUrl ?? "",
          description: item.description ?? known?.description ?? "",
          label: item.label ?? known?.label ?? item.id,
        } as ProviderPresetInfo;
      })
      .sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
  }, [presets]);

  const preset = useMemo(
    () => presetInfo(presetList, presetId) ?? PROVIDER_PRESETS.find((item) => item.id === presetId) ?? PROVIDER_PRESETS[0],
    [presetList, presetId],
  );
  const kind = preset.kind;
  const isEditing = editingId !== null;
  const isCatalogPreset = presetId === "uncensoredtokens";
  const isChatGpt = presetId === "chatgpt" || kind === "openai-chatgpt";
  const planProvider = isEditing ? providers.find((item) => item.id === editingId) : undefined;
  const hasPlanAccount = isChatGpt && Boolean(planProvider?.accountLabel);
  const requiresKey = preset.requiresApiKey && !preset.allowBlankKey;
  const keyMissing = requiresKey && !apiKey.trim() && !(isEditing && hasSavedKey) && !removeKey;
  const category = presetCategory(preset);

  const applyPresetFields = (next: ProviderPresetInfo, initialKey = "") => {
    setPresetId(next.id);
    setName(next.id === "custom" ? "My provider" : next.label);
    setBaseUrl(next.baseUrl);
    setApiKey(initialKey);
    setHasSavedKey(false);
    setRemoveKey(false);
    setShowKey(false);
    setError(null);
    setTestResult(null);
    setWarning(undefined);
    setModels(next.defaultModels ? [...next.defaultModels] : []);
    setDefaultModel(next.defaultModels?.[0] ?? "");
    setDiscovered([]);
    setSource("preset");
    setFilters(EMPTY_FILTERS);
    setCatalogQuery("");
    setCustomModel("");
    setKeySuggestion(null);
    setAuthFlow(null);
    setAuthStarting(false);
    setAuthWaiting(false);
    setAuthError(null);
    setAuthInput("");
    setAuthSubmitting(false);
  };

  const applySummary = (summary: ProviderSummary) => {
    setEditingId(summary.id);
    setPresetId(summary.preset);
    setName(summary.name);
    setBaseUrl(summary.baseUrl);
    setApiKey("");
    setShowKey(false);
    setRemoveKey(false);
    setHasSavedKey(summary.hasApiKey);
    setModels([...summary.models]);
    setDefaultModel(summary.defaultModel ?? summary.models[0] ?? "");
    setKeySuggestion(null);
  };

  const loadModels = async (target: UncensoredCodeClient, summary: ProviderSummary) => {
    const raw = await target.providerModels(summary.id);
    const list = normalizeModelList(raw, summary);
    setDiscovered(list.models);
    setSource(list.source);
    setWarning(list.warning);
    return list;
  };

  const openExisting = (summary: ProviderSummary, initialKey = "") => {
    applySummary(summary);
    setAuthFlow(null);
    setAuthStarting(false);
    setAuthWaiting(false);
    setAuthError(null);
    setAuthInput("");
    if (initialKey) {
      setApiKey(initialKey);
      setRemoveKey(false);
    } else {
      setApiKey("");
    }
    setError(null);
    setTestResult(null);
    setWarning(undefined);
    setKeySuggestion(null);
    setBusy(null);
    setView("setup");
    const target = client;
    if (target) {
      void (async () => {
        try {
          await loadModels(target, summary);
        } catch (caught) {
          if (openRef.current) setWarning(errorMessage(caught));
        }
      })();
    }
  };

  const startPreset = (next: ProviderPresetInfo, initialKey = "") => {
    applyPresetFields(next, initialKey);
    setEditingId(null);
    setBusy(null);
    setStagedKey("");
    setListNotice(null);
    setView("setup");
  };

  const finishChatGptAuth = async (result: ChatGptAuthFlowResponse) => {
    setAuthFlow(null);
    setAuthWaiting(false);
    setAuthStarting(false);
    setAuthSubmitting(false);
    setAuthError(null);
    setAuthInput("");
    if (result.provider) {
      await onChanged();
      onToast("success", "ChatGPT Plan connected", result.provider.accountLabel ? `Signed in as ${result.provider.accountLabel}.` : `${result.provider.name} is ready.`);
      onClose();
      return true;
    }
    return false;
  };

  const startChatGptSignIn = async (providerId?: string) => {
    const target = client;
    if (!target || authStarting || authWaiting) return;
    setAuthError(null);
    setAuthStarting(true);
    try {
      const started = await target.startChatGptAuth(providerId);
      setAuthFlow({ flowId: started.flowId, url: started.url, expiresAt: started.expiresAt });
      setAuthWaiting(true);
      try {
        await openExternal(started.url);
      } catch (caught) {
        setAuthError(`${errorMessage(caught)} Use "Open sign-in page" below, or paste the final redirect URL.`);
      }
    } catch (caught) {
      setAuthError(errorMessage(caught));
      setAuthWaiting(false);
    } finally {
      setAuthStarting(false);
    }
  };

  const completeChatGptManually = async () => {
    const target = client;
    if (!target || !authFlow || authSubmitting || !authInput.trim()) return;
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const result = await target.completeChatGptAuth(authFlow.flowId, { redirectUrl: authInput.trim() });
      if (result.status === "failed") {
        setAuthError(result.error ?? "ChatGPT sign-in failed.");
        setAuthWaiting(false);
        setAuthSubmitting(false);
        return;
      }
      if (result.status === "completed") {
        await finishChatGptAuth(result);
        return;
      }
      setAuthSubmitting(false);
    } catch (caught) {
      setAuthError(errorMessage(caught));
      setAuthSubmitting(false);
    }
  };

  const cancelChatGptSignIn = async () => {
    const target = client;
    const flow = authFlow;
    setAuthFlow(null);
    setAuthWaiting(false);
    setAuthStarting(false);
    setAuthError(null);
    setAuthInput("");
    if (target && flow) {
      try {
        await target.cancelChatGptAuth(flow.flowId);
      } catch {
        void 0;
      }
    }
  };

  useEffect(() => {
    const target = client;
    const flow = authFlow;
    if (!open || !target || !flow || !authWaiting) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        const result = await target.chatGptAuth(flow.flowId);
        if (stopped) return;
        if (result.status === "completed") {
          await finishChatGptAuth(result);
          return;
        }
        if (result.status === "failed") {
          setAuthError(result.error ?? "ChatGPT sign-in failed.");
          setAuthWaiting(false);
          setAuthFlow(null);
          return;
        }
      } catch (caught) {
        if (stopped) return;
        setAuthError(errorMessage(caught));
        setAuthWaiting(false);
        return;
      }
      timer = window.setTimeout(() => void poll(), 1000);
    };
    timer = window.setTimeout(() => void poll(), 900);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [open, client, authFlow, authWaiting]);

  const backToList = () => {
    if (busy || authStarting || authWaiting) return;
    setView("list");
    setEditingId(null);
    setError(null);
    setTestResult(null);
    setKeySuggestion(null);
    setListNotice(null);
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTestResult(null);
    setCustomModel("");
    setCatalogQuery("");
    setFilters(EMPTY_FILTERS);
    setWarning(undefined);
    setBusy(null);
    setQuery("");
    setFilter("all");
    setStagedKey("");
    setListNotice(null);
    setKeySuggestion(null);
    setAuthFlow(null);
    setAuthStarting(false);
    setAuthWaiting(false);
    setAuthError(null);
    setAuthInput("");
    setAuthSubmitting(false);
    if (provider) {
      openExisting(provider);
    } else if (initialPreset) {
      const next = presetInfo(presetList, initialPreset) ?? PROVIDER_PRESETS.find((item) => item.id === initialPreset) ?? PROVIDER_PRESETS[0];
      applyPresetFields(next);
      setEditingId(null);
      setView("setup");
    } else {
      setEditingId(null);
      setView("list");
      setApiKey("");
      setShowKey(false);
      setHasSavedKey(false);
      setModels([]);
      setDefaultModel("");
      setDiscovered([]);
      setPresetId("uncensoredtokens");
    }
  }, [open, provider, initialPreset]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (view === "list") searchRef.current?.focus();
      else if (!isEditing && requiresKey) keyRef.current?.focus();
      else if (isEditing && kind !== "mock" && !hasSavedKey) keyRef.current?.focus();
      else nameRef.current?.focus();
    }, 140);
    return () => window.clearTimeout(timer);
  }, [open, view, isEditing, requiresKey, kind, hasSavedKey, presetId]);

  useEffect(() => {
    if (!open) return;
    const layer = layerRef.current;
    pushEscapeLayer(layer);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopEscapeLayer(layer) && !busyRef.current) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      popEscapeLayer(layer);
    };
  }, [open, onClose]);

  const validate = (): string | null => {
    if (!name.trim()) return "Give this provider a name.";
    if (!baseUrl.trim()) return "A base URL is required.";
    if (kind !== "mock" && !/^https?:\/\//i.test(baseUrl.trim())) return "The base URL should start with http:// or https://.";
    if (keyMissing) return `An API key is required for ${preset.label}.`;
    return null;
  };

  const updatePayload = (includeModels = true): UpdateProviderInput => {
    const payload: UpdateProviderInput = { name: name.trim(), baseUrl: baseUrl.trim() };
    const key = apiKey.trim();
    if (key) payload.apiKey = key;
    if (removeKey) payload.removeApiKey = true;
    if (includeModels) {
      payload.models = models;
      if (defaultModel.trim()) payload.defaultModel = defaultModel.trim();
    }
    return payload;
  };

  const createAndConnect = async () => {
    const target = client;
    if (!target) return;
    if (isChatGpt) {
      await startChatGptSignIn(editingId ?? undefined);
      return;
    }
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setTestResult(null);
    setBusy("discover");
    let created: ProviderSummary | null = null;
    try {
      const seeded = models.length > 0 ? models : (preset.defaultModels ?? []);
      const seededDefault = defaultModel.trim() || seeded[0] || undefined;
      const payload: CreateProviderInput = {
        name: name.trim(),
        kind,
        preset: presetId,
        baseUrl: baseUrl.trim(),
        models: seeded,
        defaultModel: seededDefault,
      };
      const key = apiKey.trim();
      if (key) payload.apiKey = key;
      created = await target.createProvider(payload);
      applySummary(created);
      if (key) setApiKey("");
      await onChanged();
      let list: ModelListResult;
      try {
        list = await loadModels(target, created);
      } catch (caught) {
        setError(`Connected, but models could not be listed: ${errorMessage(caught)}. Add a model ID manually below or refresh models.`);
        onToast("warning", "Provider connected", "Model discovery failed. You can retry it below.");
        setBusy(null);
        return;
      }
      if (list.models.length > 0) {
        const preferred = models.length > 0 ? models : (preset.defaultModels ?? []);
        const picked = pickDefaults(list.models, defaultModel.trim() || undefined, preferred);
        if (picked.models.length > 0) {
          const updated = await target.updateProvider(created.id, {
            models: picked.models,
            defaultModel: picked.defaultModel || undefined,
          });
          applySummary(updated);
          await onChanged();
          onToast("success", "Provider connected", `${updated.name} is ready with ${picked.models.length} selected model${picked.models.length === 1 ? "" : "s"}.`);
          setBusy(null);
          onClose();
          return;
        }
      }
      if (created.models.length > 0) {
        onToast("success", "Provider connected", `${created.name} is ready.`);
        setBusy(null);
        onClose();
        return;
      }
      setError("Connected, but this provider did not report any models. Add a model ID manually below.");
      onToast("warning", "Provider connected", "No models were listed. Add a model ID to finish.");
      setBusy(null);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    const target = client;
    if (!target || !editingId) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy("save");
    try {
      const updated = await target.updateProvider(editingId, updatePayload(true));
      applySummary(updated);
      await onChanged();
      onToast("success", "Provider saved", `${updated.name} was updated.`);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const discoverForEdit = async () => {
    const target = client;
    if (!target || !editingId) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setTestResult(null);
    setBusy("discover");
    try {
      const updated = await target.updateProvider(editingId, updatePayload(true));
      applySummary(updated);
      await onChanged();
      const list = await loadModels(target, updated);
      if (updated.models.length === 0 && list.models.length > 0) {
        const picked = pickDefaults(list.models, defaultModel.trim() || undefined, preset.defaultModels ?? []);
        setModels(picked.models);
        setDefaultModel(picked.defaultModel);
        const second = await target.updateProvider(updated.id, {
          models: picked.models,
          defaultModel: picked.defaultModel || undefined,
        });
        applySummary(second);
        await onChanged();
      }
      onToast("success", "Models discovered", `${updated.name} returned ${list.models.length} model${list.models.length === 1 ? "" : "s"}.`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const testConnection = async () => {
    const target = client;
    if (!target || !editingId) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setTestResult(null);
    setBusy("test");
    try {
      const updated = await target.updateProvider(editingId, updatePayload(true));
      applySummary(updated);
      if (apiKey.trim()) setApiKey("");
      await onChanged();
      const result = await target.testProvider(updated.id);
      setTestResult(result);
      if (result.ok) {
        onToast("success", "Connection works", `${result.message}${result.latencyMs !== undefined ? ` · ${Math.round(result.latencyMs)}ms` : ""}`);
        if (result.models && result.models.length > 0 && discovered.length === 0) {
          const list = normalizeModelList({ models: result.models, source: "api" }, updated);
          setDiscovered(list.models);
          setSource(list.source);
        }
      } else {
        onToast("warning", "Connection test failed", result.message);
      }
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      setTestResult({ ok: false, message });
    } finally {
      setBusy(null);
    }
  };

  const applyDetectedKey = (key: string, detected: ProviderPresetInfo | undefined) => {
    setApiKey(key);
    setRemoveKey(false);
    setError(null);
    setKeySuggestion(detected && detected.id !== presetId && !isEditing ? detected : null);
  };

  const pasteFromClipboard = async () => {
    setListNotice(null);
    try {
      const raw = await navigator.clipboard.readText();
      const key = clipboardKey(raw);
      if (!key) {
        setListNotice("Clipboard is empty. Copy an API key, then try again.");
        return;
      }
      const detected = detectProviderPresetForKey(key, presetList);
      if (detected) {
        const existing = providers.find((item) => item.preset === detected.id);
        if (existing) {
          openExisting(existing, key);
        } else {
          startPreset(detected, key);
        }
        return;
      }
      setStagedKey(key);
      setFilter("all");
      setQuery("");
      setListNotice("Key pasted. Pick its provider below to continue.");
    } catch {
      setListNotice("Clipboard access is blocked here. Open a provider and paste into its API key field.");
    }
  };

  const pasteIntoKey = async () => {
    setError(null);
    try {
      const raw = await navigator.clipboard.readText();
      const key = clipboardKey(raw);
      if (!key) {
        setError("Clipboard is empty. Copy an API key, then try again.");
        return;
      }
      applyDetectedKey(key, detectProviderPresetForKey(key, presetList));
    } catch {
      setError("Clipboard access is blocked in this window. Paste with Ctrl+V in the key field.");
    }
  };

  const catalog = useMemo(() => {
    const seen = new Set<string>();
    const list: ModelInfo[] = [];
    for (const model of discovered) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      list.push(model);
    }
    for (const id of models) {
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        name: id,
        contextWindow: 32768,
        capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
        providerLabel: name,
        tags: ["custom"],
      });
    }
    return list;
  }, [discovered, models, name]);

  const counts = useMemo(
    () => ({
      tee: catalog.filter((model) => model.privacy?.tee).length,
      zdr: catalog.filter((model) => model.privacy?.zdr).length,
      tools: catalog.filter((model) => model.capabilities.tools).length,
      reasoning: catalog.filter((model) => model.capabilities.reasoning).length,
      search: catalog.filter((model) => supportsSearch(model)).length,
    }),
    [catalog],
  );

  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  const filteredCatalog = useMemo(() => {
    const needle = catalogQuery.trim().toLowerCase();
    return catalog.filter((model) => {
      if (filters.tee && !model.privacy?.tee) return false;
      if (filters.zdr && !model.privacy?.zdr) return false;
      if (filters.tools && !model.capabilities.tools) return false;
      if (filters.reasoning && !model.capabilities.reasoning) return false;
      if (filters.search && !supportsSearch(model)) return false;
      if (!needle) return true;
      return (
        model.id.toLowerCase().includes(needle) ||
        model.name.toLowerCase().includes(needle) ||
        (model.description ?? "").toLowerCase().includes(needle)
      );
    });
  }, [catalog, filters, catalogQuery]);

  const connectedByPreset = useMemo(() => {
    const byPreset = new Map<ProviderPreset, string[]>();
    for (const item of providers) {
      const list = byPreset.get(item.preset) ?? [];
      list.push(item.id);
      byPreset.set(item.preset, list);
    }
    return byPreset;
  }, [providers]);

  const connectedInfo = (item: ProviderSummary): ProviderPresetInfo | undefined =>
    presetInfo(presetList, item.preset) ?? PROVIDER_PRESETS.find((entry) => entry.id === item.preset);

  const listData = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matchesQuery = (text: string) => !needle || text.toLowerCase().includes(needle);
    const filterCategory = (cat: ProviderCategory) => {
      if (filter === "all" || filter === "connected") return true;
      if (filter === "cloud") return cat === "recommended" || cat === "cloud";
      return cat === "local" || cat === "demo";
    };
    const connected = providers.filter((item) => {
      const info = connectedInfo(item);
      const cat = info ? presetCategory(info) : "cloud";
      if (!filterCategory(cat)) return false;
      if (filter === "connected" || filter === "all" || !needle) return matchesQuery(`${item.name} ${info?.label ?? ""} ${info?.description ?? ""} ${item.baseUrl}`);
      return matchesQuery(`${item.name} ${info?.label ?? ""} ${info?.description ?? ""} ${item.baseUrl}`);
    });
    const connectedPresetIds = new Set(providers.map((item) => item.preset));
    const available = presetList.filter((item) => {
      const cat = presetCategory(item);
      if (!filterCategory(cat)) return false;
      if (filter === "connected") return false;
      if (item.id === "custom") return matchesQuery(`${item.label} ${item.description} ${item.id}`);
      if (connectedPresetIds.has(item.id)) return false;
      return matchesQuery(`${item.label} ${item.description} ${item.id}`);
    });
    const recommended = available.filter((item) => presetCategory(item) === "recommended");
    const cloud = available.filter((item) => presetCategory(item) === "cloud");
    const local = available.filter((item) => {
      const cat = presetCategory(item);
      return cat === "local" || cat === "demo";
    });
    const totalAvailable = presetList.filter((item) => item.id === "custom" || !connectedPresetIds.has(item.id));
    const countFor = (id: ListFilter): number => {
      if (id === "connected") return providers.length;
      if (id === "all") return providers.length + totalAvailable.length;
      const catFilter = (cat: ProviderCategory) => (id === "cloud" ? cat === "recommended" || cat === "cloud" : cat === "local" || cat === "demo");
      const connectedCount = providers.filter((item) => {
        const info = connectedInfo(item);
        return catFilter(info ? presetCategory(info) : "cloud");
      }).length;
      return connectedCount + totalAvailable.filter((item) => catFilter(presetCategory(item))).length;
    };
    return {
      connected,
      recommended,
      cloud,
      local,
      counts: {
        all: countFor("all"),
        cloud: countFor("cloud"),
        local: countFor("local"),
        connected: countFor("connected"),
      },
      empty: connected.length === 0 && recommended.length === 0 && cloud.length === 0 && local.length === 0,
    };
  }, [connectedByPreset, filter, presetList, providers, query]);

  if (!open) return null;

  const toggleModel = (id: string) => {
    const has = models.includes(id);
    const next = has ? models.filter((item) => item !== id) : [...models, id];
    setModels(next);
    if (!has && !defaultModel) setDefaultModel(id);
    if (has && defaultModel === id) setDefaultModel(next[0] ?? "");
  };

  const addCustomModel = () => {
    const id = customModel.trim();
    if (!id) return;
    if (!models.includes(id)) setModels([...models, id]);
    if (!defaultModel) setDefaultModel(id);
    if (!discovered.some((model) => model.id === id)) {
      setDiscovered((prev) => [
        ...prev,
        minimalModel(
          {
            id: editingId ?? "custom",
            name: name.trim() || "Custom",
            kind,
            preset: presetId,
            baseUrl,
            hasApiKey: hasSavedKey,
            models,
            defaultModel: defaultModel || undefined,
            createdAt: "",
            updatedAt: "",
          },
          id,
        ),
      ]);
    }
    setCustomModel("");
  };

  const defaultOptions = Array.from(new Set([defaultModel, ...models].filter(Boolean)));
  const filterDefs: Array<{ key: keyof CatalogFilters; label: string; icon: ReactNode; count: number; tone: string }> = [
    { key: "tee", label: "TEE", icon: <ShieldCheck size={12} aria-hidden="true" />, count: counts.tee, tone: "tee" },
    { key: "zdr", label: "ZDR", icon: <ShieldCheck size={12} aria-hidden="true" />, count: counts.zdr, tone: "zdr" },
    { key: "tools", label: "Tools", icon: <Wrench size={12} aria-hidden="true" />, count: counts.tools, tone: "tools" },
    { key: "reasoning", label: "Reasoning", icon: <Brain size={12} aria-hidden="true" />, count: counts.reasoning, tone: "reasoning" },
    { key: "search", label: "Search", icon: <Globe size={12} aria-hidden="true" />, count: counts.search, tone: "search" },
  ];

  const keyBadge =
    isEditing && hasSavedKey ? (
      <Badge tone="green" icon={<ShieldCheck size={11} />}>
        Key saved
      </Badge>
    ) : preset.allowBlankKey ? (
      <Badge tone="neutral">Optional</Badge>
    ) : (
      <Badge tone="amber">Required</Badge>
    );

  const keyPanel =
    kind === "mock" ? null : (
      <section className="provider-section provider-key-section">
        <div className="provider-section-head">
          <div>
            <div className="provider-section-title">
              {requiresKey ? "API key" : preset.category === "local" ? "API key — not needed" : "API key"}
            </div>
            <div className="provider-section-desc">
              {requiresKey
                ? `Paste your ${preset.label} key. It is stored locally by the UncensoredCode daemon and sent only to ${hostOf(baseUrl) || "this provider"}.`
                : `${preset.label} does not need an API key. Leave this empty unless your server asks for one.`}
            </div>
          </div>
          {keyBadge}
        </div>
        <div className="key-input">
          <KeyRound size={15} className="key-input-icon" aria-hidden="true" />
          <input
            ref={keyRef}
            className="input key-field"
            type={showKey ? "text" : "password"}
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value);
              setKeySuggestion(null);
              if (event.target.value) setRemoveKey(false);
            }}
            onPaste={(event) => {
              const pasted = clipboardKey(event.clipboardData.getData("text"));
              if (!pasted) return;
              event.preventDefault();
              applyDetectedKey(pasted, detectProviderPresetForKey(pasted, presetList));
            }}
            placeholder={
              isEditing && hasSavedKey && !removeKey
                ? "•••••••••••• saved — leave blank to keep"
                : preset.keyHint
                  ? `Paste ${preset.keyHint}`
                  : requiresKey
                    ? "Paste your API key"
                    : "Optional — leave blank if open"
            }
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            disabled={busy !== null}
            aria-label="API key"
          />
          <button
            type="button"
            className="key-tool"
            onClick={() => void pasteIntoKey()}
            disabled={busy !== null}
            title="Paste from clipboard"
            aria-label="Paste API key from clipboard"
          >
            <ClipboardPaste size={15} />
          </button>
          <button
            type="button"
            className="key-tool"
            onClick={() => setShowKey((value) => !value)}
            aria-label={showKey ? "Hide API key" : "Show API key"}
            disabled={busy !== null}
          >
            {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        <div className="provider-key-foot">
          {preset.keyUrl ? (
            <a className="provider-key-link" href={preset.keyUrl} target="_blank" rel="noreferrer">
              Get an API key from {preset.label}
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : (
            <span />
          )}
          {isEditing && hasSavedKey && !apiKey.trim() && !removeKey && (
            <span className="field-hint">Saved key is never shown again. Paste a new key to replace it.</span>
          )}
        </div>
        {keySuggestion && (
          <div className="provider-suggestion" role="status">
            <KeyRound size={14} aria-hidden="true" />
            <span>This looks like an {keySuggestion.label} key.</span>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => {
                const key = apiKey;
                startPreset(keySuggestion, key);
              }}
            >
              Switch to {keySuggestion.label}
            </button>
          </div>
        )}
        {preset.allowBlankKey && isEditing && hasSavedKey && !apiKey.trim() && (
          <label className="key-remove">
            <input type="checkbox" checked={removeKey} onChange={(event) => setRemoveKey(event.target.checked)} disabled={busy !== null} />
            <span>Remove the saved API key when saving</span>
          </label>
        )}
      </section>
    );

  const chatGptPanel = (
    <section className="provider-section provider-chatgpt-section">
      <div className="provider-section-head">
        <div>
          <div className="provider-section-title">Sign in with ChatGPT</div>
          <div className="provider-section-desc">
            Use an eligible ChatGPT Plus or Pro plan instead of an API key. Eligible requests count against your ChatGPT plan usage.
          </div>
        </div>
        <Badge tone="blue" icon={<ShieldCheck size={11} />}>
          Plan
        </Badge>
      </div>
      {isEditing && hasPlanAccount && (
        <div className="chatgpt-account-row">
          <div>
            <div className="mini-label">Connected account</div>
            <strong>{planProvider?.accountLabel ?? name}</strong>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void startChatGptSignIn(editingId ?? undefined)}
            disabled={authStarting || authWaiting}
          >
            <RefreshCw size={13} aria-hidden="true" />
            Reconnect
          </button>
        </div>
      )}
      {authWaiting && authFlow && (
        <div className="chatgpt-auth-status" role="status">
          <Spinner size={15} />
          <div>
            <strong>Waiting for browser sign-in</strong>
            <span>Finish signing in to ChatGPT in your browser. UncensoredCode will connect automatically.</span>
          </div>
        </div>
      )}
      {authFlow && (
        <div className="chatgpt-auth-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openExternal(authFlow.url)}>
            <ExternalLink size={13} aria-hidden="true" />
            Open sign-in page
          </button>
          <input
            className="input mono-input chatgpt-auth-url"
            readOnly
            value={authFlow.url}
            onFocus={(event) => event.currentTarget.select()}
            aria-label="ChatGPT sign-in URL"
          />
          <details className="chatgpt-auth-manual">
            <summary>Paste the final redirect URL instead</summary>
            <div className="chatgpt-auth-manual-row">
              <input
                className="input mono-input"
                value={authInput}
                onChange={(event) => setAuthInput(event.target.value)}
                placeholder="http://127.0.0.1:.../auth/callback?code=..."
                aria-label="Final ChatGPT redirect URL"
                spellCheck={false}
                disabled={authSubmitting}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void completeChatGptManually()}
                disabled={authSubmitting || !authInput.trim()}
              >
                {authSubmitting ? <Spinner size={13} /> : <Check size={13} aria-hidden="true" />}
                Complete sign-in
              </button>
            </div>
          </details>
          <button type="button" className="link-btn chatgpt-auth-cancel" onClick={() => void cancelChatGptSignIn()}>
            Cancel sign-in
          </button>
        </div>
      )}
      {(authError || error) && (
        <div className="form-error" role="alert">
          <CircleAlert size={16} aria-hidden="true" />
          <span>{authError ?? error}</span>
        </div>
      )}
      {!isEditing && !authFlow && (
        <div className="provider-key-foot">
          <a className="provider-key-link" href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">
            Manage ChatGPT usage
            <ExternalLink size={12} aria-hidden="true" />
          </a>
          <span className="field-hint">No API key needed. Sign-in opens in your system browser.</span>
        </div>
      )}
    </section>
  );

  const connectionFields = (
    <div className="form-grid">
      <Field label="Display name" required>
        <input
          ref={nameRef}
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. UncensoredTokens"
          maxLength={80}
          spellCheck={false}
          disabled={busy !== null}
        />
      </Field>
      <Field
        label="Base URL"
        required
        hint={
          kind === "mock"
            ? "The built-in demo runs offline inside the daemon."
            : kind === "uncensoredtokens"
              ? "UncensoredTokens API root. Keep the default unless you use a proxy."
              : kind === "anthropic"
                ? "Anthropic API root. Keep the default unless you use a proxy."
                : "OpenAI-compatible root including /v1."
        }
      >
        <input
          className="input mono-input"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://host/v1"
          spellCheck={false}
          disabled={busy !== null || kind === "mock"}
        />
      </Field>
    </div>
  );

  const collapseConnectionForNew = !isEditing && category !== "local" && kind !== "mock";
  const connectionFirst = !isEditing && category === "local" && kind !== "mock";

  const setupConnection = (
    <section className="provider-section">
      <div className="provider-section-head">
        <div>
          <div className="provider-section-title">{isEditing ? "Connection" : collapseConnectionForNew ? "Advanced connection" : "Server connection"}</div>
          {isEditing && <div className="provider-section-desc">{preset.description}</div>}
        </div>
      </div>
      {collapseConnectionForNew ? (
        <details className="provider-advanced">
          <summary>Edit display name or base URL</summary>
          {connectionFields}
        </details>
      ) : (
        connectionFields
      )}
    </section>
  );

  const listRow = (item: ProviderSummary) => {
    const mock = isMockProvider(item);
    return (
      <li key={item.id}>
        <button
          type="button"
          className={cx("provider-row", "is-connected", mock && "is-demo")}
          onClick={() => openExisting(item)}
          aria-label={`Manage ${item.name}`}
        >
          <ProviderMonogram preset={item.preset} name={item.name} size="md" />
          <span className="provider-row-main">
            <span className="provider-row-title">
              <span className="provider-row-name">{item.name}</span>
              {item.kind === "uncensoredtokens" && <span className="provider-row-tag">Recommended</span>}
            </span>
            <span className="provider-row-desc">{providerDescription(item)}</span>
          </span>
          <span className="provider-row-status">
            <span className="provider-row-dot" aria-hidden="true" />
            Connected
          </span>
          <span className="provider-row-action">
            Manage
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        </button>
      </li>
    );
  };

  const availableRow = (item: ProviderPresetInfo, featured = false) => {
    const demo = item.id === "mock";
    const keyed = item.requiresApiKey && !item.allowBlankKey;
    const chatgpt = item.id === "chatgpt";
    const label = chatgpt ? "Sign in" : keyed ? "Add API key" : demo ? "Try demo" : "Connect";
    const actionAria = chatgpt
      ? `Sign in with ${item.label}`
      : keyed
        ? `Connect ${item.label} — add API key`
        : `Connect ${item.label} — no API key needed`;
    return (
      <li key={item.id}>
        <button
          type="button"
          className={cx("provider-row", featured && "is-featured", demo && "is-demo", item.id === "custom" && connectedByPreset.has("custom") && "is-subtle")}
          onClick={() => startPreset(item, stagedKey)}
          aria-label={actionAria}
        >
          <ProviderMonogram preset={item.id} name={item.label} size="md" />
          <span className="provider-row-main">
            <span className="provider-row-title">
              <span className="provider-row-name">{item.label}</span>
              {featured && <span className="provider-row-tag">Recommended</span>}
            </span>
            <span className="provider-row-desc">{item.description}</span>
          </span>
          <span className="provider-row-action">
            {label}
            {keyed ? <KeyRound size={13} aria-hidden="true" /> : <Plug size={13} aria-hidden="true" />}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div
      className="provider-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        className={cx("provider-dialog", view === "list" ? "is-list" : "is-setup", isEditing && "is-editing")}
        role="dialog"
        aria-modal="true"
        aria-label={view === "list" ? "Choose a provider" : isEditing ? `Edit ${name || preset.label}` : `Connect ${preset.label}`}
      >
        {view === "list" ? (
          <>
            <header className="provider-head provider-list-head">
              <div className="provider-head-main">
                <span className="provider-head-icon" aria-hidden="true">
                  <Plug size={18} />
                </span>
                <div className="provider-head-text">
                  <div className="dialog-kicker">MODEL PROVIDERS</div>
                  <h2 className="provider-title">Choose a provider</h2>
                  <div className="provider-sub">Paste an API key for cloud models, or connect a local server — local models need no key.</div>
                </div>
              </div>
              <IconButton label="Close provider picker" onClick={onClose}>
                <X size={18} />
              </IconButton>
            </header>

            <div className="provider-body provider-list-body">
              {utFreeConnectError && (
                <div className="provider-notice" role="alert">
                  <CircleAlert size={14} aria-hidden="true" />
                  <span>{utFreeConnectError}</span>
                </div>
              )}

              <div className="ut-free-connect-banner">
                <div className="ut-free-connect-banner__copy">
                  <strong>Start Free with UncensoredTokens</strong>
                  <span>No API key or email needed. Includes free daily OpenRouter models + your own upgradeable Account ID.</span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={utFreeBusy}
                  onClick={() => void handleUtFreeConnect()}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  {utFreeBusy ? "Waiting for browser…" : "Start Free"}
                </button>
              </div>

              <div className="provider-search-row">
                <div className="provider-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search providers"
                    aria-label="Search providers"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {query && (
                    <button type="button" className="provider-search-clear" onClick={() => setQuery("")} aria-label="Clear provider search">
                      <X size={13} />
                    </button>
                  )}
                </div>
                <button type="button" className="btn btn-secondary btn-sm provider-paste-btn" onClick={() => void pasteFromClipboard()}>
                  <ClipboardPaste size={14} aria-hidden="true" />
                  Paste API key
                </button>
              </div>

              {listNotice && (
                <div className="provider-notice" role="status">
                  <KeyRound size={14} aria-hidden="true" />
                  <span>{listNotice}</span>
                  {stagedKey && (
                    <button
                      type="button"
                      className="provider-notice-clear"
                      onClick={() => {
                        setStagedKey("");
                        setListNotice(null);
                      }}
                    >
                      Clear key
                    </button>
                  )}
                </div>
              )}

              <div className="provider-filters" role="group" aria-label="Filter providers">
                {FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={cx("provider-filter", filter === item.id && "is-active")}
                    aria-pressed={filter === item.id}
                    onClick={() => setFilter(item.id)}
                  >
                    {item.label}
                    <span className="provider-filter-count">{listData.counts[item.id]}</span>
                  </button>
                ))}
              </div>

              <div className="provider-groups">
                {listData.connected.length > 0 && (
                  <section className="provider-group" aria-label="Connected providers">
                    <div className="provider-group-head">
                      <ShieldCheck size={12} aria-hidden="true" />
                      <span>Connected</span>
                    </div>
                    <ul className="provider-options">{listData.connected.map(listRow)}</ul>
                  </section>
                )}

                {listData.recommended.length > 0 && (
                  <section className="provider-group" aria-label="Recommended provider">
                    <div className="provider-group-head">
                      <Sparkles size={12} aria-hidden="true" />
                      <span>Recommended</span>
                    </div>
                    <ul className="provider-options">{listData.recommended.map((item) => availableRow(item, true))}</ul>
                  </section>
                )}

                {listData.cloud.length > 0 && (
                  <section className="provider-group" aria-label="Cloud and gateway providers">
                    <div className="provider-group-head">
                      <Cloud size={12} aria-hidden="true" />
                      <span>Cloud &amp; gateways</span>
                    </div>
                    <ul className="provider-options">{listData.cloud.map((item) => availableRow(item))}</ul>
                  </section>
                )}

                {listData.local.length > 0 && (
                  <section className="provider-group" aria-label="Local servers and custom endpoints">
                    <div className="provider-group-head">
                      <HardDrive size={12} aria-hidden="true" />
                      <span>Local servers &amp; custom</span>
                    </div>
                    <ul className="provider-options">{listData.local.map((item) => availableRow(item))}</ul>
                  </section>
                )}

                {listData.empty && (
                  <div className="provider-list-empty">
                    <Search size={18} aria-hidden="true" />
                    <strong>{filter === "connected" && providers.length === 0 ? "No providers connected yet" : "No providers match"}</strong>
                    <span>
                      {filter === "connected" && providers.length === 0
                        ? "Pick a cloud provider to paste a key or connect a local server."
                        : "Try a different search or filter."}
                    </span>
                    {(query || filter !== "all") && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setQuery("");
                          setFilter("all");
                        }}
                      >
                        Show all providers
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <footer className="provider-foot provider-list-foot">
              <ShieldCheck size={14} aria-hidden="true" />
              <span>Keys stay in the local daemon and are only sent to the provider you choose.</span>
              <span className="provider-foot-spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                Close
              </button>
            </footer>
          </>
        ) : (
          <>
            <header className="provider-head">
              <button type="button" className="btn btn-ghost btn-icon provider-back" onClick={backToList} disabled={busy !== null} aria-label="Back to providers" title="Back to providers">
                <ArrowLeft size={18} />
              </button>
              <div className="provider-head-main">
                <ProviderMonogram preset={presetId} name={isEditing ? name : preset.label} size="md" />
                <div className="provider-head-text">
                  <div className="dialog-kicker">{isEditing ? "EDIT PROVIDER" : "CONNECT PROVIDER"}</div>
                  <h2 className="provider-title">{isEditing ? name || preset.label : preset.label}</h2>
                  <div className="provider-sub">{isEditing ? `${preset.label} · ${kindLabel(kind)}` : preset.description}</div>
                </div>
              </div>
              <IconButton label="Close provider setup" onClick={onClose} disabled={busy !== null}>
                <X size={18} />
              </IconButton>
            </header>

            <div className="provider-body">
              {isChatGpt ? (
                chatGptPanel
              ) : connectionFirst ? (
                <>
                  {setupConnection}
                  {keyPanel}
                </>
              ) : (
                <>
                  {keyPanel}
                  {setupConnection}
                </>
              )}

              {testResult && (
                <div className={cx("test-result", testResult.ok ? "is-ok" : "is-fail")}>
                  {testResult.ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />}
                  <div>
                    <div className="test-result-title">{testResult.ok ? "Connection successful" : "Connection failed"}</div>
                    <div className="test-result-text">
                      {testResult.message}
                      {testResult.latencyMs !== undefined ? ` · ${Math.round(testResult.latencyMs)}ms` : ""}
                      {testResult.models && testResult.models.length > 0 ? ` · ${testResult.models.length} models` : ""}
                    </div>
                  </div>
                </div>
              )}

              {error && !isChatGpt && (
                <div className="form-error" role="alert">
                  <CircleAlert size={16} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {isEditing && (
                <section className="provider-section catalog-section">
                  <div className="catalog-head">
                    <div>
                      <div className="provider-section-title">{isCatalogPreset ? "UncensoredTokens catalog" : "Models"}</div>
                      <div className="catalog-sub">
                        <Badge tone={source === "catalog" ? "blue" : "neutral"}>
                          {source === "catalog" ? "Live catalog" : source === "api" ? "From provider API" : source === "mock" ? "Built-in" : "Preset"}
                        </Badge>
                        <span>
                          {catalog.length} model{catalog.length === 1 ? "" : "s"} · {models.length} selected
                        </span>
                      </div>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void discoverForEdit()} disabled={busy !== null}>
                      {busy === "discover" ? <Spinner size={13} /> : <RefreshCw size={13} />}
                      Refresh models
                    </button>
                  </div>

                  {warning && (
                    <div className="catalog-warning">
                      <CircleAlert size={14} aria-hidden="true" /> {warning}
                    </div>
                  )}

                  {catalog.length > 0 && (
                    <div className="catalog-tools">
                      <div className="catalog-search">
                        <Search size={14} aria-hidden="true" />
                        <input
                          value={catalogQuery}
                          onChange={(event) => setCatalogQuery(event.target.value)}
                          placeholder={isCatalogPreset ? "Search the catalog by name or description" : "Search models"}
                          aria-label="Search models"
                          spellCheck={false}
                        />
                        {catalogQuery && (
                          <button type="button" className="catalog-search-clear" onClick={() => setCatalogQuery("")} aria-label="Clear model search">
                            <X size={13} />
                          </button>
                        )}
                      </div>
                      <div className="catalog-filters">
                        {filterDefs.map((def) => (
                          <button
                            key={def.key}
                            type="button"
                            className={cx("filter-chip", `filter-${def.tone}`, filters[def.key] && "is-active")}
                            aria-pressed={filters[def.key]}
                            disabled={def.count === 0 && !filters[def.key]}
                            onClick={() => setFilters((prev) => ({ ...prev, [def.key]: !prev[def.key] }))}
                          >
                            {def.icon}
                            <span>{def.label}</span>
                            <span className="filter-count">{def.count}</span>
                          </button>
                        ))}
                        {activeFilterCount > 0 && (
                          <button type="button" className="link-btn" onClick={() => setFilters(EMPTY_FILTERS)}>
                            Clear filters
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {catalog.length > 0 ? (
                    <div className="catalog-list">
                      {filteredCatalog.map((model) => {
                        const enabled = models.includes(model.id);
                        const isDefault = defaultModel === model.id;
                        return (
                          <div key={model.id} className={cx("catalog-row", enabled && "is-enabled")}>
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={enabled}
                              aria-label={`Enable ${model.id}`}
                              className={cx("catalog-check-btn", enabled && "is-checked")}
                              onClick={() => toggleModel(model.id)}
                            >
                              {enabled && <Check size={13} aria-hidden="true" />}
                            </button>
                            <ProviderMonogram preset={presetId} name={name} size="sm" />
                            <button type="button" className="catalog-row-main" onClick={() => toggleModel(model.id)}>
                              <span className="catalog-title-row">
                                <span className="catalog-name">{model.name || model.id}</span>
                                {model.name && model.name !== model.id && <code className="catalog-id">{model.id}</code>}
                                {isDefault && <Badge tone="blue">Default</Badge>}
                                {enabled && !isDefault && <span className="catalog-selected-tag">Selected</span>}
                              </span>
                              {model.description && <span className="catalog-desc">{model.description}</span>}
                              <span className="catalog-badges">
                                {model.privacy?.tee && (
                                  <Badge tone="blue" icon={<ShieldCheck size={10} />}>
                                    TEE
                                  </Badge>
                                )}
                                {model.privacy?.zdr && <Badge tone="green">ZDR</Badge>}
                                {model.privacy?.moderated && <Badge tone="amber">Moderated</Badge>}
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
                                {model.capabilities.vision && (
                                  <Badge tone="neutral" icon={<Eye size={10} />}>
                                    Vision
                                  </Badge>
                                )}
                                {supportsSearch(model) && (
                                  <Badge tone="blue" icon={<Globe size={10} />}>
                                    Search
                                  </Badge>
                                )}
                                {model.contextWindow > 0 && <span className="catalog-ctx">{formatTokens(model.contextWindow)} ctx</span>}
                                {model.inputPrice !== undefined && (
                                  <span className="catalog-price">
                                    {formatPrice(model.inputPrice)}
                                    {model.outputPrice !== undefined ? ` / ${formatPrice(model.outputPrice)}` : ""} per 1M
                                  </span>
                                )}
                              </span>
                            </button>
                            {enabled && !isDefault && (
                              <button
                                type="button"
                                className="catalog-default-btn"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDefaultModel(model.id);
                                }}
                              >
                                Make default
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {filteredCatalog.length === 0 && (
                        <div className="catalog-empty">
                          <Search size={18} aria-hidden="true" />
                          <div>
                            <strong>No models match those filters.</strong>
                            <span>Try clearing a filter or the search query.</span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setFilters(EMPTY_FILTERS);
                              setCatalogQuery("");
                            }}
                          >
                            Reset filters
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="catalog-empty">
                      <Search size={18} aria-hidden="true" />
                      <div>
                        <strong>No models discovered yet.</strong>
                        <span>Check the base URL and key, then refresh models — or add a model ID manually below.</span>
                      </div>
                    </div>
                  )}

                  <div className="catalog-manual">
                    <div className="catalog-manual-col">
                      <div className="mini-label">Add a model ID manually</div>
                      <div className="catalog-manual-row">
                        <input
                          className="input mono-input"
                          value={customModel}
                          onChange={(event) => setCustomModel(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              addCustomModel();
                            }
                          }}
                          placeholder="e.g. my-model-v1"
                          spellCheck={false}
                          aria-label="Custom model ID"
                          disabled={busy !== null}
                        />
                        <button type="button" className="btn btn-secondary btn-sm" onClick={addCustomModel} disabled={!customModel.trim()}>
                          Add model
                        </button>
                      </div>
                    </div>
                    <div className="catalog-manual-col">
                      <div className="mini-label">Default model</div>
                      {defaultOptions.length > 0 ? (
                        <select className="select" value={defaultModel} onChange={(event) => setDefaultModel(event.target.value)} aria-label="Default model">
                          {defaultOptions.map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="catalog-manual-empty">Select at least one model</div>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </div>

            <footer className="provider-foot">
              {isEditing ? (
                <>
                  <button type="button" className="btn btn-secondary" onClick={() => void testConnection()} disabled={busy !== null}>
                    {busy === "test" ? <Spinner size={14} /> : <PlugZap size={15} />}
                    Test connection
                  </button>
                  <span className="provider-foot-spacer" />
                  <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy !== null}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => void saveEdit()} disabled={busy !== null}>
                    {busy === "save" ? <Spinner size={14} /> : <Check size={15} />}
                    Save changes
                  </button>
                </>
              ) : isChatGpt ? (
                <>
                  <span className="provider-foot-note">Nothing is saved until you finish signing in.</span>
                  <span className="provider-foot-spacer" />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => (authWaiting ? void cancelChatGptSignIn() : onClose())}
                    disabled={authStarting}
                  >
                    {authWaiting ? "Cancel sign-in" : "Cancel"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void startChatGptSignIn()}
                    disabled={authStarting || authWaiting || busy !== null}
                  >
                    {authStarting || authWaiting ? <Spinner size={14} /> : <PlugZap size={15} />}
                    {authWaiting ? "Waiting for browser…" : authStarting ? "Opening sign-in…" : "Continue with ChatGPT"}
                  </button>
                </>
              ) : (
                <>
                  <span className="provider-foot-note">Nothing is saved until you connect.</span>
                  <span className="provider-foot-spacer" />
                  <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy !== null}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => void createAndConnect()} disabled={busy !== null}>
                    {busy === "discover" ? <Spinner size={14} /> : <PlugZap size={15} />}
                    {busy === "discover" ? "Connecting…" : presetId === "mock" ? "Start offline demo" : "Connect & load models"}
                  </button>
                </>
              )}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

export default ProviderDialog;
