/** Per-line suggestions from the exact eligible quote slice selected for totals. */
import { resolveQuoteLineItemKind, lineAmount } from "./quoteLineItemKind";
import { isQuoteSectionHeader } from "./quoteSectionB";
import { SUGGEST_TRUST } from "./pricingLearningConfig";

export const FIXED_TRANSPORTATION_FEE_HKD = 320;
export const MIN_ITEM_PRICE_SAMPLES = SUGGEST_TRUST.MIN_SHOW_ACCEPTED;

export type ItemSuggestInput = {
  description: string;
  quantity: number;
  category?: string | null;
  /** Optional target state. Explicit waived/free rows must not be repriced. */
  amount?: number | string | null;
  unitPrice?: number | string | null;
  itemIndex?: number;
};
export type HistoricalLineItem = {
  description: string;
  quantity: number;
  unitPrice: number;
  amount?: number | string | null;
  category?: string | null;
};
export type HistoricalQuoteForItems = {
  id?: number;
  quoteId?: number;
  status: "accepted" | "rejected";
  items: HistoricalLineItem[];
};
export type ItemPriceSuggestion = {
  description: string;
  quantity: number;
  category?: string | null;
  itemIndex?: number;
  suggestedUnitPrice: number;
  lowUnitPrice: number;
  highUnitPrice: number;
  winRate: number | null;
  sampleCount: number;
  confidence: "high" | "medium" | "low";
  matchedBy: string;
  note: string | null;
};
function norm(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}
function percentile(sorted: number[], p: number): number {
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] * (1 - (idx - lo)) + sorted[hi] * (idx - lo);
}
export function buildItemPriceSuggestions(input: {
  items: ItemSuggestInput[];
  history: HistoricalQuoteForItems[];
  /** False when total learning is hidden or not usable/trusted. Fixed ops rule remains. */
  allowLearned?: boolean;
}): ItemPriceSuggestion[] {
  const out: ItemPriceSuggestion[] = [];
  input.items.forEach((item, index) => {
    const description = String(item.description ?? "").trim();
    const quantity = Number(item.quantity);
    if (!description || isQuoteSectionHeader(description) || !Number.isFinite(quantity) || quantity <= 0) return;
    if (item.amount != null && item.amount !== "" && Number(item.amount) === 0) return;
    const itemIndex = item.itemIndex ?? index;
    if (resolveQuoteLineItemKind(item) === "transport") {
      out.push({ description, quantity, category: item.category, itemIndex,
        suggestedUnitPrice: FIXED_TRANSPORTATION_FEE_HKD,
        lowUnitPrice: FIXED_TRANSPORTATION_FEE_HKD,
        highUnitPrice: FIXED_TRANSPORTATION_FEE_HKD,
        winRate: null, sampleCount: 0, confidence: "high", matchedBy: "固定營運規則", note: null });
      return;
    }
    if (input.allowLearned === false) return;
    const key = norm(description);
    const category = norm(item.category);
    const byQuote = new Map<number, number>();
    for (const quote of input.history) {
      if (quote.status !== "accepted") continue;
      const id = quote.id ?? quote.quoteId;
      // Without a stable identity, distinct accepted quote support is unknowable.
      if (id == null || byQuote.has(id)) continue;
      const paid = quote.items.filter((line) => norm(line.description) === key && norm(line.category) === category &&
        Number(line.quantity) === quantity && Number(line.quantity) > 0 && lineAmount(line) > 0);
      if (!paid.length) continue;
      const prices = paid.map((line) => lineAmount(line) / Number(line.quantity));
      if (prices.some((price) => !Number.isFinite(price) || price <= 0)) continue;
      // Conflicting duplicate rows in one quote are ambiguous, not extra votes.
      if (prices.some((price) => Math.abs(price - prices[0]) > 0.005)) continue;
      byQuote.set(id, prices[0]);
    }
    const sorted = Array.from(byQuote.values()).sort((a, b) => a - b);
    if (sorted.length < MIN_ITEM_PRICE_SAMPLES) return;
    out.push({ description, quantity, category: item.category, itemIndex,
      suggestedUnitPrice: Math.round(percentile(sorted, 0.5)),
      lowUnitPrice: Math.round(percentile(sorted, 0.25)),
      highUnitPrice: Math.round(percentile(sorted, 0.75)),
      winRate: null, sampleCount: sorted.length,
      confidence: sorted.length >= 25 ? "high" : "medium",
      matchedBy: "同名同分類同數量成交", note: "獨立已收費成交報價；仍須人手覆核。" });
  });
  return out;
}
