import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { getInstallStatus, installSidecar, uninstallSidecar } from "../src/core/installer.mjs";

describe("sidecar installer", () => {
  it("installs, inspects, and uninstalls sidecar files cleanly", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-inst-"));
    try {
      const res = installSidecar({
        sidecarDir: dir,
        cronIntervalMinutes: 3,
        timezone: "UTC",
      });
      assert.ok(fs.existsSync(res.sidecarJsonPath));
      assert.ok(fs.existsSync(res.entryPath));

      const manifest = JSON.parse(fs.readFileSync(res.sidecarJsonPath, "utf8"));
      assert.equal(manifest.builtin, "schedule");
      assert.equal(manifest.restart_policy, "always");
      assert.equal(manifest.args[0], "CRON_TZ=UTC */3 * * * *");

      const status = getInstallStatus({ sidecarDir: dir });
      assert.equal(status.installed, true);

      const uninst = uninstallSidecar({ sidecarDir: dir });
      assert.equal(uninst.removed.length, 2);
      assert.equal(getInstallStatus({ sidecarDir: dir }).installed, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
