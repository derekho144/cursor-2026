/**
 * Ads WA click matching must claim matched_phone atomically so concurrent
 * Cloud API webhook deliveries cannot both attach the same gclid and upload
 * duplicate offline conversions (orderId jd-wa-inbound-{inboundId}).
 */
import { describe, expect, it } from "vitest";
import {
  adsWhatsappClickClaimAffectedRows,
  resolveInboundAdsClickClaim,
} from "./db";

describe("adsWhatsappClickClaimAffectedRows", () => {
  it("reads drizzle array result shape", () => {
    expect(adsWhatsappClickClaimAffectedRows([{ affectedRows: 1 }])).toBe(1);
    expect(adsWhatsappClickClaimAffectedRows([{ affectedRows: 0 }])).toBe(0);
  });

  it("reads flat mysql2 result shape", () => {
    expect(adsWhatsappClickClaimAffectedRows({ affectedRows: 1 })).toBe(1);
    expect(adsWhatsappClickClaimAffectedRows({ affectedRows: 0 })).toBe(0);
  });

  it("treats missing/null as zero (claim lost)", () => {
    expect(adsWhatsappClickClaimAffectedRows(null)).toBe(0);
    expect(adsWhatsappClickClaimAffectedRows(undefined)).toBe(0);
    expect(adsWhatsappClickClaimAffectedRows([])).toBe(0);
  });
});

describe("resolveInboundAdsClickClaim", () => {
  it("keeps pick when claim succeeds", () => {
    expect(
      resolveInboundAdsClickClaim({
        pickedClickId: 4110001,
        claimSucceeded: true,
        pickReason: "last_click",
      })
    ).toEqual({ clickId: 4110001, reason: "last_click" });
  });

  it("drops matchedClickId when concurrent claim lost", () => {
    expect(
      resolveInboundAdsClickClaim({
        pickedClickId: 4110001,
        claimSucceeded: false,
        pickReason: "last_click",
      })
    ).toEqual({ clickId: null, reason: "claim_lost" });
  });

  it("passes through no-pick", () => {
    expect(
      resolveInboundAdsClickClaim({
        pickedClickId: null,
        claimSucceeded: false,
        pickReason: "none",
      })
    ).toEqual({ clickId: null, reason: "none" });
  });
});

describe("concurrent webhook claim orchestration", () => {
  /**
   * Mirrors recordWhatsappInboundMessage: pick → claim → insert with
   * matchedClickId only if claim won. Losing claimant must not schedule OCI.
   */
  function simulateTwoWebhooks(sharedClickId: number): {
    first: { matchedClickId: number | null; scheduleOci: boolean };
    second: { matchedClickId: number | null; scheduleOci: boolean };
  } {
    let matchedPhone: string | null = null;
    const claim = (phone: string) => {
      if (matchedPhone != null) return false;
      matchedPhone = phone;
      return true;
    };

    const run = (phone: string) => {
      const claimed = claim(phone);
      const resolved = resolveInboundAdsClickClaim({
        pickedClickId: sharedClickId,
        claimSucceeded: claimed,
        pickReason: "single_recent",
      });
      return {
        matchedClickId: resolved.clickId,
        scheduleOci: resolved.clickId != null,
      };
    };

    return { first: run("85253031277"), second: run("85251380549") };
  }

  it("allows only the winning webhook to attach click and schedule OCI", () => {
    const { first, second } = simulateTwoWebhooks(4110001);
    expect(first).toEqual({ matchedClickId: 4110001, scheduleOci: true });
    expect(second).toEqual({ matchedClickId: null, scheduleOci: false });
  });
});
