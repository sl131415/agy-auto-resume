import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  cancelJob,
  createJob,
  deleteJob,
  loadStore,
  pruneCompleted,
  retryJob,
  saveStoreAtomic,
} from "../src/core/store.mjs";

describe("store persistence and lifecycle", () => {
  it("saves atomically, deduplicates targets, and supports cancel/retry/prune", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-store-"));
    const tasksPath = path.join(dir, "tasks.json");
    try {
      const store = loadStore(tasksPath);
      assert.equal(store.jobs.length, 0);

      const job = createJob(store, {
        resumeAtIso: "2026-06-01T03:40:00+08:00",
        message: "继续",
        targets: [
          { id: "conv-a", name: "Task A" },
          { id: "conv-a", name: "Task A dup" },
          { id: "conv-b", name: "Task B" },
        ],
      });
      assert.equal(job.targets.length, 2);
      saveStoreAtomic(tasksPath, store);

      const reloaded = loadStore(tasksPath);
      assert.equal(reloaded.jobs.length, 1);
      assert.equal(reloaded.jobs[0].message, "继续");

      cancelJob(reloaded, job.id.slice(0, 12));
      assert.equal(reloaded.jobs[0].status, "cancelled");

      retryJob(reloaded, job.id);
      assert.equal(reloaded.jobs[0].status, "pending");

      reloaded.jobs[0].status = "done";
      assert.equal(pruneCompleted(reloaded), 1);
      assert.equal(reloaded.jobs.length, 0);

      const j2 = createJob(reloaded, {
        resumeAtIso: "2026-06-01T05:00:00+08:00",
        targets: ["conv-c"],
      });
      deleteJob(reloaded, j2.id);
      assert.equal(reloaded.jobs.length, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
