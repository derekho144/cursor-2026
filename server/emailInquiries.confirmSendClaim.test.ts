/**
 * confirmSendQuote must claim before SMTP so double-click / crash-after-send
 * cannot deliver the quotation email twice.
 */
import { describe, expect, it } from "vitest";
import {
  CONFIRM_SEND_CLAIM_SENTINEL,
  isConfirmSendClaimSentinel,
} from "./db";

describe("isConfirmSendClaimSentinel", () => {
  it("recognizes the claim SENTINEL Date", () => {
    expect(isConfirmSendClaimSentinel(CONFIRM_SEND_CLAIM_SENTINEL)).toBe(true);
    expect(isConfirmSendClaimSentinel(new Date("1970-01-01T00:00:01.000Z"))).toBe(
      true
    );
  });

  it("recognizes SENTINEL when stored/read as MySQL datetime string", () => {
    expect(isConfirmSendClaimSentinel("1970-01-01T00:00:01.000Z")).toBe(true);
  });

  it("rejects null, undefined, and real send timestamps", () => {
    expect(isConfirmSendClaimSentinel(null)).toBe(false);
    expect(isConfirmSendClaimSentinel(undefined)).toBe(false);
    expect(isConfirmSendClaimSentinel(new Date())).toBe(false);
    expect(isConfirmSendClaimSentinel(new Date("2026-12-16T16:00:00.000Z"))).toBe(
      false
    );
  });
});

describe("confirmSendQuote claim orchestration", () => {
  /**
   * Pure decision table mirroring the router:
   * - pending_send + SENTINEL → recover finalize only (no SMTP)
   * - pending_send + null autoRepliedAt → claim then SMTP
   * - claim fails → abort (concurrent confirm won)
   * - SMTP fail → release claim
   * - SMTP ok + finalize fail → keep claim (never release)
   */
  function planConfirmSend(input: {
    status: string;
    autoRepliedAt: Date | null;
    claimSucceeded: boolean;
    smtpSucceeded: boolean;
    finalizeSucceeded: boolean;
  }): {
    action: "reject_status" | "recover" | "abort_claim" | "send";
    releaseAfterSmtpFail: boolean;
    releaseAfterSmtpSuccess: boolean;
  } {
    if (input.status !== "pending_send") {
      return {
        action: "reject_status",
        releaseAfterSmtpFail: false,
        releaseAfterSmtpSuccess: false,
      };
    }
    if (isConfirmSendClaimSentinel(input.autoRepliedAt)) {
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
      // Critical: never release after SMTP success even if finalize fails.
      releaseAfterSmtpSuccess: false,
    };
  }

  it("recovers a post-SMTP crash without re-sending", () => {
    const plan = planConfirmSend({
      status: "pending_send",
      autoRepliedAt: CONFIRM_SEND_CLAIM_SENTINEL,
      claimSucceeded: false,
      smtpSucceeded: false,
      finalizeSucceeded: false,
    });
    expect(plan.action).toBe("recover");
  });

  it("aborts when a concurrent confirm already claimed", () => {
    const plan = planConfirmSend({
      status: "pending_send",
      autoRepliedAt: null,
      claimSucceeded: false,
      smtpSucceeded: true,
      finalizeSucceeded: true,
    });
    expect(plan.action).toBe("abort_claim");
  });

  it("releases claim only when SMTP fails", () => {
    const fail = planConfirmSend({
      status: "pending_send",
      autoRepliedAt: null,
      claimSucceeded: true,
      smtpSucceeded: false,
      finalizeSucceeded: false,
    });
    expect(fail.action).toBe("send");
    expect(fail.releaseAfterSmtpFail).toBe(true);
    expect(fail.releaseAfterSmtpSuccess).toBe(false);

    const okButFinalizeMiss = planConfirmSend({
      status: "pending_send",
      autoRepliedAt: null,
      claimSucceeded: true,
      smtpSucceeded: true,
      finalizeSucceeded: false,
    });
    expect(okButFinalizeMiss.releaseAfterSmtpFail).toBe(false);
    expect(okButFinalizeMiss.releaseAfterSmtpSuccess).toBe(false);
  });
});
