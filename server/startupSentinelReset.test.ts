import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "url";
import path from "path";

/**
 * Guardrail: startup SENTINEL recovery must release the claim without burning
 * follow_up_retry_count. Retry increments belong only to real send failures
 * (resetFollowUpSentinel).
 */
describe("startup SENTINEL reset", () => {
  it("does not increment follow_up_retry_count on crash recovery", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(path.join(here, "scheduler.ts"), "utf8");
    const startupBlock = src.slice(
      src.indexOf("On startup: reset any SENTINEL"),
      src.indexOf("Initial checks after 30s startup delay")
    );
    expect(startupBlock).toContain("follow_up_sent_at = NULL");
    expect(startupBlock).not.toMatch(
      /follow_up_retry_count\s*=\s*COALESCE\(follow_up_retry_count,\s*0\)\s*\+\s*1/
    );
  });
});
