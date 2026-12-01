import { beforeEach, describe, expect, it, vi } from "vitest";
import { isBalanceLinkMissingDepositPaid } from "./airwallex";

const listMock = vi.fn();
const updateSetMock = vi.fn();
const updateWhereMock = vi.fn();
const deactivateRemoteMock = vi.fn();
const isConfiguredMock = vi.fn();
const getDbMock = vi.fn();

vi.mock("./airwallex", async () => {
  const actual = await vi.importActual<typeof import("./airwallex")>("./airwallex");
  return {
    ...actual,
    deactivateAirwallexPaymentLink: (...args: unknown[]) =>
      deactivateRemoteMock(...args),
    isAirwallexConfigured: () => isConfiguredMock(),
  };
});

vi.mock("./db", () => ({
  getDb: () => getDbMock(),
  resyncClientMembershipFromQuotes: vi.fn(),
}));

function unpaidLink(partial: {
  id: number;
  kind: "deposit" | "balance" | "full";
  airwallexId: string;
}) {
  return {
    id: partial.id,
    quoteId: 42,
    kind: partial.kind,
    airwallexId: partial.airwallexId,
    url: `https://pay/${partial.airwallexId}`,
    amount: "5000.00",
    currency: "HKD",
    status: "UNPAID",
    paymentIntentId: null,
    paidAt: null,
    expiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("isBalanceLinkMissingDepositPaid", () => {
  it("flags null/empty/zero deposit amounts", () => {
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: null })).toBe(true);
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: undefined })).toBe(true);
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: 0 })).toBe(true);
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: "0" })).toBe(true);
  });

  it("allows positive deposit amounts", () => {
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: 4000 })).toBe(false);
    expect(isBalanceLinkMissingDepositPaid({ depositPaidAmount: "2500.50" })).toBe(false);
  });
});

describe("deactivateUnpaidAirwallexLinksForQuote", () => {
  beforeEach(() => {
    vi.resetModules();
    listMock.mockReset();
    updateSetMock.mockReset();
    updateWhereMock.mockReset();
    deactivateRemoteMock.mockReset();
    isConfiguredMock.mockReset();
    getDbMock.mockReset();

    updateWhereMock.mockResolvedValue(undefined);
    updateSetMock.mockReturnValue({ where: updateWhereMock });
    getDbMock.mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            orderBy: () => listMock(),
            limit: () => listMock(),
          }),
        }),
      }),
      update: () => ({ set: updateSetMock }),
      execute: vi.fn(),
    });
  });

  it("deactivates all UNPAID links for fully_paid cleanup", async () => {
    isConfiguredMock.mockReturnValue(true);
    deactivateRemoteMock.mockResolvedValue(undefined);
    const rows = [
      unpaidLink({ id: 1, kind: "full", airwallexId: "pl_full" }),
      unpaidLink({ id: 2, kind: "deposit", airwallexId: "pl_dep" }),
      {
        ...unpaidLink({ id: 3, kind: "balance", airwallexId: "pl_paid" }),
        status: "PAID",
      },
    ];
    listMock.mockResolvedValue(rows);

    const { deactivateUnpaidAirwallexLinksForQuote } = await import(
      "./airwallexPayment"
    );
    const result = await deactivateUnpaidAirwallexLinksForQuote(42);
    expect(result.deactivated).toBe(2);
    expect(deactivateRemoteMock).toHaveBeenCalledWith("pl_full");
    expect(deactivateRemoteMock).toHaveBeenCalledWith("pl_dep");
    expect(deactivateRemoteMock).not.toHaveBeenCalledWith("pl_paid");
    expect(updateSetMock).toHaveBeenCalledWith({ status: "DISABLED" });
  });

  it("filters kinds for deposit_paid cleanup (keeps balance)", async () => {
    isConfiguredMock.mockReturnValue(true);
    deactivateRemoteMock.mockResolvedValue(undefined);
    const rows = [
      unpaidLink({ id: 1, kind: "full", airwallexId: "pl_full" }),
      unpaidLink({ id: 2, kind: "deposit", airwallexId: "pl_dep" }),
      unpaidLink({ id: 3, kind: "balance", airwallexId: "pl_bal" }),
    ];
    listMock.mockResolvedValue(rows);

    const { deactivateUnpaidAirwallexLinksForQuote } = await import(
      "./airwallexPayment"
    );
    const result = await deactivateUnpaidAirwallexLinksForQuote(42, {
      kinds: ["deposit", "full"],
    });
    expect(result.deactivated).toBe(2);
    expect(deactivateRemoteMock).toHaveBeenCalledWith("pl_full");
    expect(deactivateRemoteMock).toHaveBeenCalledWith("pl_dep");
    expect(deactivateRemoteMock).not.toHaveBeenCalledWith("pl_bal");
  });

  it("fails closed when remote deactivate errors", async () => {
    isConfiguredMock.mockReturnValue(true);
    deactivateRemoteMock.mockRejectedValue(new Error("Airwallex down"));
    listMock.mockResolvedValue([
      unpaidLink({ id: 1, kind: "full", airwallexId: "pl_full" }),
    ]);

    const { deactivateUnpaidAirwallexLinksForQuote } = await import(
      "./airwallexPayment"
    );
    await expect(deactivateUnpaidAirwallexLinksForQuote(42)).rejects.toThrow(
      /無法停用 Airwallex/
    );
    expect(updateSetMock).not.toHaveBeenCalled();
  });
});

describe("applyAirwallexPaymentToQuote fully_paid guard", () => {
  beforeEach(() => {
    vi.resetModules();
    getDbMock.mockReset();
  });

  it("rejects kind=full when quote is already fully_paid", async () => {
    getDbMock.mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: 7,
                quoteNumber: "Q-7",
                status: "accepted",
                paymentStatus: "fully_paid",
                paymentNotes: "manual bank",
                clientId: null,
                total: "10000",
                depositPaidAmount: "10000",
                depositPaidAt: new Date(),
                balancePaidAmount: null,
                balancePaidAt: null,
                currency: "HKD",
              },
            ],
          }),
        }),
      }),
      update: () => ({ set: () => ({ where: vi.fn() }) }),
      execute: vi.fn(),
    });

    const { applyAirwallexPaymentToQuote } = await import("./airwallexPayment");
    const result = await applyAirwallexPaymentToQuote({
      quoteId: 7,
      kind: "full",
      amount: 10000,
      paidAt: new Date(),
      paymentLinkId: "pl_late_full",
      source: "test",
    });
    expect(result).toEqual({
      applied: false,
      reason: "already_fully_paid",
      quoteId: 7,
    });
  });
});
