<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="T3 Office logo" />
</p>

<h1 align="center">T3 Office</h1>

<p align="center">An open-source collaborative workspace and control plane for coding agents — with flexible multi-pane layouts, a built-in Monaco editor, full file explorer, and live-synced team messaging &amp; project tasks.</p>

<p align="center">
  <a href="#whats-new-in-t3-office"><strong>Features</strong></a> ·
  <a href="#getting-started">Getting Started</a> ·
  <a href="#live-sync-configuration">Live Sync Setup</a> ·
  <a href="./docs/README.md">Docs</a>
</p>

T3 Office builds on the open-source coding agent control plane to turn it into an all-in-one workspace for solo developers and teams. Run your coding agents locally, edit code directly in Monaco, arrange every pane to fit your workflow, and collaborate in real time with synced team messages and project task overlays.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent.

## What's New in T3 Office

### Flexible Multi-Pane Workspace Layout

- **Drag-and-drop split panes.** Arrange **Sidebar**, **Chat**, **Right Panel**, **File Explorer**, **Terminal**, and **Messages** into arbitrary horizontal and vertical splits with resizable dividers.
- **Flexible docking.** Dock the File Explorer (`left`, `right`, `top`, `bottom`, or standalone workspace pane) and switch the Terminal between a bottom drawer and a full workspace panel.
- **Persistent layout controls.** Quickly toggle, rearrange, and reset panes from the workspace layout controls.

### Built-in Monaco Code Editor & Upgraded File Explorer

- **Monaco Editor integration.** Edit project files directly inside T3 Office with language-aware syntax highlighting, light/dark themes, word wrap, jump-to-line highlights, and inline file review comments that attach straight to your agent prompt drafts.
- **Full file management.** Create files and folders inline, rename or delete entries, and drag-and-drop files or directories straight into the explorer to import them into your workspace.
- **Workspace content search.** Search across project files from the explorer and jump straight to matching lines in the editor.
- **Workspace file system RPCs.** Server-backed file creation, renaming, deletion, and import operations with authorization checks.

### Live-Synced Messages & Project Tasks Overlay

- **Real-time team chat.** Built-in **Messages** pane powered by Supabase Realtime, complete with attachment uploads and background sync so unseen-update indicators stay live even when the pane is closed.
- **Resizable Project Tasks & Docs overlay.** View and manage shared project tasks and structured Markdown docs right inside the Messages pane, with drag-to-resize and collapse gestures.
- **Markdown editor & Mermaid diagrams.** Edit shared project Markdown directly in-app and render `mermaid` diagrams inline alongside task status indicators and unseen-update dots.

## Core Capabilities

- **Your subscriptions.** T3 Office does not resell tokens. It drives the coding agents you are already signed in to.
- **Every agent in one place.** Switch models mid-thread or hand work between agents.
- **Desktop, web, and mobile.** Run as an Electron desktop app or locally hosted web server, with remote access over LAN, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Work in isolated Git worktrees per thread, inspect diffs, and commit, push, or open pull requests.
- **Fast & open.** MIT-licensed source code with a focus on low-latency UI and responsive rendering.

## Getting Started

### Prerequisites

Install [Vite+](https://viteplus.dev/guide/) (`vp` provides the pinned Node version from `package.json`):

```bash
curl -fsSL https://vite.plus | bash
```

### Run from source

```bash
vp i
```

- **Web + Server (dev):**

  ```bash
  vp run dev
  ```

  Open the pairing URL printed in the terminal to authenticate your browser.

- **Electron Desktop App (dev):**

  ```bash
  vp run dev:desktop
  ```

- **Build local desktop installers:**

  ```bash
  vp run dist:desktop:dmg     # macOS
  vp run dist:desktop:linux   # Linux AppImage
  vp run dist:desktop:win     # Windows NSIS
  ```

See the [development runbook](./docs/operations/00_development.md) for more options, port overrides, and platform prerequisites.

### Sign in to an agent

T3 Office needs at least one coding agent installed and signed in — for example, [Claude Code](https://claude.com/product/claude-code) (`claude auth login`) or [Codex CLI](https://developers.openai.com/codex/cli) (`codex login`). See [Provider setup](./docs/user/install.md#providers) for details.

## Live Sync Configuration

To enable the live-synced Messages pane and Project Tasks overlay, copy `.env.example` to `.env` (gitignored) and fill in your Supabase credentials:

```bash
cp .env.example .env
```

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_ANON_KEY=your-supabase-anon-key
SUPABASE_EMAIL=your-email@example.com
SUPABASE_PASSWORD=your-password
COLLAB_SENDER=your-name
```

Both plain and `VITE_`-prefixed keys are supported (`VITE_*` takes precedence if both are set). Values are automatically picked up during web and desktop (`.dmg`) builds.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [Development runbook](./docs/operations/00_development.md)
- [Architecture overview](./docs/internals/01_architecture.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## License & Attribution

The source code in this repository is licensed under the [MIT License](./LICENSE).

T3 Office is an **unofficial fork** built on the open-source MIT codebase of T3 Code and is not affiliated with or endorsed by T3 Tools, Inc. See [TRADEMARK.md](./TRADEMARK.md) for upstream trademark and branding terms.
