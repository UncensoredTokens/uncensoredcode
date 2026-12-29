import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  Bot,
  CircleHelp,
  Command,
  Gauge,
  Layers,
  Pencil,
  Plug,
  Rocket,
  ShieldCheck,
  Users,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Modal, cx } from "./ui";

interface GuideSection {
  id: string;
  label: string;
  icon: LucideIcon;
  render: () => ReactNode;
}

function Key({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

function StartGuide() {
  return (
    <>
      <div className="guide-eyebrow">Start here</div>
      <h2 className="guide-title">From an empty folder to a finished task.</h2>
      <p className="guide-lead">
        UncensoredCode is a coding agent that works directly in your project. The top bar stays quiet: it shows the session title,
        workspace and the Context indicator in the top-right corner, and only adds a status when a run needs attention.
      </p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>1. Open your project</h3>
          <p>Start UncensoredCode from the folder you want to work in. The workspace name appears at the top. Use New session to start fresh without changing folders.</p>
        </div>
        <div className="guide-card">
          <h3>2. Describe the outcome</h3>
          <p>Write what you want built, fixed, or explained. Press Enter to send and Shift+Enter for a new line. Stop cancels the current run.</p>
        </div>
        <div className="guide-card">
          <h3>3. Connect a model once</h3>
          <p>Pick any provider from the popup and paste a key for cloud models, or point at a local server. UncensoredTokens is recommended but optional.</p>
        </div>
        <div className="guide-card">
          <h3>4. Stay in control</h3>
          <p>Build asks before edits and commands, Plan proposes before touching code, and approvals always show what the agent wants to do.</p>
        </div>
      </div>
      <div className="guide-callout">
        <Pencil size={16} aria-hidden="true" />
        <div>
          <strong>Changed your mind?</strong> Right-click any message you sent to edit it or retract it and everything after it.
        </div>
      </div>
    </>
  );
}

function ModesGuide() {
  return (
    <>
      <div className="guide-eyebrow">Modes</div>
      <h2 className="guide-title">Build, Plan, or Swarm — one switch, no clutter.</h2>
      <p className="guide-lead">Mode lives beside the model picker under the composer. It applies to the next message in the current session.</p>
      <div className="guide-cards guide-cards-three">
        <div className="guide-card">
          <h3>Build</h3>
          <p>The everyday coding mode. UncensoredCode reads, searches, edits files, runs commands, and can research the public web with search and page fetching. Each privileged action follows your permission settings and can ask for approval.</p>
        </div>
        <div className="guide-card">
          <h3>Plan</h3>
          <p>Read-only research first. The agent studies the project thoroughly, can consult public documentation, and presents a descriptive plan with tasks, files, security risks, and verification steps. The plan stays available as context; choose Build on your next message to implement it.</p>
        </div>
        <div className="guide-card">
          <h3>Swarm</h3>
          <p>For larger goals: the task is split into a dependency graph and parallel workers implement lanes in isolation. Clean results merge automatically; conflicts are surfaced.</p>
        </div>
      </div>
      <div className="guide-section">
        <h3>Switching modes</h3>
        <p>Click Build, Plan, or Swarm in the composer footer. You can also run <code>/build</code>, <code>/plan</code>, or <code>/swarm [goal]</code>.</p>
      </div>
    </>
  );
}

function ProvidersGuide() {
  return (
    <>
      <div className="guide-eyebrow">Providers &amp; models</div>
      <h2 className="guide-title">Bring any model. No lock-in.</h2>
      <p className="guide-lead">UncensoredCode is free and open source, with no telemetry. The provider you choose receives only the requests you send to it.</p>
      <div className="guide-steps">
        <ol>
          <li><strong>Open the provider popup.</strong> Click <em>Choose a provider</em> on the home screen, run <code>/connect</code>, or open the model picker and choose <em>Manage providers</em>.</li>
          <li><strong>Search or filter.</strong> Use All, Cloud, Local, or Connected. Connected providers are pinned first and UncensoredTokens is marked as recommended.</li>
          <li><strong>Paste a key or confirm a local URL.</strong> Cloud providers need an API key. Ollama, LM Studio, llama.cpp, vLLM, Jan, LocalAI, KoboldCpp, and Text Generation WebUI work without a key. A recognised key prefix offers to switch providers automatically.</li>
          <li><strong>Pick a model.</strong> The model picker beside the mode switch changes provider and model for the current session. It also shows context size, pricing, and capabilities.</li>
        </ol>
      </div>
      <div className="guide-callout">
        <Plug size={16} aria-hidden="true" />
        <div>
          <strong>UncensoredTokens is optional.</strong> It is the recommended provider from the same makers as UncensoredCode, with 250+ models and plans starting at $12/month.
          Every other provider and local model works without it.
        </div>
      </div>
      <div className="guide-section">
        <h3>Local servers</h3>
        <p>
          Local presets use OpenAI-compatible endpoints. Start your server first, confirm its URL, and let UncensoredCode probe the model list. Tool-calling quality depends on the model.
        </p>
      </div>
    </>
  );
}

function WorkGuide() {
  return (
    <>
      <div className="guide-eyebrow">Agent work</div>
      <h2 className="guide-title">See what matters. Expand when you want the details.</h2>
      <p className="guide-lead">Agent activity is collapsed into one calm line so the conversation stays focused on the result.</p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Activity summary</h3>
          <p>A finished turn shows counts like “3 files changed · 2 commands · 4 reads”. While working, the line shows the current action beside the mascot and thinking dots.</p>
        </div>
        <div className="guide-card">
          <h3>Expand for details</h3>
          <p>Click the summary line to see grouped Files, Commands, Reads &amp; searches, reasoning, and individual tool details. Diffs stay collapsed until you open a tool.</p>
        </div>
        <div className="guide-card">
          <h3>Approvals</h3>
          <p>When a tool needs permission, an approval card appears below the conversation. Allow once, allow that tool for the whole session, turn on Full Access, or deny. If the model tries to read, write, or search a folder outside the project, a single card for that folder asks you to Allow folder or Deny: allowing gives this session full access to everything inside that folder (listed under Outside folders in Access, where you can revoke it). Full Access skips the outside-folder prompt. /allow, /allow-session, and /deny also work, and /permissions opens the Access popup.</p>
        </div>
        <div className="guide-card">
          <h3>Context</h3>
          <p>The Context indicator in the top-right corner shows how full the context window is. Click it to open Mission → Context, inspect usage, compact, or manage pinned facts.</p>
        </div>
      </div>
    </>
  );
}

function EditRetractGuide() {
  return (
    <>
      <div className="guide-eyebrow">Edit &amp; retract</div>
      <h2 className="guide-title">Your messages are yours to revise.</h2>
      <p className="guide-lead">Right-click any message you sent to open its action menu. The same options are available in the terminal client by right-clicking your message.</p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Edit message</h3>
          <p>Opens an editor with your original prompt. Saving removes that prompt and every later message, then runs the edited prompt again. Press Ctrl/Cmd+Enter to save and resend.</p>
        </div>
        <div className="guide-card">
          <h3>Retract message</h3>
          <p>Removes that prompt and everything after it from the conversation and puts your original text back into the composer so you can edit it and send it again. Nothing is sent until you press send. The menu is available when the session is idle; finish or stop the current run first.</p>
        </div>
      </div>
      <div className="guide-callout guide-callout-warn">
        <ShieldCheck size={16} aria-hidden="true" />
        <div>
          <strong>Retracting does not revert files.</strong> Edits and commands the agent already ran stay in your workspace. Use <code>/undo</code> or Mission → Context → Undo to revert the latest checkpoint when you want the code rolled back too.
        </div>
      </div>
      <div className="guide-section">
        <h3>In the terminal</h3>
        <p>
          Right-click your message in the TUI to open the Message menu. Choose Edit message or Retract message with the arrow keys and Enter, or press <Key>E</Key> or <Key>R</Key>. Esc closes the menu.
        </p>
      </div>
    </>
  );
}

function ContextPlanGuide() {
  return (
    <>
      <div className="guide-eyebrow">Context &amp; plans</div>
      <h2 className="guide-title">Long sessions stay coherent.</h2>
      <p className="guide-lead">UncensoredCode keeps the useful parts of a long conversation in view and keeps the latest plan available as context.</p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Automatic compaction</h3>
          <p>As the context fills, older turns are summarised into a structured handoff with goals, decisions, files, changes, tests, and open tasks. Recent turns and pinned facts stay intact.</p>
        </div>
        <div className="guide-card">
          <h3>Manual compaction</h3>
          <p>Run <code>/compact</code> or <code>/compact focus on the API changes</code> when you want to steer what is kept. Compaction records are inspectable from Mission → Context.</p>
        </div>
        <div className="guide-card">
          <h3>Plans</h3>
          <p>In Plan mode the agent presents a plan with tasks and acceptance criteria without pausing for approval. Send another Plan-mode message to revise it, or switch to Build and send your next message to execute it.</p>
        </div>
        <div className="guide-card">
          <h3>Mission panel</h3>
          <p>The Mission button appears in the top bar only when there is a plan, swarm, or context panel to open. It stays closed by default so the workspace remains quiet.</p>
        </div>
      </div>
    </>
  );
}

function SafetyGuide() {
  return (
    <>
      <div className="guide-eyebrow">Files &amp; safety</div>
      <h2 className="guide-title">Useful autonomy, with a way back.</h2>
      <p className="guide-lead">Permissions decide what the agent may do without asking. Checkpoints give you a way to undo what it did.</p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Permissions</h3>
          <p>Open Settings → Permissions to set each tool to Allow, Ask, or Deny. Read, file search, web search, web page reading, write, edit, and shell commands are controlled separately. Web tools send search queries to DuckDuckGo (with Bing fallback) and request pages directly; page content is treated as untrusted and private and local network addresses are blocked.</p>
        </div>
        <div className="guide-card">
          <h3>Checkpoints</h3>
          <p>Every run snapshots the workspace before changing it. This works in git repositories, empty repos, dirty checkouts, and plain folders using an isolated shadow repository.</p>
        </div>
        <div className="guide-card">
          <h3>Undo &amp; redo</h3>
          <p>Run <code>/undo</code> to restore the latest checkpoint and remove the messages from that run. <code>/redo</code> reapplies it. Undo history is kept per session.</p>
        </div>
        <div className="guide-card">
          <h3>Your data</h3>
          <p>Sessions, settings, provider configuration, and checkpoints stay in your local UncensoredCode home. There is no hosted account and no telemetry.</p>
        </div>
      </div>
    </>
  );
}

function SwarmGuide() {
  return (
    <>
      <div className="guide-eyebrow">Swarm</div>
      <h2 className="guide-title">Parallel workers for bigger goals.</h2>
      <p className="guide-lead">Swarm mode plans a task graph, runs independent lanes at the same time, and lands the combined result.</p>
      <div className="guide-steps">
        <ol>
          <li><strong>Describe the goal.</strong> Switch to Swarm and send the outcome you want. A planner breaks it into tasks, files, acceptance criteria, and dependencies.</li>
          <li><strong>Workers run in isolation.</strong> Each worker gets its own worktree. Non-git folders, empty repositories, and dirty git workspaces use a temporary shadow repository instead.</li>
          <li><strong>Results are merged.</strong> Clean lanes are integrated automatically. Conflicts are reported instead of being silently resolved, so you can decide what to keep.</li>
          <li><strong>Retry safely.</strong> Starting another swarm replaces the old failure state immediately; stale errors do not linger over a retry.</li>
        </ol>
      </div>
      <div className="guide-section">
        <h3>Good swarm goals</h3>
        <p>Independent features, parallel test coverage, multi-file refactors with clear ownership, and research lanes that can run side by side. Keep one clear outcome per swarm.</p>
      </div>
    </>
  );
}

function AgentsQueueGuide() {
  return (
    <>
      <div className="guide-eyebrow">Subagents, skills &amp; queue</div>
      <h2 className="guide-title">Delegate work. Keep the queue in view.</h2>
      <p className="guide-lead">Subagents work in their own fresh context, skills carry reusable instructions, and queued follow-ups stay pinned at the bottom of the conversation.</p>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Subagents</h3>
          <p>
            The main agent can delegate through its <code>subagent</code> tool, or run <code>/agents</code> to manage agents yourself. Research agents are read-only
            (read, glob, grep, web_search, web_fetch). Workspace agents can edit under the session&rsquo;s normal permissions. They cannot delegate further. Only each final report returns
            to the parent; open <em>Open agents</em> or press Enter in <code>/agents</code> to read the full transcript, stop a running agent, or retry one.
          </p>
        </div>
        <div className="guide-card">
          <h3>Skills</h3>
          <p>
            Run <code>/skills</code> and press <code>n</code> to create one. Paste a complete <code>SKILL.md</code> with optional frontmatter, or type a single-line
            starter name. In the terminal press <code>Ctrl+S</code> to save and enable it; Tab switches between user and project scope.
          </p>
        </div>
        <div className="guide-card">
          <h3>Message queue</h3>
          <p>
            Send a follow-up while a run or approval is active and it waits in a pinned dock above the composer. Each row moves from <em>Queued</em> to <em>Sending</em>,
            then stays as <em>Sent</em> until you clear it. Sent rows survive reloads and session switches; queued rows start automatically after the current run.
          </p>
        </div>
      </div>
      <div className="guide-section">
        <h3>Queue controls</h3>
        <p>
          Stop cancels the active run and marks remaining queued messages as cancelled. Failed or cancelled rows can be retried at the end of the queue. In the terminal,
          run <code>/queue</code> for the full list with remove, retry, clear, and resume controls; the desktop dock has the same actions inline. After a daemon restart,
          paused queued messages stay visible and wait for <em>Resume queue</em>.
        </p>
      </div>
    </>
  );
}

function CommandsGuide() {
  const commands: Array<[string, string]> = [
    ["/connect [provider]", "Open the provider popup or jump to a preset"],
    ["/model [filter]", "Open the model picker"],
    ["/delete [search]", "Delete a recent conversation (Del shortcut in the popup)"],
    ["/rename <title>", "Rename the current session"],
    ["/queue [clear|resume|remove|retry]", "Manage queued follow-up messages"],
    ["/agents [task]", "Open the subagent manager or start a research subagent"],
    ["/skills [paste|new|enable|disable]", "Paste a SKILL.md, create, or enable reusable skills"],
    ["/plan, /build, /swarm [goal]", "Switch mode or start a swarm"],
    ["/compact [instructions]", "Summarise older context"],
    ["/undo, /redo", "Restore or reapply the latest checkpoint"],
    ["/reasoning", "Show or hide reasoning sections"],
    ["/details", "Expand or collapse tool details by default"],
    ["/animations [level]", "Cycle Full, Reduced, or Off motion"],
    ["/settings [tab]", "Open settings (providers, models, general, permissions, appearance)"],
    ["/permissions [ask|full]", "Open the session Access popup or switch between Ask and Full Access"],
    ["/new, /sessions", "Start a new session or search sessions"],
    ["/help", "Open the command guide"],
  ];
  return (
    <>
      <div className="guide-eyebrow">Commands &amp; shortcuts</div>
      <h2 className="guide-title">Everything is one keystroke away.</h2>
      <p className="guide-lead">There is no permanent command strip. Use the palette or type a slash command when you need one.</p>
      <div className="guide-keys">
        <span><Key>Ctrl/Cmd</Key> + <Key>K</Key> search sessions and open the command palette</span>
        <span><Key>/</Key> grouped slash commands inside the composer</span>
        <span><Key>Ctrl/Cmd</Key> + <Key>N</Key> new session</span>
        <span><Key>F1</Key> open this guide</span>
      </div>
      <div className="guide-table" role="table" aria-label="Common commands">
        {commands.map(([command, description]) => (
          <div key={command} className="guide-table-row" role="row">
            <code>{command}</code>
            <span>{description}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function SettingsGuide() {
  return (
    <>
      <div className="guide-eyebrow">Settings &amp; troubleshooting</div>
      <h2 className="guide-title">When something needs changing.</h2>
      <div className="guide-cards">
        <div className="guide-card">
          <h3>Providers &amp; models</h3>
          <p>Settings → Providers edits, tests, or removes provider connections. Settings → Models manages the model catalog for each provider.</p>
        </div>
        <div className="guide-card">
          <h3>Appearance</h3>
          <p>Choose Full, Reduced, or Off motion. Reduced keeps the mascot still and calms transitions; Off removes animation while keeping progress readable.</p>
        </div>
        <div className="guide-card">
          <h3>Connection trouble</h3>
          <p>The sidebar stays quiet while the daemon is healthy and shows “Reconnecting…” only when the event stream drops. Start the daemon with <code>bun run daemon</code> or rerun <code>uncensoredcode</code>.</p>
        </div>
        <div className="guide-card">
          <h3>Version &amp; home folder</h3>
          <p>The version and daemon home moved out of the sidebar. You can find them in Settings → About whenever you need diagnostics.</p>
        </div>
      </div>
      <div className="guide-callout">
        <CircleHelp size={16} aria-hidden="true" />
        <div>
          <strong>Terminal help.</strong> Run <code>/help</code> or press <Key>?</Key> in the TUI for the terminal command reference, including right-click edit and retract.
        </div>
      </div>
    </>
  );
}

const SECTIONS: GuideSection[] = [
  { id: "start", label: "Start here", icon: Rocket, render: StartGuide },
  { id: "modes", label: "Modes", icon: Layers, render: ModesGuide },
  { id: "providers", label: "Providers & models", icon: Plug, render: ProvidersGuide },
  { id: "work", label: "Agent work", icon: Activity, render: WorkGuide },
  { id: "edit", label: "Edit & retract", icon: Pencil, render: EditRetractGuide },
  { id: "context", label: "Context & plans", icon: Gauge, render: ContextPlanGuide },
  { id: "safety", label: "Files & safety", icon: ShieldCheck, render: SafetyGuide },
  { id: "swarm", label: "Swarm", icon: Users, render: SwarmGuide },
  { id: "agents", label: "Agents & queue", icon: Bot, render: AgentsQueueGuide },
  { id: "commands", label: "Commands & shortcuts", icon: Command, render: CommandsGuide },
  { id: "settings", label: "Settings & help", icon: Wrench, render: SettingsGuide },
];

export function GuideDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [active, setActive] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    contentRef.current?.scrollTo({ top: 0 });
  }, [active, open]);

  const section = SECTIONS[active] ?? SECTIONS[0];

  return (
    <Modal open={open} onClose={onClose} title="How UncensoredCode works" subtitle="The full desktop and terminal guide" size="xl" className="guide-modal">
      <div className="guide-layout">
        <nav className="guide-nav" aria-label="Guide sections">
          {SECTIONS.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={cx("guide-nav-item", index === active && "is-active")}
                onClick={() => setActive(index)}
                aria-current={index === active ? "page" : undefined}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="guide-content" ref={contentRef}>
          {section.render()}
          <div className="guide-pager">
            <button type="button" className="btn btn-secondary btn-sm" disabled={active === 0} onClick={() => setActive((value) => Math.max(0, value - 1))}>
              Previous
            </button>
            <span>
              {active + 1} / {SECTIONS.length}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={active === SECTIONS.length - 1}
              onClick={() => setActive((value) => Math.min(SECTIONS.length - 1, value + 1))}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default GuideDialog;
