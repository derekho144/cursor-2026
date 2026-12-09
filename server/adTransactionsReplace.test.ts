/**
 * Guards for atomic ad_transactions replace — wipe-then-fail-open was wiping the
 * ledger then swallowing mid-insert errors while still marking sync success.
 */
import { describe, expect, it } from "vitest";
import { replaceAdTransactionsForPlatform } from "./db";

describe("replaceAdTransactionsForPlatform", () => {
  it("refuses an empty replacement set (would wipe the ledger)", async () => {
    await expect(
      replaceAdTransactionsForPlatform("hellotoby", [])
    ).rejects.toThrow(/empty set|wipe ledger/i);
  });

  it("refuses empty replace for 360pro as well", async () => {
    await expect(
      replaceAdTransactionsForPlatform("360pro", [])
    ).rejects.toThrow(/360pro/);
  });
});
