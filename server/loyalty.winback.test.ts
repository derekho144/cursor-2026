/**
 * Winback idle window must use deal time (signedAt/createdAt), never updatedAt.
 */
import { describe, expect, it } from "vitest";
import {
  clientLastDealAt,
  isInWinbackWindow,
  quoteDealAt,
} from "./db";

describe("quoteDealAt", () => {
  it("prefers signedAt over createdAt", () => {
    expect(
      quoteDealAt({
        signedAt: "2025-06-15T04:00:00.000Z",
        createdAt: "2025-01-01T04:00:00.000Z",
      }).toISOString()
    ).toBe("2025-06-15T04:00:00.000Z");
  });

  it("falls back to createdAt when unsigned", () => {
    expect(
      quoteDealAt({
        signedAt: null,
        createdAt: "2025-03-10T08:00:00.000Z",
      }).toISOString()
    ).toBe("2025-03-10T08:00:00.000Z");
  });
});

describe("clientLastDealAt", () => {
  it("takes the latest deal across quotes (ignores which row was CRM-edited)", () => {
    const last = clientLastDealAt([
      {
        signedAt: "2024-11-01T00:00:00.000Z",
        createdAt: "2024-10-01T00:00:00.000Z",
      },
      {
        signedAt: "2025-05-20T00:00:00.000Z",
        createdAt: "2025-05-01T00:00:00.000Z",
      },
    ]);
    expect(last?.toISOString()).toBe("2025-05-20T00:00:00.000Z");
  });
});

describe("isInWinbackWindow", () => {
  // now=2026-11-30 → window [~2025-10-30, ~2025-11-30]
  const now = new Date("2026-11-30T12:00:00.000Z");

  it("includes deals inside the 12–13 month window", () => {
    const lastDeal = new Date("2025-11-15T12:00:00.000Z");
    expect(isInWinbackWindow(lastDeal, now)).toBe(true);
  });

  it("excludes deals less than 12 months ago", () => {
    const lastDeal = new Date("2026-02-01T12:00:00.000Z");
    expect(isInWinbackWindow(lastDeal, now)).toBe(false);
  });

  it("excludes deals older than 13 months", () => {
    const lastDeal = new Date("2025-08-01T12:00:00.000Z");
    expect(isInWinbackWindow(lastDeal, now)).toBe(false);
  });

  it("CRM-updatedAt bump must not be used as last deal (regression scenario)", () => {
    // Real deal ~12.5 months ago; staff edited notes yesterday (updatedAt ≈ now).
    // Winback must still see the deal date, not the CRM edit.
    const realDealAt = quoteDealAt({
      signedAt: "2025-11-15T12:00:00.000Z",
      createdAt: "2025-11-01T12:00:00.000Z",
    });
    const crmUpdatedAt = new Date("2026-11-29T12:00:00.000Z");
    expect(isInWinbackWindow(realDealAt, now)).toBe(true);
    expect(isInWinbackWindow(crmUpdatedAt, now)).toBe(false);
  });
});
