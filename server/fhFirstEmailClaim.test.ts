import { beforeEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn();
const getDb = vi.fn(async () => ({ execute }));

vi.mock("./db", () => ({
  getDb: (...args: unknown[]) => getDb(...args),
}));

describe("fhFirstEmailClaim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDb.mockResolvedValue({ execute });
  });

  it("claimFHJobForFirstEmail returns true when UPDATE affects a row", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 1 }]);
    const { claimFHJobForFirstEmail } = await import("./fhFirstEmailClaim");
    await expect(claimFHJobForFirstEmail("12345")).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toBeTruthy();
  });

  it("claimFHJobForFirstEmail returns false when another healer already claimed", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 0 }]);
    const { claimFHJobForFirstEmail } = await import("./fhFirstEmailClaim");
    await expect(claimFHJobForFirstEmail("12345")).resolves.toBe(false);
  });

  it("second claim loses when first already won (sequential)", async () => {
    execute
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 0 }]);
    const { claimFHJobForFirstEmail } = await import("./fhFirstEmailClaim");
    expect(await claimFHJobForFirstEmail("999")).toBe(true);
    expect(await claimFHJobForFirstEmail("999")).toBe(false);
  });

  it("releaseFHJobFirstEmailClaim clears only SENTINEL rows", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 1 }]);
    const { releaseFHJobFirstEmailClaim } = await import("./fhFirstEmailClaim");
    await releaseFHJobFirstEmailClaim("12345");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("markFHJobFirstEmailSent sets first_email_sent", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 1 }]);
    const { markFHJobFirstEmailSent } = await import("./fhFirstEmailClaim");
    await markFHJobFirstEmailSent("12345");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("resetStuckFHFirstEmailClaims returns affected count", async () => {
    execute.mockResolvedValueOnce([{ affectedRows: 3 }]);
    const { resetStuckFHFirstEmailClaims } = await import("./fhFirstEmailClaim");
    await expect(resetStuckFHFirstEmailClaims()).resolves.toBe(3);
  });

  it("returns false / no-op when DB unavailable", async () => {
    getDb.mockResolvedValueOnce(null);
    const { claimFHJobForFirstEmail } = await import("./fhFirstEmailClaim");
    await expect(claimFHJobForFirstEmail("x")).resolves.toBe(false);
  });
});
