import { describe, expect, it } from "vitest";
import { applyInquiryBaselineCorrection, buildInquiryQuoteItems, prepareInquiryBaseline } from "./inquiryQuoteItems";
import { refineInquiryParseWithExtractors } from "./inquiryParseRefine";
import { syncInquiryPricingFromItems } from "../shared/arwRawDeliveryPricing";
import { PRICING_RULE_VERSION } from "../shared/pricingEngine";

function finalTotal(parsed: Record<string, any>) {
  return buildInquiryQuoteItems(parsed).reduce((sum, row) => sum + row.amount, 0);
}

describe("inquiry baseline / correction / RAW / draft consistency", () => {
  it("normalizes extras before baseline, corrects only photography and creates the same final draft sum", () => {
    const refined = refineInquiryParseWithExtractors({
      subject: "Corporate event photography RFQ",
      body: "ONE photographer for 3 hours. Please deliver RAW files.",
      parsed: { serviceType: "corporate_event", shootHours: 5, quantitySource: "explicit", crewPhotographers: 4, suggestedItems: [
        { description: "Event Photography", quantity: 1, unitPrice: 1000 },
        { description: "Transportation Fee", quantity: 1, unitPrice: 999 },
        { description: "Equipment hire waived", quantity: 1, unitPrice: 500, amount: 0 },
      ] },
    });
    const prepared = prepareInquiryBaseline(refined);
    const baselineTotal = finalTotal(prepared.parsed);
    expect(baselineTotal).toBe(4170);
    const parsed = applyInquiryBaselineCorrection(prepared, { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.1 });
    expect(parsed.originalPricingMid).toBe(4170);
    expect(parsed.originalPhotographyMid).toBe(2850);
    expect(parsed.pricingMid).toBe(finalTotal(parsed));
    expect(parsed.pricingMid).toBeCloseTo(4455, 8);
    expect(parsed.pricingLow).toBe(3100);
    expect(parsed.pricingHigh).toBe(6000);
    expect(parsed.suggestedItems.find((i: any) => /Transportation/.test(i.description))).toMatchObject({ unitPrice: 320, amount: 320 });
    expect(parsed.suggestedItems.find((i: any) => /RAW/.test(i.description))).toMatchObject({ unitPrice: 1000, amount: 1000 });
    expect(parsed.suggestedItems.find((i: any) => /waived/.test(i.description))).toMatchObject({ unitPrice: 0, amount: 0 });
    expect(parsed.costStatus).toBe("unknown");
    expect(parsed.marginStatus).toBe("unknown");
    expect(parsed.requiresPricingReview).toBe(true);
    expect(parsed.pricingRuleVersion).toBe(PRICING_RULE_VERSION);
  });

  it("does not apply correction twice when a saved parse is reused", () => {
    const first = applyInquiryBaselineCorrection(prepareInquiryBaseline({ serviceType: "corporate_event", shootHours: 3, suggestedItems: [{ description: "Event Photography", quantity: 3, unitPrice: 1000 }] }), { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.1 });
    const second = applyInquiryBaselineCorrection(prepareInquiryBaseline(first), { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.2 });
    expect(second.pricingMid).toBe(first.pricingMid);
    expect(second.originalPricingMid).toBe(first.originalPricingMid);
    expect(second.pricingCorrectionFactor).toBe(1.1);
    expect(second.pricingMid).toBe(finalTotal(second));
  });

  it("uses a boundary floor and spreads the correction across all same-scope paid rows", () => {
    const prepared = prepareInquiryBaseline({ serviceType: "product", shotCount: 20, suggestedItems: [
      { description: "Product White Photography A", quantity: 10, unitPrice: 999 },
      { description: "Product White Photography B", quantity: 10, unitPrice: 888 },
      { description: "Retouch included", quantity: 1, unitPrice: 0 },
    ] });
    expect(prepared.parsed.originalPricingMid).toBe(2280);
    const parsed = applyInquiryBaselineCorrection(prepared, { source: "learning", reliable: true, sampleSize: 8, correctionFactor: 1.1 });
    expect(parsed.suggestedItems[0].unitPrice).toBe(parsed.suggestedItems[1].unitPrice);
    expect(parsed.pricingMid).toBe(finalTotal(parsed));
    expect(parsed.pricingMid).toBeCloseTo(2508);
  });

  it("keeps the baseline without reliable comparable correction", () => {
    for (const correction of [null, { source: "legacy", reliable: true, sampleSize: 20, correctionFactor: 1.1 }, { source: "learning", reliable: false, sampleSize: 20, correctionFactor: 1.1 }, { source: "learning", reliable: true, sampleSize: 7, correctionFactor: 1.1 }]) {
      const parsed = applyInquiryBaselineCorrection(prepareInquiryBaseline({ serviceType: "jewelry", shotCount: 20, suggestedItems: [{ description: "Jewelry Photography", quantity: 20, unitPrice: 900 }] }), correction);
      expect(parsed.pricingMid).toBe(5130);
      expect(parsed.pricingCorrectionFactor).toBe(1);
    }
  });

  it("never reprices video/lump/ambiguous/missing quantity scopes or waived photography", () => {
    for (const data of [
      { serviceType: "corporate_event", shootHours: 3, suggestedItems: [{ description: "Event Photography Package", quantity: 1, unitPrice: 5000 }] },
      { serviceType: "product", shotCount: 20, suggestedItems: [{ description: "Product Photography", quantity: 20, unitPrice: 300 }] },
      { serviceType: "corporate_event", shootHours: 3, suggestedItems: [{ description: "Event Photography", quantity: 3, unitPrice: 1000 }, { description: "Event Video", quantity: 3, unitPrice: 2000 }] },
      { serviceType: "corporate_event", shootHours: 0, suggestedItems: [{ description: "Event Photography (assumed 5 hours)", quantity: 5, unitPrice: 950 }] },
      { serviceType: "jewelry", shotCount: 20, suggestedItems: [{ description: "Jewelry Photography", quantity: 20, unitPrice: 300, amount: 0 }] },
    ]) {
      const prepared = prepareInquiryBaseline(data);
      const before = finalTotal(prepared.parsed);
      const parsed = applyInquiryBaselineCorrection(prepared, { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.2 });
      expect(parsed.pricingMid).toBe(before);
      expect(parsed.pricingCorrectionFactor).toBe(1);
    }
  });

  it("normalizes an existing paid RAW line and preserves zero RAW waivers", () => {
    for (const price of [100, 0]) {
      const refined = refineInquiryParseWithExtractors({ subject: "RAW request", body: "3 hours photography, deliver RAW files", parsed: { serviceType: "corporate_event", suggestedItems: [{ description: "Event Photography", quantity: 3, unitPrice: 950 }, { description: "RAW / ARW File Delivery", quantity: 2, unitPrice: price }] } });
      const raw = refined.suggestedItems.find((i: any) => /RAW/.test(i.description));
      expect(raw.unitPrice).toBe(price === 0 ? 0 : 1000);
      expect(refined.suggestedItems.filter((i: any) => /RAW/.test(i.description))).toHaveLength(1);
    }
  });

  it("resync preserves zero quantities and exact non-rounded totals", () => {
    const parsed: Record<string, unknown> = { suggestedItems: [{ quantity: 0, unitPrice: 1000 }, { quantity: 3, unitPrice: 100.123 }, { quantity: 1, unitPrice: 100, amount: 0 }] };
    syncInquiryPricingFromItems(parsed);
    expect(parsed.pricingMid).toBe(3 * 100.123);
    const zero: Record<string, unknown> = { pricingMid: 1000, suggestedItems: [{ quantity: 0, unitPrice: 1000 }] };
    syncInquiryPricingFromItems(zero);
    expect(zero.pricingMid).toBe(0);
  });

  it("does not mistake a high multi-person corrected hourly rate for a flat package on draft reuse", () => {
    const parsed = applyInquiryBaselineCorrection(prepareInquiryBaseline({ serviceType: "corporate_event", shootHours: 3, crewPhotographers: 5, suggestedItems: [{ description: "Event Photography", quantity: 3, unitPrice: 1000 }] }), { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.1 });
    expect(buildInquiryQuoteItems(parsed)[0].quantity).toBe(3);
    expect(buildInquiryQuoteItems(parsed)[0].unitPrice).toBe(5225);
    expect(parsed.pricingMid).toBe(finalTotal(parsed));
    expect(applyInquiryBaselineCorrection(prepareInquiryBaseline(parsed)).pricingMid).toBe(parsed.pricingMid);
  });

  it("does not leak provisional semantic pricing into a manual-review unknown scope", () => {
    const parsed = applyInquiryBaselineCorrection(prepareInquiryBaseline({ semanticPricingPending: true, serviceType: "product", shotCount: 0, suggestedItems: [{ description: "Product Photography", quantity: 20, unitPrice: 1 }] }));
    expect(parsed.pricingMid).toBe(0);
    expect(parsed.baselineEligible).toBe(false);
    expect(parsed.pricingSource).toBe("manual_review");
  });

  it("does not charge a partially waived photography row by reallocating its share to paid rows", () => {
    const prepared = prepareInquiryBaseline({ serviceType: "product", shotCount: 20, suggestedItems: [
      { description: "Product White Photography Paid", quantity: 10, unitPrice: 110 },
      { description: "Product White Photography Waived", quantity: 10, unitPrice: 110, amount: 0 },
    ] });
    const parsed = applyInquiryBaselineCorrection(prepared, { source: "learning", reliable: true, sampleSize: 20, correctionFactor: 1.1 });
    expect(parsed.suggestedItems[1].amount).toBe(0);
    expect(parsed.pricingMid).toBeCloseTo(1254);
    expect(parsed.pricingMid).toBe(finalTotal(parsed));
  });
});
