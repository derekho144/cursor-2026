import { describe, expect, it } from "vitest";
import { BASE_QUOTE_TERMS, getQuoteTerms, PRODUCT_QUANTITY_QUOTE_TERM } from "./quoteTerms";

const originalTerms = [
  "訂金不設退款 · Deposit is non-refundable",
  "因不可抗力（如天災、疫情等）導致拍攝無法進行，雙方可協商改期，但不能取消 · In case of force majeure (e.g. natural disaster, pandemic), rescheduling may be arranged by mutual agreement, but cancellation is not permitted",
  "本報價單經客戶簽署或以任何形式確認後，即視為具有法律效力之合約，雙方均受其條款約束 · This quotation, once signed or confirmed by the client in any form, constitutes a legally binding contract and both parties shall be bound by its terms.",
];

describe("category-specific quotation terms", () => {
  it("preserves all three original terms verbatim", () => {
    expect(BASE_QUOTE_TERMS).toEqual(originalTerms);
  });

  it.each(["product", "jewelry"])("adds one bilingual clause to %s quotations", (serviceType) => {
    const terms = getQuoteTerms(serviceType);
    expect(terms).toHaveLength(4);
    expect(terms.slice(0, 3)).toEqual(originalTerms);
    expect(terms.filter((term) => term === PRODUCT_QUANTITY_QUOTE_TERM)).toHaveLength(1);
    expect(terms[3]).toContain("不因拍攝數量減少而扣減");
    expect(terms[3]).toContain("the quoted total fee shall remain payable in full");
  });

  it.each(["food", "interior", "corporate_event", "event", "video", "other", "", null, undefined])(
    "leaves %s quotation terms unchanged",
    (serviceType) => {
      expect(getQuoteTerms(serviceType)).toEqual(originalTerms);
    }
  );

  it.each(["product", "jewelry", "food"])("leaves %s receipt terms unchanged", (serviceType) => {
    expect(getQuoteTerms(serviceType, "RECEIPT")).toEqual(originalTerms);
  });

  it("does not mutate the common terms across calls", () => {
    getQuoteTerms("product").push("test-only term");
    expect(getQuoteTerms("food")).toEqual(originalTerms);
    expect(getQuoteTerms("product")).toHaveLength(4);
  });
});
