import { execFileSync } from "node:child_process";
import { resolveAgentApiTarget } from "./paths.mjs";

/**
 * Sends a resume message to an Antigravity conversation via `agentapi send-message`.
 * When the native `language_server` binary is available, it is invoked directly
 * without passing through cmd.exe so Unicode text (e.g. Chinese) stays intact.
 *
 * @param {object} options
 * @param {string} options.conversationId
 * @param {string} options.message
 * @param {boolean} [options.asUser=true]
 * @param {string} [options.model=""]
 * @param {number} [options.timeoutMs=30000]
 * @param {object} [options.target]
 * @returns {{ ok: true, stdout: string, mode: string }}
 */
export function sendResumeMessage({
  conversationId,
  message,
  asUser = true,
  model = "",
  timeoutMs = 30000,
  target,
}) {
  const resolved = target || resolveAgentApiTarget();
  if (resolved.mode === "missing" || !resolved.executable) {
    throw new Error(
      "Antigravity agentapi executable not found. Set AGY_LANGUAGE_SERVER_BIN or AGY_APP_DIR."
    );
  }

  const args = ["send-message"];
  if (asUser) {
    args.push("--as-user");
  }
  if (model && String(model).trim()) {
    args.push(`--model=${String(model).trim()}`);
  }
  args.push(String(conversationId), String(message));

  const execOpts = {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  };

  let stdout = "";
  if (resolved.mode === "language_server") {
    stdout = execFileSync(resolved.executable, ["agentapi", ...args], execOpts);
  } else if (process.platform === "win32" && /\.(bat|cmd)$/i.test(resolved.executable)) {
    stdout = execFileSync("cmd.exe", ["/d", "/s", "/c", resolved.executable, ...args], execOpts);
  } else {
    stdout = execFileSync(resolved.executable, args, execOpts);
  }

  return { ok: true, stdout: String(stdout || "").trim(), mode: resolved.mode };
}

/**
 * Posts an optional webhook JSON notification. Never throws on network errors.
 *
 * @param {string} webhookUrl
 * @param {object} payload
 * @param {number} [timeoutMs=8000]
 * @returns {Promise<{ ok: boolean, status?: number, error?: string }>}
 */
export async function sendWebhook(webhookUrl, payload, timeoutMs = 8000) {
  const url = String(webhookUrl || "").trim();
  if (!url) {
    return { ok: false, error: "empty url" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}
