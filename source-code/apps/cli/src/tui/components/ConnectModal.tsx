import { useEffect, useRef, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, usePaste } from "@opentui/react";
import { errorMessage, unwrapConfig, type UncensoredCodeClient } from "@uncensoredcode/client";
import {
  PROVIDER_PRESETS,
  type ModelInfo,
  type ProviderPreset,
  type ProviderPresetInfo,
  type ProviderSummary,
  type UncensoredCodeConfig,
} from "@uncensoredcode/protocol";
import { formatContextWindow, formatPrice, truncate } from "../../format.ts";
import { useTicker } from "../hooks.ts";
import { spinnerFrame } from "../mascot.ts";
import { reducedMotion, theme } from "../theme.ts";
import { ModalFrame, modalCardWidth, windowRange, type Viewport } from "./ModalFrame.tsx";

type ConnectStep = "preset" | "form" | "chatgpt" | "chatgpt-wait" | "loading" | "models" | "manual";

function openBrowser(url: string): void {
  try {
    const command =
      process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler", url]
        : process.platform === "darwin"
          ? ["open", url]
          : ["xdg-open", url];
    Bun.spawn({ cmd: command, stdio: ["ignore", "ignore", "ignore"] }).unref();
  } catch {
    void 0;
  }
}

export interface ConnectResult {
  provider: ProviderSummary;
  modelId?: string;
  models: ModelInfo[];
  config?: UncensoredCodeConfig;
}

export interface ConnectModalProps {
  client: UncensoredCodeClient;
  presets: ProviderPresetInfo[];
  initialPresetId?: ProviderPreset;
  viewport: Viewport;
  onClose: () => void;
  onConnected: (result: ConnectResult) => void | Promise<void>;
}

function maskKey(value: string, cursor: boolean): string {
  const bullets = "•".repeat(Math.min(value.length, 72));
  return `${bullets}${cursor ? "▌" : ""}`;
}

function modelMeta(model: ModelInfo): string {
  const caps: string[] = [];
  if (model.capabilities.tools) caps.push("tools");
  if (model.capabilities.reasoning) caps.push("reasoning");
  if (model.capabilities.vision) caps.push("vision");
  const price = formatPrice(model.inputPrice, model.outputPrice);
  return [formatContextWindow(model.contextWindow), price !== "—" ? price : "", caps.join(" ")].filter(Boolean).join(" · ");
}

interface FormInputRowProps {
  active: boolean;
  label: string;
  inputKey: string;
  initialValue: string;
  placeholder: string;
  onInput: (value: string) => void;
}

function FormInputRow({ active, label, inputKey, initialValue, placeholder, onInput }: FormInputRowProps) {
  return (
    <box style={{ flexDirection: "row", backgroundColor: active ? theme.bgElevated : undefined, paddingX: 1 }}>
      <box style={{ width: 11, flexShrink: 0 }}>
        <text fg={active ? theme.goldBright : theme.textDim} attributes={active ? TextAttributes.BOLD : undefined}>
          {active ? "❯ " : "  "}
          {label}
        </text>
      </box>
      <box style={{ flexGrow: 1 }}>
        <input
          key={inputKey}
          value={initialValue}
          focused={active}
          onInput={onInput}
          placeholder={placeholder}
          placeholderColor={theme.textFaint}
          textColor={theme.text}
          backgroundColor={active ? theme.bgElevated : theme.bgPanel}
          focusedBackgroundColor={theme.bgElevated}
          focusedTextColor={theme.text}
          cursorColor={theme.goldBright}
          selectionBg={theme.border}
          selectionFg={theme.text}
        />
      </box>
    </box>
  );
}

export function ConnectModal({ client, presets, initialPresetId, viewport, onClose, onConnected }: ConnectModalProps) {
  const presetList = presets.length > 0 ? presets : PROVIDER_PRESETS;
  const [step, setStep] = useState<ConnectStep>("preset");
  const [presetIndex, setPresetIndex] = useState(() => {
    if (!initialPresetId) return 0;
    const found = presetList.findIndex((item) => item.id === initialPresetId);
    return found >= 0 ? found : 0;
  });
  const [preset, setPreset] = useState<ProviderPresetInfo | null>(null);
  const [defaults, setDefaults] = useState({ name: "", baseUrl: "" });
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [fieldIndex, setFieldIndex] = useState(0);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelIndex, setModelIndex] = useState(0);
  const [modelsSource, setModelsSource] = useState<string | undefined>(undefined);
  const [modelsWarning, setModelsWarning] = useState<string | undefined>(undefined);
  const [manualNote, setManualNote] = useState("");
  const [manualModel, setManualModel] = useState("");
  const manualModelRef = useRef("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<ProviderSummary | null>(null);
  const [authFlow, setAuthFlow] = useState<{ flowId: string; url: string; expiresAt: string } | null>(null);
  const [authStarting, setAuthStarting] = useState(false);
  const [authInput, setAuthInput] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const tick = useTicker(step === "loading" || saving || step === "chatgpt-wait", 100);
  const isMock = preset?.kind === "mock";
  const fieldCount = isMock ? 1 : 3;

  const choosePreset = (chosen: ProviderPresetInfo) => {
    setPreset(chosen);
    setDefaults({ name: chosen.label, baseUrl: chosen.baseUrl });
    setName(chosen.label);
    setBaseUrl(chosen.baseUrl);
    setApiKey("");
    setFieldIndex(0);
    setError(null);
    setAuthFlow(null);
    setAuthInput("");
    setAuthStarting(false);
    setAuthSubmitting(false);
    setStep(chosen.id === "chatgpt" ? "chatgpt" : "form");
  };

  const loadCreatedProvider = async (provider: ProviderSummary) => {
    setCreated(provider);
    setStep("loading");
    let fetched: ModelInfo[] = [];
    let warning: string | undefined;
    let source: string | undefined;
    let loadError: string | undefined;
    try {
      const result = await client.listProviderModels(provider.id);
      fetched = result.models;
      warning = result.warning;
      source = result.source;
    } catch (listError) {
      loadError = errorMessage(listError);
    }
    setModels(fetched);
    setModelsWarning(warning);
    setModelsSource(source);
    setModelIndex(0);
    if (fetched.length > 0) {
      setStep("models");
    } else {
      const note = loadError
        ? `Provider saved, but its models could not be listed: ${loadError}`
        : warning
          ? `Provider saved, but no models were returned (${warning}).`
          : "Provider saved, but it did not report any models.";
      setManualNote(note);
      setManualModel("");
      manualModelRef.current = "";
      setStep("manual");
    }
  };

  const startChatGptSignIn = async () => {
    if (authStarting || authSubmitting) return;
    setError(null);
    setAuthStarting(true);
    try {
      const started = await client.startChatGptAuth();
      setAuthFlow({ flowId: started.flowId, url: started.url, expiresAt: started.expiresAt });
      setAuthInput("");
      setStep("chatgpt-wait");
      openBrowser(started.url);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setAuthStarting(false);
    }
  };

  const applyChatGptFlow = async (flow: { status: string; provider?: ProviderSummary; error?: string }) => {
    if (flow.status === "completed" && flow.provider) {
      setAuthFlow(null);
      setAuthSubmitting(false);
      await loadCreatedProvider(flow.provider);
      return;
    }
    if (flow.status === "failed") {
      setError(flow.error ?? "ChatGPT sign-in failed.");
      setAuthFlow(null);
      setAuthSubmitting(false);
      setStep("chatgpt");
    }
  };

  const completeChatGptManually = async () => {
    if (!authFlow || authSubmitting || !authInput.trim()) return;
    setAuthSubmitting(true);
    setError(null);
    try {
      const flow = await client.completeChatGptAuth(authFlow.flowId, { redirectUrl: authInput.trim() });
      await applyChatGptFlow(flow);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setAuthSubmitting(false);
    }
  };

  useEffect(() => {
    if (step !== "chatgpt-wait" || !authFlow) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        const flow = await client.getChatGptAuth(authFlow.flowId);
        if (stopped) return;
        if (flow.status === "completed" || flow.status === "failed") {
          await applyChatGptFlow(flow);
          return;
        }
      } catch (caught) {
        if (stopped) return;
        setError(errorMessage(caught));
        setAuthFlow(null);
        setStep("chatgpt");
        return;
      }
      timer = setTimeout(() => void poll(), 900);
    };
    timer = setTimeout(() => void poll(), 800);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [step, authFlow]);

  const submitForm = async () => {
    if (!preset || saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Give this provider a name.");
      setFieldIndex(0);
      return;
    }
    let url = isMock ? preset.baseUrl : baseUrl.trim();
    if (!isMock) {
      if (!url) {
        setError("Base URL is required.");
        setFieldIndex(1);
        return;
      }
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
      try {
        const parsed = new URL(url);
        if (!parsed.hostname) throw new Error("missing host");
      } catch {
        setError("That base URL looks invalid. Example: http://127.0.0.1:11434/v1");
        setFieldIndex(1);
        return;
      }
    }
    const key = apiKey.trim();
    if (!isMock && !preset.allowBlankKey && !key) {
      setError(`${preset.label} requires an API key.`);
      setFieldIndex(2);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const provider = await client.createProvider({
        preset: preset.id,
        kind: preset.kind,
        name: trimmedName,
        baseUrl: isMock ? preset.baseUrl : url,
        ...(!isMock && key ? { apiKey: key } : {}),
      });
      await loadCreatedProvider(provider);
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setSaving(false);
    }
  };

  const finalize = async (provider: ProviderSummary, modelId: string | undefined, fetched: ModelInfo[]) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    let finalProvider = provider;
    let config: UncensoredCodeConfig | undefined;
    if (modelId) {
      try {
        finalProvider = await client.updateProvider(provider.id, { defaultModel: modelId });
      } catch {
        finalProvider = { ...provider, defaultModel: modelId };
      }
      try {
        config = unwrapConfig(await client.updateConfig({ defaultProviderId: provider.id, defaultModelId: modelId }));
      } catch {
        config = undefined;
      }
    }
    try {
      await onConnected({ provider: finalProvider, modelId, models: fetched, config });
    } catch (connectError) {
      setError(errorMessage(connectError));
      setSaving(false);
    }
  };

  usePaste((event) => {
    if (step !== "form" || fieldIndex !== 2 || isMock || saving) return;
    const text = new TextDecoder().decode(event.bytes).replace(/[\r\n]+/g, "");
    if (text) setApiKey((previous) => (previous + text).slice(0, 500));
  });

  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (key.ctrl && key.name === "c") return;

    if (step === "preset") {
      if (key.name === "escape") {
        key.preventDefault();
        onClose();
        return;
      }
      if (key.name === "up" || key.name === "k") {
        key.preventDefault();
        setPresetIndex((value) => Math.max(0, value - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        key.preventDefault();
        setPresetIndex((value) => Math.min(presetList.length - 1, value + 1));
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        const chosen = presetList[presetIndex];
        if (chosen) choosePreset(chosen);
      }
      return;
    }

    if (step === "chatgpt") {
      if (key.name === "escape") {
        key.preventDefault();
        setError(null);
        setStep("preset");
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        void startChatGptSignIn();
      }
      return;
    }

    if (step === "chatgpt-wait") {
      if (key.name === "escape") {
        key.preventDefault();
        if (authFlow) void client.cancelChatGptAuth(authFlow.flowId).catch(() => undefined);
        setAuthFlow(null);
        setAuthInput("");
        setError(null);
        setStep("chatgpt");
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        void completeChatGptManually();
      }
      return;
    }

    if (step === "form") {
      if (saving) return;
      if (key.name === "escape") {
        key.preventDefault();
        setStep("preset");
        setError(null);
        return;
      }
      if (key.name === "tab") {
        key.preventDefault();
        setFieldIndex((value) => (key.shift ? (value - 1 + fieldCount) % fieldCount : (value + 1) % fieldCount));
        return;
      }
      if (key.name === "up") {
        key.preventDefault();
        setFieldIndex((value) => (value - 1 + fieldCount) % fieldCount);
        return;
      }
      if (key.name === "down") {
        key.preventDefault();
        setFieldIndex((value) => (value + 1) % fieldCount);
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        void submitForm();
        return;
      }
      if (fieldIndex === 2 && !isMock) {
        if (key.name === "backspace") {
          key.preventDefault();
          setApiKey((previous) => previous.slice(0, -1));
          return;
        }
        if (!key.ctrl && !key.meta && !key.option && key.sequence && !/[\x00-\x1f\x7f]/.test(key.sequence)) {
          key.preventDefault();
          setApiKey((previous) => (previous + key.sequence).slice(0, 500));
        }
      }
      return;
    }

    if (step === "loading") return;

    if (saving) {
      if (key.name === "escape") key.preventDefault();
      return;
    }

    if (step === "models") {
      if (key.name === "escape") {
        key.preventDefault();
        if (created) void finalize(created, undefined, models);
        else onClose();
        return;
      }
      if (key.name === "up" || key.name === "k") {
        key.preventDefault();
        setModelIndex((value) => Math.max(0, value - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        key.preventDefault();
        setModelIndex((value) => Math.min(models.length, value + 1));
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        if (!created) return;
        if (modelIndex >= models.length) {
          void finalize(created, undefined, models);
        } else {
          const chosen = models[modelIndex];
          void finalize(created, chosen?.id, models);
        }
      }
      return;
    }

    if (step === "manual") {
      if (key.name === "escape") {
        key.preventDefault();
        if (created) void finalize(created, undefined, []);
        else onClose();
        return;
      }
      if (key.name === "return" || key.name === "kpenter") {
        key.preventDefault();
        if (!created) return;
        const value = manualModelRef.current.trim();
        void finalize(created, value || undefined, []);
      }
    }
  });

  const width = modalCardWidth(viewport, 88);
  const inner = Math.max(24, width - 6);
  const spinner = spinnerFrame(tick, reducedMotion());

  if (step === "preset") {
    const maxRows = Math.max(3, Math.min(9, viewport.height - 12));
    const { start, end } = windowRange(presetList.length, presetIndex, maxRows);
    return (
      <ModalFrame
        title="Connect a provider"
        subtitle={`${presetIndex + 1}/${presetList.length}`}
        viewport={viewport}
        preferredWidth={88}
        footer="↑/↓ move · enter choose · esc close"
      >
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} wrapMode="word">
          Choose a preset. Local servers (Ollama, LM Studio, llama.cpp, vLLM) need no API key.
        </text>
        <box style={{ height: 1 }} />
        {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
        {presetList.slice(start, end).map((item, offset) => {
          const index = start + offset;
          const selected = index === presetIndex;
          const keyTag =
            item.id === "chatgpt"
              ? " · sign in"
              : item.requiresApiKey
                ? " · API key"
                : item.kind === "mock"
                  ? " · offline"
                  : " · no key";
          const label = `${item.label}${keyTag}`;
          const desc = truncate(item.description, Math.max(12, inner - label.length - 8));
          return (
            <box key={item.id} style={{ backgroundColor: selected ? theme.bgElevated : undefined }}>
              <text wrapMode="none">
                <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                  {selected ? "❯ " : "  "}
                </span>
                <span fg={selected ? theme.text : theme.textDim} attributes={selected ? TextAttributes.BOLD : undefined}>
                  {item.label}
                </span>
                <span fg={item.requiresApiKey ? theme.gold : theme.textFaint}>{keyTag}</span>
                <span fg={theme.textFaint}>{"  " + desc}</span>
              </text>
            </box>
          );
        })}
        {end < presetList.length ? <text fg={theme.textFaint}>{`  ↓ ${presetList.length - end} more`}</text> : null}
      </ModalFrame>
    );
  }

  if (!preset) {
    return (
      <ModalFrame title="Connect a provider" viewport={viewport} preferredWidth={88} footer="esc close">
        <text fg={theme.textDim}>Something went wrong. Close this dialog and try again.</text>
      </ModalFrame>
    );
  }

  if (step === "chatgpt") {
    return (
      <ModalFrame
        title="Connect - ChatGPT Plan"
        subtitle="Sign in with ChatGPT"
        viewport={viewport}
        preferredWidth={88}
        footer="enter continue with ChatGPT - esc back"
      >
        <box style={{ height: 1 }} />
        <text fg={theme.text} wrapMode="word">
          Use an eligible ChatGPT Plus or Pro plan instead of an API key.
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} wrapMode="word">
          Eligible requests count against your ChatGPT plan usage. UncensoredCode records the tokens it uses here, and links to ChatGPT settings for the authoritative limit.
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textFaint} wrapMode="word">
          Press enter to open the ChatGPT sign-in page in your browser. If the browser cannot finish on this machine, paste the final redirect URL on the next screen.
        </text>
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner * 3)}
          </text>
        ) : null}
        {authStarting ? (
          <text fg={theme.gold}>
            {spinner} opening ChatGPT sign-in...
          </text>
        ) : null}
      </ModalFrame>
    );
  }

  if (step === "chatgpt-wait" && authFlow) {
    return (
      <ModalFrame
        title="Connect - ChatGPT Plan"
        subtitle="waiting for browser"
        viewport={viewport}
        preferredWidth={92}
        footer="paste final redirect URL and press enter - esc cancel"
      >
        <box style={{ height: 1 }} />
        <text fg={theme.gold}>
          {spinner} Waiting for ChatGPT sign-in to finish in your browser...
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} wrapMode="word">
          If the browser did not open, use this link:
        </text>
        <text fg={theme.text} wrapMode="word">
          {authFlow.url}
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} wrapMode="word">
          If sign-in ends on a page that cannot reach this machine, paste the final redirect URL here:
        </text>
        <FormInputRow
          active={!authSubmitting}
          label="Redirect"
          inputKey="chatgpt-redirect"
          initialValue={authInput}
          placeholder="http://127.0.0.1:.../auth/callback?code=..."
          onInput={setAuthInput}
        />
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner * 3)}
          </text>
        ) : null}
        {authSubmitting ? (
          <text fg={theme.gold}>
            {spinner} completing sign-in...
          </text>
        ) : null}
      </ModalFrame>
    );
  }

  if (step === "form") {
    const helper =
      isMock
        ? "UncensoredCode Demo runs offline with no base URL or API key. Press enter to save."
        : fieldIndex === 0
          ? "A friendly name shown in the header and /providers."
          : fieldIndex === 1
            ? preset.allowBlankKey
              ? "OpenAI-compatible base URL, e.g. http://127.0.0.1:11434/v1"
              : `OpenAI-compatible base URL, e.g. ${preset.baseUrl}`
            : preset.allowBlankKey
              ? `API key is optional for ${preset.label} · ${apiKey.length} character${apiKey.length === 1 ? "" : "s"} (masked)`
              : `API key required for ${preset.label} · ${preset.keyHint ?? "paste your key"} · ${apiKey.length} character${apiKey.length === 1 ? "" : "s"} (masked)`;
    return (
      <ModalFrame
        title={`Connect · ${preset.label}`}
        subtitle={preset.allowBlankKey ? "no key needed" : "API key"}
        viewport={viewport}
        preferredWidth={88}
        footer="tab/↑/↓ switch field · enter save & list models · esc back"
      >
        <box style={{ height: 1 }} />
        <text fg={theme.textDim} wrapMode="word">
          {truncate(preset.description, inner * 2)}
        </text>
        <box style={{ height: 1 }} />
        <FormInputRow
          active={fieldIndex === 0 && !saving}
          label="Name"
          inputKey={`${preset.id}-name`}
          initialValue={defaults.name}
          placeholder="Provider name"
          onInput={setName}
        />
        {!isMock ? (
          <FormInputRow
            active={fieldIndex === 1 && !saving}
            label="Base URL"
            inputKey={`${preset.id}-baseUrl`}
            initialValue={defaults.baseUrl}
            placeholder="http://127.0.0.1:11434/v1"
            onInput={setBaseUrl}
          />
        ) : null}
        {!isMock ? (
          <box style={{ flexDirection: "row", backgroundColor: fieldIndex === 2 ? theme.bgElevated : undefined, paddingX: 1 }}>
            <box style={{ width: 11, flexShrink: 0 }}>
              <text fg={fieldIndex === 2 ? theme.goldBright : theme.textDim} attributes={fieldIndex === 2 ? TextAttributes.BOLD : undefined}>
                {fieldIndex === 2 ? "❯ " : "  "}API key
              </text>
            </box>
            <box style={{ flexGrow: 1 }}>
              <text fg={apiKey ? theme.text : theme.textFaint} wrapMode="none">
                {apiKey
                  ? maskKey(apiKey, fieldIndex === 2 && !saving)
                  : `${fieldIndex === 2 && !saving ? "▌ " : ""}${preset.allowBlankKey ? "optional — leave blank for local servers" : `required · ${preset.keyHint ?? "paste your key"}`}`}
              </text>
            </box>
          </box>
        ) : null}
        <text fg={theme.textFaint} wrapMode="none">
          {truncate(helper, inner)}
        </text>
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner * 3)}
          </text>
        ) : null}
        {saving ? (
          <text fg={theme.gold}>
            {spinner} saving {preset.label}…
          </text>
        ) : null}
      </ModalFrame>
    );
  }

  if (step === "loading") {
    return (
      <ModalFrame title={`Connect · ${preset.label}`} viewport={viewport} preferredWidth={88} footer="esc close">
        <box style={{ height: 1 }} />
        <text fg={theme.gold}>
          {spinner} Provider saved. Fetching available models…
        </text>
        <box style={{ height: 1 }} />
        <text fg={theme.textFaint}>This usually takes a moment. Remote providers may take longer.</text>
      </ModalFrame>
    );
  }

  if (step === "models" && created) {
    const optionCount = models.length + 1;
    const maxRows = Math.max(3, Math.min(9, viewport.height - 15));
    const { start, end } = windowRange(optionCount, modelIndex, maxRows);
    return (
      <ModalFrame
        title={`Choose a model · ${created.name}`}
        subtitle={`${models.length} found`}
        viewport={viewport}
        preferredWidth={92}
        footer="↑/↓ move · enter choose · esc skip for now"
      >
        <box style={{ height: 1 }} />
        {modelsWarning ? (
          <text fg={theme.gold} wrapMode="word">
            {truncate(modelsWarning, inner * 2)}
          </text>
        ) : null}
        {start > 0 ? <text fg={theme.textFaint}>{`  ↑ ${start} more`}</text> : null}
        {Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
          const index = start + offset;
          const selected = index === modelIndex;
          if (index >= models.length) {
            return (
              <box key="skip" style={{ backgroundColor: selected ? theme.bgElevated : undefined }}>
                <text wrapMode="none">
                  <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                    {selected ? "❯ " : "  "}
                  </span>
                  <span fg={selected ? theme.text : theme.textDim}>Skip for now — pick a model later with /model</span>
                </text>
              </box>
            );
          }
          const model = models[index];
          const meta = modelMeta(model);
          const idMax = Math.max(14, inner - meta.length - 8);
          return (
            <box key={model.id} style={{ backgroundColor: selected ? theme.bgElevated : undefined }}>
              <text wrapMode="none">
                <span fg={theme.goldBright} attributes={TextAttributes.BOLD}>
                  {selected ? "❯ " : "  "}
                </span>
                <span fg={selected ? theme.text : theme.textDim} attributes={selected ? TextAttributes.BOLD : undefined}>
                  {truncate(model.id, idMax).padEnd(idMax)}
                </span>
                <span fg={theme.textFaint}>{" " + meta}</span>
              </text>
            </box>
          );
        })}
        {end < optionCount ? <text fg={theme.textFaint}>{`  ↓ ${optionCount - end} more`}</text> : null}
        <box style={{ height: 1 }} />
        <text fg={theme.textFaint} wrapMode="none">
          {truncate(
            `${created.name} · ${created.kind} · ${truncate(created.baseUrl, Math.max(10, inner - 48))}${modelsSource ? ` · source ${modelsSource}` : ""}`,
            inner,
          )}
        </text>
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner * 2)}
          </text>
        ) : null}
        {saving ? (
          <text fg={theme.gold}>
            {spinner} Applying selection…
          </text>
        ) : null}
      </ModalFrame>
    );
  }

  if (step === "manual" && created) {
    return (
      <ModalFrame
        title={`Model id · ${created.name}`}
        subtitle="optional"
        viewport={viewport}
        preferredWidth={88}
        footer="enter save · leave empty to skip · esc skip"
      >
        <box style={{ height: 1 }} />
        <text fg={theme.gold} wrapMode="word">
          {truncate(manualNote, inner * 3)}
        </text>
        <box style={{ height: 1 }} />
        <box style={{ flexDirection: "row", backgroundColor: theme.bgElevated, paddingX: 1 }}>
          <box style={{ width: 11, flexShrink: 0 }}>
            <text fg={theme.goldBright} attributes={TextAttributes.BOLD}>
              ❯ Model id
            </text>
          </box>
          <box style={{ flexGrow: 1 }}>
            <input
              key="manual-model"
              focused={!saving}
              onInput={(value) => {
                manualModelRef.current = value;
                setManualModel(value);
              }}
              placeholder="e.g. llama3.2 — or leave empty to skip"
              placeholderColor={theme.textFaint}
              textColor={theme.text}
              backgroundColor={theme.bgElevated}
              focusedBackgroundColor={theme.bgElevated}
              focusedTextColor={theme.text}
              cursorColor={theme.goldBright}
            />
          </box>
        </box>
        <text fg={theme.textFaint} wrapMode="word">
          {truncate(`Saved as ${created.id} (${created.kind}). Type a model id to use it right away, or start the server and run /model later.`, inner * 2)}
        </text>
        <text fg={theme.textFaint} wrapMode="none">
          {truncate(`current input: ${manualModel || "∅"}`, inner)}
        </text>
        {error ? (
          <text fg={theme.red} wrapMode="word">
            {truncate(error, inner * 2)}
          </text>
        ) : null}
        {saving ? (
          <text fg={theme.gold}>
            {spinner} Saving…
          </text>
        ) : null}
      </ModalFrame>
    );
  }

  return (
    <ModalFrame title="Connect a provider" viewport={viewport} preferredWidth={88} footer="esc close">
      <text fg={theme.textDim}>Nothing to show here. Press esc to close.</text>
    </ModalFrame>
  );
}
