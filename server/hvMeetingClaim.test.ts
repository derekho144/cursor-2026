/**
 * HV meeting auto-send must claim before SMTP so concurrent Gmail scans
 * (manual + scheduled) cannot deliver duplicate meeting emails to the same fromEmail.
 */
import { describe, expect, it } from "vitest";
import {
  HV_MEETING_CLAIM_SENTINEL,
  isHvMeetingClaimSentinel,
} from "./db";

describe("isHvMeetingClaimSentinel", () => {
  it("recognizes the claim SENTINEL Date", () => {
    expect(isHvMeetingClaimSentinel(HV_MEETING_CLAIM_SENTINEL)).toBe(true);
    expect(isHvMeetingClaimSentinel(new Date("1970-01-01T00:00:01.000Z"))).toBe(
      true
    );
  });

  it("recognizes SENTINEL when stored/read as MySQL datetime string", () => {
    expect(isHvMeetingClaimSentinel("1970-01-01T00:00:01.000Z")).toBe(true);
  });

  it("rejects null, undefined, empty, and real meeting timestamps", () => {
    expect(isHvMeetingClaimSentinel(null)).toBe(false);
    expect(isHvMeetingClaimSentinel(undefined)).toBe(false);
    expect(isHvMeetingClaimSentinel("")).toBe(false);
    expect(isHvMeetingClaimSentinel(new Date())).toBe(false);
    expect(isHvMeetingClaimSentinel(new Date("2026-12-18T16:00:00.000Z"))).toBe(
      false
    );
  });
});

describe("HV meeting claim orchestration", () => {
  /**
   * Pure decision table mirroring auto-send + sendMeetingEmail:
   * - SENTINEL held (manual retry) → recover finalize only (no SMTP)
   * - claim fails → abort (concurrent scan / sibling already sent)
   * - claim ok + SMTP fail → release
   * - claim ok + SMTP ok → finalize; never release after SMTP success
   */
  function planHvMeetingSend(input: {
    meetingScheduledAt: Date | null;
    claimSucceeded: boolean;
    smtpSucceeded: boolean;
  }): {
    action: "recover" | "abort_claim" | "send";
    releaseAfterSmtpFail: boolean;
    releaseAfterSmtpSuccess: boolean;
  } {
    if (isHvMeetingClaimSentinel(input.meetingScheduledAt)) {
      return {
        action: "recover",
        releaseAfterSmtpFail: false,
        releaseAfterSmtpSuccess: false,
      };
    }
    if (!input.claimSucceeded) {
      return {
        action: "abort_claim",
        releaseAfterSmtpFail: false,
        releaseAfterSmtpSuccess: false,
      };
    }
    return {
      action: "send",
      releaseAfterSmtpFail: !input.smtpSucceeded,
      releaseAfterSmtpSuccess: false,
    };
  }

  it("recovers a post-SMTP crash without re-sending", () => {
    const plan = planHvMeetingSend({
      meetingScheduledAt: HV_MEETING_CLAIM_SENTINEL,
      claimSucceeded: false,
      smtpSucceeded: false,
    });
    expect(plan.action).toBe("recover");
  });

  it("aborts when a concurrent scan already claimed the same fromEmail", () => {
    const plan = planHvMeetingSend({
      meetingScheduledAt: null,
      claimSucceeded: false,
      smtpSucceeded: true,
    });
    expect(plan.action).toBe("abort_claim");
  });

  it("releases claim only when SMTP fails", () => {
    const fail = planHvMeetingSend({
      meetingScheduledAt: null,
      claimSucceeded: true,
      smtpSucceeded: false,
    });
    expect(fail.action).toBe("send");
    expect(fail.releaseAfterSmtpFail).toBe(true);
    expect(fail.releaseAfterSmtpSuccess).toBe(false);

    const ok = planHvMeetingSend({
      meetingScheduledAt: null,
      claimSucceeded: true,
      smtpSucceeded: true,
    });
    expect(ok.releaseAfterSmtpFail).toBe(false);
    expect(ok.releaseAfterSmtpSuccess).toBe(false);
  });

  it("models sender-level exclusivity: only oldest pending_meeting may claim", () => {
    // Mirrors SQL: id = MIN(pending) AND NOT EXISTS (meeting_scheduled|done)
    function wouldClaim(opts: {
      inquiryId: number;
      pendingIds: number[];
      alreadyScheduledIds: number[];
    }): boolean {
      if (opts.alreadyScheduledIds.length > 0) return false;
      if (!opts.pendingIds.includes(opts.inquiryId)) return false;
      const oldest = Math.min(...opts.pendingIds);
      return opts.inquiryId === oldest;
    }

    expect(
      wouldClaim({
        inquiryId: 10,
        pendingIds: [10, 11],
        alreadyScheduledIds: [],
      })
    ).toBe(true);
    expect(
      wouldClaim({
        inquiryId: 11,
        pendingIds: [10, 11],
        alreadyScheduledIds: [],
      })
    ).toBe(false);
    expect(
      wouldClaim({
        inquiryId: 11,
        pendingIds: [11],
        alreadyScheduledIds: [10],
      })
    ).toBe(false);
  });
});
