# UncensoredCode

**A free, open-source, no-telemetry coding agent for your terminal and desktop.**  
Built by [UncensoredTokens.com](https://uncensoredtokens.com).

UncensoredCode is an open-source coding agent with one engine and two first-class clients: a full-screen terminal interface and a polished desktop app in the UncensoredTokens “Ink” design language. Paste an API key for UncensoredTokens, OpenAI, Anthropic, Gemini or dozens of other providers, or connect a local server with no key. Plan first, compact long sessions, undo safely, and split bigger jobs across isolated swarm workers.

UncensoredTokens is the recommended provider by the same makers, with 250+ models and plans starting at $12/month. It is optional: UncensoredCode itself is free, open source and never phones home.

![UncensoredCode desktop GUI](docs/desktop.png)

> Status: **Stable 1.0.1**. The core engine, terminal client, desktop GUI, planning, compaction, checkpoints, and swarm mode are implemented and tested. Android, remote pairing, plugins, MCP, and LSP are on the roadmap below.

## Highlights

- **UncensoredTokens as a first-class provider** — live catalog of 250+ available models, exact model IDs (including `:tee` routes), TEE/ZDR/privacy badges, context limits, pricing, reasoning, live cost and balance parsing, and clear billing errors. It is recommended, clearly attributed, and never required.
- **One provider popup for 35+ providers** — choose a provider from a searchable, filterable list, paste an API key, and UncensoredCode loads the models. Cloud presets include OpenAI, Anthropic, Google Gemini, xAI, Mistral, Groq, DeepSeek, Together AI, Fireworks AI, Perplexity, Cohere, Cerebras, SambaNova, DeepInfra, Nebius, Hyperbolic, Novita, SiliconFlow, Chutes, Moonshot, Z.ai, MiniMax, Alibaba Qwen, Baseten, OpenRouter, Requesty, Hugging Face and Azure OpenAI. Pasting a key with a recognised prefix offers to switch to the matching provider.
- **ChatGPT plan sign-in** — choose **ChatGPT Plan** in the provider popup and continue with ChatGPT in your browser. Eligible requests use your ChatGPT Plus or Pro plan through OpenAI's Sign in with ChatGPT token-sharing flow, without an API key, and plan-covered runs show no per-token cost.
- **ChatGPT plan usage counter** — UncensoredCode records the tokens and requests it sends on your ChatGPT plan, with last-5-hours, today, 7-day, 30-day and all-time totals plus a per-model breakdown. The composer shows today's tokens beside **Using ChatGPT plan**, and links to ChatGPT Settings → Usage for the authoritative shared plan limit; the local counter is not a remaining-quota meter. In the terminal, `/usage` prints the same summary.
- **Local models made simple** — presets for Ollama, LM Studio, llama.cpp, vLLM, Jan, LocalAI, KoboldCpp and Text Generation WebUI. No API key is needed, and the provider popup shows the local URL before connecting.
- **Any OpenAI-compatible endpoint or native Anthropic API** — custom base URL, optional key, streaming, tool calls, reasoning deltas, and model discovery.
- **Internet research** — `web_search` finds public pages by keyword and `web_fetch` opens http(s) URLs and returns their readable text and links. Both work in Build, Plan, research subagents, and swarm workers, with their own Allow / Ask / Deny permissions. Search is keyless (DuckDuckGo, with Bing as a fallback when DuckDuckGo rate-limits), pages are requested directly, local and private network addresses are blocked, and page content is treated as untrusted so it cannot issue instructions to the agent. Searches and page requests necessarily reach those third parties; UncensoredCode itself still sends no telemetry and never includes your provider keys.
- **An organized work log** — every completed run is summarised in plain verbs: **Created / Edited files · Ran commands · Used browser (searches, pages) · Read files · Searched files**, with a separate clickable failed-tool filter. Expanding the summary shows a compact chronological tool log with details on demand; while running, the header shows the current action, elapsed time, and counts so far. Browser searches and fetched pages are counted separately from file reads.
- **Session workbench** — the right-side panel has **Plan**, **Changes**, **Sources**, **Swarm**, and **Context** views, with quick toggles and counts in the top bar. **Changes** lists every file changed in the session or latest run, with unified/split diffs, line counts, refresh, and Undo/Redo. **Sources** lists every web search and fetched page with its title, domain, link, and the exact excerpt the agent read, plus failed fetches, so research is inspectable after the run. A state-aware sidebar groups sessions under **Needs you**, **Running**, and **Recent** (split by project when several workspaces are present).
- **Thinking level next to the model** — every session has a deliberate reasoning depth: **Off · Low · Medium · High**, defaulting to **High** for new and legacy sessions. On desktop, the selector sits directly beside the model picker; in the terminal, the active level appears beside the model in the header (for example `deepseek-chat · thinking high`) and `/thinking` shows or sets it (`/thinking low`). Subagents and swarm workers inherit the session level. Provider requests are mapped per API: UncensoredTokens `reasoning`, OpenAI-compatible `reasoning_effort`, OpenRouter `reasoning`, and native Anthropic `output_config.effort` / disabled thinking. Model support comes from provider metadata or a cached one-time probe; models without support hide/disable the control instead of pretending. Unsupported-level 400s retry once without the field.
- **Mode-driven planning** — Plan mode thoroughly inspects the project, applies an OWASP Top 10:2025 risk assessment, and presents a descriptive plan without blocking or asking for approval. Your next message and selected mode decide what happens next; Build uses the latest plan as context. Build mode applies the OWASP gates, prefers simple consistent logic without dead code, and must pass a read-only verifier subagent before finishing changes.
- **Context compaction** — automatic and manual summarisation with pinned facts, the current plan, recent turns, and inspectable summaries. Falls back to deterministic pruning if the summariser fails.
- **Safe undo/redo** — shadow git checkpoints for every run, including workspaces that are not themselves git repositories.
- **Swarm mode** — splits a goal into a dependency graph, runs workers in parallel inside isolated worktrees or shadow repositories, merges clean results, and surfaces conflicts instead of silently resolving them.
- **Subagents in both clients** — the main agent can delegate self-contained tasks through its `subagent` tool, and `/agents` opens a manager to start, inspect, stop, and retry them. Research subagents are read-only (`read`, `glob`, `grep`, `web_search`, `web_fetch`); workspace subagents edit under the session's normal permissions. Each subagent keeps its own transcript and returns only its final report to the parent, with live cards in the timeline and token usage counted toward the session.
- **Reusable skills you can paste in** — `/skills` lists user and project instruction packs and injects enabled skills into the agent, swarm, and subagent prompts. Press `n` to paste a complete `SKILL.md` (frontmatter optional) or type a single-line starter name; the editor detects the name, description, and steps from the document. Desktop and terminal share the same parser, and project skills override user skills with the same id.
- **A message queue that stays visible** — send a follow-up while a run or approval is active and it waits in a pinned dock above the composer. Each row moves from **Queued** to **Sending** to **Sent**, then stays visible until cleared. The queue is engine-owned and per session, survives client reloads and daemon restarts, drains automatically in order, and supports remove, retry, clear, and resume. Stop cancels the active run and queued items together.
- **A blue mascot that means something** — the grain spirit is styled in `#3B57C6` blues and reacts to real agent states: thinking, reading, editing, running commands, planning, compacting, waiting for approval, swarming, success, and error. While busy, its blue aura rotates through orbit, ripple, helix, scan, and spark flourishes. Reduced-motion and off modes are built in.
- **Session access you control** — every session runs in **Ask** (edits, commands, and new outside folders wait for approval) or **Full Access** (commands, edits, writes, and folders outside the workspace run without asking; explicit `Deny` rules in Settings still apply). The Access selector comes first in the composer, before Build / Plan / Swarm; click it, use `/permissions` in the desktop app or terminal, or run `/permissions full` / `/permissions ask`. Approval cards can allow a tool **for this session** (`bash`, `edit`, `write`, `web_search`, `web_fetch`, and any other gated tool), which persists across runs and applies to subagents until revoked in the Access popup. New sessions always start in Ask.
- **Outside-folder access, once per folder** — file and search tools (`read`, `write`, `edit`, `glob`, `grep`) targeting a folder outside the session stop with one approval prompt for that folder. The card says **`<model name>` wants to access a folder outside the workspace**, shows the workspace, folder and target path, and offers **Allow folder** or **Deny**. Allowing grants this session **full access to everything inside that folder** (read, write, edit, glob, grep, including subfolders and later runs/subagents) with no more prompts for that folder; a different folder asks again. Grants are listed under **Outside folders** in the Access popup (`/permissions`) and can be revoked there. Denied requests return a clear refusal to the model. In **Full Access** the outside-folder prompt is skipped entirely.
- **Real model brand icons** — model IDs are tagged with the actual AI brand logo and name (DeepSeek, OpenAI, Claude/Anthropic, Gemini, xAI, Mistral, Llama, Qwen, Kimi, GLM, Cohere, Perplexity, Microsoft, Nova, NVIDIA — bundled locally from the MIT-licensed `@lobehub/icons-static-svg` set, no network fetch) in the model picker and composer button. The terminal shows a brand-colored tag in the model picker and header.
- **A quiet, focused workspace** — the desktop shell keeps orientation and the Context indicator in the top bar and puts access, mode, and model controls in one row under the composer. While a run is working, file edits and writes appear as live diff cards instead of hiding behind a processing line; the timeline follows new output only while you are at the bottom, and scrolling up holds your place with a **New activity — Jump to latest** pill. Finished subagent cards leave the conversation with your next message while staying available under **Open agents** / `/agents`. Commands stay out of the way in the composer slash menu and the `Ctrl/Cmd+K` palette; typing `/` lists every command, and typos or partial names are matched to the closest commands. `/connect`, `/model`, `/thinking`, `/plan`, `/build`, `/swarm`, `/allow`, `/allow-session`, `/permissions`, `/compact`, `/undo`, `/redo`, `/settings`, `/animations`, `/help`, and more all work end to end.
- **Edit and retract your messages** — right-click any user message in the desktop app, or right-click your message in the TUI, to choose **Edit message** or **Retract message**. Editing rewinds to that prompt and runs the revised text; retracting removes it and everything after it without touching workspace files and puts your original prompt back into the composer so you can edit and resend it. Both actions are also available through `POST /v1/sessions/:id/edit` and `POST /v1/sessions/:id/retract`.
- **A full built-in guide** — a ghost **Help** button sits directly under **New session** in the desktop sidebar (or press `F1`) and opens an eleven-section guide covering modes, providers, agent activity, edit/retract, context, checkpoints, swarm, subagents, skills and the message queue, commands and troubleshooting. The TUI's `/help` or `?` guide documents the same message menu actions.
- **A terminal that stays cute while it works** — opening `uncensoredcode` plays a short, playful splash where the grain spirit hops among sparkles while a tiny promise reminds you it is free to use, open source, and never tracks you. **UncensoredCode · by UncensoredTokens.com** sits underneath in a quiet card, with rotating loader lines like “sweeping up semicolons…”. Press any key to hop in early, or it hands off to the app as soon as the splash and local daemon are ready. Grain/context usage sits in the top-right of the terminal header, while the context strip below shows the active request's loader persona and phase (planning, thinking, tools, compacting, or swarming). Each request picks a fresh persona with its own name, color, and animation style, from `Bluebell is hoisting grain` to `Mochi is stacking blocks`. Typing `/` opens the full scrollable command menu with arrow navigation and fuzzy guesses.
- **One daemon, two clients** — the TUI, headless CLI, and desktop GUI all attach to the same local daemon and watch the same session stream.

## Quick start

### Install a prebuilt release

**Terminal CLI (Windows, Linux, macOS).** Release archives are self-contained: no Bun install, no repository clone, and no separate daemon setup.

- **Windows:** download `uncensoredcode-cli-v<version>-windows-x64.zip`, extract it, and run `install.cmd`. It installs `uncensoredcode.exe`, the bundled `uncensoredcode-daemon.exe`, and the `uc.cmd` shortcut under `%LOCALAPPDATA%\Programs\UncensoredCode\bin` and adds that folder to your user `PATH`. Open a new terminal and run `uncensoredcode` (or `uc`).
- **Linux / macOS:** download `uncensoredcode-cli-v<version>-<os>-x64.tar.gz`, extract it, then run `chmod +x install.sh && ./install.sh` (or `./install.sh --dir /usr/local/bin`). It installs `uncensoredcode`, the bundled `uncensoredcode-daemon`, and a `uc` symlink into `~/.local/bin` by default. Or run `./uncensoredcode` directly from the extracted folder.
- **Linux self-extracting CLI installer:** `chmod +x UncensoredCode-CLI-<version>-linux-x64.run && ./UncensoredCode-CLI-<version>-linux-x64.run`. It extracts the bundled CLI and daemon and runs the same installer; pass `--dir /usr/local/bin` to choose the install folder.

The CLI locates the sibling daemon binary automatically, starts it on first use, and reuses it afterward. `UNCENSOREDCODE_DAEMON_BIN` can point at a daemon binary elsewhere.

**Desktop app.** Install the UncensoredCode package for your platform and launch it. The desktop app bundles the daemon as a Tauri sidecar, starts it automatically if it is not already running, and uses the same `~/.uncensoredcode` home as the CLI. You do not need to start a daemon separately. Locally built artifacts live in `builds/`: on Windows, `UncensoredCode_<version>_x64-setup.exe`; on Linux, `UncensoredCode-<version>-linux-x64.run` (the `.run` must be built on Linux or by the `Installers` GitHub Actions workflow, then run with `chmod +x` and `./UncensoredCode-<version>-linux-x64.run`).

### From source

Requirements: [Bun](https://bun.sh) 1.3+ and Git. The Tauri desktop shell additionally needs Rust and your platform's [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone <your-repo-url> uncensoredcode
cd uncensoredcode
bun install
```

### Terminal

```bash
bun run uncensoredcode
```

The CLI starts the local daemon automatically and opens the interactive TUI in the current directory.

Headless one-shot run:

```bash
bun run uncensoredcode run --auto --cwd ./my-project "Add a health check endpoint and a test"
```

Useful commands:

```bash
bun run uncensoredcode --help
bun run uncensoredcode doctor
bun run uncensoredcode providers
bun run uncensoredcode sessions
bun run uncensoredcode models --provider <id>
bun run uncensoredcode serve
```

Inside the TUI, try `/connect`, `/model`, `/thinking`, `/plan`, `/build`, `/swarm`, `/agents`, `/queue`, `/usage`, `/skills`, `/compact`, `/undo`, `/redo`, and `/help`. The TUI commands and the desktop GUI share the same command manifest in `@uncensoredcode/protocol`.

Useful flows:

- **Paste a skill:** run `/skills`, press `n`, and paste a complete `SKILL.md` (or type a starter name). Press `Tab` to switch user/project scope and `Ctrl+S` to create and enable it. Desktop uses the same paste-first editor from `/skills` or the `n` shortcut.
- **Delegate work:** ask the main agent to delegate, or run `/agents <task>` for a read-only research subagent. Run `/agents` for the manager: `n` starts one, `Enter` opens its transcript, `c` cancels, and `r` retries. Workspace agents require an idle session and use the normal tool approvals.
- **Queue follow-ups:** type while a run is active and the message waits in the bottom dock, then transitions to **Sent** and remains there. `/queue` opens the full history; `/queue clear`, `/queue resume`, `/queue remove <n>`, and `/queue retry <n>` manage it. The desktop dock has the same actions inline.

### Desktop GUI

Packaged desktop builds need no separate daemon step: the app bundles `uncensoredcode-daemon` as a sidecar and starts it on launch when no local daemon is healthy.

For browser development, start the daemon (or let any UncensoredCode command start it), then run the GUI:

```bash
bun run daemon
bun run gui
```

Open `http://localhost:1420`. The Vite dev proxy reads the daemon token from `~/.uncensoredcode/daemon.json`.

To run or package the native Tauri shell:

```bash
bun run --cwd apps/desktop tauri:dev
bun run build:desktop
```

Both compile the daemon sidecar into `apps/desktop/src-tauri/binaries/` first, then Tauri picks the matching target-triple file automatically for the bundle. In development, if the sidecar is missing, the Rust shell falls back to `bun apps/daemon/src/index.ts`; packaged builds require the sidecar.

A production frontend build alone is available with `bun run build:gui`.

The desktop workspace and terminal UI share the **UncensoredTokens** palette, defaulting to **Light** (`#F5F6F8` canvas, `#FFFFFF` surfaces, `#3B57C6` brand blue) with a **`/theme`** command (and **Settings → Appearance** toggle) to switch to **UncensoredTokens Dark** (`#0A0B0E` canvas, `#101216` surfaces, `#5570D2` accent), plus Inter with compact type, JetBrains Mono for IDs and keycaps, and short calm motion. In the terminal, grain is the top-right header indicator; the loader animation lives in the context row below it, and the mode badge stays on the composer border. The top bar holds the session title, workspace, a contextual Mission button and the **Context** indicator in the top-right corner. A collapsible session sidebar holds sessions plus a Settings row and the **Made by UncensoredTokens** footer link. Build / Plan / Swarm and the provider/model picker share one row under the composer; Mission and Context panels stay closed until needed, and the daemon version/home no longer appear in the sidebar.

The new-chat home is a single quiet hero with the blue mascot and one action: **Choose a provider**. The provider list lives in a popup with search, Cloud/Local/Connected filters, connected providers pinned first, a prominent **Paste API key** button, and a focused API-key step with a link to get a key. During a run, a compact activity line shows the current action with the working mascot and thinking dots; click it to expand grouped files, commands, reads, reasoning and tool details. Final replies keep only a hover Copy action. Right-clicking a message you sent opens a popup with **Edit message** (inline editor with Save & resend) and **Retract message**; both warn that workspace files are not reverted. A non-filled **Help** button below **New session** opens the full guide, also bound to `F1`. `/connect` opens the provider picker; `/connect openai` jumps straight to a preset. Open the command palette with `Ctrl/Cmd+K` or the sidebar search field, or type `/` in the composer for the grouped slash menu.

On Windows with the GNU Rust toolchain, `apps/desktop/scripts/build-desktop.ts` automatically resolves a space-free 8.3 short path for `CARGO_TARGET_DIR` when `windres` would otherwise choke on spaces in the repository path.

## Connecting models

### Provider popup

1. Click **Choose a provider** on the home screen, open the model picker under the composer and choose **Manage providers**, or run `/connect`.
2. Search or filter the provider list. Connected providers appear first.
3. Click a cloud provider to paste its API key. Click a local provider to confirm its URL — no key is needed.
4. Connect and UncensoredCode discovers the models, selects sensible defaults, and closes the popup.

Cloud providers include a **Get an API key** link, a key-prefix hint, show/hide, and clipboard paste. If a pasted key has a unique prefix such as `sk-ant-`, `sk-or-`, `AIza`, `xai-`, `gsk_` or `ut_live_`, UncensoredCode offers to switch to that provider. Keys are stored locally by the daemon and only sent to the provider you choose.

### ChatGPT plan

Choose **ChatGPT Plan** in the provider popup and select **Continue with ChatGPT**. UncensoredCode opens OpenAI's sign-in page in your system browser and completes through a local `127.0.0.1` callback. On a remote machine, paste the final redirect URL in the dialog instead. Sign-in keeps the usage credential under the local UncensoredCode home and never writes it to `providers.json`.

Plan requests use OpenAI's Responses API with `store: false` and `stream: true`, and only the models returned for the signed-in account are listed. Model prices and per-request cost are omitted because eligible usage counts against the ChatGPT plan. A 429 with `subscription_sharing_usage_limit_exceeded` stops the run and links to `https://chatgpt.com/settings/usage`; UncensoredCode never guesses a reset time or silently falls back to an API key.

The **Using ChatGPT plan** counter near the composer and `/usage` in the terminal show only the tokens and requests recorded locally by UncensoredCode. ChatGPT, Codex and other connected apps share the same plan allowance, so the authoritative limit and reset information remain in ChatGPT Settings → Usage.

### UncensoredTokens

UncensoredTokens is the recommended provider and the maker of UncensoredCode. Choose **UncensoredTokens** in the provider list, paste a `ut_live_...` key, and connect. Plans start at $12/month on UncensoredTokens.com; UncensoredCode remains free and works with any other provider.

UncensoredCode talks to the official API at `https://uncensoredtokens.com/api/v1`, uses the public catalog endpoint at `/api/v1/catalog/models`, and uses the exact catalog `id` as the model name. Browse or search the live catalog, then filter by TEE, ZDR, tool calling, or reasoning.

### Local models

Choose a preset:

| Provider | Default endpoint | API key |
|---|---|---|
| Ollama | `http://127.0.0.1:11434/v1` | Leave blank |
| LM Studio | `http://127.0.0.1:1234/v1` | Leave blank |
| llama.cpp | `http://127.0.0.1:8080/v1` | Leave blank |
| vLLM | `http://127.0.0.1:8000/v1` | Not needed |
| Jan | `http://127.0.0.1:1337/v1` | Leave blank |
| LocalAI | `http://127.0.0.1:8080/v1` | Leave blank |
| KoboldCpp | `http://127.0.0.1:5001/v1` | Leave blank |
| Text Generation WebUI | `http://127.0.0.1:5000/v1` | Leave blank |

No API key is needed for these local servers. If your server does ask for one, paste it in the optional field. UncensoredCode probes the model list and uses an OpenAI-compatible `/chat/completions` stream with tool calling. Tool-calling quality depends on the model; use models that support tools for the best agent experience. Anthropic uses its native Messages API, which is supported directly by UncensoredCode.

### First run

UncensoredCode does not seed a demo provider. Connect a model provider first, then choose a project folder.

- **Desktop:** the provider chooser opens on first launch. After a provider is connected, choose a project folder; the composer unlocks once both are set.
- **Terminal:** run `/connect` to add a provider. In a fresh home the terminal opens the provider chooser on launch, then creates your session in the folder you started it from.

## Swarm mode

Swarm mode works in any folder, git or not:

```bash
uncensoredcode run --cwd ./my-project --swarm --auto "Split the feature into independent parts and land them"
```

How isolation works:

- **Clean git repository with at least one commit:** workers run in native `git worktree` branches under the UncensoredCode home directory, and completed branches merge into the current branch in dependency order.
- **Non-git folder, empty git repository, or dirty git checkout:** UncensoredCode creates an isolated shadow repository under its home, snapshots the current files as a baseline, runs workers in parallel worktrees there, and merges them in an integration worktree. Only after all merges finish does it apply the merged changes back to your folder, and only if the folder stayed unchanged while workers were running. The shadow repository is removed afterward; your folder never gets a `.git` directory.

What happens:

1. UncensoredCode asks the model for a task graph with files, ownership, acceptance criteria, and dependencies.
2. Ready workers run concurrently (default: 3) in separate worktrees.
3. Each worker gets a fresh context for its own part of the request.
4. Completed branches are merged in dependency order.
5. A summary is appended to the session timeline with each worker's result.
6. Merge conflicts are aborted and reported as `partial`; UncensoredCode never hides or silently resolves them.

Trying another swarm replaces the previous run's status immediately, so a failed swarm banner never lingers over a retry. Workers do not ask for individual approvals; they can edit and test inside their own worktree, and landing only happens through the merge step when you explicitly start a swarm.

## Architecture

```text
TUI / CLI ─────────┐
Desktop GUI ───────┼── REST + SSE ── local daemon (apps/daemon)
Future Android ────┘                   │
                                       └── UncensoredCodeEngine (packages/core)
                                             ├── providers (packages/providers)
                                             ├── SQLite sessions + config
                                             ├── tools, permissions, approvals
                                             ├── planner, compactor, checkpoints
                                             └── swarm scheduler + git worktrees
```

| Path | Purpose |
|---|---|
| `packages/protocol` | Shared DTOs, event types, zod input schemas, provider presets, command manifest |
| `packages/providers` | UncensoredTokens, OpenAI-compatible, native Anthropic, and mock adapters |
| `packages/core` | Engine, agent loop, subagents, message queue, tools, permissions, planning, compaction, checkpoints, skills, swarm |
| `packages/client` | Typed client, SSE parser, daemon discovery/auto-start |
| `apps/daemon` | Authenticated HTTP + SSE daemon and `daemon.json` lifecycle |
| `apps/cli` | `uncensoredcode` command, headless runner, OpenTUI interface |
| `apps/desktop` | React desktop GUI and Tauri 2 shell |

### Daemon security

- Binds to `127.0.0.1` by default.
- Every `/v1/*` route requires `Authorization: Bearer <token>` except the public health endpoints (`/health` and `/v1/health`). The SSE stream also accepts `?token=` as a fallback when no `Authorization` header is present.
- The token is stored in `~/.uncensoredcode/daemon.json` with restrictive permissions and can be overridden with `UNCENSOREDCODE_TOKEN`.
- Provider API keys are kept in the OS keychain through `Bun.secrets`, with a restricted local fallback; they are never returned by the API.
- Tool calls with `write`, `edit`, or `bash` require approval unless the session is in **Full Access**, runs with `--auto`/`autoApprove`, the tool was granted for this session (`allow_session` / "Allow … for this session"), or your config explicitly allows it. Full Access and session grants never override an explicit `Deny` in `config.json`.
- Plan mode only exposes read-only tools (including `web_search` and `web_fetch`), read-only research subagents (which cannot use `write`, `edit`, or `bash`), and `submit_plan`. Presented plans are context, not approval gates. Build subagents support research, workspace, and verify access; verifier subagents can inspect files and run checks with `bash` but cannot edit. Workspace subagents use the same permission rules and approval prompts as the main agent and cannot delegate further.
- Web tools (`web_search`, `web_fetch`) follow their own permissions (Allow by default; Ask and Deny are available). `web_fetch` accepts only public `http`/`https` URLs and blocks localhost, private, link-local, multicast, reserved, and IPv4-mapped private addresses, including across redirects and DNS results, so web pages cannot probe your local network. Only readable text is extracted; binary and oversized responses are rejected or truncated.
- In **Ask**, file/search tool calls whose `path` resolves outside the session workspace ask once per folder (`kind: "outside_workspace"`). Allowing adds that folder to the session's `outsideDirectories` and gives full file-tool access inside it (recursively) for the rest of the session; revoke it with `PATCH /v1/sessions/:id` (`outsideDirectories`). In **Full Access** the outside-folder prompt is bypassed. `bash` commands remain governed by the normal bash permission.

## Configuration

Config lives in `~/.uncensoredcode/config.json` (or `$UNCENSOREDCODE_HOME/config.json`). It can be changed from the GUI Settings screen or `PATCH /v1/config`.

Key options:

- `permissions`: global defaults — `allow`, `ask`, or `deny` for `read`, `glob`, `grep`, `web_search`, `web_fetch`, `write`, `edit`, `bash`. Per-session overrides (`access`: `"ask"` or `"full"`, plus `approvedTools`) are stored on the session instead and are changed with `/permissions` or `PATCH /v1/sessions/:id`.
- `compaction`: enabled flag, threshold (default `0.78`), reserved output tokens.
- `swarmConcurrency`: default `3`, max `8`.
- `defaultProviderId` / `defaultModelId`.

Environment variables:

- `UNCENSOREDCODE_HOME` — home directory, default `~/.uncensoredcode`.
- `UNCENSOREDCODE_URL` — daemon URL for clients.
- `UNCENSOREDCODE_TOKEN` — daemon token override.
- `UNCENSOREDCODE_PORT` / `UNCENSOREDCODE_HOST` — daemon bind options.
- `UNCENSOREDCODE_REDUCED_MOTION=1` — static mascot frames in the TUI.

## Development and verification

```bash
bun run typecheck
bun test
bun run build:gui
bun run package:cli:windows
bun run package:cli:linux
bun run package:cli:linux-run
bun run build:sidecar
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
```

`bun run package:cli:windows` and `bun run package:cli:linux` compile the standalone CLI and daemon with `bun build --compile` (including cross-target Linux builds on Windows), copy the install scripts, and write the archives under `builds/`. `bun run package:cli:linux-run` wraps the Linux CLI binaries in a self-extracting `UncensoredCode-CLI-<version>-linux-x64.run` installer. `bun run package:desktop:linux-run` packages a Linux-built desktop binary and daemon into `UncensoredCode-<version>-linux-x64.run`; run it on Linux after `bun run --cwd apps/desktop tauri build --no-bundle`, or trigger the **Installers** workflow (`.github/workflows/installers.yml`), which builds the signed Windows CLI zip and desktop installer, Linux CLI archive and `.run`, and the Linux desktop `.run`. `bun run build:sidecar` compiles the daemon sidecar with the Rust host target triple for desktop development and bundling.

### Windows code signing

Windows packaging signs `uncensoredcode-desktop.exe`, the bundled daemon sidecar, the CLI `uncensoredcode.exe` and daemon, and the NSIS installer. Signing runs automatically when one of these credential sets is present and is skipped with a warning for local unsigned builds:

- **Azure Artifact Signing:** `AZURE_ARTIFACT_SIGNING_ENDPOINT`, `AZURE_ARTIFACT_SIGNING_ACCOUNT`, `AZURE_ARTIFACT_SIGNING_PROFILE`, plus Azure authentication through `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_CLIENT_SECRET`. Install `artifact-signing-cli` (override with `ARTIFACT_SIGNING_CLI`).
- **Certificate thumbprint:** import the code-signing certificate into the Windows certificate store and set `WINDOWS_CERTIFICATE_THUMBPRINT`. `signtool.exe` is discovered from PATH or the Windows SDK; override with `WINDOWS_SIGNTOOL`.
- **PFX file:** set `WINDOWS_CERTIFICATE_PFX` and `WINDOWS_CERTIFICATE_PASSWORD`.

Every signature is timestamped with SHA-256 and verified with `Get-AuthenticodeSignature`. Set `WINDOWS_TIMESTAMP_URL` to override the default RFC 3161 server. Set `WINDOWS_SIGN_REQUIRED=1` to fail instead of skipping when credentials are missing; tagged `v*` runs of the **Installers** workflow set this automatically. The same workflow accepts the credentials as repository secrets: the Azure names above plus `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, `WINDOWS_CERTIFICATE_THUMBPRINT`, `WINDOWS_CERTIFICATE_PFX_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD`, and `WINDOWS_TIMESTAMP_URL`.

Test suites cover provider adapters with local mock HTTP/SSE servers, the agent loop, tools and permissions, approvals, plan mode, compaction, undo/redo, swarm success/conflict/cancellation, subagent isolation and cancellation, queue ordering/dispatch/retry, pasted skill documents, daemon HTTP/SSE/auth, client reconnection, shared commands, loader persona rotation, and TUI rendering.

On a fresh install, connect a provider first with `/connect` in the terminal or through the desktop provider chooser; then `uncensoredcode models --provider <id>` and `uncensoredcode run` work against that configured provider.

## Roadmap

- **Next:** remote daemon pairing, Android Tauri remote client, Termux support for local terminal work.
- **Extensibility:** MCP client, LSP diagnostics, formatters, custom agents, skills, commands, plugins/hooks, SDK, automations, mini/scrollback mode, session export, usage stats, browser preview.
- **Providers:** native Gemini and OpenRouter adapters (both already work through OpenAI-compatible endpoints), a Models.dev catalog browser, and more copy-paste provider presets.
- **Swarm:** approval-gated landing, conflict recovery branches, and richer integrator checks.
- **Release engineering:** auto-updates, package-manager distribution, and the tag-triggered GitHub release workflow.

## License

Apache-2.0. See [LICENSE](LICENSE).
