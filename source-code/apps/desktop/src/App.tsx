import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collectResearchSources, isThinkingLevel, PROVIDER_PRESETS } from "@uncensoredcode/protocol";
import type { ModelInfo, ProviderPreset, ProviderSummary, SessionAccess, ThinkingSupport, UncensoredCodeCommandSpec, UpdateCheckResponse, UtEntitlements } from "@uncensoredcode/protocol";
import { AgentsDialog } from "./components/AgentsDialog";
import { CommandPalette } from "./components/CommandPalette";
import type { PaletteMode } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import type { ContextPanelProps } from "./components/ContextPanel";
import { DeleteSessionDialog } from "./components/DeleteSessionDialog";
import { FolderPicker } from "./components/FolderPicker";
import { GuideDialog } from "./components/GuideDialog";
import type { MascotState } from "./components/Mascot";
import type { AgentTone } from "./components/RunningSprite";
import { MissionPanel } from "./components/MissionPanel";
import type { MissionTab } from "./components/MissionPanel";
import { PermissionsDialog } from "./components/PermissionsDialog";
import { ProviderDialog } from "./components/ProviderDialog";
import { QueueDock } from "./components/QueueDock";
import { Settings } from "./components/Settings";
import type { SettingsTab } from "./components/Settings";
import { Sidebar } from "./components/Sidebar";
import { SkillsDialog } from "./components/SkillsDialog";
import { Timeline } from "./components/Timeline";
import { Toasts } from "./components/Toasts";
import { TopBar } from "./components/TopBar";
import { UpdateModal } from "./components/UpdateModal";
import { UtUnlockModal } from "./components/UtUnlockModal";
import { WaitingScreen } from "./components/WaitingScreen";
import { useMediaQuery, readChoice, readFlag, writeChoice, writeFlag } from "./hooks/useMediaQuery";
import { MotionContext, readStoredMotion, resolveMotion, storeMotion } from "./hooks/useMotion";
import type { MotionSetting } from "./hooks/useMotion";
import { applyTheme, readStoredTheme, storeTheme } from "./hooks/useTheme";
import type { ThemeMode } from "./hooks/useTheme";
import { useSessionChanges } from "./hooks/useSessionChanges";
import { useThinkingSupport } from "./hooks/useThinkingSupport";
import { useUncensoredCode } from "./hooks/useUncensoredCode";
import type { ToastKind } from "./hooks/useUncensoredCode";
import { contextWindowFor, estimateContext } from "./lib/context";
import { cx, Spinner } from "./components/ui";

const MISSION_TABS: readonly MissionTab[] = ["plan", "changes", "sources", "swarm", "context"];
const SETTINGS_TABS: readonly SettingsTab[] = ["providers", "models", "general", "permissions", "appearance"];
const ANIMATION_LEVELS: readonly MotionSetting[] = ["full", "reduced", "off"];
const ANIMATION_LABEL: Record<MotionSetting, string> = { full: "Full", reduced: "Reduced", off: "Off" };

function idleContext(windowTokens: number) {
  return { usedTokens: 0, windowTokens, percent: 0, remainingTokens: windowTokens, estimated: false };
}

export default function App() {
  const uncensoredcode = useUncensoredCode();
  const { state } = uncensoredcode;
  const [motionPref, setMotionPrefState] = useState<MotionSetting>(() => readStoredMotion());
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => readStoredTheme());
  const themeSyncedRef = useRef(false);
  const systemReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const motion = resolveMotion(motionPref, systemReduced);
  const setMotionPref = useCallback((pref: MotionSetting) => {
    setMotionPrefState(pref);
    storeMotion(pref);
  }, []);
  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      themeSyncedRef.current = true;
      setThemeModeState(mode);
      storeTheme(mode);
      applyTheme(mode);
      void uncensoredcode.updateConfig({ theme: mode });
    },
    [uncensoredcode],
  );

  useEffect(() => {
    document.documentElement.dataset.motion = motion;
  }, [motion]);

  useEffect(() => {
    applyTheme(themeMode);
  }, [themeMode]);

  useEffect(() => {
    if (themeSyncedRef.current) return;
    if (state.config.theme === "light" || state.config.theme === "dark") {
      themeSyncedRef.current = true;
      setThemeModeState(state.config.theme);
      storeTheme(state.config.theme);
      applyTheme(state.config.theme);
    }
  }, [state.config.theme]);

  const isNarrow = useMediaQuery("(max-width: 900px)");
  const isCompactMission = useMediaQuery("(max-width: 1180px)");

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(() => readFlag("uncensoredcode.sidebar.collapsed", false));
  const [missionPref, setMissionPrefState] = useState(() => readFlag("uncensoredcode.mission.open", false));
  const [missionDrawerOpen, setMissionDrawerOpen] = useState(false);
  const [missionTab, setMissionTabState] = useState<MissionTab>(() => readChoice("uncensoredcode.mission.tab", MISSION_TABS, "plan"));
  const [changesScope, setChangesScope] = useState<"session" | "run">("session");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [guideOpen, setGuideOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillsCreating, setSkillsCreating] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [updateModal, setUpdateModal] = useState<UpdateCheckResponse | null>(null);
  const updateCheckedRef = useRef(false);
  const [folderPicker, setFolderPicker] = useState<{ initialPath?: string } | null>(null);
  const [sessionDelete, setSessionDelete] = useState<{ query: string } | null>(null);
  const [providerDialog, setProviderDialog] = useState<{ provider: ProviderSummary | null; preset: ProviderPreset | null } | null>(null);
  const [utUnlock, setUtUnlock] = useState<{ providerId: string; modelId?: string; reason: "subscription_required" | "quota_exhausted" } | null>(null);
  const [utEntitlements, setUtEntitlements] = useState<UtEntitlements | null>(null);
  const [utSignInBarDismissed, setUtSignInBarDismissed] = useState(false);
  const [utSignInBar, setUtSignInBar] = useState<{ providerId: string; username: string; masked: string } | null>(null);

  useEffect(() => {
    const client = uncensoredcode.client;
    if (!client) return;
    const utProvider = state.providers.find((p) => p.kind === "uncensoredtokens");
    if (!utProvider) {
      setUtSignInBar(null);
      return;
    }
    void client
      .utSignInKey(utProvider.id, false)
      .then((info) => {
        if (info.hasKey && info.masked) {
          setUtSignInBar({
            providerId: utProvider.id,
            username: info.username || utProvider.accountLabel || "guest",
            masked: info.masked,
          });
        } else {
          setUtSignInBar(null);
        }
      })
      .catch(() => setUtSignInBar(null));
  }, [state.providers, uncensoredcode.client]);

  useEffect(() => {
    const onFocus = () => {
      if (!utUnlock) return;
      const client = uncensoredcode.client;
      if (!client) return;
      void client
        .utEntitlements(utUnlock.providerId, true)
        .then((next) => {
          setUtEntitlements(next);
          if (next.hasPaidAccess) {
            setUtUnlock(null);
            void uncensoredcode.refreshProviders();
          }
        })
        .catch(() => void 0);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [uncensoredcode.client, uncensoredcode.refreshProviders, utUnlock]);
  const [composerDraft, setComposerDraft] = useState("");
  const [palette, setPalette] = useState<{ open: boolean; mode: PaletteMode }>({ open: false, mode: "commands" });
  const [modelPickerRequest, setModelPickerRequest] = useState<{ nonce: number; query: string }>({ nonce: 0, query: "" });
  const [sidebarSearchNonce, setSidebarSearchNonce] = useState(0);
  const [showReasoning, setShowReasoningState] = useState(() => readFlag("uncensoredcode.display.reasoning", true));
  const [toolsExpanded, setToolsExpandedState] = useState(() => readFlag("uncensoredcode.display.tools", false));
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const onboardingRef = useRef({ provider: false, folder: false });

  const setShowReasoning = useCallback((value: boolean) => {
    setShowReasoningState(value);
    writeFlag("uncensoredcode.display.reasoning", value);
  }, []);

  const setToolsExpanded = useCallback((value: boolean) => {
    setToolsExpandedState(value);
    writeFlag("uncensoredcode.display.tools", value);
  }, []);

  const setSidebarCollapsed = useCallback((value: boolean) => {
    setSidebarCollapsedState(value);
    writeFlag("uncensoredcode.sidebar.collapsed", value);
  }, []);

  const setMissionPref = useCallback((value: boolean) => {
    setMissionPrefState(value);
    writeFlag("uncensoredcode.mission.open", value);
  }, []);

  const missionOpen = isCompactMission ? missionDrawerOpen : missionPref;

  const setMissionTab = useCallback((tab: MissionTab) => {
    setMissionTabState(tab);
    writeChoice("uncensoredcode.mission.tab", tab);
  }, []);

  const openMission = useCallback(
    (tab: MissionTab) => {
      setMissionTab(tab);
      if (isCompactMission) setMissionDrawerOpen(true);
      else setMissionPref(true);
    },
    [isCompactMission, setMissionPref, setMissionTab],
  );

  const closeMission = useCallback(() => {
    if (isCompactMission) setMissionDrawerOpen(false);
    else setMissionPref(false);
  }, [isCompactMission, setMissionPref]);

  const toggleMission = useCallback(() => {
    if (isCompactMission) setMissionDrawerOpen((value) => !value);
    else setMissionPref(!missionPref);
  }, [isCompactMission, missionPref, setMissionPref]);

  useEffect(() => {
    if (!isNarrow) setSidebarOpen(false);
  }, [isNarrow]);

  const selectedId = state.selectedId;
  const session = state.session && state.session.id === selectedId ? state.session : null;
  const summary = state.sessions.find((item) => item.id === selectedId) ?? null;
  const live = selectedId ? state.liveRuns[selectedId] : undefined;
  const mode = uncensoredcode.selectedMode;
  const changesVersion = session
    ? `${session.id}:${session.updatedAt}:${session.status}:${session.checkpoints.length}:${session.undoneCount}`
    : "";
  const sessionChanges = useSessionChanges(uncensoredcode.client, session?.id ?? null, changesVersion, changesScope);
  const sources = useMemo(() => collectResearchSources(session?.messages ?? []), [session?.messages]);
  // Running animation is blue normally and yellow/amber in Plan mode.
  const agentTone: AgentTone = mode === "plan" ? "amber" : "blue";

  const selectedProviderId = selectedId ? (session?.providerId ?? summary?.providerId ?? state.draft.providerId) : uncensoredcode.draftSelection?.providerId ?? null;
  const selectedModelId = selectedId ? (session?.modelId ?? summary?.modelId ?? state.draft.modelId) : uncensoredcode.draftSelection?.modelId ?? null;
  const selectedModelInfo = selectedProviderId && selectedModelId ? state.modelInfo[selectedProviderId]?.models.find((item) => item.id === selectedModelId) : undefined;
  const selectedProvider = state.providers.find((provider) => provider.id === selectedProviderId);
  const modelLabel = selectedModelInfo?.name?.trim() || selectedModelId || "The model";
  const workspace = session?.workspace ?? summary?.workspace ?? (selectedId ? undefined : (state.draftWorkspace ?? undefined));
  const thinkingLevel = session?.thinkingLevel ?? state.draftThinkingLevel ?? "high";
  const knownThinkingSupport: ThinkingSupport = selectedModelInfo
    ? selectedModelInfo.capabilities.reasoning
      ? "supported"
      : selectedProvider && selectedProvider.kind !== "openai-compatible"
        ? "unsupported"
        : "unknown"
    : "unknown";
  const thinkingSupport = useThinkingSupport(
    uncensoredcode.client,
    selectedProviderId,
    selectedModelId,
    knownThinkingSupport,
    selectedProvider?.kind,
  );

  const effectivePlan = session?.plan ?? null;

  const contextWindow = contextWindowFor(state.modelInfo, selectedProviderId, selectedModelId);
  const context = useMemo(() => {
    if (!selectedId) return idleContext(contextWindow);
    return estimateContext(session ?? summary, contextWindow);
  }, [selectedId, session, summary, contextWindow]);

  const approvalsForSession = state.approvals.filter((item) => item.sessionId === selectedId);
  const pendingApproval = approvalsForSession.some((item) => !state.approvalStates[item.id]?.resolved);
  const celebrating = Boolean(selectedId && state.celebrate[selectedId]);
  const running = session?.status === "running";
  const waiting = session?.status === "waiting";
  const busy = running || waiting || Boolean(live) || state.sending || state.compacting;
  const agentRunning = Boolean(live) || running || waiting || state.sending;

  const mascotState: MascotState = live
    ? live.compacting
      ? "compacting"
      : pendingApproval
        ? "waiting"
        : live.mode === "swarm"
          ? "swarming"
          : live.tools.some((tool) => tool.status === "running")
            ? "running"
            : live.content
              ? "editing"
              : live.reasoning
                ? "reading"
                : live.mode === "plan"
                  ? "planning"
                  : "thinking"
    : celebrating
      ? "success"
      : session?.status === "waiting" || pendingApproval
        ? "waiting"
        : session?.status === "error"
          ? "error"
          : "idle";

  const focusComposer = useCallback((caretAtEnd = false) => {
    window.requestAnimationFrame(() => {
      const node = composerRef.current;
      if (!node) return;
      node.focus();
      if (caretAtEnd) {
        const end = node.value.length;
        node.setSelectionRange(end, end);
      }
    });
  }, []);

  const openPalette = useCallback((mode: PaletteMode = "commands") => {
    setPalette({ open: true, mode });
  }, []);

  const closePalette = useCallback(() => {
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
  }, []);

  const handleSelectSession = useCallback(
    (id: string) => {
      setSidebarOpen(false);
      setComposerDraft("");
      uncensoredcode.selectSession(id);
    },
    [uncensoredcode],
  );

  const handleNewChat = useCallback(() => {
    setSidebarOpen(false);
    setComposerDraft("");
    uncensoredcode.newChat();
    focusComposer();
  }, [focusComposer, uncensoredcode]);

  const handleAddProvider = useCallback((preset?: ProviderPreset) => {
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setSettingsOpen(false);
    setPermissionsOpen(false);
    setProviderDialog({ provider: null, preset: preset ?? null });
  }, []);

  const handleEditProvider = useCallback((provider: ProviderSummary) => {
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setSettingsOpen(false);
    setPermissionsOpen(false);
    setProviderDialog({ provider, preset: null });
  }, []);

  const handleCheckUpdate = useCallback(
    async (force = true) => {
      const client = uncensoredcode.client;
      if (!client) return;
      try {
        const result = await client.checkForUpdate(force);
        if (result.available) {
          setUpdateModal(result);
        } else if (force) {
          if (result.error) {
            uncensoredcode.pushToast("info", "No update found", result.error);
          } else {
            uncensoredcode.pushToast("success", `Up to date (v${result.currentVersion})`, "You have the latest UncensoredCode release.");
          }
        }
      } catch (err) {
        if (force) {
          uncensoredcode.pushToast("warning", "Update check failed", err instanceof Error ? err.message : String(err));
        }
      }
    },
    [uncensoredcode],
  );

  useEffect(() => {
    const client = uncensoredcode.client;
    if (!client || !state.health || updateCheckedRef.current) return;
    updateCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void client.checkForUpdate(false).then((result) => {
        if (!result.available || !result.latestVersion) return;
        let dismissed = "";
        try {
          dismissed = localStorage.getItem("uncensoredcode.dismissedUpdate") ?? "";
        } catch {
          void 0;
        }
        if (dismissed === result.latestVersion) return;
        uncensoredcode.pushToast("info", `Update available: v${result.latestVersion}`, "Run /update to view release notes and download.");
      }).catch(() => undefined);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [state.health, uncensoredcode]);

  const handleOpenSettings = useCallback((tab?: SettingsTab) => {
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setPermissionsOpen(false);
    setSettingsTab(tab ?? "general");
    setSettingsOpen(true);
  }, []);

  const openPermissions = useCallback(() => {
    if (isNarrow) setSidebarOpen(false);
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setSettingsOpen(false);
    setProviderDialog(null);
    setGuideOpen(false);
    setSkillsOpen(false);
    setAgentsOpen(false);
    setSessionDelete(null);
    setPermissionsOpen(true);
  }, [isNarrow]);

  const openGuide = useCallback(() => {
    if (isNarrow) setSidebarOpen(false);
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setSettingsOpen(false);
    setPermissionsOpen(false);
    setProviderDialog(null);
    setSkillsOpen(false);
    setAgentsOpen(false);
    setSessionDelete(null);
    setGuideOpen(true);
  }, [isNarrow]);

  const openSkills = useCallback(
    (creating = false) => {
      if (isNarrow) setSidebarOpen(false);
      setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
      setSettingsOpen(false);
      setPermissionsOpen(false);
      setProviderDialog(null);
      setGuideOpen(false);
      setAgentsOpen(false);
      setSessionDelete(null);
      setSkillsCreating(creating);
      setSkillsOpen(true);
    },
    [isNarrow],
  );

  const openAgents = useCallback(() => {
    if (isNarrow) setSidebarOpen(false);
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setSettingsOpen(false);
    setPermissionsOpen(false);
    setProviderDialog(null);
    setGuideOpen(false);
    setSkillsOpen(false);
    setSessionDelete(null);
    setAgentsOpen(true);
  }, [isNarrow]);

  const openSessionDelete = useCallback(
    (query = "") => {
      if (isNarrow) setSidebarOpen(false);
      setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
      setSettingsOpen(false);
      setPermissionsOpen(false);
      setProviderDialog(null);
      setGuideOpen(false);
      setSkillsOpen(false);
      setAgentsOpen(false);
      setSessionDelete({ query });
    },
    [isNarrow],
  );

  const runCommand = useCallback(
    async (spec: UncensoredCodeCommandSpec, rawArgs: string): Promise<boolean> => {
      const args = rawArgs.trim();
      switch (spec.name) {
        case "connect": {
          const wanted = args.toLowerCase().replace(/^\//, "");
          const presetIds = (state.presets.length > 0 ? state.presets : PROVIDER_PRESETS).map((item) => item.id);
          if (!wanted) {
            handleAddProvider();
            return true;
          }
          const resolved = args.toLowerCase().replace(/^\//, "").replace(/[^a-z0-9]/g, "");
          const matched = (state.presets.length > 0 ? state.presets : PROVIDER_PRESETS).find(
            (item) => item.id === wanted || item.id.replace(/[^a-z0-9]/g, "") === resolved || item.label.toLowerCase().replace(/[^a-z0-9]/g, "") === resolved,
          );
          if (matched) {
            handleAddProvider(matched.id);
            return true;
          }
          if ((presetIds as string[]).includes(wanted)) {
            handleAddProvider(wanted as ProviderPreset);
            return true;
          }
          uncensoredcode.pushToast("warning", "Unknown provider", `“${args}” isn't a provider preset — opening the provider list instead.`);
          handleAddProvider();
          return true;
        }
        case "model": {
          if (state.providers.length === 0) {
            uncensoredcode.pushToast("info", "No providers yet", "Connect a provider first, then choose a model.");
            handleAddProvider();
            return true;
          }
          setModelPickerRequest((prev) => ({ nonce: prev.nonce + 1, query: args }));
          return true;
        }
        case "thinking": {
          const wanted = args.toLowerCase().replace(/^\//, "");
          if (!wanted) {
            uncensoredcode.pushToast("info", `Thinking: ${thinkingLevel}`, "Use /thinking off, /thinking low, /thinking medium, or /thinking high.");
            return true;
          }
          if (!isThinkingLevel(wanted)) {
            uncensoredcode.pushToast("warning", "Unknown thinking level", "Use off, low, medium, or high.");
            return true;
          }
          if (thinkingSupport.support !== "supported") {
            uncensoredcode.pushToast(
              "warning",
              "Thinking unavailable",
              thinkingSupport.checking ? "Still checking this model's capabilities. Try again in a moment." : "This model does not support thinking controls.",
            );
            return true;
          }
          void uncensoredcode.setThinkingLevel(wanted).then((ok) => {
            if (ok) uncensoredcode.pushToast("success", `Thinking: ${wanted}`, "Applies to this session from the next model call.");
          });
          return true;
        }
        case "settings": {
          const wanted = args.toLowerCase();
          if (wanted && !(SETTINGS_TABS as readonly string[]).includes(wanted)) {
            uncensoredcode.pushToast("warning", "Unknown settings tab", `Choose ${SETTINGS_TABS.join(", ")}. Opening General instead.`);
            handleOpenSettings("general");
            return true;
          }
          handleOpenSettings(wanted ? (wanted as SettingsTab) : "general");
          return true;
        }
        case "permissions": {
          const wanted = args.toLowerCase().replace(/^\//, "");
          const next: SessionAccess | null = wanted === "ask" ? "ask" : wanted === "full" || wanted === "full-access" ? "full" : null;
          if (!wanted) {
            openPermissions();
            return true;
          }
          if (!next) {
            uncensoredcode.pushToast("warning", "Unknown access level", "Use /permissions, /permissions ask, or /permissions full.");
            openPermissions();
            return true;
          }
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Open or start a session before changing its access.");
            return true;
          }
          if (next === (session?.access === "full" ? "full" : "ask")) {
            uncensoredcode.pushToast("info", next === "full" ? "Full Access is already on" : "Ask mode is already on", "Use /permissions to review session grants.");
            return true;
          }
          const ok = await uncensoredcode.setSessionAccess({ access: next });
          if (ok) {
            uncensoredcode.pushToast(
              "success",
              next === "full" ? "Full Access on" : "Ask mode on",
              next === "full"
                ? "Commands, edits, and writes run without asking for the rest of this session."
                : "Edits and commands will pause for approval again unless a session grant applies.",
            );
          }
          return true;
        }
        case "new":
          handleNewChat();
          return true;
        case "sessions": {
          if (isNarrow) setSidebarOpen(true);
          else setSidebarCollapsed(false);
          setSidebarSearchNonce((value) => value + 1);
          return true;
        }
        case "delete": {
          openSessionDelete(args);
          return true;
        }
        case "rename": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Start or open a session before renaming it.");
            return true;
          }
          if (!args) {
            uncensoredcode.pushToast("info", "Add a title", "Use /rename <title> to rename the current session.");
            return true;
          }
          await uncensoredcode.renameSession(selectedId, args);
          return true;
        }
        case "skills": {
          const parts = args.split(/\s+/).filter(Boolean);
          const action = (parts.shift() ?? "").toLowerCase();
          if (!action || action === "reload" || action === "list") {
            openSkills();
            return true;
          }
          if (action === "paste") {
            openSkills(true);
            return true;
          }
          const target = uncensoredcode.client;
          if (action === "new") {
            const name = parts.join(" ").trim();
            if (!name) {
              openSkills(true);
              return true;
            }
            if (!target) return true;
            try {
              const created = await target.createSkill({
                name,
                description: `Custom guidance for ${name}`,
                scope: "user",
                ...(session?.workspace ? { workspace: session.workspace } : {}),
              });
              if (selectedId && session) {
                await uncensoredcode.setEnabledSkills([...new Set([...(session.enabledSkills ?? []), created.id])]);
              }
              uncensoredcode.pushToast("success", "Skill created", `${created.name} is ready to use.`);
              openSkills();
            } catch (error) {
              uncensoredcode.pushToast("error", "Couldn't create skill", error instanceof Error ? error.message : String(error));
            }
            return true;
          }
          if (action === "enable" || action === "disable") {
            const key = parts.join(" ").trim().toLowerCase();
            if (!key) {
              uncensoredcode.pushToast("info", "Add a skill name", `Use /skills ${action} <name>.`);
              return true;
            }
            if (!selectedId || !session) {
              uncensoredcode.pushToast("info", "Open a session first", "Skills are enabled per session.");
              return true;
            }
            if (!target) return true;
            try {
              const { skills } = await target.listSkills(session.workspace);
              const match = skills.find((skill) => skill.id === key || skill.id === key.replace(/\s+/g, "-") || skill.name.toLowerCase() === key);
              if (!match) {
                uncensoredcode.pushToast("warning", "No matching skill", `No installed skill matches “${parts.join(" ")}”.`);
                return true;
              }
              const current = session.enabledSkills ?? [];
              const next = action === "enable" ? [...new Set([...current, match.id])] : current.filter((id) => id !== match.id);
              const ok = await uncensoredcode.setEnabledSkills(next);
              if (ok) uncensoredcode.pushToast("success", action === "enable" ? "Skill enabled" : "Skill disabled", match.name);
            } catch (error) {
              uncensoredcode.pushToast("error", "Couldn't update skills", error instanceof Error ? error.message : String(error));
            }
            return true;
          }
          uncensoredcode.pushToast("warning", "Unknown skills action", "Use /skills, /skills paste, /skills enable <name>, /skills disable <name>, or /skills new [name].");
          return true;
        }
        case "agents": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Start or open a session before using subagents.");
            return true;
          }
          if (!args) {
            openAgents();
            return true;
          }
          if (busy) {
            uncensoredcode.pushToast("info", "A run is active", "Open /agents to follow or cancel its subagents. Wait for the run to finish before starting a new one.");
            return true;
          }
          return uncensoredcode.startSubagent({ task: args, access: "research" });
        }
        case "queue": {
          if (!selectedId || !session) {
            uncensoredcode.pushToast("info", "No open session", "Start or open a session before using the message queue.");
            return true;
          }
          const parts = args.split(/\s+/).filter(Boolean);
          const action = (parts.shift() ?? "").toLowerCase();
          if (!action || action === "list") {
            const count = session.queue.length;
            uncensoredcode.pushToast(
              "info",
              count === 0 ? "Queue is empty" : `Message queue · ${count} item${count === 1 ? "" : "s"}`,
              count === 0 ? "Send a message while a run is active and it will wait in the dock above the composer." : "Use the dock above the composer, or /queue clear, /queue resume, /queue remove <n>, and /queue retry <n>.",
            );
            return true;
          }
          if (action === "clear") {
            await uncensoredcode.clearQueued();
            return true;
          }
          if (action === "resume") {
            await uncensoredcode.resumeQueue();
            return true;
          }
          if (action === "remove" || action === "retry") {
            const position = Number(parts[0]);
            const item = Number.isInteger(position) && position > 0 ? session.queue[position - 1] : undefined;
            if (!item) {
              uncensoredcode.pushToast("warning", "Pick a queue item", `Use /queue ${action} <number> — the dock lists queued items first.`);
              return true;
            }
            if (action === "remove") await uncensoredcode.removeQueued(item.id);
            else await uncensoredcode.retryQueued(item.id);
            return true;
          }
          uncensoredcode.pushToast("warning", "Unknown queue action", "Use /queue, /queue clear, /queue resume, /queue remove <n>, or /queue retry <n>.");
          return true;
        }
        case "stop": {
          if (!selectedId || !(running || waiting)) {
            uncensoredcode.pushToast("info", "Nothing to stop", "No run is active in this session.");
            return false;
          }
          await uncensoredcode.stop();
          return true;
        }
        case "plan":
          await uncensoredcode.setMode("plan");
          return true;
        case "build":
          await uncensoredcode.setMode("build");
          return true;
        case "swarm": {
          if (args) {
            if (busy) {
              uncensoredcode.pushToast("info", "UncensoredCode is busy", "Wait for the current run to finish before starting a swarm.");
              return false;
            }
            await uncensoredcode.setMode("swarm");
            return uncensoredcode.send(args);
          }
          await uncensoredcode.setMode("swarm");
          uncensoredcode.pushToast("info", "Swarm mode ready", "Describe the goal and UncensoredCode will split it across parallel workers.");
          return true;
        }
        case "allow":
        case "allow-session":
        case "deny": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Open a session before answering approvals.");
            return false;
          }
          const pending = state.approvals.find(
            (item) => item.sessionId === selectedId && !state.approvalStates[item.id]?.resolved && !state.approvalStates[item.id]?.submitting,
          );
          if (!pending) {
            uncensoredcode.pushToast("info", "No pending approval", "UncensoredCode isn't waiting on a tool request in this session.");
            return false;
          }
          const decision = spec.name === "allow" ? ("allow_once" as const) : spec.name === "allow-session" ? ("allow_session" as const) : ("deny" as const);
          await uncensoredcode.submitApproval(pending.id, decision);
          return true;
        }
        case "compact": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Start a session before compacting its context.");
            return false;
          }
          if (running || waiting || state.compacting) {
            uncensoredcode.pushToast("info", "UncensoredCode is busy", "Wait for the current run to finish before compacting.");
            return false;
          }
          return uncensoredcode.compact(args || undefined);
        }
        case "undo": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Start a session before undoing changes.");
            return false;
          }
          if (running || waiting) {
            uncensoredcode.pushToast("info", "UncensoredCode is busy", "Wait for the current run to finish before undoing.");
            return false;
          }
          await uncensoredcode.undo();
          return true;
        }
        case "redo": {
          if (!selectedId) {
            uncensoredcode.pushToast("info", "No open session", "Start a session before redoing changes.");
            return false;
          }
          if (running || waiting) {
            uncensoredcode.pushToast("info", "UncensoredCode is busy", "Wait for the current run to finish before redoing.");
            return false;
          }
          await uncensoredcode.redo();
          return true;
        }
        case "reasoning": {
          const next = !showReasoning;
          setShowReasoning(next);
          uncensoredcode.pushToast(
            "info",
            next ? "Reasoning shown" : "Reasoning hidden",
            next ? "Model reasoning blocks are visible again." : "Model reasoning blocks are hidden across all messages.",
          );
          return true;
        }
        case "details": {
          const next = !toolsExpanded;
          setToolsExpanded(next);
          uncensoredcode.pushToast(
            "info",
            next ? "Tool details expanded" : "Tool details collapsed",
            next ? "Tool arguments and results are open by default." : "Tool cards show a compact summary by default.",
          );
          return true;
        }
        case "theme": {
          const wanted = args.toLowerCase();
          let next: ThemeMode;
          if (!wanted) {
            next = themeMode === "dark" ? "light" : "dark";
          } else if (wanted === "light" || wanted === "white") {
            next = "light";
          } else if (wanted === "dark" || wanted === "black") {
            next = "dark";
          } else {
            uncensoredcode.pushToast("warning", "Unknown theme", "Use /theme light, /theme dark, or /theme to toggle.");
            return false;
          }
          setThemeMode(next);
          uncensoredcode.pushToast(
            "info",
            next === "dark" ? "Theme: UncensoredTokens Dark" : "Theme: UncensoredTokens Light",
            next === "dark" ? "Switched to #0A0B0E dark surfaces with #5570D2 blue." : "Switched to #F5F6F8 light surfaces with #3B57C6 blue.",
          );
          return true;
        }
        case "animations": {
          const wanted = args.toLowerCase();
          let next: MotionSetting;
          if (!wanted) {
            next = ANIMATION_LEVELS[(ANIMATION_LEVELS.indexOf(motionPref) + 1) % ANIMATION_LEVELS.length];
          } else if ((ANIMATION_LEVELS as readonly string[]).includes(wanted)) {
            next = wanted as MotionSetting;
          } else {
            uncensoredcode.pushToast("warning", "Unknown animation level", "Use /animations full, /animations reduced, or /animations off.");
            return false;
          }
          setMotionPref(next);
          uncensoredcode.pushToast(
            "info",
            `Animations: ${ANIMATION_LABEL[next]}`,
            next === "full"
              ? "Every mascot state and interface transition plays."
              : next === "reduced"
                ? "Mascots hold still poses and transitions are calmer."
                : "Mascot motion and interface transitions are off.",
          );
          return true;
        }
        case "update":
          void handleCheckUpdate(true);
          return true;
        case "help":
          setPalette({ open: true, mode: "help" });
          return true;
        default:
          return false;
      }
    },
    [
      busy,
      handleAddProvider,
      handleCheckUpdate,
      handleNewChat,
      handleOpenSettings,
      isNarrow,
      motionPref,
      themeMode,
      openAgents,
      openPermissions,
      openSessionDelete,
      openSkills,
      running,
      selectedId,
      session,
      setMotionPref,
      setThemeMode,
      setShowReasoning,
      setSidebarCollapsed,
      setToolsExpanded,
      showReasoning,
      uncensoredcode,
      state.approvals,
      state.approvalStates,
      state.compacting,
      state.presets,
      state.providers.length,
      thinkingLevel,
      thinkingSupport.checking,
      thinkingSupport.support,
      toolsExpanded,
      waiting,
    ],
  );

  const handleComposerCommand = useCallback(
    async (spec: UncensoredCodeCommandSpec, args: string): Promise<boolean> => runCommand(spec, args),
    [runCommand],
  );

  const handlePaletteChooseCommand = useCallback(
    (spec: UncensoredCodeCommandSpec) => {
      if (spec.name === "help") {
        setPalette({ open: true, mode: "help" });
        return;
      }
      setPalette({ open: false, mode: "commands" });
      if (spec.name === "reject" || spec.name === "rename") {
        setComposerDraft(`/${spec.name} `);
        focusComposer(true);
        return;
      }
      void runCommand(spec, "");
    },
    [focusComposer, runCommand],
  );

  const handlePaletteChooseSession = useCallback(
    (id: string) => {
      setPalette({ open: false, mode: "commands" });
      handleSelectSession(id);
    },
    [handleSelectSession],
  );

  const handleSend = useCallback(
    async (text: string): Promise<boolean> => {
      if (selectedId && (running || waiting)) {
        return uncensoredcode.enqueue(text);
      }
      return uncensoredcode.send(text);
    },
    [running, selectedId, uncensoredcode, waiting],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "F1") {
        event.preventDefault();
        if (guideOpen) setGuideOpen(false);
        else openGuide();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      const overlayOpen = settingsOpen || skillsOpen || agentsOpen || permissionsOpen || guideOpen || Boolean(sessionDelete) || Boolean(providerDialog) || Boolean(folderPicker);
      if (key === "k") {
        if (overlayOpen) return;
        event.preventDefault();
        setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : { open: true, mode: "commands" }));
        return;
      }
      if (key === "n" && !event.shiftKey) {
        if (overlayOpen) return;
        const target = event.target as HTMLElement | null;
        const typing = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable));
        if (typing) return;
        event.preventDefault();
        setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
        handleNewChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [agentsOpen, folderPicker, guideOpen, handleNewChat, openGuide, permissionsOpen, providerDialog, sessionDelete, settingsOpen, skillsOpen]);

  useEffect(() => {
    if (state.phase !== "online") return;
    const overlayOpen = providerDialog || settingsOpen || skillsOpen || agentsOpen || permissionsOpen || guideOpen || folderPicker || palette.open;
    if (state.providers.length === 0) {
      if (onboardingRef.current.provider || overlayOpen) return;
      onboardingRef.current.provider = true;
      setProviderDialog({ provider: null, preset: null });
      return;
    }
    if (selectedId || workspace || state.sessionLoading || onboardingRef.current.folder || overlayOpen) return;
    onboardingRef.current.folder = true;
    setFolderPicker({ initialPath: state.draftWorkspace ?? state.configHome });
  }, [
    agentsOpen,
    folderPicker,
    guideOpen,
    palette.open,
    permissionsOpen,
    providerDialog,
    selectedId,
    settingsOpen,
    skillsOpen,
    state.configHome,
    state.draftWorkspace,
    state.phase,
    state.providers.length,
    state.sessionLoading,
    workspace,
  ]);

  if (state.phase !== "online") {
    return (
      <MotionContext.Provider value={motion}>
        <WaitingScreen booting={state.phase === "booting"} detail={state.offlineDetail || undefined} onRetry={() => void uncensoredcode.connect()} />
        <Toasts toasts={state.toasts} onDismiss={uncensoredcode.dismissToast} />
      </MotionContext.Provider>
    );
  }

  const contextProps: ContextPanelProps = {
    session: selectedId ? session : null,
    context: selectedId ? context : null,
    plan: effectivePlan,
    compactThreshold: state.config.compaction.threshold,
    liveCompacting: Boolean(live?.compacting),
    mascotState,
    busy,
    compacting: state.compacting,
    onCompact: (instructions) => uncensoredcode.compact(instructions),
    onOpenPlan: () => openMission("plan"),
    onSetPinnedFacts: (facts) => void uncensoredcode.setPinnedFacts(facts),
    onUndo: () => void uncensoredcode.undo(),
    onRedo: () => void uncensoredcode.redo(),
  };

  const toastBridge = (kind: ToastKind, title: string, message?: string) => uncensoredcode.pushToast(kind, title, message);
  const title = session?.title ?? summary?.title ?? "New session";
  const sidebarClassCollapsed = !isNarrow && sidebarCollapsed;
  const showMission = Boolean(session || effectivePlan || summary || missionOpen);
  const canUndo = Boolean(session && session.status === "idle" && !busy && session.checkpoints.some((checkpoint) => Boolean(checkpoint.afterSha)));
  const canRedo = Boolean(session && session.status === "idle" && !busy && session.undoneCount > 0);
  const openFolderPicker = () => {
    setPalette((prev) => (prev.open ? { open: false, mode: "commands" } : prev));
    setFolderPicker({ initialPath: workspace ?? state.draftWorkspace ?? state.configHome });
  };
  const handleFolderSelected = (path: string) => {
    setFolderPicker(null);
    if (selectedId && busy) {
      uncensoredcode.pushToast("info", "Run in progress", "Wait for the current run to finish or stop it before opening another folder.");
      return;
    }
    uncensoredcode.setWorkspace(path);
    focusComposer();
  };

  return (
    <MotionContext.Provider value={motion}>
      <div
        className={cx(
          "app-shell",
          sidebarClassCollapsed && "sidebar-collapsed",
          missionOpen && !isCompactMission && "mission-open",
          (settingsOpen || guideOpen || skillsOpen || agentsOpen || permissionsOpen || Boolean(sessionDelete) || Boolean(providerDialog) || Boolean(folderPicker) || palette.open) && "has-overlay",
        )}
        data-sidebar={isNarrow && sidebarOpen ? "open" : "closed"}
      >
        <Sidebar
          open={isNarrow && sidebarOpen}
          collapsed={sidebarClassCollapsed}
          narrow={isNarrow}
          sessions={state.sessions}
          selectedId={selectedId}
          loading={state.sessionLoading}
          mascotState={mascotState}
          tone={agentTone}
          running={agentRunning}
          sse={state.sse}
          searchFocusNonce={sidebarSearchNonce}
          onSelect={handleSelectSession}
          onNewChat={handleNewChat}
          onOpenHelp={openGuide}
          onDelete={uncensoredcode.deleteSession}
          onOpenSearch={() => openPalette("commands")}
          onOpenSettings={() => handleOpenSettings("general")}
          onClose={() => (isNarrow ? setSidebarOpen(false) : setSidebarCollapsed(true))}
          onToggleCollapse={!isNarrow ? () => setSidebarCollapsed(true) : undefined}
          onExpand={!isNarrow ? () => setSidebarCollapsed(false) : undefined}
        />
        {isNarrow && sidebarOpen && <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} />}

        <div className="app-main">
          <TopBar
            session={session}
            title={title}
            workspace={workspace}
            onChooseWorkspace={openFolderPicker}
            onRename={(nextTitle) => {
              if (selectedId) void uncensoredcode.renameSession(selectedId, nextTitle);
            }}
            showSidebarToggle={isNarrow ? true : sidebarCollapsed}
            onToggleSidebar={() => {
              if (isNarrow) setSidebarOpen(true);
              else setSidebarCollapsed(false);
            }}
            context={context}
            onOpenContext={() => openMission("context")}
            showMission={showMission}
            missionOpen={missionOpen}
            onToggleMission={toggleMission}
            panelTab={missionTab}
            onOpenPanel={(tab) => openMission(tab)}
            hasPlan={Boolean(effectivePlan)}
            changesCount={sessionChanges.changes?.files.length ?? 0}
            sourcesCount={sources.length}
          />

          <div className="app-body">
            <main className="chat-pane">
              <Timeline
                session={session}
                optimistic={state.optimistic}
                live={live}
                loading={state.sessionLoading}
                selectedId={selectedId}
                approvals={state.approvals}
                approvalStates={state.approvalStates}
                mode={mode}
                providers={state.providers}
                workspace={workspace}
                modelLabel={modelLabel}
                tone={agentTone}
                onChooseWorkspace={openFolderPicker}
                plan={effectivePlan}
                showReasoning={showReasoning}
                toolsExpanded={toolsExpanded}
                onApprovalDecision={(approvalId, decision) => void uncensoredcode.submitApproval(approvalId, decision)}
                onFullAccess={() => void uncensoredcode.setSessionAccess({ access: "full" }).then((ok) => ok && uncensoredcode.pushToast("success", "Full Access on", "This session now runs commands, edits, and writes without asking."))}
                onOpenPlan={() => openMission("plan")}
                onOpenSwarm={() => openMission("swarm")}
                onOpenAgents={openAgents}
                onCancelSubagent={(agentId) => void uncensoredcode.cancelSubagent(agentId)}
                onOpenContext={() => openMission("context")}
                onOpenProviders={() => handleAddProvider()}
                canModifyMessages={!busy}
                onEditMessage={uncensoredcode.editMessage}
                onRetractMessage={async (messageId) => {
                  const source = session?.messages.find((item) => item.id === messageId) ?? state.optimistic.find((item) => item.id === messageId);
                  const original = source?.content ?? "";
                  const ok = await uncensoredcode.retractMessage(messageId);
                  if (ok && original) {
                    setComposerDraft(original);
                    focusComposer(true);
                  }
                  return ok;
                }}
              />

              <QueueDock
                queue={session?.queue ?? []}
                waiting={waiting || pendingApproval}
                running={running || Boolean(live) || state.sending}
                onRemove={(itemId) => void uncensoredcode.removeQueued(itemId)}
                onRetry={(itemId) => void uncensoredcode.retryQueued(itemId)}
                onClear={() => void uncensoredcode.clearQueued()}
                onResume={() => void uncensoredcode.resumeQueue()}
              />

              {utSignInBar && !utSignInBarDismissed && (
                <div className="ut-free-connect-banner" style={{ margin: "0 16px 8px", padding: "8px 12px" }}>
                  <div className="ut-free-connect-banner__copy">
                    <span style={{ fontSize: "12px" }}>
                      Account <strong>{utSignInBar.username}</strong> &middot; Your UncensoredTokens.com Sign-In Key:{" "}
                      <code>{utSignInBar.masked}</code>
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      onClick={() => {
                        setUtUnlock({ providerId: utSignInBar.providerId, reason: "subscription_required" });
                        if (uncensoredcode.client) {
                          void uncensoredcode.client.utEntitlements(utSignInBar.providerId, false).then(setUtEntitlements).catch(() => void 0);
                        }
                      }}
                    >
                      View Key &amp; Subscribe
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      aria-label="Dismiss Sign-In Key reminder"
                      onClick={() => setUtSignInBarDismissed(true)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <Composer
                mode={mode}
                onModeChange={(next) => void uncensoredcode.setMode(next)}
                draft={composerDraft}
                onDraftChange={setComposerDraft}
                onSend={handleSend}
                onCommand={handleComposerCommand}
                onStop={() => void uncensoredcode.stop()}
                running={running}
                waiting={waiting}
                sending={state.sending}
                compacting={state.compacting}
                hasProviders={state.providers.length > 0}
                workspaceReady={Boolean(workspace)}
                canQueue={Boolean(selectedId) && (running || waiting)}
                providers={state.providers}
                usage={state.usage}
                modelInfo={state.modelInfo}
                selectedProviderId={selectedProviderId}
                selectedModelId={selectedModelId}
                onSelectModel={(providerId, modelId) => void uncensoredcode.setModel(providerId, modelId)}
                onSelectLockedModel={(providerId, model) => {
                  setUtUnlock({
                    providerId,
                    modelId: model.id,
                    reason: model.lockReason ?? "subscription_required",
                  });
                  if (uncensoredcode.client) {
                    void uncensoredcode.client.utEntitlements(providerId, false).then(setUtEntitlements).catch(() => void 0);
                  }
                }}
                thinkingLevel={thinkingLevel}
                onThinkingChange={(level) => void uncensoredcode.setThinkingLevel(level)}
                thinkingSupport={thinkingSupport.support}
                thinkingChecking={thinkingSupport.checking}
                onManageProviders={() => handleOpenSettings("providers")}
                modelPickerRequest={modelPickerRequest}
                onAddProvider={() => handleAddProvider()}
                access={session?.access === "full" ? "full" : "ask"}
                onOpenAccess={openPermissions}
                inputRef={composerRef}
              />

              {state.sessionLoading && selectedId && !session && (
                <div className="chat-loading-veil" aria-hidden="true">
                  <Spinner size={18} />
                </div>
              )}
            </main>

            {isCompactMission && missionOpen && <div className="mission-scrim" onClick={closeMission} />}

            <MissionPanel
              open={missionOpen}
              tab={missionTab}
              onTab={setMissionTab}
              onClose={closeMission}
              plan={effectivePlan}
              hasSession={Boolean(selectedId)}
              swarm={session?.swarm ?? summary?.swarm ?? null}
              contextPercent={context.percent}
              contextProps={contextProps}
              changes={sessionChanges.changes}
              changesLoading={sessionChanges.loading}
              changesError={sessionChanges.error}
              changesScope={changesScope}
              onChangesScope={setChangesScope}
              onRefreshChanges={sessionChanges.refresh}
              onUndo={() => void uncensoredcode.undo()}
              onRedo={() => void uncensoredcode.redo()}
              canUndo={canUndo}
              canRedo={canRedo}
              busy={busy}
              sources={sources}
            />
          </div>
        </div>

        <GuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />

        <DeleteSessionDialog
          open={Boolean(sessionDelete)}
          sessions={state.sessions}
          currentSessionId={selectedId}
          initialQuery={sessionDelete?.query}
          onClose={() => setSessionDelete(null)}
          onDelete={async (id) => {
            await uncensoredcode.deleteSession(id);
          }}
        />

        <SkillsDialog
          open={skillsOpen}
          client={uncensoredcode.client}
          session={session}
          workspace={workspace}
          initialCreating={skillsCreating}
          onClose={() => {
            setSkillsOpen(false);
            setSkillsCreating(false);
          }}
          onSetEnabledSkills={uncensoredcode.setEnabledSkills}
          onToast={toastBridge}
        />

        <AgentsDialog
          open={agentsOpen}
          client={uncensoredcode.client}
          session={session}
          onClose={() => setAgentsOpen(false)}
          onStart={uncensoredcode.startSubagent}
          onCancel={uncensoredcode.cancelSubagent}
          onRetry={uncensoredcode.retrySubagent}
          onToast={toastBridge}
        />

        <PermissionsDialog
          open={permissionsOpen}
          session={session}
          permissions={state.config.permissions}
          onClose={() => setPermissionsOpen(false)}
          onSetAccess={(access) => uncensoredcode.setSessionAccess({ access })}
          onSetApprovedTools={(approvedTools) => uncensoredcode.setSessionAccess({ approvedTools })}
          onSetOutsideDirectories={(outsideDirectories) => uncensoredcode.setSessionAccess({ outsideDirectories })}
          onOpenSettings={() => handleOpenSettings("permissions")}
        />

        <FolderPicker
          open={Boolean(folderPicker)}
          client={uncensoredcode.client}
          initialPath={folderPicker?.initialPath}
          onSelect={handleFolderSelected}
          onClose={() => setFolderPicker(null)}
        />

        {settingsOpen && (
          <Settings
            open={settingsOpen}
            initialTab={settingsTab}
            onClose={() => setSettingsOpen(false)}
            providers={state.providers}
            presets={state.presets}
            modelInfo={state.modelInfo}
            config={state.config}
            configHome={state.configHome}
            health={state.health}
            themeMode={themeMode}
            onThemeModeChange={setThemeMode}
            motionPref={motionPref}
            onMotionPrefChange={setMotionPref}
            onUpdateConfig={uncensoredcode.updateConfig}
            onCheckUpdate={() => {
              setSettingsOpen(false);
              void handleCheckUpdate(true);
            }}
            client={uncensoredcode.client}
            onRefreshProviders={uncensoredcode.refreshProviders}
            onEditProvider={handleEditProvider}
            onAddProvider={handleAddProvider}
            onToast={toastBridge}
          />
        )}

        {providerDialog && (
          <ProviderDialog
            open
            provider={providerDialog.provider}
            initialPreset={providerDialog.preset}
            presets={state.presets}
            providers={state.providers}
            client={uncensoredcode.client}
            onClose={() => setProviderDialog(null)}
            onChanged={uncensoredcode.refreshProviders}
            onToast={toastBridge}
          />
        )}

        {utUnlock && uncensoredcode.client && (
          <UtUnlockModal
            api={uncensoredcode.client}
            providerId={utUnlock.providerId}
            modelId={utUnlock.modelId}
            reason={utUnlock.reason}
            entitlements={utEntitlements}
            onRefresh={async () => {
              const client = uncensoredcode.client;
              if (!client) return null;
              const next = await client.utEntitlements(utUnlock.providerId, true);
              setUtEntitlements(next);
              await uncensoredcode.refreshProviders();
              return next;
            }}
            onClose={() => setUtUnlock(null)}
          />
        )}

        <UpdateModal
          open={Boolean(updateModal)}
          update={updateModal}
          onClose={() => setUpdateModal(null)}
          onDismiss={(version) => {
            try {
              localStorage.setItem("uncensoredcode.dismissedUpdate", version);
            } catch {
              void 0;
            }
          }}
        />

        <CommandPalette
          open={palette.open}
          mode={palette.mode}
          sessions={state.sessions}
          onClose={closePalette}
          onChooseCommand={handlePaletteChooseCommand}
          onChooseSession={handlePaletteChooseSession}
          onOpenHelp={() => setPalette({ open: true, mode: "help" })}
        />

        <Toasts toasts={state.toasts} onDismiss={uncensoredcode.dismissToast} />
      </div>
    </MotionContext.Provider>
  );
}
