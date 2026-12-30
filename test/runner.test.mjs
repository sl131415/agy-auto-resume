import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runDueJobs } from "../src/core/runner.mjs";
import { createJob, loadStore, saveStoreAtomic } from "../src/core/store.mjs";

describe("runner idempotency and retries", () => {
  it("skips future jobs and simulates due jobs in dry-run mode", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-run-"));
    const tasksPath = path.join(dir, "tasks.json");
    const logPath = path.join(dir, "history.log");
    try {
      const store = loadStore(tasksPath);
      createJob(store, {
        resumeAtIso: "2026-06-01T03:40:00Z",
        message: "继续",
        targets: [{ id: "conv-1", name: "First" }],
      });
      saveStoreAtomic(tasksPath, store);

      const called = [];
      const early = await runDueJobs({
        tasksPath,
        logPath,
        nowMs: Date.parse("2026-06-01T03:39:00Z"),
        sender: (arg) => called.push(arg),
        sleep: () => {},
        onOutput: () => {},
      });
      assert.equal(early.dueJobs, 0);
      assert.equal(early.skippedFuture, 1);
      assert.equal(called.length, 0);

      const dry = await runDueJobs({
        tasksPath,
        logPath,
        dryRun: true,
        nowMs: Date.parse("2026-06-01T03:41:00Z"),
        sender: (arg) => called.push(arg),
        sleep: () => {},
        onOutput: () => {},
      });
      assert.equal(dry.dueJobs, 1);
      assert.equal(called.length, 0);
      assert.equal(loadStore(tasksPath).jobs[0].status, "pending");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists per-target progress and retries only failed targets", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-run-"));
    const tasksPath = path.join(dir, "tasks.json");
    const logPath = path.join(dir, "history.log");
    try {
      const store = loadStore(tasksPath);
      createJob(store, {
        resumeAtIso: "2026-06-01T03:40:00Z",
        message: "继续",
        maxAttempts: 2,
        delayMs: 0,
        webhookUrl: "https://example.invalid/hook",
        targets: [
          { id: "conv-1", name: "One" },
          { id: "conv-2", name: "Two" },
        ],
      });
      saveStoreAtomic(tasksPath, store);

      let failSecond = true;
      const sentIds = [];
      const webhooks = [];

      const r1 = await runDueJobs({
        tasksPath,
        logPath,
        nowMs: Date.parse("2026-06-01T03:40:05Z"),
        sender: ({ conversationId }) => {
          if (conversationId === "conv-2" && failSecond) {
            throw new Error("temporary network hiccup");
          }
          sentIds.push(conversationId);
        },
        sleep: () => {},
        webhook: async (url, payload) => {
          webhooks.push({ url, payload });
          return { ok: true, status: 200 };
        },
        onOutput: () => {},
      });

      assert.equal(r1.sentCount, 1);
      assert.equal(r1.failedCount, 1);
      assert.equal(loadStore(tasksPath).jobs[0].status, "pending");
      assert.equal(webhooks.length, 0);

      failSecond = false;
      const r2 = await runDueJobs({
        tasksPath,
        logPath,
        nowMs: Date.parse("2026-06-01T03:42:05Z"),
        sender: ({ conversationId }) => sentIds.push(conversationId),
        sleep: () => {},
        webhook: async (url, payload) => {
          webhooks.push({ url, payload });
          return { ok: true, status: 200 };
        },
        onOutput: () => {},
      });

      assert.equal(r2.sentCount, 1);
      assert.deepEqual(sentIds, ["conv-1", "conv-2"]);
      assert.equal(loadStore(tasksPath).jobs[0].status, "done");
      assert.equal(webhooks.length, 1);
      assert.equal(webhooks[0].payload.sent, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
