import fs from "node:fs";
import path from "node:path";
import { getBrainDir } from "./paths.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PREVIEW_BYTES = 16 * 1024;
const MAX_TITLE_LEN = 120;

/**
 * Redacts common API keys, bearer tokens, and secret-like assignments from text.
 *
 * @param {string} text
 * @returns {string}
 */
export function redactSecrets(text) {
  if (!text) return "";
  return String(text)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/\bgh[opsu]_[A-Za-z0-9]{10,}\b/g, "[REDACTED]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[REDACTED]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]")
    .replace(/((?:api[_-]?key|token|secret|password)\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{12,})/gi, "$1[REDACTED]")
    .replace(/\b([0-9a-f]{32,})\b/gi, (match, _g, offset, whole) => {
      const prefix = whole.slice(Math.max(0, offset - 24), offset);
      if (/(?:key|token|secret|pass|auth)/i.test(prefix)) {
        return "[REDACTED]";
      }
      return match;
    });
}

/**
 * Reads up to `maxBytes` from the beginning of a file without loading large transcripts into memory.
 */
function readFileHead(filePath, maxBytes = MAX_PREVIEW_BYTES) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Extracts a clean, single-line, redacted summary from a raw user prompt payload.
 */
function extractTitle(content) {
  let text = String(content ?? "");
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    const openIdx = text.indexOf("<USER_REQUEST>");
    if (openIdx !== -1) {
      text = text.slice(openIdx + "<USER_REQUEST>".length);
    }
  }
  text = text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  text = redactSecrets(text);
  if (text.length > MAX_TITLE_LEN) {
    text = text.slice(0, MAX_TITLE_LEN - 3).trimEnd() + "...";
  }
  return text || "(empty prompt)";
}

/**
 * Discovers recent local Antigravity conversations by reading the first lines
 * of each brain transcript. Never exposes raw API keys or system prompts.
 *
 * @param {object} [options]
 * @param {string} [options.brainDir]
 * @param {number} [options.limit=20]
 * @param {string} [options.query=""]
 * @param {boolean} [options.includeSystem=false]
 * @returns {Array<{ id: string, title: string, updatedAt: string, updatedAtMs: number, createdAt: string | null, isSystem: boolean }>}
 */
export function discoverConversations(options = {}) {
  const brainDir = options.brainDir || getBrainDir();
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.min(200, options.limit)) : 20;
  const query = String(options.query || "").trim().toLowerCase();
  const includeSystem = Boolean(options.includeSystem);

  if (!fs.existsSync(brainDir)) {
    return [];
  }

  let entries;
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !UUID_RE.test(entry.name)) {
      continue;
    }
    const dirPath = path.join(brainDir, entry.name);
    const transcriptPath = path.join(dirPath, ".system_generated", "logs", "transcript.jsonl");
    let stat;
    try {
      stat = fs.existsSync(transcriptPath) ? fs.statSync(transcriptPath) : fs.statSync(dirPath);
    } catch {
      continue;
    }
    candidates.push({ id: entry.name, transcriptPath, mtimeMs: stat.mtimeMs });
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const results = [];
  for (const cand of candidates) {
    if (results.length >= limit) {
      break;
    }

    let title = "(no transcript)";
    let createdAt = null;
    let isSystem = false;

    if (fs.existsSync(cand.transcriptPath)) {
      try {
        const head = readFileHead(cand.transcriptPath);
        const lines = head.split(/\r?\n/).filter(Boolean).slice(0, 8);
        let foundUser = false;
        let sawSystem = false;

        for (const line of lines) {
          let record;
          try {
            record = JSON.parse(line);
          } catch {
            // Line may be truncated at the preview boundary.
            if (!foundUser && /"source"\s*:\s*"USER_EXPLICIT"/.test(line)) {
              const contentMatch = line.match(/"content"\s*:\s*"([\s\S]*)/);
              if (contentMatch) {
                title = extractTitle(contentMatch[1].replace(/\\n/g, " ").replace(/\\"/g, '"'));
                foundUser = true;
              }
            }
            continue;
          }

          if (!createdAt && record.created_at) {
            createdAt = record.created_at;
          }
          if (record.source === "USER_EXPLICIT" && record.content) {
            title = extractTitle(record.content);
            foundUser = true;
            break;
          }
          if (record.source === "SYSTEM") {
            sawSystem = true;
          }
        }

        if (!foundUser && sawSystem) {
          isSystem = true;
          title = "(system / subagent conversation)";
        }
      } catch {
        title = "(unreadable transcript)";
      }
    }

    if (isSystem && !includeSystem) {
      continue;
    }

    if (query) {
      const hay = `${cand.id} ${title}`.toLowerCase();
      if (!hay.includes(query)) {
        continue;
      }
    }

    results.push({
      id: cand.id,
      title,
      updatedAt: new Date(cand.mtimeMs).toISOString(),
      updatedAtMs: cand.mtimeMs,
      createdAt,
      isSystem,
    });
  }

  return results;
}
