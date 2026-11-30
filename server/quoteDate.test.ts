import { describe, expect, it } from "vitest";
import {
  enumerateInclusiveYmds,
  formatQuoteDateRange,
  isValidQuoteDateRange,
  normalizeShootDateSpan,
  nextQuoteYmd,
  wouldClearAcceptedShootDate,
} from "../shared/quoteDate";

describe("quote date range", () => {
  it("formats a single-day quote without a duplicate range", () => {
    expect(formatQuoteDateRange("2026-12-05", "2026-12-05")).toBe("2026-12-05");
  });
  it("formats a multi-day quote as start through end", () => {
    expect(formatQuoteDateRange("2026-12-05", "2026-12-06")).toBe("2026-12-05 - 2026-12-06");
  });
  it("accepts blank end date for legacy single-day quotes", () => {
    expect(formatQuoteDateRange("2026-12-05", "")).toBe("2026-12-05");
    expect(isValidQuoteDateRange("2026-12-05", "")).toBe(true);
  });
  it("rejects an end date before the start date", () => {
    expect(isValidQuoteDateRange("2026-12-06", "2026-12-05")).toBe(false);
  });
  it("normalizes multi-day shoot spans for calendars", () => {
    expect(normalizeShootDateSpan("2026-10-18", "2026-10-19")).toEqual({
      start: "2026-10-18",
      endInclusive: "2026-10-19",
    });
    expect(normalizeShootDateSpan("2026-10-18", "")).toEqual({
      start: "2026-10-18",
      endInclusive: "2026-10-18",
    });
    expect(normalizeShootDateSpan("2026-10-19", "2026-10-18")).toEqual({
      start: "2026-10-19",
      endInclusive: "2026-10-19",
    });
    expect(enumerateInclusiveYmds("2026-10-18", "2026-10-19")).toEqual([
      "2026-10-18",
      "2026-10-19",
    ]);
    expect(nextQuoteYmd("2026-10-19")).toBe("2026-10-20");
  });
});

describe("wouldClearAcceptedShootDate", () => {
  it("blocks clearing a real shoot date while remaining accepted", () => {
    expect(
      wouldClearAcceptedShootDate({
        currentStatus: "accepted",
        currentShootingDate: "2026-12-05",
        nextShootingDate: "",
        shootingDateInPatch: true,
      })
    ).toBe(true);
  });

  it("allows reschedule to another valid date", () => {
    expect(
      wouldClearAcceptedShootDate({
        currentStatus: "accepted",
        currentShootingDate: "2026-12-05",
        nextShootingDate: "2026-12-12",
        shootingDateInPatch: true,
      })
    ).toBe(false);
  });

  it("allows clear when leaving accepted (reject/expire)", () => {
    expect(
      wouldClearAcceptedShootDate({
        currentStatus: "accepted",
        nextStatus: "rejected",
        currentShootingDate: "2026-12-05",
        nextShootingDate: "",
        shootingDateInPatch: true,
      })
    ).toBe(false);
  });

  it("ignores patches that do not touch shootingDate", () => {
    expect(
      wouldClearAcceptedShootDate({
        currentStatus: "accepted",
        currentShootingDate: "2026-12-05",
        nextShootingDate: "",
        shootingDateInPatch: false,
      })
    ).toBe(false);
  });

  it("allows clear on draft/sent quotes", () => {
    expect(
      wouldClearAcceptedShootDate({
        currentStatus: "sent",
        currentShootingDate: "2026-12-05",
        nextShootingDate: "",
        shootingDateInPatch: true,
      })
    ).toBe(false);
  });
});
