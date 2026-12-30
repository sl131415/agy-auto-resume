<div align="center">

# agy-auto-resume

**Zero-dependency, zero-token-overhead auto-resumer and local web dashboard for Google Antigravity quota resets.**

[English](README.md) | [简体中文](README.zh-CN.md)

[![CI](https://img.shields.io/github/actions/workflow/status/sl131415/agy-auto-resume/ci.yml?label=CI&style=flat-square)](https://github.com/sl131415/agy-auto-resume/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%3E%3D18.18-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![Dependencies](https://img.shields.io/badge/dependencies-0-2563eb?style=flat-square)](package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square)](#30-second-copy-paste-usage)
[![License: MIT](https://img.shields.io/badge/license-MIT-eab308?style=flat-square)](LICENSE)

</div>

---

Hitting the 5-hour rate limit while running multiple parallel tasks — with plenty of weekly quota left? Tell `agy-auto-resume` when your limit resets, pick your conversations, and go to sleep.

When the timer expires, it sends `"继续"` (or any custom message) **as you** via Antigravity's official `agentapi send-message --as-user`, tracks delivery atomically per target, and marks the batch complete so nothing ever fires twice.

## Why `agy-auto-resume`?

| Scenario | Manual Way | With `agy-auto-resume` |
| --- | --- | --- |
| 5-hour limit hits at 1:00 AM | Set an alarm, wake up, type `"continue"` in every tab | Queue it in 10 seconds and sleep through the reset |
| Waiting for quota reset | Leave an LLM polling loop burning tokens | Pure local Node.js script via scheduled sidecar — **0 LLM tokens** |
| Chinese / Unicode messages on Windows | `cmd.exe` wrappers risk code-page garbling | Invokes native `language_server.exe` directly via Unicode args |
| Transient failure mid-batch | Hard to know which tab already resumed | Atomic write after every target; retries only unsent items |
| Sharing or moving machines | Hardcoded user paths and messy setup | Zero `npm install`, zero hardcoded paths, single data dir (`~/.agy-auto-resume/`) |

---

## 30-Second Copy-Paste Usage

### One-Time Setup (3 commands)

Requires **Node.js 18.18+** and **Google Antigravity**.

```bash
git clone https://github.com/sl131415/agy-auto-resume.git
cd agy-auto-resume
node bin/agy-resume.mjs install
```

> **Two quick toggles (one time only):**
> 1. Open Antigravity's **Automations** dashboard and enable **Antigravity Auto-Resume** (new automations always start **disabled** for safety).
> 2. Open **Settings → App Settings** and enable **Keep computer awake** so scheduled ticks fire on time overnight.

### Daily Use — Option A: Local Web Dashboard (Easiest)

```bash
node bin/agy-resume.mjs ui --open
```

- On Windows, simply double-click `scripts/start-dashboard.cmd`.
- Enter the remaining hours/minutes shown in **View Usage** (adds a `+3m` safety buffer automatically), check the conversations you want to resume, and click **Queue Resume Batch**.
- You can close the browser and terminal right away — the background sidecar handles everything.

### Daily Use — Option B: One-Line CLI (Copy & Edit 2 Values)

```bash
# Replace only `2h34m` (time left) and `4` (how many recent conversations)
node bin/agy-resume.mjs add --in 2h34m --recent 4
```

More ready-to-copy templates:

```bash
# Exact local time (automatically rolls over to tomorrow if already passed)
node bin/agy-resume.mjs add --at 03:40 --recent 4

# Chinese duration syntax and custom message
node bin/agy-resume.mjs add --in 2小时34分 --recent 3 --msg "continue"

# Target specific conversation IDs
node bin/agy-resume.mjs scan --limit 10
node bin/agy-resume.mjs add --in 1h30m --ids <id1>,<id2> --msg "continue"

# Check the queue, preview safely, or cancel a batch
node bin/agy-resume.mjs list
node bin/agy-resume.mjs run --dry-run --verbose
node bin/agy-resume.mjs cancel <job-id>
```

> **Tip:** `--recent N` picks the `N` most recently updated user conversations. Glance at the printed titles right after running `add`; if a chat slipped in by mistake, cancel it with `node bin/agy-resume.mjs cancel <job-id>`.

---

## Key Features

- **Zero LLM Token Overhead** — Checked every 2 minutes by a lightweight local Node.js script; exits in milliseconds when no job is due.
- **Zero Dependencies** — Pure Node.js built-ins (`node >= 18.18`). No `node_modules`, no supply-chain bloat.
- **Offline Dark Web Dashboard** — Strictly bound to `127.0.0.1` with zero external CDNs, live 1-second countdowns, bilingual UI (`中文` / `EN`), search, dry-run preview, and log viewer.
- **Unicode-Safe on Windows** — Auto-extracts and invokes `language_server.exe` directly so non-ASCII messages never get mangled by `cmd.exe`.
- **Automatic Secret Redaction** — Masks common API keys and bearer tokens (`sk-*`, `ghp_*`, `Bearer *`, `AIza*`, etc.) when listing conversation summaries.
- **Atomic & Idempotent Queue** — Uses temp-file + rename after every send; network hiccups retry only unsent targets.
- **Optional Webhook Summary** — Pass `--webhook <url>` on a job to receive a JSON completion summary.

## Architecture

```mermaid
flowchart LR
  U["User (Web UI or CLI)"] --> T["~/.agy-auto-resume/tasks.json"]
  S["Antigravity Schedule Sidecar<br/>(every 2 min · 0 LLM tokens)"] --> E["entry.mjs (ASCII bootstrapper)"]
  E --> R["src/core/runner.mjs"]
  R --> T
  R --> A["language_server agentapi<br/>send-message --as-user"]
  A --> C["Paused Conversations"]
  R --> W["Optional Webhook POST"]
```

## CLI Reference

| Command | Description |
| --- | --- |
| `scan [--limit N] [--query kw] [--all] [--json]` | Discover recent local conversations (secrets redacted). |
| `add (--in dur \| --at time) (--ids ... \| --recent N)` | Queue a batch of conversations to resume. |
| `list [--all] [--json]` | Show pending/failed jobs (`--all` includes history). |
| `cancel <job-id>` | Cancel a pending job (accepts unique ID prefix). |
| `retry <job-id>` | Reset unsent targets on a failed/cancelled job. |
| `clear` | Remove completed/cancelled jobs from `tasks.json`. |
| `logs [--lines N]` | Print recent entries from `history.log`. |
| `run [--dry-run] [--verbose]` | Evaluate the queue once and send due messages. |
| `ui [--port N] [--open]` | Launch the `127.0.0.1` local web dashboard. |
| `install [--interval min] [--tz IANA]` | Write sidecar manifest & bootstrapper (starts disabled). |
| `uninstall` | Remove generated sidecar files (keeps `tasks.json`). |
| `doctor` | Inspect Node.js, paths, `agentapi` target, and queue state. |

## Environment Overrides

| Variable | Default | Purpose |
| --- | --- | --- |
| `AGY_RESUME_HOME` | `~/.agy-auto-resume` | Queue (`tasks.json`) and logs (`history.log`). |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | Parent directory for `sidecars/`. |
| `AGY_APP_DIR` | `~/.gemini/antigravity` | Antigravity app directory (`bin/`, `brain/`). |
| `AGY_BRAIN_DIR` | `$AGY_APP_DIR/brain` | Override conversation discovery directory. |
| `AGY_LANGUAGE_SERVER_BIN` | Auto-detected | Explicit path to `language_server(.exe)`. |

## Security & Privacy

- **Loopback-only Web Server**: Listens exclusively on `127.0.0.1` and validates `Host` headers to prevent DNS rebinding.
- **No Silent Sidecar Activation**: The installer never reads or modifies `~/.gemini/config/config.json`; automations always start disabled until you enable them.
- **Zero Outbound Traffic by Default**: No external requests are made unless you explicitly supply `--webhook`.
- **Clean Repo Separation**: All personal queue data and logs stay outside the repository inside `~/.agy-auto-resume/`.

## Development & Tests

```bash
npm test     # Runs all 6 test suites (isolated temp dirs, zero side effects)
npm run doctor
```

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## FAQ

**Does my computer need to stay awake?**
Yes. Enable **Keep computer awake** under Antigravity **Settings → App Settings** so the scheduled sidecar fires on time overnight.

**Why isn't the reset countdown auto-detected?**
Antigravity's public `agentapi` CLI does not expose account quota countdowns. Enter the remaining duration shown in **View Usage** (e.g. `2h34m`) and let the default `+3m` buffer protect against drift.

**Does closing the browser or terminal cancel my queued batch?**
No. Once queued, jobs live in `~/.agy-auto-resume/tasks.json` and are executed by Antigravity's background sidecar.

## License

[MIT](LICENSE)
