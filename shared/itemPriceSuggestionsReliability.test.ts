import { describe, expect, it } from "vitest";
import { buildItemPriceSuggestions, type HistoricalQuoteForItems } from "./itemPriceSuggestions";
const item = { description: "Product Photography", quantity: 10, category: "photographer_crew" };
const history = (n = 8): HistoricalQuoteForItems[] => Array.from({ length: n }, (_, id) => ({ id, status: "accepted",
  items: [{ ...item, unitPrice: 100 + id * 10, amount: (100 + id * 10) * 10 }] }));

describe("exact paid independent quote item support", () => {
  it("requires eight accepted quotes, not two lines or seven quotes", () => {
    expect(buildItemPriceSuggestions({ items: [item], history: history(7) })).toEqual([]);
    const duplicate = history(1)[0];
    duplicate.items = Array.from({ length: 12 }, () => duplicate.items[0]);
    expect(buildItemPriceSuggestions({ items: [item], history: [duplicate] })).toEqual([]);
  });
  it("uses eight exact accepted descriptions/categories/quantities and paid amounts", () => {
    const rows = history();
    rows.push({ id: 90, status: "rejected", items: [{ ...item, unitPrice: 1, amount: 10 }] });
    const result = buildItemPriceSuggestions({ items: [item], history: rows });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ sampleCount: 8, suggestedUnitPrice: 135, itemIndex: 0,
      matchedBy: "同名同分類同數量成交", confidence: "medium" });
  });
  it.each(["waived", "unselected", "category", "quantity", "description", "duplicate-id"])("rejects %s as an extra eighth vote", (kind) => {
    const rows = history();
    const bad = rows[7];
    if (kind === "waived") bad.items[0].amount = 0;
    if (kind === "unselected") bad.items[0].quantity = 0;
    if (kind === "category") bad.items[0].category = "other";
    if (kind === "quantity") bad.items[0].quantity = 11;
    if (kind === "description") bad.items[0].description = "Other Photo";
    if (kind === "duplicate-id") bad.id = 6;
    expect(buildItemPriceSuggestions({ items: [item], history: rows })).toEqual([]);
  });
  it("does not silently fallback to quantity buckets or arbitrary quantities", () => {
    const rows = history();
    rows.forEach((q) => { q.items[0].quantity = 9; });
    expect(buildItemPriceSuggestions({ items: [item], history: rows })).toEqual([]);
  });
  it("preserves waived/unselected target items and duplicate target indices", () => {
    expect(buildItemPriceSuggestions({ items: [{ ...item, amount: 0 }, { ...item, quantity: 0 }], history: history() })).toEqual([]);
    const result = buildItemPriceSuggestions({ items: [item, item], history: history() });
    expect(result.map((r) => r.itemIndex)).toEqual([0, 1]);
  });
  it("overall trust gate blocks learned prices but permits present fixed transport", () => {
    const result = buildItemPriceSuggestions({ items: [item, { description: "Transportation Fee", quantity: 1 }],
      history: history(25), allowLearned: false });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ itemIndex: 1, suggestedUnitPrice: 320, sampleCount: 0 });
  });
  it("uses actual charged amount divided by quantity, not a waived or stale listed unit price", () => {
    const rows = history();
    rows.forEach((r) => { r.items[0].unitPrice = 999; r.items[0].amount = 1000; });
    expect(buildItemPriceSuggestions({ items: [item], history: rows })[0].suggestedUnitPrice).toBe(100);
  });
});
