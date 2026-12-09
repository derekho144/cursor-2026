import { describe, expect, it } from "vitest";
import { followUpDaysForSource, FOLLOW_UP_DAYS_BY_SOURCE } from "./followUpPolicy";
import { computeReceivableOutstanding } from "./opsInsights";

describe("computeReceivableOutstanding", () => {
  it("subtracts deposit and partial balance while still deposit_paid", () => {
    expect(
      computeReceivableOutstanding({
        paymentStatus: "deposit_paid",
        total: 10000,
        depositPaidAmount: 3000,
        balancePaidAmount: 2000,
      })
    ).toBe(5000);
  });

  it("does not ignore balance on unpaid if somehow recorded", () => {
    expect(
      computeReceivableOutstanding({
        paymentStatus: "unpaid",
        total: "8000",
        depositPaidAmount: null,
        balancePaidAmount: "500",
      })
    ).toBe(7500);
  });

  it("returns 0 when fully_paid or overpaid amounts", () => {
    expect(
      computeReceivableOutstanding({
        paymentStatus: "fully_paid",
        total: 10000,
        depositPaidAmount: 3000,
        balancePaidAmount: 7000,
      })
    ).toBe(0);
    expect(
      computeReceivableOutstanding({
        paymentStatus: "deposit_paid",
        total: 5000,
        depositPaidAmount: 3000,
        balancePaidAmount: 3000,
      })
    ).toBe(0);
  });
});

describe("followUpDaysForSource", () => {
  it("uses channel-specific days for paid ads", () => {
    expect(followUpDaysForSource("Google", 3)).toBe(2);
    expect(followUpDaysForSource("HelloToby", 3)).toBe(2);
    expect(followUpDaysForSource("PRO360", 3)).toBe(2);
  });

  it("slows down for repeat / referral", () => {
    expect(followUpDaysForSource("Repeat", 3)).toBe(5);
    expect(followUpDaysForSource("Referral", 3)).toBe(4);
  });

  it("falls back to default for unknown / null", () => {
    expect(followUpDaysForSource(null, 3)).toBe(3);
    expect(followUpDaysForSource("UnknownChannel", 7)).toBe(7);
  });

  it("exports a map covering main lead sources", () => {
    expect(FOLLOW_UP_DAYS_BY_SOURCE.FreelanceHunter).toBe(3);
    expect(FOLLOW_UP_DAYS_BY_SOURCE.Website).toBe(3);
  });
});
