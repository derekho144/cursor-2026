import { describe, expect, it, vi } from "vitest";
import * as quoteTerms from "../../shared/quoteTerms";
import { PRODUCT_QUANTITY_QUOTE_TERM } from "../../shared/quoteTerms";
import { generateQuotePdfHtml } from "./quotePdf";

const ORIGINAL_TERMS = [
  "訂金不設退款 · Deposit is non-refundable",
  "因不可抗力（如天災、疫情等）導致拍攝無法進行，雙方可協商改期，但不能取消 · In case of force majeure (e.g. natural disaster, pandemic), rescheduling may be arranged by mutual agreement, but cancellation is not permitted",
  "本報價單經客戶簽署或以任何形式確認後，即視為具有法律效力之合約，雙方均受其條款約束 · This quotation, once signed or confirmed by the client in any form, constitutes a legally binding contract and both parties shall be bound by its terms.",
];

const quoteFixture = {
  quoteNumber: "JD-TERMS-TEST",
  clientName: "Test Client",
  items: [
    {
      description: "Photography service",
      quantity: 2,
      unitPrice: 1250,
      amount: 2500,
    },
  ],
  subtotal: 2500,
  discountPercent: 10,
  discountAmount: 250,
  total: 2250,
  depositPercent: 50,
  depositMode: "percent",
};

const OTHER_SERVICES = [
  "corporate_event",
  "party_family_event",
  "food_beverage",
  "artwork",
  "interior",
  "video_production",
  "graphic_design",
  "ad_video",
  "web_development",
  "ai_photography",
  "menu_design",
  "portrait",
  "360_photography",
  "drone",
  "kol_mi",
  "other",
  "unknown_service",
  "",
  null,
  undefined,
];

function renderQuote(
  serviceType: string | null | undefined,
  docType: "QUOTATION" | "RECEIPT" = "QUOTATION"
): string {
  return generateQuotePdfHtml(
    { ...quoteFixture, serviceType },
    "",
    {},
    docType
  );
}

function renderedTerms(html: string): string[] {
  return Array.from(html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g), (match) => match[1]);
}

function expectOriginalTermsAndAmounts(html: string): void {
  expect(html).toContain("TERMS &amp; CONDITIONS");
  expect(renderedTerms(html).slice(0, 3)).toEqual(ORIGINAL_TERMS);
  for (const term of ORIGINAL_TERMS) {
    expect(html.split(term)).toHaveLength(2);
  }
  expect(html).toContain("1,250.00");
  expect(html).toContain("2,500.00");
  expect(html).toContain("HKD 2,500.00");
  expect(html).toContain("DISCOUNT (10%)");
  expect(html).toContain("- HKD 250.00");
  expect(html).toContain("TOTAL AMOUNT");
  expect(html).toContain("$2,250.00");
  expect(html).toContain("DEPOSIT (50%)");
  expect(html).toContain("NET PAYMENT");
  expect(html.match(/>HKD 1,125<\/span>/g)).toHaveLength(2);
}

describe("quotation PDF HTML terms", () => {
  it.each(["product", "jewelry"])(
    "adds the fixed-total clause exactly once to a %s quotation",
    (serviceType) => {
      const html = renderQuote(serviceType, "QUOTATION");

      expectOriginalTermsAndAmounts(html);
      expect(renderedTerms(html)).toEqual([
        ...ORIGINAL_TERMS,
        PRODUCT_QUANTITY_QUOTE_TERM,
      ]);
      expect(html.split(PRODUCT_QUANTITY_QUOTE_TERM)).toHaveLength(2);
    }
  );

  it.each(OTHER_SERVICES)(
    "keeps only the original terms for a %s quotation",
    (serviceType) => {
      const html = renderQuote(serviceType, "QUOTATION");

      expectOriginalTermsAndAmounts(html);
      expect(renderedTerms(html)).toEqual(ORIGINAL_TERMS);
      expect(html).not.toContain(PRODUCT_QUANTITY_QUOTE_TERM);
    }
  );

  it.each(["product", "jewelry", ...OTHER_SERVICES])(
    "does not add the fixed-total clause to a %s receipt",
    (serviceType) => {
      const html = renderQuote(serviceType, "RECEIPT");

      expect(html).toContain("RECEIPT");
      expectOriginalTermsAndAmounts(html);
      expect(renderedTerms(html)).toEqual(ORIGINAL_TERMS);
      expect(html).not.toContain(PRODUCT_QUANTITY_QUOTE_TERM);
    }
  );

  it("treats an omitted document type as QUOTATION", () => {
    const html = generateQuotePdfHtml(
      { ...quoteFixture, serviceType: "product" },
      "",
      {}
    );

    expectOriginalTermsAndAmounts(html);
    expect(renderedTerms(html)).toEqual([
      ...ORIGINAL_TERMS,
      PRODUCT_QUANTITY_QUOTE_TERM,
    ]);
    expect(html.split(PRODUCT_QUANTITY_QUOTE_TERM)).toHaveLength(2);
  });

  it("HTML-escapes plain-text terms returned by the shared helper", () => {
    const getQuoteTerms = vi
      .spyOn(quoteTerms, "getQuoteTerms")
      .mockReturnValue(['<scope> & "fixed fees" · plain text']);

    try {
      const html = renderQuote("product", "QUOTATION");

      expect(getQuoteTerms).toHaveBeenCalledWith("product", "QUOTATION");
      expect(renderedTerms(html)).toEqual([
        "&lt;scope&gt; &amp; &quot;fixed fees&quot; · plain text",
      ]);
      expect(html).not.toContain('<scope> & "fixed fees"');
    } finally {
      getQuoteTerms.mockRestore();
    }
  });
});
