import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { startDashboardServer } from "../src/web/server.mjs";

describe("local web dashboard API", () => {
  it("serves UI and supports CRUD + dry-run on loopback only", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-web-"));
    const tasksPath = path.join(dir, "tasks.json");
    const logPath = path.join(dir, "history.log");
    const brainDir = path.join(dir, "brain");
    const sidecarDir = path.join(dir, "sidecar");
    fs.mkdirSync(brainDir, { recursive: true });

    const { server, url } = await startDashboardServer({
      preferredPort: 0,
      tasksPath,
      logPath,
      brainDir,
      sidecarDir,
    });

    try {
      const htmlRes = await fetch(`${url}/`);
      assert.equal(htmlRes.status, 200);
      assert.ok((await htmlRes.text()).includes("Antigravity Auto-Resume"));

      const statusRes = await fetch(`${url}/api/status`);
      assert.equal(statusRes.status, 200);
      const status = await statusRes.json();
      assert.equal(status.stats.total, 0);

      const createRes = await fetch(`${url}/api/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inDuration: "1h15m",
          buffer: "2m",
          message: "继续",
          targets: [{ id: "conv-web-1", name: "Web Test" }],
        }),
      });
      assert.equal(createRes.status, 201);
      const { job } = await createRes.json();
      assert.equal(job.status, "pending");

      const dryRes = await fetch(`${url}/api/dry-run`, { method: "POST" });
      assert.equal(dryRes.status, 200);
      const dry = await dryRes.json();
      assert.equal(dry.summary.totalPending, 1);

      const cancelRes = await fetch(`${url}/api/jobs/${job.id}/cancel`, { method: "POST" });
      assert.equal(cancelRes.status, 200);
      assert.equal((await cancelRes.json()).job.status, "cancelled");

      const delRes = await fetch(`${url}/api/jobs/${job.id}`, { method: "DELETE" });
      assert.equal(delRes.status, 200);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
