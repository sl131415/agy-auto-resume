import { execFile } from "node:child_process";
import fs from "node:fs";
import { discoverConversations } from "../core/discovery.mjs";
import { getInstallStatus, installSidecar, uninstallSidecar } from "../core/installer.mjs";
import {
  DEFAULT_SIDECAR_ID,
  getBrainDir,
  getDataDir,
  getLocalTimezone,
  getLogPath,
  getTasksPath,
  resolveAgentApiTarget,
} from "../core/paths.mjs";
import { runDueJobs } from "../core/runner.mjs";
import {
  cancelJob,
  createJob,
  loadStore,
  pruneCompleted,
  readRecentLogs,
  retryJob,
  saveStoreAtomic,
} from "../core/store.mjs";
import { formatCountdown, parseResumeTime } from "../core/time.mjs";
import { startDashboardServer } from "../web/server.mjs";

const HELP_TEXT = `
agy-resume — Zero-dependency auto-resumer & dashboard for Google Antigravity

USAGE:
  agy-resume <command> [options]

COMMANDS:
  scan                  List recent local Antigravity conversations (secrets redacted)
    --limit <N>         Maximum conversations to show (default: 15)
    --query <text>      Filter by ID or prompt keyword
    --all               Include system / subagent conversations
    --json              Output as JSON

  add                   Schedule a batch of conversations to resume automatically
    --in <duration>     Relative time until quota resets (e.g. "2h34m", "90m", "2小时34分")
    --at <time>         Absolute time (e.g. "03:40", "tomorrow 08:00", ISO-8601)
    --buffer <duration> Extra safety margin after reset (default: "3m" for --in, "0m" for --at)
    --ids <id1,id2>     Comma-separated conversation IDs
    --recent <N>        Target the N most recent conversations automatically
    --msg <text>        Message to send (default: "继续")
    --model <name>      Optional model override passed to agentapi
    --delay <ms>        Delay between consecutive sends (default: 3000)
    --retries <N>       Max retries per target on failure (default: 5)
    --note <text>       Optional label for the batch
    --webhook <url>     Optional webhook URL for completion notification

  list                  Show scheduled and recent resume jobs
    --all               Include completed and cancelled jobs
    --json              Output as JSON

  cancel <job-id>       Cancel a pending job (supports unique ID prefix)
  retry <job-id>        Re-queue unsent targets from a failed/cancelled job
  clear                 Remove completed and cancelled jobs from tasks.json
  logs [--lines <N>]    Show recent execution log entries

  run                   Check queue and send messages for due jobs
    --dry-run           Simulate without sending messages or editing state
    --verbose           Print waiting jobs as well

  ui                    Start the local web dashboard (127.0.0.1 only)
    --port <N>          Preferred port (default: 47821)
    --open              Open the dashboard in the default browser

  install               Install Antigravity scheduled sidecar (created DISABLED)
    --interval <min>    Check interval in minutes (default: 2)
    --tz <IANA>         Timezone override (default: host timezone)
    --id <sidecar-id>   Sidecar ID (default: agy-auto-resume)

  uninstall             Remove generated sidecar files (keeps tasks.json)
    --id <sidecar-id>   Sidecar ID (default: agy-auto-resume)

  doctor                Inspect environment, executables, sidecar status, and queue

EXAMPLES:
  agy-resume scan --limit 10
  agy-resume add --in 2h34m --recent 4
  agy-resume add --at 03:40 --ids <id1>,<id2> --msg "continue"
  agy-resume ui --open
  agy-resume install
`.trim();

/**
 * Lightweight zero-dependency argv parser supporting `--key value`, `--key=value`, and boolean flags.
 */
function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const body = token.slice(2);
      const eqIdx = body.indexOf("=");
      if (eqIdx !== -1) {
        flags[body.slice(0, eqIdx)] = body.slice(eqIdx + 1);
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
    } else if (token === "-h") {
      flags.help = true;
    } else {
      positionals.push(token);
    }
  }

  return { positionals, flags };
}

function openBrowser(url) {
  try {
    if (process.platform === "win32") {
      execFile("cmd.exe", ["/c", "start", "", url], { windowsHide: true });
    } else if (process.platform === "darwin") {
      execFile("open", [url]);
    } else {
      execFile("xdg-open", [url]);
    }
  } catch {
    // Non-fatal if browser launch fails in headless environments.
  }
}

function printJob(job) {
  const dueMs = Date.parse(job.resume_at);
  const sentCount = job.targets.filter((t) => t.sent).length;
  const countdown = job.status === "pending" ? ` | ${formatCountdown(dueMs)}` : "";
  console.log(`\n${job.id}  [${job.status}]  ${job.resume_at}${countdown}  (${sentCount}/${job.targets.length} sent)`);
  if (job.note) {
    console.log(`  Note: ${job.note}`);
  }
  console.log(`  Message: ${JSON.stringify(job.message)}`);
  for (const t of job.targets) {
    const mark = t.sent ? "SENT" : t.attempts > 0 ? `RETRY(${t.attempts})` : "PENDING";
    console.log(`  - [${mark}] ${t.id}  ${t.name}`);
    if (t.last_error) {
      console.log(`      error: ${t.last_error}`);
    }
  }
}

export async function runCli(argv) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0] || "help";

  if (flags.help || cmd === "help") {
    console.log(HELP_TEXT);
    return 0;
  }

  try {
    switch (cmd) {
      case "scan": {
        const limit = flags.limit ? Number(flags.limit) : 15;
        const query = typeof flags.query === "string" ? flags.query : "";
        const convs = discoverConversations({ limit, query, includeSystem: Boolean(flags.all) });
        if (flags.json) {
          console.log(JSON.stringify(convs, null, 2));
          return 0;
        }
        if (convs.length === 0) {
          console.log(`No conversations found in ${getBrainDir()}.`);
          return 0;
        }
        console.log(`Found ${convs.length} conversation(s):\n`);
        for (const c of convs) {
          const ts = new Date(c.updatedAtMs).toLocaleString();
          console.log(`${c.id}  |  ${ts}`);
          console.log(`  ${c.title}\n`);
        }
        return 0;
      }

      case "add": {
        const { iso, bufferMs } = parseResumeTime({
          at: typeof flags.at === "string" ? flags.at : undefined,
          inDuration: typeof flags.in === "string" ? flags.in : undefined,
          buffer: typeof flags.buffer === "string" ? flags.buffer : undefined,
        });

        let targets = [];
        if (typeof flags.ids === "string" && flags.ids.trim()) {
          const known = new Map(
            discoverConversations({ limit: 100, includeSystem: true }).map((c) => [c.id, c.title])
          );
          targets = flags.ids
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((id) => ({ id, name: known.get(id) || id }));
        } else if (flags.recent) {
          const n = Math.max(1, Number(flags.recent) || 1);
          targets = discoverConversations({ limit: n }).map((c) => ({ id: c.id, name: c.title }));
        } else {
          throw new Error("Specify targets with --ids <id1,id2> or --recent <N>.");
        }

        const tasksPath = getTasksPath();
        const store = loadStore(tasksPath);
        const job = createJob(store, {
          resumeAtIso: iso,
          message: typeof flags.msg === "string" ? flags.msg : "继续",
          targets,
          note: typeof flags.note === "string" ? flags.note : "",
          delayMs: flags.delay ? Number(flags.delay) : 3000,
          maxAttempts: flags.retries ? Number(flags.retries) : 5,
          webhookUrl: typeof flags.webhook === "string" ? flags.webhook : "",
          model: typeof flags.model === "string" ? flags.model : "",
        });
        saveStoreAtomic(tasksPath, store);

        console.log(`Scheduled ${job.id} for ${job.resume_at} (buffer: ${Math.round(bufferMs / 1000)}s, ${formatCountdown(Date.parse(job.resume_at))})`);
        printJob(job);
        console.log(`\nQueue saved to: ${tasksPath}`);
        return 0;
      }

      case "list": {
        const store = loadStore(getTasksPath());
        const items = flags.all ? store.jobs : store.jobs.filter((j) => j.status === "pending" || j.status === "partial_failed");
        if (flags.json) {
          console.log(JSON.stringify(items, null, 2));
          return 0;
        }
        if (items.length === 0) {
          console.log("No matching jobs. Use --all to view completed/cancelled history.");
          return 0;
        }
        for (const job of items) {
          printJob(job);
        }
        return 0;
      }

      case "cancel": {
        const jobId = positionals[1];
        if (!jobId) throw new Error("Usage: agy-resume cancel <job-id>");
        const tasksPath = getTasksPath();
        const store = loadStore(tasksPath);
        const job = cancelJob(store, jobId);
        saveStoreAtomic(tasksPath, store);
        console.log(`Cancelled ${job.id}.`);
        return 0;
      }

      case "retry": {
        const jobId = positionals[1];
        if (!jobId) throw new Error("Usage: agy-resume retry <job-id>");
        const tasksPath = getTasksPath();
        const store = loadStore(tasksPath);
        const job = retryJob(store, jobId);
        saveStoreAtomic(tasksPath, store);
        console.log(`Re-queued ${job.id} for retry.`);
        return 0;
      }

      case "clear": {
        const tasksPath = getTasksPath();
        const store = loadStore(tasksPath);
        const removed = pruneCompleted(store);
        saveStoreAtomic(tasksPath, store);
        console.log(`Removed ${removed} completed/cancelled job(s).`);
        return 0;
      }

      case "logs": {
        const maxLines = flags.lines ? Number(flags.lines) : 50;
        const lines = readRecentLogs(getLogPath(), maxLines);
        if (lines.length === 0) {
          console.log("No logs recorded yet.");
          return 0;
        }
        console.log(lines.join("\n"));
        return 0;
      }

      case "run": {
        const summary = await runDueJobs({
          dryRun: Boolean(flags["dry-run"] || flags.dryRun),
          verbose: Boolean(flags.verbose),
        });
        if (flags.json) {
          console.log(JSON.stringify(summary, null, 2));
        }
        return 0;
      }

      case "install": {
        const result = installSidecar({
          sidecarId: typeof flags.id === "string" ? flags.id : DEFAULT_SIDECAR_ID,
          cronIntervalMinutes: flags.interval ? Number(flags.interval) : 2,
          timezone: typeof flags.tz === "string" ? flags.tz : getLocalTimezone(),
        });
        console.log(`Installed sidecar "${result.sidecarId}" (starts DISABLED):`);
        console.log(`  Schedule: ${result.cron}`);
        console.log(`  Entry:    ${result.entryPath}`);
        console.log(`  Manifest: ${result.sidecarJsonPath}`);
        console.log("\nEnable it in Antigravity Automations dashboard before expecting automatic runs.");
        return 0;
      }

      case "uninstall": {
        const result = uninstallSidecar({
          sidecarId: typeof flags.id === "string" ? flags.id : DEFAULT_SIDECAR_ID,
        });
        console.log(`Removed ${result.removed.length} file(s) from ${result.sidecarDir}.`);
        return 0;
      }

      case "ui": {
        const preferredPort = flags.port ? Number(flags.port) : 47821;
        const { url } = await startDashboardServer({ preferredPort });
        console.log(`Antigravity Auto-Resume dashboard listening at ${url}`);
        console.log("Press Ctrl+C to stop.");
        if (flags.open) {
          openBrowser(url);
        }
        // Keep process alive until terminated.
        await new Promise(() => {});
        return 0;
      }

      case "doctor": {
        const target = resolveAgentApiTarget();
        const brainDir = getBrainDir();
        const dataDir = getDataDir();
        const tasksPath = getTasksPath();
        const store = loadStore(tasksPath);
        const sidecar = getInstallStatus();
        const convCount = fs.existsSync(brainDir) ? discoverConversations({ limit: 50 }).length : 0;

        console.log("agy-resume doctor");
        console.log("=================");
        console.log(`Node.js:          ${process.version}`);
        console.log(`Platform:         ${process.platform} (${process.arch})`);
        console.log(`Timezone:         ${getLocalTimezone()}`);
        console.log(`Data directory:   ${dataDir}`);
        console.log(`Tasks file:       ${tasksPath} (${store.jobs.filter((j) => j.status === "pending").length} pending / ${store.jobs.length} total)`);
        console.log(`Brain directory:  ${brainDir} (${fs.existsSync(brainDir) ? `OK, ${convCount} recent conversations` : "MISSING"})`);
        console.log(`AgentAPI target:  ${target.mode} (${target.executable || "NOT FOUND"})`);
        console.log(`Sidecar files:    ${sidecar.installed ? `INSTALLED (${sidecar.cron})` : "NOT INSTALLED"}`);
        console.log(`Sidecar dir:      ${sidecar.sidecarDir}`);
        return target.mode === "missing" ? 1 : 0;
      }

      default:
        console.error(`Unknown command: "${cmd}". Run "agy-resume --help" for usage.`);
        return 1;
    }
  } catch (err) {
    console.error(`Error: ${err?.message || err}`);
    return 1;
  }
}
