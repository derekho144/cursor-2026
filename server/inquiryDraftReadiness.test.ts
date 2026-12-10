import { describe, expect, it } from "vitest";
import {
  evaluateInquiryDraftReadiness,
  formatInquiryDraftNotes,
  sanitizeQuoteNotesForClientPdf,
} from "../shared/inquiryDraftReadiness";

describe("evaluateInquiryDraftReadiness", () => {
  it("blocks other / low confidence / non-inquiry", () => {
    expect(
      evaluateInquiryDraftReadiness({
        serviceType: "other",
        isInquiry: true,
        confidence: "high",
        quantitySource: "explicit",
        shootHours: 4,
        suggestedItems: [{ quantity: 4, unitPrice: 1000 }],
      }).readyForAutoDraft
    ).toBe(false);

    expect(
      evaluateInquiryDraftReadiness({
        serviceType: "corporate_event",
        isInquiry: true,
        confidence: "medium",
        quantitySource: "explicit",
        shootHours: 4,
        suggestedItems: [{ quantity: 4, unitPrice: 1000 }],
      }).readyForAutoDraft
    ).toBe(false);
  });

  it("requires explicit hours for events", () => {
    const assumed = evaluateInquiryDraftReadiness({
      serviceType: "corporate_event",
      isInquiry: true,
      confidence: "high",
      quantitySource: "assumed",
      shootHours: 4,
      suggestedItems: [{ quantity: 4, unitPrice: 1000 }],
    });
    expect(assumed.readyForAutoDraft).toBe(false);
    expect(assumed.blockers.some((b) => b.includes("假設"))).toBe(true);

    const explicit = evaluateInquiryDraftReadiness({
      serviceType: "corporate_event",
      isInquiry: true,
      confidence: "high",
      quantitySource: "explicit",
      shootHours: 5,
      durationPackage: "half_day",
      suggestedItems: [{ quantity: 5, unitPrice: 950 }],
    });
    expect(explicit.readyForAutoDraft).toBe(true);
  });

  it("requires explicit shot count for product", () => {
    const missing = evaluateInquiryDraftReadiness({
      serviceType: "product",
      isInquiry: true,
      confidence: "high",
      quantitySource: "explicit",
      suggestedItems: [{ quantity: 20, unitPrice: 110 }],
    });
    expect(missing.readyForAutoDraft).toBe(false);

    const ok = evaluateInquiryDraftReadiness({
      serviceType: "product",
      isInquiry: true,
      confidence: "high",
      quantitySource: "explicit",
      shotCount: 20,
      suggestedItems: [{ quantity: 20, unitPrice: 110 }],
    });
    expect(ok.readyForAutoDraft).toBe(true);
  });

  it("allows design on high confidence without hours/shots", () => {
    const r = evaluateInquiryDraftReadiness({
      serviceType: "graphic_design",
      isInquiry: true,
      confidence: "high",
      quantitySource: "unknown",
      suggestedItems: [{ quantity: 1, unitPrice: 3000 }],
    });
    expect(r.readyForAutoDraft).toBe(true);
    expect(r.pricingMode).toBe("design");
  });

  it("blocks auto-draft when learning is not ready", () => {
    const r = evaluateInquiryDraftReadiness({
      serviceType: "corporate_event",
      isInquiry: true,
      confidence: "high",
      quantitySource: "explicit",
      shootHours: 5,
      durationPackage: "half_day",
      suggestedItems: [{ quantity: 5, unitPrice: 950 }],
      learningReady: false,
    });
    expect(r.readyForAutoDraft).toBe(false);
    expect(r.blockers.some((b) => b.includes("定價學習"))).toBe(true);
  });

  it("blocks when attachmentStatus is missing", () => {
    const r = evaluateInquiryDraftReadiness({
      serviceType: "corporate_event",
      isInquiry: true,
      confidence: "high",
      quantitySource: "explicit",
      shootHours: 5,
      durationPackage: "half_day",
      suggestedItems: [{ quantity: 5, unitPrice: 950 }],
      attachmentStatus: "missing",
      learningReady: true,
    });
    expect(r.readyForAutoDraft).toBe(false);
    expect(r.missingFields).toContain("attachmentText");
  });
});

describe("formatInquiryDraftNotes", () => {
  it("includes assumptions block", () => {
    const notes = formatInquiryDraftNotes({
      fromEmail: "a@b.com",
      subject: "Shoot",
      aiNotes: "需要活動攝影",
      autoDraft: true,
      readiness: evaluateInquiryDraftReadiness({
        serviceType: "corporate_event",
        isInquiry: true,
        confidence: "high",
        quantitySource: "assumed",
        shootHours: 4,
        assumptions: ["假設半日 4 小時"],
        suggestedItems: [{ quantity: 4, unitPrice: 1000 }],
      }),
    });
    expect(notes).toContain("假設半日 4 小時");
    expect(notes).not.toContain("AI 自動草稿");
    expect(notes).not.toContain("寄件人:");
    expect(notes).not.toContain("主題:");
  });

  it("appends product studio receiving address", () => {
    const notes = formatInquiryDraftNotes({
      fromEmail: "a@b.com",
      subject: "Product",
      aiNotes: "白底產品20張",
      autoDraft: true,
      serviceType: "product",
    });
    expect(notes).toContain("白底產品20張");
    expect(notes).toContain("收貨地址：九龍新蒲崗大有街35號義發工業大廈14樓1405室Ｆ單位");
    expect(notes).not.toContain("安達工業中心");
  });
});

describe("sanitizeQuoteNotesForClientPdf", () => {
  it("strips 【缺欄】 lines but keeps assumptions", () => {
    const raw = [
      "香港社會服務聯會活動攝影",
      "",
      "【假設（請核實）】",
      "· 每日 10 小時",
      "",
      "【缺欄】clientEmail、shootHours、durationPackage",
    ].join("\n");
    const cleaned = sanitizeQuoteNotesForClientPdf(raw);
    expect(cleaned).toContain("香港社會服務聯會活動攝影");
    expect(cleaned).toContain("【假設（請核實）】");
    expect(cleaned).toContain("每日 10 小時");
    expect(cleaned).not.toContain("【缺欄】");
    expect(cleaned).not.toContain("clientEmail");
  });
});
