import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getLogPath, getTasksPath } from "./paths.mjs";

export const STORE_VERSION = 1;

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function generateJobId(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = crypto.randomBytes(2).toString("hex");
  return `job_${stamp}_${rand}`;
}

/**
 * Loads tasks.json from disk. Returns an empty store if the file does not exist.
 * If JSON is corrupted, saves a timestamped `.bak` copy before throwing.
 *
 * @param {string} [tasksPath]
 * @returns {{ version: number, jobs: Array<object> }}
 */
export function loadStore(tasksPath = getTasksPath()) {
  if (!fs.existsSync(tasksPath)) {
    return { version: STORE_VERSION, jobs: [] };
  }
  const raw = fs.readFileSync(tasksPath, "utf8");
  if (!raw.trim()) {
    return { version: STORE_VERSION, jobs: [] };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.jobs)) {
      throw new Error("Invalid store shape: expected `{ version, jobs: [] }`.");
    }
    return {
      version: parsed.version || STORE_VERSION,
      jobs: parsed.jobs,
    };
  } catch (err) {
    const backupPath = `${tasksPath}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(tasksPath, backupPath);
    } catch {
      // Best-effort backup.
    }
    throw new Error(`Failed to parse ${tasksPath} (backup: ${backupPath}): ${err.message}`);
  }
}

/**
 * Atomically persists the store using a PID-scoped temp file + rename.
 *
 * @param {string} tasksPath
 * @param {{ version: number, jobs: Array<object> }} data
 */
export function saveStoreAtomic(tasksPath, data) {
  ensureParentDir(tasksPath);
  const tmpPath = `${tasksPath}.tmp.${process.pid}.${Date.now()}`;
  const payload = JSON.stringify(
    {
      version: data?.version || STORE_VERSION,
      jobs: Array.isArray(data?.jobs) ? data.jobs : [],
    },
    null,
    2
  ) + "\n";

  fs.writeFileSync(tmpPath, payload, "utf8");
  try {
    fs.renameSync(tmpPath, tasksPath);
  } catch (err) {
    // Windows fallback if destination is briefly held by another reader.
    fs.copyFileSync(tmpPath, tasksPath);
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
    if (!fs.existsSync(tasksPath)) {
      throw err;
    }
  }
}

/**
 * Normalizes and deduplicates job targets.
 */
function normalizeTargets(targets) {
  const seen = new Set();
  const out = [];
  for (const item of targets || []) {
    const id = String(typeof item === "string" ? item : item?.id || "").trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const name = String((typeof item === "object" && (item?.name || item?.title)) || id).trim();
    out.push({
      id,
      name,
      sent: false,
      attempts: 0,
      sent_at: null,
      last_error: null,
    });
  }
  if (out.length === 0) {
    throw new Error("At least one target conversation ID is required.");
  }
  return out;
}

/**
 * Creates a new pending resume job and appends it to `store.jobs`.
 */
export function createJob(store, options) {
  const {
    resumeAtIso,
    message = "继续",
    targets,
    note = "",
    delayMs = 3000,
    maxAttempts = 5,
    webhookUrl = "",
    model = "",
    now = new Date(),
  } = options;

  if (!resumeAtIso || Number.isNaN(Date.parse(resumeAtIso))) {
    throw new Error(`Invalid resumeAtIso timestamp: "${resumeAtIso}".`);
  }

  const job = {
    id: generateJobId(now),
    note: String(note || "").trim(),
    created_at: now.toISOString(),
    resume_at: resumeAtIso,
    message: String(message || "继续"),
    model: String(model || "").trim(),
    delay_ms: Math.max(0, Math.min(60000, Number.isFinite(Number(delayMs)) ? Number(delayMs) : 3000)),
    max_attempts: Math.max(1, Math.min(20, Number.isFinite(Number(maxAttempts)) ? Number(maxAttempts) : 5)),
    webhook_url: String(webhookUrl || "").trim(),
    status: "pending",
    completed_at: null,
    targets: normalizeTargets(targets),
  };

  store.jobs.push(job);
  return job;
}

/**
 * Finds a job by ID (exact match or unique prefix).
 */
export function findJob(store, jobId) {
  const needle = String(jobId || "").trim();
  if (!needle) return null;
  const exact = store.jobs.find((j) => j.id === needle);
  if (exact) return exact;
  const matches = store.jobs.filter((j) => j.id.startsWith(needle));
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Marks a job as cancelled.
 */
export function cancelJob(store, jobId) {
  const job = findJob(store, jobId);
  if (!job) {
    throw new Error(`Job not found: "${jobId}".`);
  }
  job.status = "cancelled";
  job.completed_at = new Date().toISOString();
  return job;
}

/**
 * Resets unsent targets and puts a failed/cancelled job back into pending state.
 */
export function retryJob(store, jobId) {
  const job = findJob(store, jobId);
  if (!job) {
    throw new Error(`Job not found: "${jobId}".`);
  }
  let resetCount = 0;
  for (const t of job.targets) {
    if (!t.sent) {
      t.attempts = 0;
      t.last_error = null;
      resetCount += 1;
    }
  }
  if (resetCount === 0) {
    throw new Error(`Job "${job.id}" has no unsent targets to retry.`);
  }
  job.status = "pending";
  job.completed_at = null;
  return job;
}

/**
 * Deletes a job by ID from the store.
 */
export function deleteJob(store, jobId) {
  const job = findJob(store, jobId);
  if (!job) {
    throw new Error(`Job not found: "${jobId}".`);
  }
  store.jobs = store.jobs.filter((j) => j.id !== job.id);
  return job;
}

/**
 * Removes all completed/cancelled jobs from the store and returns how many were pruned.
 */
export function pruneCompleted(store) {
  const before = store.jobs.length;
  store.jobs = store.jobs.filter((j) => j.status === "pending" || j.status === "partial_failed");
  return before - store.jobs.length;
}

/**
 * Appends a structured line to history.log.
 */
export function appendLog(logPath = getLogPath(), level = "INFO", message = "") {
  ensureParentDir(logPath);
  const ts = new Date().toISOString();
  const cleanMsg = String(message).replace(/\r?\n/g, " ");
  fs.appendFileSync(logPath, `[${ts}] [${level}] ${cleanMsg}\n`, "utf8");
}

/**
 * Reads the last `maxLines` lines from history.log.
 */
export function readRecentLogs(logPath = getLogPath(), maxLines = 100) {
  if (!fs.existsSync(logPath)) {
    return [];
  }
  const content = fs.readFileSync(logPath, "utf8");
  const lines = content.split(/\r?\n/).filter(Boolean);
  const cap = Math.max(1, Math.min(1000, Number(maxLines) || 100));
  return lines.slice(-cap);
}
