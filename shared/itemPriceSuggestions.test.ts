import { describe, expect, it } from "vitest";
import { FIXED_TRANSPORTATION_FEE_HKD, buildItemPriceSuggestions } from "./itemPriceSuggestions";

describe("buildItemPriceSuggestions", () => {
  it("returns fixed transport rule and omits insufficient-data rows", () => {
    const result = buildItemPriceSuggestions({
      items: [
        { description: "Event Photoshoot", quantity: 1 },
        { description: "Transportation Fee", quantity: 1 },
        { description: "Retouch (Post image editing included fine retouch of lighting, colour, sharpen, dust)", quantity: 0 },
        { description: "SECTION B · OPTIONAL · 活動攝影與線上直播", quantity: 0 },
      ],
      history: [{ id: 1, status: "accepted", items: [{ description: "Transportation Fee", quantity: 1, unitPrice: 320, amount: 320 }] }],
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ description: "Transportation Fee", suggestedUnitPrice: FIXED_TRANSPORTATION_FEE_HKD,
      matchedBy: "固定營運規則", confidence: "high", sampleCount: 0 });
    expect(result.every((r) => r.suggestedUnitPrice != null)).toBe(true);
  });
  it("suggests median paid unit price with eight independent exact accepted quotes, excluding rejected price", () => {
    const item = { description: "Event Photoshoot", quantity: 4, category: "photographer_crew" };
    const result = buildItemPriceSuggestions({ items: [item], history: [
      ...[1000, 1000, 1000, 1100, 1100, 1200, 1200, 1200].map((price, id) => ({ id, status: "accepted" as const,
        items: [{ ...item, unitPrice: price, amount: price * 4 }] })),
      { id: 99, status: "rejected", items: [{ ...item, unitPrice: 900, amount: 3600 }] },
    ] });
    expect(result).toHaveLength(1);
    expect(result[0].suggestedUnitPrice).toBe(1100);
    expect(result[0].sampleCount).toBe(8);
    expect(result[0].matchedBy).toBe("同名同分類同數量成交");
  });
  it("does not emit placeholder rows when accepted quote samples are below eight", () => {
    const item = { description: "Event Photoshoot", quantity: 1 };
    expect(buildItemPriceSuggestions({ items: [item], history: Array.from({ length: 7 }, (_, id) => ({ id,
      status: "accepted", items: [{ ...item, unitPrice: 1000, amount: 1000 }] })) })).toEqual([]);
  });
});
