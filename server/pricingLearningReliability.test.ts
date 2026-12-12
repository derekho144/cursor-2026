import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getDb: vi.fn() }));
import { resolveLearningTotal } from "../shared/quoteLineItemKind";
import { pricingLearningTemporalReasons } from "../shared/pricingLearningConfig";
import {
  extractCrewFromText, extractCrewHighConfidence, extractHoursFromText,
  extractQuoteShootFeatures, extractShotCountFromText, paidPhotographyQuantity,
  pricingSampleContentReasons, prospectivePricingEvidenceReasons,
  retainPricingRows, summarizeTotals, timeWeightedMedian,
} from "./pricingLearningExtract";
import { pricingLearningOverviewFromRows, suggestPriceFromRows, type PricingLearningQuoteRow } from "./pricingLearning";

const asOf = new Date("2026-12-12T12:00:00+08:00");
const createdAt = new Date("2026-10-01T12:00:00+08:00");
function row(id: number, opts: { total?: number; shots?: number; service?: string; hours?: number;
  crew?: number; lead?: string; desc?: string; structured?: boolean; items?: PricingLearningQuoteRow["items"];
  createdAt?: Date; updatedAt?: Date; shootingDate?: string } = {}): PricingLearningQuoteRow {
  const service = opts.service ?? "product";
  const shots = opts.shots ?? (service === "product" ? 10 : undefined);
  const total = opts.total ?? 2000;
  const items = opts.items ?? [{ description: opts.desc ?? "Product Photography White Background",
    quantity: service === "product" ? shots! : opts.hours ?? 3, unitPrice: total / (shots ?? opts.hours ?? 3),
    amount: total, category: "photographer_crew" }];
  const features = extractQuoteShootFeatures({ shotCount: shots, shootHours: opts.hours,
    crewPhotographers: opts.crew ?? 1, items, total });
  return { id, quoteNumber: `JD202610-${id}`, clientName: "Client", clientCompany: null, serviceType: service,
    status: "accepted", total, quoteTotal: total, photographerCrewSubtotal: total, learningTotalSource: "photographer_crew",
    shootingDate: opts.shootingDate ?? "2026-10-02", createdAt: opts.createdAt ?? createdAt,
    updatedAt: opts.updatedAt ?? createdAt, team: "Team 1P", features, items, itemSummaries: [],
    estimatedTotal: null, accuracyPct: null, hasStructuredHours: opts.structured !== false && opts.hours != null,
    hasStructuredShotCount: opts.structured !== false && shots != null, hasStructuredCrew: opts.structured !== false,
    reliableFundamentals: true, exclusionReasons: [], durationPackage: opts.hours === 4 ? "half_day" : "hours",
    rejectedReason: null, rejectedReasonCategory: "未分類", rejectedBudgetMax: null, rejectedCompetitorPrice: null,
    priceRelatedReject: false, leadSource: opts.lead ?? null };
}

describe("net paid learning money", () => {
  it("W279 allocates 36000 / 40800 to photographer+retouch 40480", () => {
    const money = resolveLearningTotal({ quoteTotal: 36000, items: [
      { description: "Product Photoshoot", quantity: 368, unitPrice: 60, amount: 22080 },
      { description: "Retouch", quantity: 368, unitPrice: 50, amount: 18400 },
      { description: "Transportation Fee", quantity: 1, unitPrice: 320, amount: 320 },
    ] });
    expect(money.learningTotal).toBeCloseTo(40480 * 36000 / 40800, 2);
    expect(money.learningTotal).toBeLessThan(money.quoteTotal);
  });
  it("keeps explicit waived photography amount zero rather than falling back to full quote", () => {
    const money = resolveLearningTotal({ quoteTotal: 320, items: [
      { description: "Event Photoshoot", quantity: 1, unitPrice: 4000, amount: 0 },
      { description: "Transportation Fee", quantity: 1, unitPrice: 320, amount: 320 },
    ] });
    expect(money.learningTotal).toBe(0);
    expect(extractQuoteShootFeatures({ items: [{ description: "Event Photoshoot", quantity: 1,
      unitPrice: 4000, amount: 0 }], total: 0 }).learningTotal).toBe(0);
  });
  it("ignores unselected stale positive line amounts", () => {
    const money = resolveLearningTotal({ quoteTotal: 2000, items: [
      { description: "Photoshoot", quantity: 1, amount: 2000 },
      { description: "Photobooth", quantity: 0, unitPrice: 5000, amount: 5000 },
    ] });
    expect(money.split.itemsTotal).toBe(2000);
    expect(money.learningTotal).toBe(2000);
  });
});

describe("unreliable product history stays isolated, not rewritten", () => {
  it("excludes U3JC video-only sample", () => {
    expect(pricingSampleContentReasons({ serviceType: "product", shotCount: 2,
      items: [{ description: "Short Film Video Production (Product)", quantity: 2, amount: 11600 }] }))
      .toContain("video_only_product_sample");
  });
  it("excludes 7N9H workshop despite an unrelated retouch quantity", () => {
    expect(pricingSampleContentReasons({ serviceType: "product", shotCount: 15, items: [
      { description: "攝影工作坊或體驗班", quantity: 1, amount: 4700 },
      { description: "Retouch", quantity: 15, amount: 0 },
    ] })).toContain("workshop_only_product_sample");
  });
  it("6FFN structured 40 conflicts with 33 paid photographic images; retains stored feature", () => {
    const items = [{ description: "Product Photography White Background", quantity: 33, amount: 8910 },
      { description: "Retouch", quantity: 100, amount: 0 }];
    expect(pricingSampleContentReasons({ serviceType: "product", shotCount: 40, items }))
      .toContain("structured_shot_count_conflicts_paid_photography_quantity");
    expect(extractQuoteShootFeatures({ shotCount: 40, items }).shotCount).toBe(40);
    expect(paidPhotographyQuantity(items).quantity).toBe(33);
  });
  it("does not label JZCH lump-sum quantity one as one delivered photo", () => {
    expect(paidPhotographyQuantity([{ description: "Product Photoshoot 12 products and 4 angles for each",
      quantity: 1, amount: 1280 }])).toEqual({ quantity: null, ambiguous: true });
  });
  it("requires one explicit final count, not max supplied/retouch quantities", () => {
    expect(extractShotCountFromText("20 images supplied, deliver 10 final images")).toBe(10);
    expect(extractShotCountFromText("10件產品，每件2張")).toBeNull();
    expect(extractShotCountFromText("10 final images; 20 final images")).toBeNull();
  });
});

describe("elapsed shoot hours and headcount", () => {
  it("photobooth in parallel uses maximum and ignores delivery SLA/post-production", () => {
    expect(extractHoursFromText("Event Photoshoot 3 hours + Photobooth 3 hours")).toBe(3);
    expect(extractHoursFromText("拍攝3小時 + 12小時內交相 + 後期1小時")).toBe(3);
    expect(extractQuoteShootFeatures({ items: [{ description: "拍攝3小時", quantity: 1 },
      { description: "12小時內交相", quantity: 0 }] }).hours).toBe(3);
  });
  it("adds explicit sequential days but not repeated descriptions", () => {
    expect(extractHoursFromText("Day 1 shoot 3 hours\nDay 2 shoot 4 hours")).toBe(7);
    expect(extractHoursFromText("Day 1 photo 3 hours\nDay 1 photobooth 3 hours")).toBe(3);
    expect(extractHoursFromText("40 hours + 40 hours")).toBe(40);
    expect(extractHoursFromText("Day 1 40 hours\nDay 2 40 hours")).toBeNull();
  });
  it("one photographer followed by three hours is one, not four", () => {
    expect(extractCrewFromText("1攝影師3小時").headcount).toBe(1);
    expect(extractCrewHighConfidence("1攝影師3小時")?.headcount).toBe(1);
    expect(extractCrewFromText("1攝影師\n1攝影師").headcount).toBe(2);
  });
  it("does not double count or auto-promote ambiguous dual roles", () => {
    expect(extractCrewFromText("1攝影師兼錄影").headcount).toBe(1);
    expect(extractCrewHighConfidence("1攝影師兼錄影")).toBeNull();
  });
  it("uses all twelve structured crew roles", () => {
    const f = extractQuoteShootFeatures({ crewLightingTechnicians: 1, crewLightingAssistants: 1,
      crewSoundRecordists: 1, crewSoundAssistants: 1, crewCameraAssistants: 1, crewDirectors: 1,
      crewAssistantDirectors: 1, crewSetAssistants: 1, crewPhotographers: 1, crewVideographers: 1,
      crewAssistants: 1, crewOthers: 1 });
    expect(f.crew.headcount).toBe(12);
    expect(f.crewSource).toBe("structured");
  });
});

describe("availability and frozen prospective outcomes", () => {
  it("excludes future creation, shoot, edits and current quote independently", () => {
    expect(pricingLearningTemporalReasons({ id: 8, excludeQuoteId: 8, createdAt: new Date("2026-12-14"),
      shootingDate: "2026-12-14", updatedAt: new Date("2026-12-14"), asOf })).toEqual([
        "edited_quote_self_sample", "future_created_at", "updated_after_as_of", "future_shooting_date",
      ]);
    expect(pricingLearningTemporalReasons({ createdAt, shootingDate: "2026-02-30", asOf }))
      .toContain("invalid_shooting_date");
  });
  it("retains legacy no-prediction quotes, but requires accepted matching prospective outcome", () => {
    expect(prospectivePricingEvidenceReasons({ status: "accepted", asOf })).toEqual([]);
    const prediction = { id: 1, capturedAt: createdAt };
    expect(prospectivePricingEvidenceReasons({ status: "accepted", prediction, asOf }))
      .toContain("missing_prospective_accepted_outcome");
    expect(prospectivePricingEvidenceReasons({ status: "accepted", prediction, asOf,
      outcome: { predictionId: 1, status: "accepted", scopeMatches: false, observedAt: createdAt } }))
      .toContain("prospective_scope_changed");
    expect(prospectivePricingEvidenceReasons({ status: "accepted", prediction, asOf,
      outcome: { predictionId: 1, status: "accepted", scopeMatches: true, observedAt: createdAt } })).toEqual([]);
  });
});

describe("one selected row set drives prices, confidence and item suggestions", () => {
  it("IQR removes identities from weighted median and counts too", () => {
    const rows = [1000, 1100, 1200, 1300, 1400, 50000].map((total, i) => row(i, { total,
      desc: "Product Photography", structured: i < 5 }));
    const retained = retainPricingRows(rows, (r) => r.total);
    expect(retained.map((r) => r.id)).toEqual([0, 1, 2, 3, 4]);
    const s = summarizeTotals(rows.map((r) => r.total));
    expect(timeWeightedMedian(rows.map((r) => ({ value: r.total, at: createdAt })), asOf))
      .toBeLessThanOrEqual(s.p75);
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 10, asOf }, rows);
    expect(result.sampleQuoteIds).toEqual([0, 1, 2, 3, 4]);
    expect(result.sampleCount).toBe(5);
    expect(result.structuredCount).toBe(5);
    expect(result.confidence).toBe("none");
    expect(result.itemSuggestions).toEqual([]);
  });
  it("platform-selected five rows cannot borrow trusted confidence from twenty-five global rows", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(i, { lead: i < 5 ? "Google" : "Referral" }));
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 10, leadSource: "Google", asOf }, rows);
    expect(result.sampleCount).toBe(5);
    expect(result.structuredCount).toBe(5);
    expect(result.platformSampleCount).toBe(5);
    expect(result.sampleQuoteIds).toEqual([0, 1, 2, 3, 4]);
    expect(result.confidence).toBe("none");
    expect(result.showSuggestion).toBe(false);
  });
  it("fails closed on requested fundamental mismatch rather than broad fallback", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(i, { shots: 10 }));
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 100, asOf }, rows);
    expect(result.sampleCount).toBe(0);
    expect(result.suggestion).toBeNull();
  });
  it("fixed baseline can show below eight, but stays none and has no learned item suggestions", () => {
    const rows = Array.from({ length: 7 }, (_, i) => row(i, { shots: 10 }));
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 10,
      items: [{ description: "Product Photography White Background", quantity: 10 }], asOf }, rows);
    expect(result.baseline).not.toBeNull();
    expect(result.showSuggestion).toBe(true);
    expect(result.confidence).toBe("none");
    expect(result.confidenceLabel).toContain("固定基價");
    expect(result.correctionFactor).toBe(1);
    expect(result.suggestion?.mid).toBe(result.baseline?.mid);
    expect(result.itemSuggestions).toEqual([]);
  });
  it("normalizes each own baseline so size differences do not become raw-total corrections", () => {
    // Approved tier floor makes 11 images HK$1320, 19 images HK$2280.
    const rows = Array.from({ length: 8 }, (_, i) => row(i, {
      shots: i < 4 ? 11 : 19, total: i < 4 ? 1320 : 2280,
    }));
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 15,
      items: [{ description: "Product Photography White Background", quantity: 15 }], asOf }, rows);
    expect(result.sampleCount).toBe(8);
    expect(result.correctionFactor).toBe(1);
    expect(result.suggestion?.mid).toBe(result.baseline?.mid);
    expect(result.suggestion!.mid).toBeGreaterThanOrEqual(result.suggestion!.low);
    expect(result.suggestion!.mid).toBeLessThanOrEqual(result.suggestion!.high);
  });
  it("excludes future/self rows even in the pure path", () => {
    const rows = Array.from({ length: 8 }, (_, i) => row(i));
    rows.push(row(99, { createdAt: new Date("2026-12-15"), shootingDate: "2026-12-15" }));
    const result = suggestPriceFromRows({ serviceType: "product", shotCount: 10, excludeQuoteId: 7, asOf }, rows);
    expect(result.sampleQuoteIds).not.toContain(7);
    expect(result.sampleQuoteIds).not.toContain(99);
    expect(result.sampleCount).toBe(7);
  });
  it("advisory totals do not apply item learning; usable totals use their same exact net quote slice", () => {
    const item = { description: "Product Photography", quantity: 10, category: "photographer_crew" };
    const rows = Array.from({ length: 15 }, (_, i) => row(i, { total: 2000, desc: item.description }));
    rows.forEach((r) => { r.quoteTotal = 1800; });
    const advisory = suggestPriceFromRows({ serviceType: "product", shotCount: 10, items: [item], asOf }, rows.slice(0, 8));
    expect(advisory.confidence).toBe("advisory");
    expect(advisory.itemSuggestions).toEqual([]);
    const usable = suggestPriceFromRows({ serviceType: "product", shotCount: 10, items: [item], asOf }, rows);
    expect(usable.confidence).toBe("usable");
    expect(usable.itemSuggestions[0]).toMatchObject({ sampleCount: 15, suggestedUnitPrice: 180, itemIndex: 0 });
  });
});

describe("overview completeness and exclusions", () => {
  it("counts all missing accepted/rejected rows before the display slice of forty", () => {
    const missing = Array.from({ length: 60 }, (_, i) => {
      const r = row(i);
      r.features.shotCount = null;
      r.features.shotCountBucket = "unknown";
      r.status = i < 45 ? "accepted" : "rejected";
      return r;
    });
    const result = pricingLearningOverviewFromRows(missing);
    expect(result.coverage.incompleteCount).toBe(60);
    expect(result.coverage.incompleteAccepted).toBe(45);
    expect(result.coverage.incompleteRejected).toBe(15);
    expect(result.dataQuality.incomplete).toHaveLength(40);
  });
  it("returns excluded quote identities and reasons, not their prices as learning support", () => {
    const bad = row(99);
    bad.exclusionReasons = ["video_only_product_sample"];
    const result = pricingLearningOverviewFromRows([row(1), bad]);
    expect(result.excludedQuoteCount).toBe(1);
    expect(result.excludedQuotes).toEqual([{ id: 99, quoteNumber: bad.quoteNumber,
      serviceType: "product", reasons: ["video_only_product_sample"] }]);
    expect(result.acceptedCount).toBe(1);
  });
});
