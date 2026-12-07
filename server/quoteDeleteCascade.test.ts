/**
 * deleteQuote must cascade quote_costs + synced expenses.
 * Otherwise 收入及支出 / dashboard netProfit keep subtracting orphan project costs
 * after the quote (revenue) is gone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculateExpenseNetProfit } from "./monthlyExpenses";
import { deleteQuoteCostsAndSyncedExpensesForQuote } from "./db";
import { expenses, quoteCosts } from "../drizzle/schema";

function makeCascadeDb(costRows: Array<{ id: number }>) {
  const deleted: unknown[] = [];
  const db = {
    select: () => ({
      from: () => ({
        where: async () => costRows,
      }),
    }),
    delete: (table: unknown) => {
      deleted.push(table);
      return {
        where: async () => undefined,
      };
    },
    _deleted: deleted,
  };
  return db as unknown as NonNullable<
    Awaited<ReturnType<typeof import("./db").getDb>>
  > & { _deleted: unknown[] };
}

describe("deleteQuoteCostsAndSyncedExpensesForQuote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes synced expenses then quote_costs for the quote's cost ids", async () => {
    const db = makeCascadeDb([{ id: 11 }, { id: 12 }]);

    const result = await deleteQuoteCostsAndSyncedExpensesForQuote(db, 42);

    expect(result.costIds).toEqual([11, 12]);
    expect((db as any)._deleted).toEqual([expenses, quoteCosts]);
  });

  it("no-ops when the quote has no quote_costs", async () => {
    const db = makeCascadeDb([]);

    const result = await deleteQuoteCostsAndSyncedExpensesForQuote(db, 7);

    expect(result.costIds).toEqual([]);
    expect((db as any)._deleted).toEqual([]);
  });

  it("ignores non-positive cost ids", async () => {
    const db = makeCascadeDb([{ id: 0 }, { id: -1 }, { id: 5 }]);

    const result = await deleteQuoteCostsAndSyncedExpensesForQuote(db, 3);

    expect(result.costIds).toEqual([5]);
    expect((db as any)._deleted).toEqual([expenses, quoteCosts]);
  });

  it("documents why orphan synced expenses understate netProfit", () => {
    // Revenue gone with the quote; orphan ledger expense still counted.
    expect(calculateExpenseNetProfit(0, 0, 5000)).toBe(-5000);
    expect(calculateExpenseNetProfit(20000, 0, 0)).toBe(20000);
  });
});
