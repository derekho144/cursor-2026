/**
 * Loyalty remarketing must claim the dedupe log BEFORE SMTP.
 * Otherwise a successful send + crash/DB error leaves no log and the next
 * hourly tick duplicates seasonal/winback outreach.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    getClientsForSeasonalEmail: vi.fn(),
    getClientsForWinbackEmail: vi.fn(),
    recordLoyaltyEmail: vi.fn(),
    deleteLoyaltyEmailLogById: vi.fn(),
    getClientMembership: vi.fn(),
  };
});

vi.mock("./resendEmail", () => ({
  sendEmail: vi.fn(),
}));

vi.mock("./schedulerLock", () => ({
  withSchedulerLock: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<void>) => fn()),
  releaseLock: vi.fn(),
}));

vi.mock("./_core/notification", () => ({
  notifyOwner: vi.fn().mockResolvedValue(true),
}));

import { runScheduledLoyaltyRemarketing } from "./scheduler";
import {
  getClientsForSeasonalEmail,
  getClientsForWinbackEmail,
  recordLoyaltyEmail,
  deleteLoyaltyEmailLogById,
} from "./db";
import { sendEmail } from "./resendEmail";

const mockSeasonal = getClientsForSeasonalEmail as ReturnType<typeof vi.fn>;
const mockWinback = getClientsForWinbackEmail as ReturnType<typeof vi.fn>;
const mockRecord = recordLoyaltyEmail as ReturnType<typeof vi.fn>;
const mockDelete = deleteLoyaltyEmailLogById as ReturnType<typeof vi.fn>;
const mockSend = sendEmail as ReturnType<typeof vi.fn>;

const CLIENT = {
  clientId: 7,
  clientName: "Acme",
  clientEmail: "acme@example.com",
};

describe("loyalty remarketing claim-before-send", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSeasonal.mockResolvedValue([]);
    mockWinback.mockResolvedValue([]);
    mockRecord.mockResolvedValue(99);
    mockDelete.mockResolvedValue(undefined);
  });

  it("claims winback log before SMTP and keeps claim on success", async () => {
    mockWinback.mockResolvedValue([CLIENT]);
    mockSend.mockResolvedValue({ success: true });

    await runScheduledLoyaltyRemarketing();

    expect(mockRecord).toHaveBeenCalledWith({
      clientId: CLIENT.clientId,
      emailType: "winback",
      sentAt: expect.any(Date),
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ to: CLIENT.clientEmail })
    );
    expect(mockDelete).not.toHaveBeenCalled();
    // Claim must happen before send
    expect(mockRecord.mock.invocationCallOrder[0]).toBeLessThan(
      mockSend.mock.invocationCallOrder[0]
    );
  });

  it("releases winback claim when SMTP fails so the client can retry", async () => {
    mockWinback.mockResolvedValue([CLIENT]);
    mockSend.mockResolvedValue({ success: false, error: "smtp down" });

    await runScheduledLoyaltyRemarketing();

    expect(mockRecord).toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalledWith(99);
  });

  it("releases winback claim when SMTP throws", async () => {
    mockWinback.mockResolvedValue([CLIENT]);
    mockSend.mockRejectedValue(new Error("network reset"));

    await runScheduledLoyaltyRemarketing();

    expect(mockDelete).toHaveBeenCalledWith(99);
  });

  it("does not send when loyalty claim cannot be recorded", async () => {
    mockWinback.mockResolvedValue([CLIENT]);
    mockRecord.mockResolvedValue(null);

    await runScheduledLoyaltyRemarketing();

    expect(mockSend).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });
});
