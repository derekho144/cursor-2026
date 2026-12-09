/**
 * Synced quote-cost expenses must not be edited/deleted via expenses CRUD —
 * that desyncs netProfit (expenses) from grossProfit (quote_costs).
 */
import { describe, expect, it } from "vitest";
import { isSyncedQuoteCostExpense } from "./expenseMutability";

describe("isSyncedQuoteCostExpense", () => {
  it("allows manual expenses (no quoteCostId)", () => {
    expect(isSyncedQuoteCostExpense(null)).toBe(false);
    expect(isSyncedQuoteCostExpense(undefined)).toBe(false);
  });

  it("blocks expenses linked to a quote cost", () => {
    expect(isSyncedQuoteCostExpense(42)).toBe(true);
  });
});
