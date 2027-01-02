<p align="center">
  <img src="assets/banner.png" alt="UncensoredCode — blue grain spirit mascot" width="760" />
</p>

<h1 align="center">
  <img src="assets/logo.png" alt="UncensoredCode logo" width="36" align="absmiddle" />
  UncensoredCode
</h1>

<p align="center">
  <strong>A free, open-source, zero-telemetry coding agent for your terminal and desktop.</strong><br/>
  Built by <a href="https://uncensoredtokens.com">UncensoredTokens.com</a> · <a href="https://uncensoredcode.com">uncensoredcode.com</a> · Licensed under <a href="LICENSE">Apache-2.0</a> · <strong>Current release: v1.0.8 (Stable)</strong>
</p>

> **One engine. Two first-class clients. 35+ model providers. Zero telemetry.**

UncensoredCode is a high-craft coding agent designed for developers who want speed, clarity, and total control over their codebase and API keys. Use the full-screen terminal interface (`uncensoredcode` / `uc`) or the native desktop app (Tauri 2 + React), both powered by the same authenticated local daemon (`127.0.0.1:4096`).

No account required. No tracking. Bring your own API key, sign in with your ChatGPT Plus/Pro plan, or point it at a local model server with zero keys.

<p align="center">
  <a href="https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/UncensoredCode_1.0.8_x64-setup.exe">
    <img src="assets/dl-win-desktop.svg" alt="Download Windows Desktop (.exe)" width="196" />
  </a>
  &nbsp;
  <a href="https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/uncensoredcode-cli-v1.0.8-windows-x64.zip">
    <img src="assets/dl-win-cli.svg" alt="Download Windows CLI (.zip)" width="196" />
  </a>
  &nbsp;
  <a href="https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/UncensoredCode-CLI-1.0.8-linux-x64.run">
    <img src="assets/dl-linux-run.svg" alt="Download Linux CLI (.run)" width="196" />
  </a>
  &nbsp;
  <a href="https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/uncensoredcode-cli-v1.0.8-linux-x64.tar.gz">
    <img src="assets/dl-linux-tar.svg" alt="Download Linux CLI (.tar.gz)" width="196" />
  </a>
</p>

---

## Why UncensoredCode?

- **Built like a real developer tool, not an AI demo** — calm, high-contrast **UncensoredTokens Light** default theme (`#F5F6F8` / `#FFFFFF` / `#3B57C6`) with instant **`/theme`** switching to **UncensoredTokens Dark** (`#0A0B0E` / `#101216` / `#5570D2`), crisp typography (`Inter` + `JetBrains Mono`), clean user-vs-AI separation, and zero visual clutter.
- **No hidden terminals or noisy UI** — headless daemon spawns every `git` command with `windowsHide: true`, shell commands stream live output while they run, thinking stays collapsed behind a compact animated header until you expand it, stopped runs keep their work log expanded under a clear `{model} is Stopped` divider, and collapsible tool logs / plan risks keep long sessions readable.
- **Actually safe to run on real repositories** — shadow Git checkpoints let you **Undo / Redo** every run even in non-git folders, sessions run with **Full Access** by default, and `web_fetch` blocks localhost/private networks.
- **Tested and hardened** — verified across **469 passing automated tests (5,519 assertions)** covering provider streaming, agent loops, plan lifecycle, compaction, checkpoints, subagents, queues, swarms, background jobs, persistent shell sessions, completion stats, daemon auth/SSE, and TUI rendering.

---

## Repository Layout

```text
├── README.md              # You are here
├── LICENSE                # Apache-2.0 license
├── assets/                # Blue mascot logo (PNG/SVG) and social preview banner
├── source-code/           # Complete monorepo source (Bun + TypeScript + Tauri 2)
└── Releases (v1.0.8)      # Prebuilt CLI & Desktop installers attached as release assets
```

---

## Download & Install (Stable v1.0.8)

Prebuilt releases are attached to the [**v1.0.8 GitHub Release**](https://github.com/UncensoredTokens/uncensoredcode/releases/tag/v1.0.8). **Every CLI archive bundles its own `uncensoredcode-daemon` binary**, and the desktop installer bundles it as a Tauri sidecar — no separate Bun install or daemon setup required.

| Platform | File | Notes |
| --- | --- | --- |
| **Windows Desktop** | [`UncensoredCode_1.0.8_x64-setup.exe`](https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/UncensoredCode_1.0.8_x64-setup.exe) | NSIS installer (~61.4 MiB) with bundled daemon sidecar |
| **Windows CLI** | [`uncensoredcode-cli-v1.0.8-windows-x64.zip`](https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/uncensoredcode-cli-v1.0.8-windows-x64.zip) | Extract and run `install.cmd` (no admin required); adds `uncensoredcode` & `uc` to user PATH |
| **Linux CLI (archive)** | [`uncensoredcode-cli-v1.0.8-linux-x64.tar.gz`](https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/uncensoredcode-cli-v1.0.8-linux-x64.tar.gz) | Extract and run `chmod +x install.sh && ./install.sh` (installs to `~/.local/bin`) |
| **Linux CLI (self-extracting)** | [`UncensoredCode-CLI-1.0.8-linux-x64.run`](https://github.com/UncensoredTokens/uncensoredcode/releases/download/v1.0.8/UncensoredCode-CLI-1.0.8-linux-x64.run) | Run `chmod +x` then `./UncensoredCode-CLI-1.0.8-linux-x64.run` (supports `--dir`) |

> **Note:** Local Windows installers in v1.0.8 are unsigned. Tagged GitHub Actions releases (`v*`) sign binaries automatically when Azure Artifact Signing or `signtool` secrets are configured.

---

## Feature Overview

### Models & Providers (35+ Built-in)
- **UncensoredTokens (Recommended, optional)** — live catalog of 250+ models, TEE/ZDR/privacy badges, context limits, live cost/balance tracking, and exact route IDs (including `:tee`).
- **Cloud Providers** — OpenAI, Anthropic (native Messages API), Google Gemini, xAI, Mistral, Groq, DeepSeek, Together AI, Fireworks AI, Perplexity, Cohere, Cerebras, SambaNova, DeepInfra, Nebius, Hyperbolic, Novita, SiliconFlow, Chutes, Moonshot, Z.ai, MiniMax, Alibaba Qwen, Baseten, OpenRouter, Requesty, Hugging Face, Azure OpenAI, and any custom OpenAI-compatible endpoint.
- **Smart Key Detection** — paste a key (`sk-ant-`, `sk-or-`, `AIza`, `xai-`, `gsk_`, `ut_live_`, etc.) and UncensoredCode offers to jump straight to the matching provider.
- **ChatGPT Plan Sign-in** — use your ChatGPT Plus or Pro plan via OpenAI's Sign in with ChatGPT loopback OAuth flow, with local usage tracking (`/usage` and composer counter).
- **Local Models (No API Key)** — one-click presets for Ollama, LM Studio, llama.cpp, vLLM, Jan, LocalAI, KoboldCpp, and Text Generation WebUI.
- **Per-Session Thinking Depth** — `Off · Low · Medium · High` mapped natively per provider API with automatic fallback if a model rejects a level.

### Agentic Coding & Workflows
- **Build, Plan & Swarm Modes** — Plan mode delegates project discovery to research subagents and produces structured plans with OWASP Top 10:2025 risk checks; a completed plan clears itself once every task is done. Build mode implements with verifier checks; Swarm mode splits big tasks across parallel isolated Git worktrees (or shadow repos for non-git/dirty folders) and merges clean results while surfacing conflicts honestly.
- **Parallel Subagents (`/agents`)** — delegate read-only research, verification, or workspace editing tasks with isolated transcripts; active agents stay visible inline while finished agents fold into expandable history summaries with their latest result.
- **Fast Persistent Shell, Background Jobs & Parallel Tools** — on Windows, commands run in a warm persistent Windows PowerShell session (quoting-safe for connection strings and query parameters, no per-command `cmd.exe` spawn); long commands can be offloaded with `bash background: true` and managed with `bash_job` while the main agent keeps working; independent read-only tool calls run concurrently and stream live output.
- **Live Plan Checklists** — plan cards stay next to the work with tasks checking off live as the agent updates them; each update shows the task title, new status, and notes describing what changed and what was verified. When the final task is marked done the plan clears so the session stays clean.
- **Image Attachments** — use the **+** menu in the desktop composer to attach up to 4 PNG, JPG, WebP, or GIF images (5 MB each) to Build or Plan messages, including queued follow-ups; images are sent to vision-capable models and kept with the message history.
- **Calm Thinking & Completion Signals** — model reasoning stays collapsed behind an animated “{model} is thinking” header that expands on click (or `/reasoning`) to follow the full reasoning; completed runs show tokens, average speed, and elapsed time, and play a soft bass completion thump that can be turned off with `/sound`.
- **Safe Checkpoints (Undo / Redo)** — automatic shadow Git snapshots for every run, even in folders that are not Git repositories.
- **Automatic & Manual Context Compaction (`/compact`)** — preserves pinned facts, active plans, and recent turns with deterministic fallback.
- **Persistent Message Queue (`/queue`)** — send follow-ups mid-run; engine-owned FIFO queue survives reloads and daemon restarts.
- **Reusable Skills (`/skills`)** — paste a complete `SKILL.md` (user or project scope) to inject reusable instructions into main runs, subagents, and swarm workers.
- **Built-in Web Research** — keyless `web_search` and SSRF-hardened `web_fetch` with a **Sources** panel showing exact excerpts read.
- **Edit & Retract Messages** — right-click any user message in desktop or terminal to rewind and edit/resend cleanly.

### Polished Dual Clients
- **Desktop GUI (Tauri 2 + React)** — collapsible state-aware sidebar (`Needs you`, `Running`, `Recent`), right-hand workbench (**Plan**, **Changes** with unified/split diffs, **Sources**, **Swarm**, **Context**), live diff cards during edits, `Ctrl/Cmd+K` command palette, `F1` built-in 11-section guide, real local AI brand icons, reactive mascot, and Light/Dark toggle in **Settings → Appearance**.
- **Terminal TUI & Headless CLI (`uncensoredcode` / `uc`)** — full-screen OpenTUI interface with 28 shared slash commands (`/connect`, `/model`, `/thinking`, `/theme`, `/sound`, `/plan`, `/build`, `/swarm`, `/agents`, `/queue`, `/skills`, `/usage`, `/compact`, `/undo`, `/redo`, `/help`, etc.), fuzzy command search, animated personas, plus scriptable `uncensoredcode run --json` / `--auto` / `--timeout` mode.

### Security & Privacy by Default
- **Zero telemetry** — UncensoredCode itself never phones home.
- **Authenticated local daemon** — binds to `127.0.0.1` with a 256-bit bearer token stored in `~/.uncensoredcode/daemon.json`.
- **OS keychain secret storage** — provider API keys are stored via `Bun.secrets` (restricted local fallback) and never returned over HTTP.
- **Strict Tauri WebView CSP** — `script-src 'self'` (zero inline scripts), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`.
- **Full Access by default** — desktop and terminal sessions run with full access so edits and commands never stall on approval prompts; the daemon still supports explicit config `Deny` rules and its API-level permission controls for advanced setups.
- **SSRF protection** — `web_fetch` blocks localhost, private, link-local, multicast, reserved, and IPv4-mapped private addresses across DNS and redirects.

---

## Build from Source

Requirements: [Bun](https://bun.sh) 1.3+ and Git (plus Rust and [Tauri prerequisites](https://tauri.app/start/prerequisites/) for the desktop shell).

```bash
cd source-code
bun install

# Run the CLI / TUI
bun run uncensoredcode

# Or run a headless one-shot task
bun run uncensoredcode run --auto --cwd ./my-project "Add a health check endpoint and test"

# Verify everything
bun run typecheck
bun test

# Build installers
bun run build:gui
bun run package:cli:windows
bun run package:cli:linux
bun run package:cli:linux-run
bun run build:desktop
```

---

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

See [`source-code/README.md`](source-code/README.md) for full documentation, environment variables, ChatGPT sign-in details, Windows code-signing configuration, and roadmap.

## License

Apache-2.0 — see [LICENSE](LICENSE).
