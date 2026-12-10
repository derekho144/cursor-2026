import { describe, expect, it } from "vitest";
import { decideGoogleAdsMonthExpenseAction } from "./googleAdsMonthExpense";

describe("decideGoogleAdsMonthExpenseAction", () => {
  it("upserts when API reports positive spend", () => {
    expect(decideGoogleAdsMonthExpenseAction(12.34, false)).toBe("upsert");
    expect(decideGoogleAdsMonthExpenseAction(0.01, true)).toBe("upsert");
  });

  it("clears stale positive spend when API reports zero", () => {
    expect(decideGoogleAdsMonthExpenseAction(0, true)).toBe("clear");
    expect(decideGoogleAdsMonthExpenseAction(-0.004, true)).toBe("clear"); // rounds to 0
  });

  it("noops when API reports zero and no existing positive spend", () => {
    expect(decideGoogleAdsMonthExpenseAction(0, false)).toBe("noop");
  });
});
