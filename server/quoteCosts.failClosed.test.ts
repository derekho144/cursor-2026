import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  createQuoteCost: vi.fn(),
  deleteQuoteCost: vi.fn(),
  getQuoteById: vi.fn(),
  createExpenseFromQuoteCost: vi.fn(),
  getQuoteCosts: vi.fn(),
  getQuoteCostSummary: vi.fn(),
}));

vi.mock("./db", () => ({
  createQuoteCost: mocks.createQuoteCost,
  deleteQuoteCost: mocks.deleteQuoteCost,
  getQuoteById: mocks.getQuoteById,
  createExpenseFromQuoteCost: mocks.createExpenseFromQuoteCost,
  getQuoteCosts: mocks.getQuoteCosts,
  getQuoteCostSummary: mocks.getQuoteCostSummary,
}));

import { quoteCostsRouter } from "./routers/quoteCosts";

function createAdminContext(): TrpcContext {
  return {
    user: {
      id: 1,
      openId: "admin-user",
      email: "admin@jdstudiohk.com",
      name: "JD Admin",
      loginMethod: "manus",
      role: "admin",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: vi.fn() } as unknown as TrpcContext["res"],
  };
}

describe("quoteCosts.create fail-closed expense sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createQuoteCost.mockResolvedValue({
      id: 99,
      quoteId: 1,
      category: "freelancer",
      description: "外判",
      amount: "5000.00",
      payee: null,
      notes: null,
    });
    mocks.getQuoteById.mockResolvedValue({
      id: 1,
      quoteNumber: "JD202612-TEST",
      clientName: "Acme",
      shootingDate: "2026-12-20",
    });
    mocks.deleteQuoteCost.mockResolvedValue(undefined);
  });

  it("rolls back the cost and throws when expense sync fails", async () => {
    mocks.createExpenseFromQuoteCost.mockRejectedValue(new Error("enum missing"));
    const caller = quoteCostsRouter.createCaller(createAdminContext());
    await expect(
      caller.create({
        quoteId: 1,
        category: "freelancer",
        description: "外判",
        amount: 5000,
      })
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.stringContaining("同步到收入及支出失敗"),
    });
    expect(mocks.deleteQuoteCost).toHaveBeenCalledWith(99);
  });

  it("rolls back when quote is missing", async () => {
    mocks.getQuoteById.mockResolvedValue(null);
    const caller = quoteCostsRouter.createCaller(createAdminContext());
    await expect(
      caller.create({
        quoteId: 1,
        category: "freelancer",
        description: "外判",
        amount: 5000,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.deleteQuoteCost).toHaveBeenCalledWith(99);
    expect(mocks.createExpenseFromQuoteCost).not.toHaveBeenCalled();
  });

  it("returns syncedToExpense true on success", async () => {
    mocks.createExpenseFromQuoteCost.mockResolvedValue({ id: 55 });
    const caller = quoteCostsRouter.createCaller(createAdminContext());
    const result = await caller.create({
      quoteId: 1,
      category: "freelancer",
      description: "外判",
      amount: 5000,
    });
    expect(result).toMatchObject({
      id: 99,
      expenseId: 55,
      syncedToExpense: true,
      amount: 5000,
    });
    expect(mocks.deleteQuoteCost).not.toHaveBeenCalled();
  });
});
