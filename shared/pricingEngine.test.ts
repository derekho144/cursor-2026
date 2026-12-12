import { describe, expect, it } from "vitest";
import { calibrateBaseline, getBaselinePrice, PRICING_RULE_VERSION, pricingRulesDescription } from "./pricingEngine";

const cases = [
  ["product", "Product Photography - White Background"],
  ["product", "Product Photography - Styled Background"],
  ["food_beverage", "Food Photography - White Background"],
  ["food_beverage", "Food Photography - Moody Styled Background"],
  ["jewelry", "Jewelry Photography"],
  ["corporate_event", "Event Photography"],
  ["party_family_event", "Event Photography"],
  ["interior", "Interior Photography"],
  ["portrait", "Portrait Photography"],
] as const;
const shots = new Set(["product", "food_beverage", "jewelry"]);

describe("approved deterministic photography baseline", () => {
  it.each(cases)("is total-monotonic for every quantity 1–150: %s %s", (serviceType, description) => {
    let previous = 0;
    for (let q = 1; q <= 150; q++) {
      const result = getBaselinePrice({ serviceType, ...(shots.has(serviceType) ? { shotCount: q } : { hours: q }), items: [{ description, quantity: q }] });
      expect(result).not.toBeNull();
      expect(result!.mid).toBeGreaterThanOrEqual(previous);
      expect(result!.unitPrice * q).toBeCloseTo(result!.mid, 8);
      expect(result!.requiresReview).toBe(true);
      expect(result!.ruleVersion).toBe(PRICING_RULE_VERSION);
      previous = result!.mid;
    }
  });

  it("preserves approved rates away from boundary floors", () => {
    expect(getBaselinePrice({ serviceType: "product", shotCount: 25, items: [{ description: "Product white photography", quantity: 25 }] })?.unitPrice).toBe(110);
    expect(getBaselinePrice({ serviceType: "product", shotCount: 120, items: [{ description: "Product white photography", quantity: 120 }] })?.unitPrice).toBe(90);
    expect(getBaselinePrice({ serviceType: "jewelry", shotCount: 20 })?.mid).toBe(5130);
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 4 })?.mid).toBe(3800);
    expect(getBaselinePrice({ serviceType: "party_family_event", hours: 3 })?.mid).toBe(1950);
    expect(getBaselinePrice({ serviceType: "interior", hours: 5 })?.mid).toBe(4500);
  });

  it("uses an honest effective rate at discounted boundaries", () => {
    const floor = getBaselinePrice({ serviceType: "product", shotCount: 20, items: [{ description: "Product white photography", quantity: 20 }] });
    expect(floor?.mid).toBe(2280);
    expect(floor?.unitPrice).toBe(114);
    expect(pricingRulesDescription()).toContain("tier-boundary floor");
  });

  it("multiplies hourly photography by explicit crew only and defaults to one subject to review", () => {
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 3, crewSize: 2 })?.mid).toBe(5700);
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 3 })?.requiresReview).toBe(true);
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 3, crewSize: 0 })).toBeNull();
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 3, crewSize: 1.5 })).toBeNull();
  });

  it("rejects unsupported, ambiguous, mixed, inconsistent and nonfinite inputs", () => {
    const bad = [
      { serviceType: "video_production", hours: 4 },
      { serviceType: "product", shotCount: 20 },
      { serviceType: "product", shotCount: 20, items: [{ description: "Product Photography", quantity: 20 }] },
      { serviceType: "product", shotCount: 20, items: [{ description: "Product White Styled Photography", quantity: 20 }] },
      { serviceType: "product", shotCount: 20, items: [{ description: "Product White Photography", quantity: 10 }, { description: "Product Styled Photography", quantity: 10 }] },
      { serviceType: "jewelry", shotCount: 20, items: [{ description: "Jewelry Video Workshop", quantity: 20 }] },
      { serviceType: "corporate_event", hours: 3, items: [{ description: "Event Photography", quantity: 3 }, { description: "Event Video", quantity: 3, category: "video" }] },
      { serviceType: "corporate_event", hours: 3, items: [{ description: "Event Photography Package", quantity: 1 }] },
      { serviceType: "product", shotCount: 20, items: [{ description: "Product White Photography", quantity: 19 }] },
      { serviceType: "jewelry", shotCount: Infinity },
      { serviceType: "portrait", hours: NaN },
      { serviceType: "jewelry", shotCount: 1.5 },
      { serviceType: "product", shotCount: 20, hours: 2 },
    ];
    for (const input of bad) expect(getBaselinePrice(input)).toBeNull();
  });

  it("excludes transportation, RAW and retouching from the photography subtotal", () => {
    expect(getBaselinePrice({ serviceType: "corporate_event", hours: 3, items: [
      { description: "Event Photography", quantity: 3 },
      { description: "Transportation Fee", quantity: 1, category: "transport" },
      { description: "RAW / ARW File Delivery", quantity: 1 },
      { description: "Retouch included", quantity: 1, category: "included_meta" },
    ] })?.mid).toBe(2850);
  });
});

describe("independent comparable calibration", () => {
  it("requires eight valid non-outlier samples", () => {
    expect(calibrateBaseline(1000, Array(7).fill(1.2))).toMatchObject({ mid: 1000, correctionFactor: 1, sampleSize: 7 });
    expect(calibrateBaseline(1000, [...Array(7).fill(1.2), NaN, Infinity, 0, -1])).toMatchObject({ mid: 1000, sampleSize: 7 });
    expect(calibrateBaseline(1000, [...Array(7).fill(1.2), 100])).toMatchObject({ mid: 1000, sampleSize: 7 });
  });

  it("shrinks sparse samples toward one with more evidence earning more weight", () => {
    const small = calibrateBaseline(1000, Array(8).fill(1.2));
    const large = calibrateBaseline(1000, Array(80).fill(1.2));
    expect(small.correctionFactor).toBeGreaterThan(1);
    expect(small.correctionFactor).toBeLessThan(large.correctionFactor);
    expect(large.correctionFactor).toBeLessThan(1.2);
  });

  it("trims robust outliers deterministically, is order-invariant, and bounds factors", () => {
    const ratios = [...Array(20).fill(1.1), 0.01, 99];
    expect(calibrateBaseline(1000, ratios)).toEqual(calibrateBaseline(1000, [...ratios].reverse()));
    expect(calibrateBaseline(1000, ratios).sampleSize).toBe(20);
    expect(calibrateBaseline(1000, Array(80).fill(5)).correctionFactor).toBe(1.2);
    expect(calibrateBaseline(1000, Array(80).fill(0.1)).correctionFactor).toBe(0.8);
    expect(calibrateBaseline(NaN, ratios).mid).toBe(0);
  });
});
