# Usage Lens

Local AI coding usage analytics, unified remaining quota monitoring, and turn speed telemetry for Paseo.

## What it does

Usage Lens combines Paseo provider quota reports, live turn telemetry, and incremental local transcript scanning across coding agents:

- **Unified remaining quotas**: Displays quota reports from Paseo in a consistent shortest-window-first order (5-hour limit before daily, weekly, and monthly limits) across providers and multi-pool accounts such as Antigravity (Gemini and Claude & GPT), Claude, and Codex. Includes remaining/used toggle, even-pace markers, reset countdowns, manual per-provider refresh, and sidebar pinning directly under Usage Lens.
- **Per-model analytics**: Preset and custom date ranges with independent trend granularity, multi-model overlay comparison, provider-by-model and project-by-model matrices, and cost-versus-throughput scatter plots.
- **First-token speed (TTFT) and output TPS**: Captures exact millisecond TTFT, first-answer latency (TTFAT for reasoning models), tool execution intervals, and net output TPS during live Paseo turns, alongside clearly labeled historical estimates (`Exact` vs `Est`).
- **Prompt-cache diagnostics**: Tracks cache hit rate, cache reuse ratio, 5-minute versus 1-hour cache write splits, estimated cache savings, and root-cause detection for cache-busting drops (idle TTL expiry, model switches, context compaction, or prefix changes).
- **Task attribution**: Maps usage across projects, Paseo workspaces, main agents, subagents, and per-turn waterfalls, with direct links back to workspaces and agents.
- **Rhythm and reporting**: 365-day activity heatmaps, weekday-by-hour punchcards, rolling 5-hour burn velocity, monthly budget tracking with optional daily threshold notifications, outlier day detection, and clipboard exports in Markdown, CSV, and JSON.

## How it works

1. Reads cached provider quota reports from the local daemon via the `paseo usage ls --json` CLI command (falling back to `paseo.providers.listUsage()` when the CLI is unavailable) and runs `paseo usage inspect --refresh` only when you click Refresh on a provider card.
2. Subscribes to Paseo turn lifecycle hooks (`agent.turn.before`, `agent.turn.after`, `agent.close.after`) and active timeline streams to record exact turn timings into a local SQLite database.
3. Incrementally scans local session transcripts for enabled coding agents (Claude Code, Codex, Antigravity, Pi, Oh My Pi, OpenCode, Muse Code, and Codebuddy) and overlays Paseo workspace and agent metadata from the daemon and `${PASEO_HOME:-~/.paseo}` for attribution and historical timing reconstruction.

## Setup and requirements

- Requires Paseo 0.22.1 or newer on a daemon running Node.js 22.5 or newer (for built-in `node:sqlite`).
- Works immediately with no external accounts, API keys, or build step.
- Optional settings under **Settings → Plugins → Usage Lens** configure interface language (auto, English, or Simplified Chinese), default date range and metric lens, quota display mode and sidebar pinned layout, custom per-model pricing or aliases, monthly USD budget notifications, archive retention days, manual historical stats cleanup (by age, date cutoff, or provider, with optional re-import cutoff protection and database compaction), enabled CLI scanners, and optional ambient widgets (Composer Pill and Workspace Row Badges).

## Data access, permissions, and limitations

- **Local commands**: Runs the local `paseo` CLI (`paseo usage ls` and `paseo usage inspect --refresh`) without a shell to read and manually refresh daemon quota reports.
- **Filesystem reads**: Reads Paseo metadata and timeline database under `${PASEO_HOME:-~/.paseo}` (`projects/`, `agents/`, `paseo.db`) and local session logs for the enabled CLI scanners in standard user directories (`~/.claude`, `~/.codex`, `~/.gemini/antigravity-cli`, `~/.pi`, `~/.omp`, `~/.local/share/opencode`, `~/.local/share/muse`, `~/.codebuddy`).
- **Filesystem writes**: Stores aggregated telemetry, scan checkpoints, and cached public model rate tables strictly inside `${PASEO_HOME:-~/.paseo}/plugin-data/paseo-usage-lens/`.
- **Network requests**: The only outbound request is an optional 24-hour cached HTTPS GET to LiteLLM's public model pricing JSON (`https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`), which can be disabled in Settings. No prompts, code, transcripts, or credentials ever leave the daemon host.
- **Limitations**: Manual-refresh quota sources (such as Antigravity) stay in a `Not checked` state until explicitly refreshed. Historical speed metrics reconstructed from log timestamps are approximate and labeled `Est`; filter to `Exact Only` in the Speed tab for live stream measurements only.
