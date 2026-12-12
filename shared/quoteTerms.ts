export type QuoteTermsDocumentType = "QUOTATION" | "RECEIPT";

export const BASE_QUOTE_TERMS = [
  "訂金不設退款 · Deposit is non-refundable",
  "因不可抗力（如天災、疫情等）導致拍攝無法進行，雙方可協商改期，但不能取消 · In case of force majeure (e.g. natural disaster, pandemic), rescheduling may be arranged by mutual agreement, but cancellation is not permitted",
  "本報價單經客戶簽署或以任何形式確認後，即視為具有法律效力之合約，雙方均受其條款約束 · This quotation, once signed or confirmed by the client in any form, constitutes a legally binding contract and both parties shall be bound by its terms.",
] as const;

export const PRODUCT_QUANTITY_QUOTE_TERM =
  "如最終實際拍攝的產品數量少於本報價單所列數量，收費仍以本報價單所列總額為準，不因拍攝數量減少而扣減。 · If the final number of products photographed is fewer than the quantity specified in this quotation, the quoted total fee shall remain payable in full. No reduction in fees shall apply due to a lower shooting quantity.";

/** Keep quotation copy consistent across browser print and email PDF renderers. */
export function getQuoteTerms(
  serviceType: string | null | undefined,
  docType: QuoteTermsDocumentType = "QUOTATION"
): string[] {
  const terms: string[] = [...BASE_QUOTE_TERMS];
  if (docType === "QUOTATION" && (serviceType === "product" || serviceType === "jewelry")) {
    terms.push(PRODUCT_QUANTITY_QUOTE_TERM);
  }
  return terms;
}
