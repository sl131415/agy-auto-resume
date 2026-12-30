import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverConversations } from "../core/discovery.mjs";
import { getInstallStatus, installSidecar } from "../core/installer.mjs";
import {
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
  deleteJob,
  loadStore,
  pruneCompleted,
  readRecentLogs,
  retryJob,
  saveStoreAtomic,
} from "../core/store.mjs";
import { parseResumeTime } from "../core/time.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(__dirname, "index.html");
const MAX_BODY_BYTES = 1024 * 1024;

function isAllowedHost(hostHeader) {
  if (!hostHeader) return false;
  const host = String(hostHeader).split(":")[0].toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Request body too large."));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

/**
 * Creates the local HTTP request handler bound to loopback only.
 * Accepts path overrides for isolated testing.
 */
export function createDashboardServer(options = {}) {
  const tasksPath = options.tasksPath || getTasksPath();
  const logPath = options.logPath || getLogPath();
  const brainDir = options.brainDir || getBrainDir();
  const sidecarDir = options.sidecarDir;
  const htmlContent = fs.readFileSync(HTML_PATH, "utf8");

  return http.createServer(async (req, res) => {
    // Defend against DNS rebinding from untrusted browser origins.
    if (!isAllowedHost(req.headers.host)) {
      sendJson(res, 403, { error: "Forbidden host header." });
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = reqUrl.pathname;
    const method = req.method || "GET";

    try {
      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(htmlContent);
        return;
      }

      if (method === "GET" && pathname === "/api/status") {
        const store = loadStore(tasksPath);
        const pending = store.jobs.filter((j) => j.status === "pending").length;
        const done = store.jobs.filter((j) => j.status === "done").length;
        const failed = store.jobs.filter((j) => j.status === "partial_failed").length;
        const target = resolveAgentApiTarget();
        const sidecar = getInstallStatus(sidecarDir ? { sidecarDir } : undefined);
        sendJson(res, 200, {
          version: "1.0.0",
          nodeVersion: process.version,
          platform: process.platform,
          timezone: getLocalTimezone(),
          dataDir: path.dirname(tasksPath),
          tasksPath,
          brainDir,
          brainExists: fs.existsSync(brainDir),
          agentApi: {
            mode: target.mode,
            found: target.mode !== "missing",
          },
          sidecar: {
            installed: sidecar.installed,
            cron: sidecar.cron,
            displayName: sidecar.displayName,
            sidecarId: sidecar.sidecarId,
          },
          stats: {
            total: store.jobs.length,
            pending,
            done,
            failed,
          },
          serverTime: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/conversations") {
        const limit = Number(reqUrl.searchParams.get("limit")) || 30;
        const query = reqUrl.searchParams.get("query") || "";
        const includeSystem = reqUrl.searchParams.get("all") === "1";
        const conversations = discoverConversations({ brainDir, limit, query, includeSystem });
        sendJson(res, 200, { conversations });
        return;
      }

      if (method === "GET" && pathname === "/api/jobs") {
        const store = loadStore(tasksPath);
        const jobs = [...store.jobs].sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
        sendJson(res, 200, { jobs });
        return;
      }

      if (method === "POST" && pathname === "/api/jobs") {
        const body = await readJsonBody(req);
        const { iso, bufferMs } = parseResumeTime({
          at: body.at,
          inDuration: body.inDuration,
          buffer: body.buffer,
        });
        const store = loadStore(tasksPath);
        const job = createJob(store, {
          resumeAtIso: iso,
          message: body.message || "继续",
          targets: body.targets,
          note: body.note || "",
          delayMs: body.delayMs,
          maxAttempts: body.maxAttempts,
          webhookUrl: body.webhookUrl || "",
          model: body.model || "",
        });
        saveStoreAtomic(tasksPath, store);
        sendJson(res, 201, { job, bufferMs });
        return;
      }

      if (method === "POST" && pathname === "/api/jobs/clear") {
        const store = loadStore(tasksPath);
        const removed = pruneCompleted(store);
        saveStoreAtomic(tasksPath, store);
        sendJson(res, 200, { removed });
        return;
      }

      const actionMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/(cancel|retry)$/);
      if (method === "POST" && actionMatch) {
        const jobId = decodeURIComponent(actionMatch[1]);
        const action = actionMatch[2];
        const store = loadStore(tasksPath);
        const job = action === "cancel" ? cancelJob(store, jobId) : retryJob(store, jobId);
        saveStoreAtomic(tasksPath, store);
        sendJson(res, 200, { job });
        return;
      }

      const deleteMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
      if (method === "DELETE" && deleteMatch) {
        const jobId = decodeURIComponent(deleteMatch[1]);
        const store = loadStore(tasksPath);
        const job = deleteJob(store, jobId);
        saveStoreAtomic(tasksPath, store);
        sendJson(res, 200, { deleted: job.id });
        return;
      }

      if (method === "POST" && pathname === "/api/dry-run") {
        const lines = [];
        const summary = await runDueJobs({
          tasksPath,
          logPath,
          dryRun: true,
          verbose: true,
          onOutput: (line) => lines.push(line),
        });
        sendJson(res, 200, { summary, lines });
        return;
      }

      if (method === "POST" && pathname === "/api/install") {
        const body = await readJsonBody(req);
        const result = installSidecar({
          cronIntervalMinutes: body.interval || 2,
          timezone: body.timezone || getLocalTimezone(),
          ...(sidecarDir ? { sidecarDir } : {}),
        });
        sendJson(res, 200, { result });
        return;
      }

      if (method === "GET" && pathname === "/api/logs") {
        const linesCount = Number(reqUrl.searchParams.get("lines")) || 100;
        const lines = readRecentLogs(logPath, linesCount);
        sendJson(res, 200, { lines });
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (err) {
      sendJson(res, 400, { error: String(err?.message || err) });
    }
  });
}

/**
 * Starts the dashboard server on 127.0.0.1, retrying subsequent ports if occupied.
 */
export async function startDashboardServer(options = {}) {
  const preferredPort = Number.isFinite(Number(options.preferredPort)) ? Number(options.preferredPort) : 47821;
  const maxTries = preferredPort === 0 ? 1 : 10;

  for (let i = 0; i < maxTries; i++) {
    const port = preferredPort === 0 ? 0 : preferredPort + i;
    const server = createDashboardServer(options);

    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
      });
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : port;
      return {
        server,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
      };
    } catch (err) {
      if (err?.code === "EADDRINUSE" && i < maxTries - 1) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(`Could not bind dashboard server starting from port ${preferredPort}.`);
}
