import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCountdown, formatIsoWithOffset, parseDurationMs, parseResumeTime } from "../src/core/time.mjs";

describe("time helpers", () => {
  it("parses English and Chinese durations", () => {
    assert.equal(parseDurationMs("2h34m"), (2 * 60 + 34) * 60 * 1000);
    assert.equal(parseDurationMs("2h 34m"), (2 * 60 + 34) * 60 * 1000);
    assert.equal(parseDurationMs("2小时34分"), (2 * 60 + 34) * 60 * 1000);
    assert.equal(parseDurationMs("45分钟"), 45 * 60 * 1000);
    assert.equal(parseDurationMs("90s"), 90 * 1000);
    assert.equal(parseDurationMs("1d2h"), 26 * 60 * 60 * 1000);
    assert.equal(parseDurationMs("0m"), 0);
  });

  it("rejects invalid durations", () => {
    assert.throws(() => parseDurationMs(""));
    assert.throws(() => parseDurationMs("abc"));
    assert.throws(() => parseDurationMs("10 lightyears"));
  });

  it("computes relative resume time with default 3m buffer", () => {
    const now = new Date("2026-06-01T01:00:00Z");
    const res = parseResumeTime({ inDuration: "2h30m", now });
    assert.equal(res.bufferMs, 3 * 60 * 1000);
    assert.equal(res.resumeAt.getTime(), now.getTime() + (2 * 60 + 33) * 60 * 1000);
  });

  it("rolls past HH:mm forward to tomorrow", () => {
    const now = new Date(2026, 5, 1, 10, 0, 0, 0);
    const res = parseResumeTime({ at: "09:30", now });
    assert.equal(res.bufferMs, 0);
    assert.equal(res.resumeAt.getDate(), 2);
    assert.equal(res.resumeAt.getHours(), 9);
    assert.equal(res.resumeAt.getMinutes(), 30);
  });

  it("keeps future HH:mm on the same day and applies custom buffer", () => {
    const now = new Date(2026, 5, 1, 1, 0, 0, 0);
    const res = parseResumeTime({ at: "03:36", buffer: "4m", now });
    assert.equal(res.resumeAt.getDate(), 1);
    assert.equal(res.resumeAt.getHours(), 3);
    assert.equal(res.resumeAt.getMinutes(), 40);
  });

  it("formats ISO timestamps with timezone offset and countdowns", () => {
    const iso = formatIsoWithOffset(new Date(2026, 5, 1, 3, 40, 0, 0));
    assert.match(iso, /^\d{4}-\d{2}-\d{2}T03:40:00[+-]\d{2}:\d{2}$/);
    assert.equal(formatCountdown(1000, 2000), "due now");
    assert.equal(formatCountdown(90_000, 0), "1m 30s");
  });
});
