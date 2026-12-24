# Usage Lens (`paseo-usage-lens`)

Local AI coding usage analytics, unified remaining token quota monitor, live TTFT/TPS speed telemetry, prompt-cache diagnostics, and task-level token attribution for [Paseo](https://paseo.sh).

## Screenshots

| Overview & Usage Trends | Unified 5h-First Quotas | Speed (TTFT / TPS) |
| :---: | :---: | :---: |
| ![Overview](assets/overview-en.png) | ![Quotas](assets/quotas-en.png) | ![Speed](assets/speed-en.png) |

## Features

- **Unified Remaining Quotas (`Quotas` tab, Explorer panel & Sidebar pinning)**
  - Normalizes Paseo provider quota reports across single- and multi-pool accounts (such as Antigravity Gemini / Claude & GPT, Claude, and Codex) into a consistent **5-Hour Limit first → Daily → Weekly → Monthly** order.
  - Supports remaining/used percentage toggle, even-pace markers, reset countdowns, per-provider manual refresh (preserving `Not checked` manual sources like Antigravity until refreshed), and pinning favorite quota windows directly below **Usage Lens** in the sidebar.
- **Per-Model Date-Range Analytics (`Models` tab)**
  - Preset ranges (`1h`, `Today`, `24h`, `7d`, `30d`, `MTD`, `12w`, `12m`, `All`) plus custom start/end date picker and independent trend granularity (`minute` / `hour` / `day` / `week` / `month`).
  - Up to 4-model overlay comparison, sortable per-model breakdown with sparklines, Provider × Model & Project × Model matrices, and Cost/Req vs. Output TPS scatter plot.
- **First-Token Speed (TTFT) & Output TPS (`Speed` tab & Agent Telemetry panel)**
  - **Live exact telemetry**: Uses Paseo turn hooks (`agent.turn.before`, `agent.turn.after`) and active timeline stream subscriptions to measure exact millisecond TTFT, first-answer latency (TTFAT for reasoning models), tool execution intervals, and net output TPS.
  - **Historical estimates**: Reconstructs latency estimates from Paseo's local timeline database and CLI logs with explicit `Exact` vs. `Est` fidelity badges and one-tap `Exact Only` filtering.
- **Prompt-Cache Hit & Busting Diagnostics (`Cache` tab)**
  - Tracks cache hit rate, cache reuse ratio (`CacheRead / CacheWrite`), 5-minute vs. 1-hour cache write splits, and estimated cache cost savings.
  - Automatically flags cache-busting drops (≥70% → <30%) and classifies root causes (`ttl_expired`, `model_switch`, `compaction`, `prefix_changed`).
- **5-Level Task Attribution (`Tasks` tab & Task Usage panel)**
  - Attributes usage across `Project → Workspace (Task) → Main Agent → Subagent → Turn Waterfall`, with direct navigation back to Paseo workspaces and agents.
- **Rhythm, Budgets & Exports (`Rhythm` tab)**
  - 365-day activity calendar heatmap, weekday × 24h punchcard, rolling 5-hour burn velocity, monthly USD budget progress with optional daily threshold notifications, outlier day detection, and clipboard exports in Markdown, CSV, and JSON.

## Installation

Install directly from GitHub via the Paseo CLI:

```bash
paseo plugin add git:indie-geeker/paseo-usage-lens
```

Or pin to a specific release tag:

```bash
paseo plugin add git:indie-geeker/paseo-usage-lens --ref v0.2.3
```

> **Requirements**: Paseo `>=0.22.1` and Node.js `>=22.5` on the daemon host (for built-in `node:sqlite`). No runtime npm dependencies or build step required.

## Usage

- **Full-screen dashboard**: Click **Usage Lens** in the sidebar footer, press `Mod+Shift+U`, or run **Open Usage Lens** in the Command Center.
- **Slash command**: Run `/usage-lens [overview|quotas|models|speed|cache|tasks|rhythm|panel|quota-panel]` in any workspace composer.
- **Explorer panels**: Open **Usage Quotas**, **Task Usage**, or **Agent Telemetry** from the Command Center or Explorer tab bar.
- **Sidebar quick popover & pinned quotas**: Click the trailing stats/chevron on **Usage Lens** to inspect today's pulse or pin specific model quota windows to the sidebar.
- **Settings**: Configure language (`Auto` / `English` / `简体中文`), default range/metric, quota display and pinned sidebar layout, custom model pricing overrides/aliases, monthly budget alerts, archive retention, manual historical stats cleanup (by age, cutoff date, or provider, with re-import protection and SQLite compaction), enabled CLI scanners, and optional ambient surfaces (Composer Pill & Workspace Row Badges) under **Settings → Plugins → Usage Lens**.

## Supported Local CLI Scanners

All scanners run incrementally with byte-offset/WAL checkpoints and can be toggled individually in Settings:

- Claude Code (`~/.claude/projects`, `CLAUDE_CONFIG_DIR`)
- Codex (`~/.codex/sessions`, `archived_sessions`, `CODEX_HOME`)
- Antigravity / `agy` (`~/.gemini/antigravity-cli/conversations`, `ANTIGRAVITY_HOME`)
- Pi (`~/.pi/agent/sessions`, `PI_CODING_AGENT_DIR`)
- Oh My Pi (`~/.omp/.../sessions`, `~/.local/share/omp/sessions`)
- OpenCode 1.x & 2.x (`~/.local/share/opencode/opencode.db`)
- Muse Code (`~/.local/share/muse/sessions`)
- Codebuddy (`~/.codebuddy/projects`, `~/.config/codebuddy/projects`)

## Data & Privacy

- **Local-only analytics**: All transcripts, Paseo metadata, and turn telemetry stay strictly on the daemon host inside `${PASEO_HOME:-~/.paseo}/plugin-data/paseo-usage-lens/usage-lens.db`.
- **Local Paseo CLI**: Invokes `paseo usage ls --json` and (on manual click) `paseo usage inspect --refresh` without a shell to read/refresh daemon quota reports, falling back to `paseo.providers.listUsage()`.
- **Optional pricing table sync**: The only outbound network request is an optional 24-hour cached fetch of LiteLLM's public model price list (`https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`), which can be disabled in Settings. No prompts, code, logs, or credentials are ever transmitted.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-usage-lens
paseo plugin reload paseo-usage-lens
paseo plugin logs paseo-usage-lens
```

## License

[MIT](LICENSE)
