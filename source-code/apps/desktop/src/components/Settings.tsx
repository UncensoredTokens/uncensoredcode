import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Boxes,
  Brain,
  Check,
  CircleAlert,
  CircleCheck,
  Coins,
  KeyRound,
  Palette,
  Pencil,
  Plug,
  PlugZap,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wrench,
} from "lucide-react";
import type {
  HealthResponse,
  ModelInfo,
  ModelListResult,
  PermissionLevel,
  ProviderPermissions,
  ProviderPreset,
  ProviderPresetInfo,
  ProviderSummary,
  ProviderTestResult,
  ThemeMode,
  UncensoredCodeConfig,
} from "@uncensoredcode/protocol";
import { PRESET_DISPLAY, errorMessage, presetInfo } from "../api";
import type { ConfigPatch, UncensoredCodeClient } from "../api";
import type { MotionSetting } from "../hooks/useMotion";
import type { ToastKind } from "../hooks/useUncensoredCode";
import { formatPrice, formatTokens } from "../lib/format";
import { modelsForProvider, supportsSearch } from "../lib/models";
import { Mascot } from "./Mascot";
import { ProviderMonogram } from "./ProviderIcon";
import { Badge, ConfirmDialog, IconButton, Modal, Segmented, Spinner, Toggle, cx } from "./ui";
import type { SegmentedOption } from "./ui";

export type SettingsTab = "providers" | "models" | "general" | "permissions" | "appearance";

export interface SettingsProps {
  open: boolean;
  initialTab: SettingsTab;
  onClose: () => void;
  providers: ProviderSummary[];
  presets: ProviderPresetInfo[];
  modelInfo: Record<string, ModelListResult>;
  config: UncensoredCodeConfig;
  configHome?: string;
  health?: HealthResponse;
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  motionPref: MotionSetting;
  onMotionPrefChange: (pref: MotionSetting) => void;
  onUpdateConfig: (patch: ConfigPatch) => Promise<UncensoredCodeConfig | null>;
  onCheckUpdate?: () => void;
  client: UncensoredCodeClient | null;
  onRefreshProviders: () => Promise<void> | void;
  onEditProvider: (provider: ProviderSummary) => void;
  onAddProvider: (preset?: ProviderPreset) => void;
  onToast: (kind: ToastKind, title: string, message?: string) => void;
}

const PERMISSION_ROWS: Array<{ key: keyof ProviderPermissions; label: string; description: string }> = [
  { key: "read", label: "Read files", description: "Inspect file contents inside the workspace" },
  { key: "glob", label: "Find files", description: "List files by name pattern" },
  { key: "grep", label: "Search content", description: "Search file contents with patterns" },
  { key: "web_search", label: "Search the web", description: "Search the public internet (queries go to DuckDuckGo, with Bing fallback)" },
  { key: "web_fetch", label: "Read web pages", description: "Open public http(s) pages and read their text" },
  { key: "write", label: "Write files", description: "Create new files" },
  { key: "edit", label: "Edit files", description: "Modify existing files" },
  { key: "bash", label: "Run commands", description: "Execute shell commands in the workspace" },
];

const PERMISSION_OPTIONS: SegmentedOption<PermissionLevel>[] = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny" },
];

const THEME_OPTIONS: SegmentedOption<ThemeMode>[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const MOTION_OPTIONS: SegmentedOption<MotionSetting>[] = [
  { value: "full", label: "Full" },
  { value: "reduced", label: "Reduced" },
  { value: "off", label: "Off" },
];

function draftFromConfig(config: UncensoredCodeConfig, providers: ProviderSummary[]): UncensoredCodeConfig {
  const provider = providers.find((item) => item.id === config.defaultProviderId) ?? providers[0];
  const modelId = config.defaultProviderId && config.defaultModelId ? config.defaultModelId : (provider?.defaultModel ?? provider?.models[0] ?? "");
  return {
    ...config,
    permissions: { ...config.permissions },
    compaction: { ...config.compaction },
    defaultProviderId: provider?.id ?? config.defaultProviderId,
    defaultModelId: modelId,
  };
}

function clampInt(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function modelBadges(model: ModelInfo) {
  return (
    <>
      {model.privacy?.tee && (
        <Badge tone="blue" icon={<ShieldCheck size={10} />}>
          TEE
        </Badge>
      )}
      {model.privacy?.zdr && <Badge tone="green">ZDR</Badge>}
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

export function Settings({
  open,
  initialTab,
  onClose,
  providers,
  presets,
  modelInfo,
  config,
  configHome,
  health,
  themeMode,
  onThemeModeChange,
  motionPref,
  onMotionPrefChange,
  onUpdateConfig,
  onCheckUpdate,
  client,
  onRefreshProviders,
  onEditProvider,
  onAddProvider,
  onToast,
}: SettingsProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<UncensoredCodeConfig>(() => draftFromConfig(config, providers));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [deleteTarget, setDeleteTarget] = useState<ProviderSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [settingDefault, setSettingDefault] = useState<string | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (open) setDraft(draftFromConfig(config, providers));
  }, [open, config]);

  useEffect(() => {
    if (!open) setModelQuery("");
  }, [open]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(config), [draft, config]);

  const defaultProvider = providers.find((item) => item.id === draft.defaultProviderId) ?? null;
  const defaultModels = defaultProvider ? modelsForProvider(defaultProvider, modelInfo[defaultProvider.id]) : [];
  const availableModels = defaultProvider
    ? defaultModels.length > 0
      ? defaultModels
      : draft.defaultModelId
        ? [{ id: draft.defaultModelId, name: draft.defaultModelId, contextWindow: 0, capabilities: { tools: true, reasoning: false, vision: false, streaming: true } }]
        : []
    : [];

  const totalModels = providers.reduce((sum, provider) => sum + modelsForProvider(provider, modelInfo[provider.id]).length, 0);

  const modelGroups = useMemo(() => {
    const needle = modelQuery.trim().toLowerCase();
    return providers
      .map((provider) => {
        const models = modelsForProvider(provider, modelInfo[provider.id]).filter((model) => {
          if (!needle) return true;
          return (
            model.id.toLowerCase().includes(needle) ||
            model.name.toLowerCase().includes(needle) ||
            provider.name.toLowerCase().includes(needle)
          );
        });
        return { provider, models };
      })
      .filter((group) => group.models.length > 0);
  }, [providers, modelInfo, modelQuery]);

  const patchPermission = (key: keyof ProviderPermissions, level: PermissionLevel) => {
    setDraft((prev) => ({ ...prev, permissions: { ...prev.permissions, [key]: level } }));
  };

  const saveGeneral = async () => {
    setSaving(true);
    const patch: ConfigPatch = {
      permissions: draft.permissions,
      compaction: draft.compaction,
      swarmConcurrency: draft.swarmConcurrency,
    };
    const providerStillExists = providers.some((item) => item.id === draft.defaultProviderId);
    if (providerStillExists && draft.defaultProviderId) patch.defaultProviderId = draft.defaultProviderId;
    if (providerStillExists && draft.defaultModelId) patch.defaultModelId = draft.defaultModelId;
    const saved = await onUpdateConfig(patch);
    setSaving(false);
    if (saved) {
      setDraft(draftFromConfig(saved, providers));
      onToast("success", "Settings saved", "Your changes apply to new runs right away.");
    }
  };

  const setDefaultModel = async (provider: ProviderSummary, modelId: string) => {
    if (!client) return;
    setSettingDefault(`${provider.id}:${modelId}`);
    const saved = await onUpdateConfig({ defaultProviderId: provider.id, defaultModelId: modelId });
    setSettingDefault(null);
    if (saved) onToast("success", "Default model updated", `New sessions will start with ${modelId}.`);
  };

  const runTest = async (provider: ProviderSummary) => {
    if (!client) return;
    setTesting((prev) => ({ ...prev, [provider.id]: true }));
    try {
      const result = await client.testProvider(provider.id);
      setTestResults((prev) => ({ ...prev, [provider.id]: result }));
      if (result.ok) onToast("success", `${provider.name} is reachable`, `${result.message}${result.latencyMs !== undefined ? ` · ${Math.round(result.latencyMs)}ms` : ""}`);
      else onToast("warning", `${provider.name} test failed`, result.message);
    } catch (error) {
      const message = errorMessage(error);
      setTestResults((prev) => ({ ...prev, [provider.id]: { ok: false, message } }));
      onToast("error", `${provider.name} test failed`, message);
    } finally {
      setTesting((prev) => ({ ...prev, [provider.id]: false }));
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || !client) return;
    setDeleting(true);
    try {
      await client.deleteProvider(deleteTarget.id);
      const name = deleteTarget.name;
      setDeleteTarget(null);
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[deleteTarget.id];
        return next;
      });
      await onRefreshProviders();
      onToast("info", "Provider removed", `${name} was disconnected.`);
    } catch (error) {
      onToast("error", "Couldn't remove provider", errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const closeAll = () => {
    if (saving) return;
    onClose();
  };

  const savebar = (
    <div className={cx("settings-savebar", dirty && "is-dirty")}>
      <div className="settings-savebar-text">
        {dirty ? (
          <>
            <span className="settings-savebar-dot" aria-hidden="true" /> You have unsaved changes
          </>
        ) : (
          <>
            <Check size={14} aria-hidden="true" /> Everything is saved
          </>
        )}
      </div>
      <div className="settings-savebar-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(draftFromConfig(config, providers))} disabled={!dirty || saving}>
          <RotateCcw size={14} /> Reset
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveGeneral()} disabled={!dirty || saving}>
          {saving ? <Spinner size={14} /> : <Check size={15} />}
          Save changes
        </button>
      </div>
    </div>
  );

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof Plug; count?: number; dot?: boolean }> = [
    { id: "providers", label: "Providers", icon: Plug, count: providers.length },
    { id: "models", label: "Models", icon: Boxes, count: totalModels },
    { id: "general", label: "General", icon: SlidersHorizontal, dot: dirty },
    { id: "permissions", label: "Permissions", icon: ShieldCheck },
    { id: "appearance", label: "Appearance", icon: Palette },
  ];

  return (
    <>
      <Modal open={open} onClose={closeAll} title="Settings" subtitle="Providers, models, defaults, permissions and appearance." size="xl" className="settings-modal">
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Settings sections">
            <div className="settings-nav-group">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.id} type="button" className={cx("settings-nav-item", tab === item.id && "is-active")} onClick={() => setTab(item.id)}>
                    <Icon size={16} aria-hidden="true" />
                    <span className="settings-nav-label">{item.label}</span>
                    {item.count !== undefined && <span className="settings-nav-count">{item.count}</span>}
                    {item.dot && <span className="settings-nav-dot" title="Unsaved changes" aria-label="Unsaved changes" />}
                  </button>
                );
              })}
            </div>
            <div className="settings-about">
              <Mascot state="idle" size={46} grain={0.35} decorative />
              <div className="settings-about-text">
                <div className="settings-about-name">UncensoredCode v{health?.version ?? "1.0.0"} · Stable</div>
                <div className="settings-about-sub">{configHome ? `Home · ${configHome}` : "Open-source coding agent"}</div>
                <a className="settings-about-link" href="https://uncensoredtokens.com" target="_blank" rel="noreferrer noopener">
                  Made by UncensoredTokens
                </a>
                {onCheckUpdate && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    style={{ marginTop: 6, paddingLeft: 0, justifyContent: "flex-start" }}
                    onClick={onCheckUpdate}
                  >
                    Check for updates
                  </button>
                )}
              </div>
            </div>
          </nav>

          <div className="settings-content">
            {tab === "providers" && (
              <div className="settings-pane">
                <div className="settings-section-head">
                  <div>
                    <h3 className="settings-h3">Model providers</h3>
                    <p className="settings-desc">
                      {providers.length > 0
                        ? `${providers.length} connected · ${totalModels} known model${totalModels === 1 ? "" : "s"}. API keys stay on the daemon and are never shown again.`
                        : "Connect a provider to start a session. You can add as many as you like and switch per session."}
                    </p>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onAddProvider()}>
                    <Plus size={15} /> Add provider
                  </button>
                </div>

                {providers.length === 0 ? (
                  <div className="settings-onboarding">
                    <div className="settings-onboarding-mascot">
                      <Mascot state="waiting" size={92} grain={0.15} />
                    </div>
                    <h4>Connect your first model provider</h4>
                    <p>
                      Paste an API key for UncensoredTokens, OpenAI, Anthropic or any cloud gateway, or connect a local server with no key. UncensoredTokens plans start at $12/month.
                    </p>
                    <button type="button" className="btn btn-primary" onClick={() => onAddProvider()}>
                      <Plug size={15} aria-hidden="true" />
                      Choose a provider
                    </button>
                  </div>
                ) : (
                  <div className="provider-list">
                    {providers.map((provider) => {
                      const result = testResults[provider.id];
                      const isTesting = Boolean(testing[provider.id]);
                      const info = presetInfo(presets, provider.preset);
                      const allowBlank = info?.allowBlankKey ?? provider.preset !== "uncensoredtokens";
                      const models = modelsForProvider(provider, modelInfo[provider.id]);
                      const isDefault = config.defaultProviderId === provider.id;
                      return (
                        <article key={provider.id} className="provider-card">
                          <div className="provider-card-head">
                            <ProviderMonogram preset={provider.preset} name={provider.name} size="lg" />
                            <div className="provider-card-title">
                              <div className="provider-name-row">
                                <span className="provider-name">{provider.name}</span>
                                {provider.kind === "mock" && <Badge tone="amber">Demo</Badge>}
                                {provider.kind === "uncensoredtokens" && (
                                  <Badge tone="blue" icon={<ShieldCheck size={11} />}>
                                    TEE · ZDR
                                  </Badge>
                                )}
                                {isDefault && <Badge tone="green">Default</Badge>}
                              </div>
                              <div className="provider-url" title={provider.baseUrl}>
                                {provider.baseUrl}
                              </div>
                              <div className="provider-tags">
                                <Badge tone="neutral">{PRESET_DISPLAY[provider.preset]?.label ?? provider.preset}</Badge>
                                <Badge tone={provider.hasApiKey ? "green" : "neutral"} icon={provider.hasApiKey ? <ShieldCheck size={11} /> : <KeyRound size={11} />}>
                                  {provider.hasApiKey ? "Key saved" : allowBlank ? "No key needed" : "No key set"}
                                </Badge>
                                <span className="provider-model-count">
                                  {models.length} model{models.length === 1 ? "" : "s"}
                                </span>
                                {provider.defaultModel && (
                                  <span className="provider-default">
                                    default <code>{provider.defaultModel}</code>
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="provider-card-actions">
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runTest(provider)} disabled={isTesting}>
                                {isTesting ? <Spinner size={13} /> : <PlugZap size={14} />}
                                Test
                              </button>
                              <IconButton label={`Edit ${provider.name}`} onClick={() => onEditProvider(provider)}>
                                <Pencil size={15} />
                              </IconButton>
                              <IconButton label={`Delete ${provider.name}`} className="danger-hover" onClick={() => setDeleteTarget(provider)}>
                                <Trash2 size={15} />
                              </IconButton>
                            </div>
                          </div>

                          {result && (
                            <div className={cx("provider-test", result.ok ? "is-ok" : "is-fail")} role="status">
                              {result.ok ? <CircleCheck size={15} aria-hidden="true" /> : <CircleAlert size={15} aria-hidden="true" />}
                              <span className="provider-test-text">{result.message}</span>
                              {result.latencyMs !== undefined && <span className="provider-test-meta">{Math.round(result.latencyMs)}ms</span>}
                              {result.models && result.models.length > 0 && <span className="provider-test-meta">{result.models.length} models</span>}
                            </div>
                          )}

                          {provider.models.length > 0 && (
                            <div className="provider-models-preview">
                              {provider.models.slice(0, 5).map((id) => (
                                <code key={id} className="file-chip">
                                  {id}
                                </code>
                              ))}
                              {provider.models.length > 5 && <span className="chip-more">+{provider.models.length - 5} more</span>}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === "models" && (
              <div className="settings-pane">
                <div className="settings-section-head">
                  <div>
                    <h3 className="settings-h3">Model catalog</h3>
                    <p className="settings-desc">
                      Browse every model discovered from your providers. Set the default used for new sessions, or edit a provider to change its enabled models.
                    </p>
                  </div>
                </div>

                {providers.length === 0 ? (
                  <div className="settings-inline-empty">
                    <span>No providers connected yet, so there are no models to browse.</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAddProvider()}>
                      <Plus size={14} /> Add provider
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="model-catalog-search">
                      <Search size={15} aria-hidden="true" />
                      <input
                        value={modelQuery}
                        onChange={(event) => setModelQuery(event.target.value)}
                        placeholder="Search models, providers, or capabilities"
                        aria-label="Search models"
                        spellCheck={false}
                      />
                    </div>
                    {modelGroups.length === 0 && (
                      <div className="settings-inline-empty">
                        <span>No models match “{modelQuery.trim()}”.</span>
                      </div>
                    )}
                    <div className="model-catalog">
                      {modelGroups.map(({ provider, models }) => (
                        <section key={provider.id} className="model-catalog-group">
                          <div className="model-catalog-head">
                            <ProviderMonogram preset={provider.preset} name={provider.name} size="sm" />
                            <span className="model-catalog-provider">{provider.name}</span>
                            <span className="model-catalog-count">
                              {models.length} model{models.length === 1 ? "" : "s"}
                            </span>
                            <span className="model-catalog-spacer" />
                            <button type="button" className="link-btn" onClick={() => onEditProvider(provider)}>
                              <Pencil size={12} /> Edit provider
                            </button>
                          </div>
                          <div className="model-catalog-rows">
                            {models.map((model) => {
                              const isDefault = config.defaultProviderId === provider.id && config.defaultModelId === model.id;
                              const key = `${provider.id}:${model.id}`;
                              return (
                                <div key={model.id} className={cx("model-catalog-row", isDefault && "is-default")}>
                                  <div className="model-catalog-row-main">
                                    <div className="model-catalog-title">
                                      <span className="model-catalog-name">{model.name || model.id}</span>
                                      {model.name && model.name !== model.id && <code className="model-catalog-id">{model.id}</code>}
                                    </div>
                                    <div className="model-catalog-badges">
                                      {modelBadges(model)}
                                      {model.contextWindow > 0 && <span className="model-catalog-meta">{formatTokens(model.contextWindow)} ctx</span>}
                                      {model.inputPrice !== undefined && (
                                        <span className="model-catalog-meta">
                                          {formatPrice(model.inputPrice)} in{model.outputPrice !== undefined ? ` · ${formatPrice(model.outputPrice)} out` : ""}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {isDefault ? (
                                    <Badge tone="green" icon={<Check size={11} />}>
                                      Default
                                    </Badge>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => void setDefaultModel(provider, model.id)}
                                      disabled={settingDefault !== null}
                                    >
                                      {settingDefault === key ? <Spinner size={13} /> : null}
                                      Set default
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === "general" && (
              <div className="settings-pane">
                <section className="settings-section">
                  <h3 className="settings-h3">Default model</h3>
                  <p className="settings-desc">Used for new sessions and pre-selected in the composer. You can still switch models per session from the top bar.</p>
                  {providers.length === 0 ? (
                    <div className="settings-inline-empty">
                      <span>No providers connected yet.</span>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAddProvider()}>
                        <Plus size={14} /> Add provider
                      </button>
                    </div>
                  ) : (
                    <div className="setting-grid-2">
                      <label className="field">
                        <span className="field-label">Provider</span>
                        <select
                          className="select"
                          value={defaultProvider?.id ?? ""}
                          onChange={(event) => {
                            const provider = providers.find((item) => item.id === event.target.value);
                            if (!provider) return;
                            const models = modelsForProvider(provider, modelInfo[provider.id]);
                            setDraft((prev) => ({
                              ...prev,
                              defaultProviderId: provider.id,
                              defaultModelId: provider.defaultModel ?? provider.models[0] ?? models[0]?.id ?? "",
                            }));
                          }}
                        >
                          {providers.map((provider) => (
                            <option key={provider.id} value={provider.id}>
                              {provider.name}
                              {provider.kind === "mock" ? " (Demo)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span className="field-label">Model</span>
                        <select
                          className="select"
                          value={draft.defaultModelId ?? ""}
                          onChange={(event) => setDraft((prev) => ({ ...prev, defaultModelId: event.target.value }))}
                          disabled={availableModels.length === 0}
                        >
                          {availableModels.map((model) => (
                            <option key={model.id} value={model.id}>
                              {model.id}
                            </option>
                          ))}
                          {draft.defaultModelId && !availableModels.some((model) => model.id === draft.defaultModelId) && (
                            <option value={draft.defaultModelId}>{draft.defaultModelId}</option>
                          )}
                        </select>
                      </label>
                    </div>
                  )}
                </section>

                <section className="settings-section">
                  <h3 className="settings-h3">Runs &amp; swarm</h3>
                  <p className="settings-desc">Upper bounds for agent runs and how many swarm workers may work in parallel.</p>
                  <div className="setting-grid-2">
                    <label className="field">
                      <span className="field-label">Swarm concurrency</span>
                      <input
                        type="number"
                        className="input"
                        min={1}
                        max={8}
                        step={1}
                        value={draft.swarmConcurrency}
                        onChange={(event) => setDraft((prev) => ({ ...prev, swarmConcurrency: clampInt(event.target.value, 1, 8, prev.swarmConcurrency) }))}
                      />
                      <span className="field-hint">How many swarm workers may run at once (1–8).</span>
                    </label>
                  </div>
                </section>

                <section className="settings-section">
                  <h3 className="settings-h3">Compaction</h3>
                  <p className="settings-desc">When the context window fills up, UncensoredCode summarizes older turns into decisions, files, tests and open tasks.</p>
                  <div className="setting-row">
                    <div className="setting-row-text">
                      <div className="setting-label">
                        <Archive size={15} aria-hidden="true" /> Automatic compaction
                      </div>
                      <div className="setting-help">Compact automatically as the context approaches the threshold.</div>
                    </div>
                    <Toggle
                      checked={draft.compaction.enabled}
                      onChange={(next) => setDraft((prev) => ({ ...prev, compaction: { ...prev.compaction, enabled: next } }))}
                      label="Automatic compaction"
                    />
                  </div>
                  <div className="setting-slider-row">
                    <div className="setting-slider-head">
                      <span className="setting-label">Threshold</span>
                      <span className="setting-value">{Math.round(draft.compaction.threshold * 100)}% of context window</span>
                    </div>
                    <input
                      type="range"
                      className="range"
                      min={10}
                      max={98}
                      step={1}
                      value={Math.round(draft.compaction.threshold * 100)}
                      onChange={(event) => setDraft((prev) => ({ ...prev, compaction: { ...prev.compaction, threshold: Number(event.target.value) / 100 } }))}
                      aria-label="Compaction threshold"
                    />
                    <div className="range-scale">
                      <span>10%</span>
                      <span>54%</span>
                      <span>98%</span>
                    </div>
                  </div>
                  <div className="setting-grid-2">
                    <label className="field">
                      <span className="field-label">Reserved output tokens</span>
                      <input
                        type="number"
                        className="input"
                        min={512}
                        max={200000}
                        step={256}
                        value={draft.compaction.reservedOutputTokens}
                        onChange={(event) =>
                          setDraft((prev) => ({
                            ...prev,
                            compaction: {
                              ...prev.compaction,
                              reservedOutputTokens: clampInt(event.target.value, 512, 200000, prev.compaction.reservedOutputTokens),
                            },
                          }))
                        }
                      />
                      <span className="field-hint">Headroom kept free for the model&apos;s reply ({formatTokens(draft.compaction.reservedOutputTokens)} tokens).</span>
                    </label>
                    <div className="setting-note-card">
                      <div className="setting-note-icon">
                        <Coins size={16} aria-hidden="true" />
                      </div>
                      <div>
                        <div className="setting-label">Cost &amp; privacy</div>
                        <div className="setting-help">Per-message cost, token usage and provider privacy tiers appear on assistant messages and in the Context panel.</div>
                      </div>
                    </div>
                  </div>
                </section>

                {savebar}
              </div>
            )}

            {tab === "permissions" && (
              <div className="settings-pane">
                <section className="settings-section">
                  <h3 className="settings-h3">Tool permissions</h3>
                  <p className="settings-desc">
                    What UncensoredCode may do on its own. <strong>Allow</strong> runs without asking, <strong>Ask</strong> pauses the run and shows an approval card with the exact tool
                    arguments, and <strong>Deny</strong> blocks the tool entirely.
                  </p>
                  <div className="permission-list">
                    {PERMISSION_ROWS.map((row) => (
                      <div key={row.key} className="permission-row">
                        <div className="permission-text">
                          <div className="setting-label">{row.label}</div>
                          <div className="setting-help">{row.description}</div>
                        </div>
                        <Segmented
                          value={draft.permissions[row.key]}
                          options={PERMISSION_OPTIONS}
                          onChange={(level) => patchPermission(row.key, level)}
                          ariaLabel={`${row.label} permission`}
                          size="sm"
                          className={`perm-${draft.permissions[row.key]}`}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="permission-note">
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>
                      These are global defaults. For a single session, use <code>/permissions</code> or the Access chip beside the composer to switch between Ask and Full Access, review session grants and allowed outside folders, or revoke them. Full Access bypasses tool and outside-folder prompts but never an explicit Deny. Approval prompts can also be answered with <code>/allow</code>, <code>/allow-session</code> (whole session), and <code>/deny</code>.
                    </span>
                  </div>
                </section>
                {savebar}
              </div>
            )}

            {tab === "appearance" && (
              <div className="settings-pane">
                <section className="settings-section">
                  <h3 className="settings-h3">Theme</h3>
                  <p className="settings-desc">Switch between the UncensoredTokens Light and Dark palettes at any time. Saved automatically across desktop and CLI.</p>
                  <div className="setting-row">
                    <div className="setting-row-text">
                      <div className="setting-label">
                        <Palette size={15} aria-hidden="true" /> Color theme
                      </div>
                      <div className="setting-help">
                        Light uses airy #F5F6F8 / #FFFFFF surfaces and #3B57C6 blue. Dark uses #0A0B0E / #101216 surfaces and #5570D2 blue.
                      </div>
                    </div>
                    <Segmented value={themeMode} options={THEME_OPTIONS} onChange={onThemeModeChange} ariaLabel="Color theme" size="sm" />
                  </div>
                  <div className="theme-card">
                    <div className="theme-preview" aria-hidden="true">
                      <div className="theme-preview-side">
                        <span className="theme-preview-mark" />
                        <span className="theme-preview-line is-strong" />
                        <span className="theme-preview-line" />
                        <span className="theme-preview-line" />
                        <span className="theme-preview-line is-short" />
                      </div>
                      <div className="theme-preview-main">
                        <span className="theme-preview-title" />
                        <span className="theme-preview-sub" />
                        <span className="theme-preview-cta" />
                        <div className="theme-preview-cards">
                          <span />
                          <span />
                          <span />
                        </div>
                      </div>
                    </div>
                    <div className="theme-card-text">
                      <div className="theme-card-title">
                        {themeMode === "dark" ? "UncensoredTokens Dark" : "UncensoredTokens Light"} <Badge tone="blue">Active</Badge>
                      </div>
                      <p className="setting-help">
                        {themeMode === "dark"
                          ? "Near-black #0A0B0E canvas, #101216 surfaces, Inter typography, JetBrains Mono for code and metrics, and #5570D2 royal blue for user messages and primary actions."
                          : "Soft #F5F6F8 canvas, crisp #FFFFFF surfaces, Inter typography, JetBrains Mono for code and metrics, and #3B57C6 royal blue for user messages and primary actions."}
                      </p>
                      <div className="theme-swatches">
                        {(themeMode === "dark"
                          ? ["#0A0B0E", "#101216", "#1D2027", "#ECEDF1", "#5570D2", "#9DB2F7"]
                          : ["#F5F6F8", "#FFFFFF", "#E9EBF0", "#14161C", "#3B57C6", "#3F7E93"]
                        ).map((swatch) => (
                          <span key={swatch} className="theme-swatch">
                            <i style={{ background: swatch }} aria-hidden="true" />
                            <code>{swatch}</code>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="setting-note-card">
                    <div className="setting-note-icon">
                      <Palette size={16} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="setting-label">Prefer the keyboard?</div>
                      <div className="setting-help">
                        Run <code>/theme</code> to toggle Light and Dark, or <code>/theme dark</code> / <code>/theme light</code> to jump straight there.
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <h3 className="settings-h3">Motion</h3>
                  <p className="settings-desc">How lively the UncensoredCode mascot and interface feel. System reduced-motion settings are always respected.</p>
                  <div className="setting-row">
                    <div className="setting-row-text">
                      <div className="setting-label">
                        <Sparkles size={15} aria-hidden="true" /> Animations
                      </div>
                      <div className="setting-help">Full plays every mascot state; Reduced keeps still poses; Off disables motion and transitions. Saved instantly.</div>
                    </div>
                    <Segmented value={motionPref} options={MOTION_OPTIONS} onChange={onMotionPrefChange} ariaLabel="Animation level" size="sm" />
                  </div>
                  <div className="setting-note-card">
                    <div className="setting-note-icon">
                      <Sparkles size={16} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="setting-label">Prefer the keyboard?</div>
                      <div className="setting-help">
                        Run <code>/animations</code> to cycle Full, Reduced and Off, or <code>/animations off</code> to jump straight there.
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove this provider?"
        message={
          <span>
            <strong>{deleteTarget?.name}</strong> will be disconnected and its saved API key removed from the daemon. Sessions that still
            reference it will need another provider and model selected. This cannot be undone.
          </span>
        }
        confirmLabel="Remove provider"
        danger
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </>
  );
}

export default Settings;
