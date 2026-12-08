import { describe, expect, it } from "vitest";
import { generateQuotePdfHtml } from "./routers/quotePdf";

const quote = {
  quoteNumber: "JD202608-TEST",
  clientName: "測試客戶",
  clientCompany: "ABC Ltd",
  clientEmail: "client@example.com",
  clientPhone: "+852 1234 5678",
  serviceType: "product",
  createdAt: new Date("2026-08-01T00:00:00Z"),
  notes: "請於上午到場",
  subtotal: 10000,
  discountAmount: 0,
  total: 10000,
  depositMode: "percent",
  depositPercent: 50,
  items: [{ description: "產品攝影", quantity: 1, unitPrice: 10000, amount: 10000 }],
};

const labels = { product: "產品攝影" };

describe("generateQuotePdfHtml print-format template", () => {
  it("matches /print/quote layout markers used by the download button", () => {
    const html = generateQuotePdfHtml(quote, "專業產品攝影服務。", labels);

    expect(html).toContain("NotoSansCJK");
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain("JD202608-TEST");
    expect(html).toContain("PREPARED FOR");
    expect(html).toContain("PAYMENT DETAIL");
    expect(html).toContain("TERMS &amp; CONDITIONS");
    expect(html).toContain("Google Review");
    expect(html).toContain("10% Discount");
    expect(html).toContain("DEPOSIT (50%)");
    expect(html).toContain("background:#f7f7f7");
    expect(html).toContain("padding:0 40px 32px 40px");
    expect(html).toContain("linear-gradient(to right,#d4a843");
    expect(html).toContain("#c9a84c");
    // Issue / created-at DATE omitted on quotation sheet (shoot date may still show)
    expect(html).not.toMatch(/DATE\s*&nbsp;\s*\d{2}\s+[A-Z]{3}\s+\d{4}/);
    expect(html).not.toContain("d2xsxph8kpxj0f.cloudfront.net/310519663457748523/VbnWSJV6UQ79sGuykqPPae/%E8%9E%A2");
  });

  it("puts shots / hours / crew team into SERVICE DETAILS like the print page", () => {
    const rich = {
      ...quote,
      shootingDate: "2026-09-20",
      shootingLocation: "Kwun Tong",
      shotCount: 80,
      shootHours: 4,
      crewPhotographers: 1,
      team: "攝影師×1",
    };
    const html = generateQuotePdfHtml(rich, "專業產品攝影服務。", labels);
    expect(html).toContain("Date: 2026-09-20");
    expect(html).toContain("Location: Kwun Tong");
    expect(html).toContain("Shots: 80");
    expect(html).toContain("Hours: 4");
    expect(html).toContain("Team: Photographer×1");
    expect(html).toContain("TEAM");
    expect(html).toContain("攝影師×1");
  });

  it("omits Google Review on receipts", () => {
    const html = generateQuotePdfHtml(quote, "感謝惠顧。", labels, "RECEIPT");
    expect(html).toContain("RECEIPT");
    expect(html).not.toContain("Google Review");
  });

  it("renders Section B header, TBD and waived rush fee", () => {
    const eventQuote = {
      ...quote,
      serviceType: "corporate_event",
      items: [
        { description: "Event Photoshoot", quantity: 1, unitPrice: 5000, amount: 5000 },
        { description: "SECTION B · OPTIONAL · 活動攝影與線上直播", quantity: 0, unitPrice: 0, amount: 0 },
        { description: "B1 QRCODE 相片直播（Option）", quantity: 1, unitPrice: 0, amount: 0 },
        { description: "B2 快速交相（12小時內）（Option）", quantity: 1, unitPrice: 800, amount: 0 },
      ],
    };
    const html = generateQuotePdfHtml(eventQuote, "專業活動攝影服務。", {
      corporate_event: "企業活動攝影",
    });
    expect(html).toContain("SECTION B · OPTIONAL · 活動攝影與線上直播");
    expect(html).toContain("（Option）");
    expect(html).toContain(">Option<");
    expect(html).not.toMatch(/B1 QRCODE[\s\S]*?>Included</);
    expect(html).toContain("text-decoration:line-through");
    expect(html).toContain("豁免");
    expect(html).toContain(">B2<");
  });

  it("renders food Section B with 報價另議", () => {
    const foodQuote = {
      ...quote,
      serviceType: "food_beverage",
      items: [
        {
          description: "SECTION B · OPTIONAL · 食物攝影與現場食物造型",
          quantity: 0,
          unitPrice: 0,
          amount: 0,
        },
        {
          description:
            "B1.1 現場藝術指導及食物造型（2 day · 9 hours per day）（Option）\n報價另議",
          quantity: 1,
          unitPrice: 0,
          amount: 0,
        },
      ],
    };
    const html = generateQuotePdfHtml(foodQuote, "專業食物攝影。", {
      food_beverage: "食物攝影",
    });
    expect(html).toContain("SECTION B · OPTIONAL · 食物攝影與現場食物造型");
    expect(html).toContain("報價另議");
    expect(html).toContain("（Option）");
    expect(html).toContain(">B1.1<");
  });

  it("keeps payment detail together and wraps long equipment/delivery", () => {
    const longQuote = {
      ...quote,
      equipment:
        "CAMERA/ Sony A7R4 Lighting AD200 / AD600 / FLASH LIGHT X2 / Softbox / C-stand",
      deliveryMethod:
        "Photo: BY LINKS 5-10 DAY | Video first cut BY LINKS 7-10 DAY | Final edit 14 DAY",
      team: "攝影師×2+錄影×1",
    };
    const html = generateQuotePdfHtml(longQuote, "專業活動攝影服務。", labels);
    expect(html).toContain("break-inside:avoid");
    expect(html).toContain("PAYMENT DETAIL");
    expect(html).toContain("JD STUDIO Limited");
    expect(html).toContain("HUI MAN HO");
    expect(html).toContain(longQuote.equipment);
    expect(html).toContain(longQuote.deliveryMethod);
    expect(html).toContain("word-break:break-word");
  });

  it("aligns UNIT PRICE / AMOUNT columns with print widths and 2dp money", () => {
    const html = generateQuotePdfHtml(quote, "專業產品攝影服務。", labels);
    expect(html).toContain("width:48px");
    expect(html).toContain("width:110px");
    expect(html).toContain("display:flex");
    expect(html).toContain("10,000.00");
    expect(html).not.toMatch(/toLocaleString\(\)\.00/);
  });

  it("embeds safe signature data URLs and escapes signedByName", () => {
    const sig =
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGfAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z";
    const signed = {
      ...quote,
      signedByName: `<img src=x onerror=fetch('https://evil.example/')>`,
      signedAt: new Date("2026-12-01T00:00:00Z"),
    };
    const html = generateQuotePdfHtml(
      signed,
      "專業產品攝影服務。",
      labels,
      "QUOTATION",
      sig
    );
    expect(html).toContain(`src="${sig}"`);
    expect(html).toContain(
      "&lt;img src=x onerror=fetch('https://evil.example/')&gt;"
    );
    expect(html).not.toContain("<img src=x onerror=");
  });

  it("omits remote signature URLs that would SSRF Chromium", () => {
    const signed = { ...quote, signedByName: "Alice", signedAt: new Date() };
    const html = generateQuotePdfHtml(
      signed,
      "專業產品攝影服務。",
      labels,
      "QUOTATION",
      "http://169.254.169.254/latest/meta-data/"
    );
    expect(html).not.toContain("169.254.169.254");
    expect(html).not.toContain("CLIENT SIGNATURE");
  });
});
