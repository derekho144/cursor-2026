/**
 * IMAP inquiry scan depth: newest-N must not be starved by envelope noise.
 */
import { describe, it, expect } from "vitest";
import {
  IMAP_INQUIRY_EXAMINE_CEILING,
  isImapInquiryScanNoise,
  pickRecentInquiryUids,
} from "./routers/emailInquiries";

describe("isImapInquiryScanNoise", () => {
  it("flags LinkedIn / Mailsuite / noreply style senders", () => {
    expect(isImapInquiryScanNoise("jobalerts-noreply@linkedin.com", "New jobs")).toBe(
      true,
    );
    expect(
      isImapInquiryScanNoise("notification@mailsuite.com", "Email opened"),
    ).toBe(true);
    expect(isImapInquiryScanNoise("noreply@hellotoby.com", "Digest")).toBe(true);
  });

  it("flags FH system bracket notifications", () => {
    expect(
      isImapInquiryScanNoise(
        "info.exposurehk@gmail.com",
        "【Freehunter】新工作邀請：婚禮攝影",
      ),
    ).toBe(true);
  });

  it("keeps real client and whitelisted Pro360 RFQ senders", () => {
    expect(
      isImapInquiryScanNoise("client@agency.com", "Photography enquiry"),
    ).toBe(false);
    expect(
      isImapInquiryScanNoise(
        "noreply@pro360.com.hk",
        "[RFQ261892] Photography Service",
      ),
    ).toBe(false);
  });
});

describe("pickRecentInquiryUids", () => {
  it("walks past trailing noise to older real UIDs (the starvation bug)", () => {
    // Ascending UIDs: 1..40 real-ish, then 41..70 noise monopolizing the newest-30 window
    const uids = Array.from({ length: 70 }, (_, i) => i + 1);
    const noise = new Set(Array.from({ length: 30 }, (_, i) => 41 + i));
    const picked = pickRecentInquiryUids(uids, 30, (uid) => noise.has(uid), 300);
    expect(picked).toHaveLength(30);
    expect(picked[0]).toBe(11);
    expect(picked[picked.length - 1]).toBe(40);
    expect(picked.every((uid) => !noise.has(uid))).toBe(true);
  });

  it("legacy slice(-30) would have returned only noise", () => {
    const uids = Array.from({ length: 70 }, (_, i) => i + 1);
    const legacy = uids.slice(-30);
    expect(legacy[0]).toBe(41);
    expect(legacy.every((uid) => uid >= 41)).toBe(true);
  });

  it("respects examine ceiling when noise fills the whole window", () => {
    const uids = Array.from({ length: 50 }, (_, i) => i + 1);
    const picked = pickRecentInquiryUids(uids, 10, () => true, 20);
    expect(picked).toEqual([]);
  });

  it("returns newest maxResults when nothing is noise", () => {
    const uids = Array.from({ length: 100 }, (_, i) => i + 1);
    const picked = pickRecentInquiryUids(uids, 5, () => false);
    expect(picked).toEqual([96, 97, 98, 99, 100]);
  });

  it("exports a ceiling large enough to outrun a noisy head", () => {
    expect(IMAP_INQUIRY_EXAMINE_CEILING).toBeGreaterThanOrEqual(150);
  });
});
