import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Default Antigravity sidecar identifier.
 */
export const DEFAULT_SIDECAR_ID = "agy-auto-resume";

/**
 * Returns the portable data directory for queue state and execution logs.
 * Override via AGY_RESUME_HOME.
 */
export function getDataDir() {
  if (process.env.AGY_RESUME_HOME) {
    return path.resolve(process.env.AGY_RESUME_HOME);
  }
  return path.join(os.homedir(), ".agy-auto-resume");
}

/**
 * Returns the path to tasks.json inside the data directory.
 */
export function getTasksPath() {
  return path.join(getDataDir(), "tasks.json");
}

/**
 * Returns the path to history.log inside the data directory.
 */
export function getLogPath() {
  return path.join(getDataDir(), "history.log");
}

/**
 * Returns the Antigravity config directory (~/.gemini/config).
 * Override via AGY_CONFIG_DIR.
 */
export function getGeminiConfigDir() {
  if (process.env.AGY_CONFIG_DIR) {
    return path.resolve(process.env.AGY_CONFIG_DIR);
  }
  return path.join(os.homedir(), ".gemini", "config");
}

/**
 * Returns the Antigravity app directory (~/.gemini/antigravity).
 * Override via AGY_APP_DIR.
 */
export function getAntigravityDir() {
  if (process.env.AGY_APP_DIR) {
    return path.resolve(process.env.AGY_APP_DIR);
  }
  return path.join(os.homedir(), ".gemini", "antigravity");
}

/**
 * Returns the Antigravity brain directory (~/.gemini/antigravity/brain).
 * Override via AGY_BRAIN_DIR.
 */
export function getBrainDir() {
  if (process.env.AGY_BRAIN_DIR) {
    return path.resolve(process.env.AGY_BRAIN_DIR);
  }
  return path.join(getAntigravityDir(), "brain");
}

/**
 * Returns the sidecar directory path for the given sidecar ID.
 */
export function getSidecarDir(id = DEFAULT_SIDECAR_ID) {
  return path.join(getGeminiConfigDir(), "sidecars", id);
}

/**
 * Returns the host's IANA timezone name (e.g. "Asia/Shanghai", "UTC").
 */
export function getLocalTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Resolves the executable used to invoke `agentapi send-message`.
 * Prefers the native `language_server(.exe)` binary so Unicode arguments
 * (such as Chinese text) bypass cmd.exe code-page mangling on Windows.
 *
 * @param {object} [options]
 * @param {string} [options.antigravityDir]
 * @param {string} [options.platform]
 * @param {string} [options.languageServerBin]
 * @returns {{ mode: "language_server" | "agentapi" | "missing", executable: string | null, wrapperPath: string | null }}
 */
export function resolveAgentApiTarget(options = {}) {
  const platform = options.platform || process.platform;
  const agyDir = options.antigravityDir || getAntigravityDir();
  const envBin = options.languageServerBin ?? process.env.AGY_LANGUAGE_SERVER_BIN;

  if (envBin && fs.existsSync(envBin)) {
    return { mode: "language_server", executable: path.resolve(envBin), wrapperPath: null };
  }

  const binDir = path.join(agyDir, "bin");
  const candidates =
    platform === "win32"
      ? [path.join(binDir, "agentapi.bat"), path.join(binDir, "agentapi.cmd"), path.join(binDir, "agentapi")]
      : [path.join(binDir, "agentapi"), path.join(binDir, "agentapi.sh")];

  for (const wrapperPath of candidates) {
    if (!fs.existsSync(wrapperPath)) {
      continue;
    }
    try {
      const content = fs.readFileSync(wrapperPath, "utf8");
      const quotedMatch = content.match(/"([^"\r\n]*language_server(?:\.exe)?)"/i);
      const unquotedMatch = content.match(/([^\s"']*language_server(?:\.exe)?)/i);
      const extracted = quotedMatch?.[1] || unquotedMatch?.[1] || null;
      if (extracted && fs.existsSync(extracted)) {
        return { mode: "language_server", executable: extracted, wrapperPath };
      }
    } catch {
      // Fall back to invoking the wrapper directly.
    }
    return { mode: "agentapi", executable: wrapperPath, wrapperPath };
  }

  return { mode: "missing", executable: null, wrapperPath: null };
}
