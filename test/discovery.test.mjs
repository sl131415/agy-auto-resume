import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { discoverConversations, redactSecrets } from "../src/core/discovery.mjs";

function makeBrainFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-disc-"));
  const userConv = "11111111-1111-4111-8111-111111111111";
  const sysConv = "22222222-2222-4222-8222-222222222222";

  const userLogDir = path.join(root, userConv, ".system_generated", "logs");
  fs.mkdirSync(userLogDir, { recursive: true });
  fs.writeFileSync(
    path.join(userLogDir, "transcript.jsonl"),
    JSON.stringify({
      source: "USER_EXPLICIT",
      created_at: "2026-06-01T00:00:00Z",
      content: "<USER_REQUEST>\nBuild app using key sk-test_FAKEKEY1234567890 and Bearer abc.def.ghi\n</USER_REQUEST>",
    }) + "\n",
    "utf8"
  );

  const sysLogDir = path.join(root, sysConv, ".system_generated", "logs");
  fs.mkdirSync(sysLogDir, { recursive: true });
  fs.writeFileSync(
    path.join(sysLogDir, "transcript.jsonl"),
    JSON.stringify({
      source: "SYSTEM",
      created_at: "2026-06-01T01:00:00Z",
      content: "internal subagent message",
    }) + "\n",
    "utf8"
  );

  return { root, userConv, sysConv };
}

describe("discovery and redaction", () => {
  it("redacts common secret tokens", () => {
    const out = redactSecrets("k1=sk-abcd1234efgh5678 k2=ghp_1234567890abcdef Bearer secretTok.123");
    assert.ok(!out.includes("sk-abcd1234efgh5678"));
    assert.ok(!out.includes("ghp_1234567890abcdef"));
    assert.ok(!out.includes("secretTok.123"));
    assert.ok(out.includes("[REDACTED]"));
  });

  it("discovers user conversations, filters system ones, and redacts prompts", () => {
    const { root, userConv, sysConv } = makeBrainFixture();
    try {
      const list = discoverConversations({ brainDir: root, limit: 10 });
      assert.equal(list.length, 1);
      assert.equal(list[0].id, userConv);
      assert.ok(!list[0].title.includes("FAKEKEY1234567890"));
      assert.ok(list[0].title.includes("[REDACTED]"));

      const withSys = discoverConversations({ brainDir: root, limit: 10, includeSystem: true });
      assert.equal(withSys.length, 2);
      assert.ok(withSys.some((c) => c.id === sysConv));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
