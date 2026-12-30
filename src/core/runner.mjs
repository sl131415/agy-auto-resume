import { getLogPath, getTasksPath } from "./paths.mjs";
import { sendResumeMessage, sendWebhook } from "./sender.mjs";
import { appendLog, loadStore, saveStoreAtomic } from "./store.mjs";
import { formatCountdown } from "./time.mjs";

/**
 * Blocks synchronously for `ms` milliseconds without busy-waiting.
 */
export function sleepSync(ms) {
  const duration = Math.max(0, Number(ms) || 0);
  if (duration === 0) return;
  const buf = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buf), 0, 0, duration);
}

/**
 * Inspects pending jobs in tasks.json and sends messages for any job whose `resume_at` has passed.
 * Designed to be idempotent: state is persisted atomically after every single target attempt.
 *
 * @param {object} [options]
 * @param {string} [options.tasksPath]
 * @param {string} [options.logPath]
 * @param {boolean} [options.dryRun=false]
 * @param {boolean} [options.verbose=false]
 * @param {number} [options.nowMs]
 * @param {Function} [options.sender]
 * @param {Function} [options.sleep]
 * @param {Function} [options.webhook]
 * @param {Function} [options.onOutput]
 */
export async function runDueJobs(options = {}) {
  const tasksPath = options.tasksPath || getTasksPath();
  const logPath = options.logPath || getLogPath();
  const dryRun = Boolean(options.dryRun);
  const verbose = Boolean(options.verbose);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const sender = options.sender || sendResumeMessage;
  const sleep = options.sleep || sleepSync;
  const webhook = options.webhook || sendWebhook;
  const onOutput = options.onOutput || ((line) => process.stdout.write(`${line}\n`));

  const store = loadStore(tasksPath);
  const pendingJobs = store.jobs.filter((j) => j.status === "pending");

  const summary = {
    checkedAt: new Date(nowMs).toISOString(),
    dryRun,
    totalPending: pendingJobs.length,
    dueJobs: 0,
    sentCount: 0,
    failedCount: 0,
    skippedFuture: 0,
    details: [],
  };

  const emit = (level, msg, forceConsole = false) => {
    if (!dryRun) {
      appendLog(logPath, level, msg);
    }
    if (dryRun || verbose || forceConsole) {
      onOutput(`[${level}] ${msg}`);
    }
  };

  for (const job of pendingJobs) {
    const dueMs = Date.parse(job.resume_at);
    if (Number.isNaN(dueMs)) {
      emit("ERROR", `Job ${job.id} has invalid resume_at: "${job.resume_at}"`, true);
      summary.details.push({ jobId: job.id, action: "invalid_timestamp", resumeAt: job.resume_at });
      continue;
    }

    if (nowMs < dueMs) {
      summary.skippedFuture += 1;
      const remaining = formatCountdown(dueMs, nowMs);
      if (dryRun || verbose) {
        emit("INFO", `Job ${job.id} waiting until ${job.resume_at} (${remaining} remaining, ${job.targets.length} target(s))`);
      }
      summary.details.push({
        jobId: job.id,
        action: "waiting",
        resumeAt: job.resume_at,
        remaining,
        message: job.message,
        targets: job.targets.length,
      });
      continue;
    }

    summary.dueJobs += 1;
    const maxAttempts = Number.isFinite(Number(job.max_attempts)) ? Number(job.max_attempts) : 5;
    const delayMs = Number.isFinite(Number(job.delay_ms)) ? Number(job.delay_ms) : 3000;
    const eligible = job.targets.filter((t) => !t.sent && (t.attempts || 0) < maxAttempts);

    if (dryRun) {
      emit("DRY-RUN", `Job ${job.id} is due (${job.resume_at}): would send "${job.message}" to ${eligible.length} target(s).`);
      for (const t of eligible) {
        onOutput(`  - ${t.id} (${t.name})`);
      }
      summary.details.push({
        jobId: job.id,
        action: "would_send",
        resumeAt: job.resume_at,
        message: job.message,
        targets: eligible.map((t) => ({ id: t.id, name: t.name })),
      });
      continue;
    }

    emit("INFO", `Job ${job.id} triggered (${job.resume_at}); sending "${job.message}" to ${eligible.length} target(s).`, true);

    let jobSent = 0;
    let jobFailed = 0;

    for (let i = 0; i < eligible.length; i++) {
      const target = eligible[i];
      try {
        sender({
          conversationId: target.id,
          message: job.message || "继续",
          asUser: true,
          model: job.model || "",
        });
        target.sent = true;
        target.sent_at = new Date().toISOString();
        target.last_error = null;
        jobSent += 1;
        summary.sentCount += 1;
        emit("OK", `Job ${job.id} sent to ${target.id} (${target.name})`, true);
      } catch (err) {
        const errText = String(err?.stderr || err?.message || err).trim().slice(0, 500);
        target.attempts = (target.attempts || 0) + 1;
        target.last_error = errText;
        jobFailed += 1;
        summary.failedCount += 1;
        emit("WARN", `Job ${job.id} failed for ${target.id} (attempt ${target.attempts}/${maxAttempts}): ${errText}`, true);
      }

      saveStoreAtomic(tasksPath, store);

      if (i < eligible.length - 1 && delayMs > 0) {
        sleep(delayMs);
      }
    }

    const allSent = job.targets.every((t) => t.sent === true);
    const hasRetryable = job.targets.some((t) => !t.sent && (t.attempts || 0) < maxAttempts);

    if (allSent) {
      job.status = "done";
      job.completed_at = new Date().toISOString();
      emit("INFO", `Job ${job.id} completed: all ${job.targets.length} target(s) resumed.`, true);
    } else if (!hasRetryable) {
      job.status = "partial_failed";
      job.completed_at = new Date().toISOString();
      emit("ERROR", `Job ${job.id} finished as partial_failed (retries exhausted).`, true);
    }

    saveStoreAtomic(tasksPath, store);

    if ((allSent || !hasRetryable) && job.webhook_url) {
      const hookResult = await webhook(job.webhook_url, {
        event: "agy_auto_resume",
        jobId: job.id,
        status: job.status,
        note: job.note,
        resumeAt: job.resume_at,
        sent: job.targets.filter((t) => t.sent).length,
        total: job.targets.length,
        completedAt: job.completed_at,
      });
      if (!hookResult?.ok) {
        emit("WARN", `Webhook failed for ${job.id}: ${hookResult?.error || hookResult?.status}`);
      }
    }

    summary.details.push({
      jobId: job.id,
      action: job.status,
      sent: jobSent,
      failed: jobFailed,
    });
  }

  return summary;
}
