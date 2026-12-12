import {
  looksLikeFlatPackageLineItem,
  reconcileHourlyQuoteItems,
} from "../shared/quoteItemHours";
import {
  getBaselinePrice,
  isBaselinePhotographyItem,
  PRICING_RULE_VERSION,
  type BaselinePrice,
  type PricingInput,
} from "../shared/pricingEngine";
import { syncInquiryPricingFromItems } from "../shared/arwRawDeliveryPricing";

export type InquiryQuoteDraftItem = {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  category?:
    | "photographer_crew"
    | "photobooth"
    | "video"
    | "transport"
    | "included_meta"
    | "other";
  sortOrder?: number;
};

const INCLUDED_RETOUCH_DESCRIPTION =
  "Retouch (Post image editing included fine retouch of lighting, colour, sharpen, dust)";

const INCLUDED_RETOUCH_SERVICES = new Set([
  "corporate_event",
  "party_family_event",
  "product",
  "food_beverage",
  "jewelry",
]);

const HOURLY_PHOTO_SERVICES = new Set([
  "corporate_event",
  "party_family_event",
  "interior",
  "portrait",
]);

function positiveNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function hasRetouchLine(items: InquiryQuoteDraftItem[]): boolean {
  return items.some((item) =>
    /retouch|修圖|後期|image\s*editing|photo\s*editing/i.test(
      item.description,
    ),
  );
}

function hasTransportLine(items: InquiryQuoteDraftItem[]): boolean {
  return items.some((item) =>
    /transport|交通|運輸|車費/i.test(item.description),
  );
}

function isPrimaryPhotographyLine(item: InquiryQuoteDraftItem): boolean {
  const description = item.description;
  if (
    /retouch|修圖|transport|交通|transportation|video|videography|錄影|影片|post[- ]?production|editing|equipment|lighting/i.test(
      description,
    )
  ) {
    return false;
  }
  return /photo|photography|photoshoot|photographer|攝影|拍攝|拍照/i.test(
    description,
  );
}

function normalizeRawItems(rawItems: unknown): InquiryQuoteDraftItem[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map((raw) => {
      const item = raw as Record<string, unknown>;
      const description = String(item.description ?? "").trim();
      if (!description) return null;
      const rawQuantity = Math.max(0, positiveNumber(item.quantity, 1));
      const waived = item.waived === true || (item.amount != null && Number(item.amount) === 0);
      const rawPrice = Math.max(0, positiveNumber(item.unitPrice, 0));
      const paidTransport = /transport|交通|運輸|車費/i.test(description) && rawPrice > 0 && rawQuantity > 0 && !waived;
      const quantity = paidTransport ? 1 : rawQuantity;
      const unitPrice = waived ? 0 : paidTransport ? 320 : rawPrice;
      return {
        description,
        quantity,
        unitPrice,
        amount: quantity * unitPrice,
        ...(item.category ? { category: item.category as InquiryQuoteDraftItem["category"] } : {}),
      } satisfies InquiryQuoteDraftItem;
    })
    .filter((item): item is InquiryQuoteDraftItem => item !== null);
}

/**
 * Make the AI's suggested items safe for quote creation without changing prices.
 * The function only corrects quantities from explicit hours and adds zero-priced
 * included rows that the normal JD quote template always shows.
 */
export function normalizeInquiryQuoteItems(
  rawItems: unknown,
  serviceType: string,
  shootHours?: unknown,
  finalized = false,
): InquiryQuoteDraftItem[] {
  let items = normalizeRawItems(rawItems);
  const hours = positiveNumber(shootHours, 0);

  if (!finalized && HOURLY_PHOTO_SERVICES.has(serviceType)) {
    items = reconcileHourlyQuoteItems(serviceType, items).items;

    // The email parser may know the hours even when the LLM omitted them from
    // the line description. Align the primary photography row deterministically.
  if (hours > 0) {
      const index = items.findIndex(isPrimaryPhotographyLine);
      if (index >= 0) {
        const item = items[index]!;
        if (
          item.quantity > 0 && item.unitPrice > 0 &&
          !looksLikeFlatPackageLineItem(item, hours)
        ) {
          const hasHoursInDescription =
            /\b\d+(?:\.\d+)?\s*(?:hours?|hrs?)\b|\d+(?:\.\d+)?\s*(?:小時|小时)/i.test(
              item.description,
            );
          items[index] = {
            ...item,
            description: hasHoursInDescription
              ? item.description
              : `${item.description} (${hours} hours)`,
            quantity: hours,
            amount: hours * item.unitPrice,
          };
        }
      }
    }
  }

  if (items.length === 0) {
    items.push({
      description: "Photography Service",
      quantity: 1,
      unitPrice: 0,
      amount: 0,
    });
  }

  // Accepted JD quotes show the included retouching scope explicitly. It is a
  // HK$0 informational row, so this does not increase the quote total.
  if (INCLUDED_RETOUCH_SERVICES.has(serviceType) && !hasRetouchLine(items)) {
    items.push({
      description: INCLUDED_RETOUCH_DESCRIPTION,
      quantity: 1,
      unitPrice: 0,
      amount: 0,
      category: "included_meta",
    });
  }

  // Event quotes always show the fixed transportation line, even when the AI
  // omitted it. Keep this deterministic and price-neutral only when present.
  if (
    (serviceType === "corporate_event" || serviceType === "party_family_event") &&
    !hasTransportLine(items)
  ) {
    items.push({
      description: "Transportation Fee",
      quantity: 1,
      unitPrice: 320,
      amount: 320,
      category: "transport",
    });
  }

  return items.map((item, index) => ({
    ...item,
    amount: Math.max(0, item.quantity) * Math.max(0, item.unitPrice),
    sortOrder: index,
  }));
}

/** Build the final item list used by both auto-draft and manual approval. */
export function buildInquiryQuoteItems(
  parsed: Record<string, unknown> | null | undefined,
): InquiryQuoteDraftItem[] {
  const data = parsed ?? {};
  const serviceType = String(data.serviceType ?? "other");
  return normalizeInquiryQuoteItems(
    data.suggestedItems,
    serviceType,
    data.shootHours,
    typeof data.pricingRuleVersion === "string" && data.originalPricingMid != null,
  );
}

export type InquiryBaselinePreparation = {
  parsed: Record<string, any>;
  baseline: BaselinePrice | null;
  input: PricingInput;
  eligibleIndexes: number[];
  reused: boolean;
};

/** Normalize all rows BEFORE setting the immutable original and BEFORE calibration. */
export function prepareInquiryBaseline(data: Record<string, any>): InquiryBaselinePreparation {
  const parsed = { ...data };
  parsed.suggestedItems = buildInquiryQuoteItems(parsed);
  syncInquiryPricingFromItems(parsed);
  const input: PricingInput = {
    serviceType: String(parsed.serviceType ?? "other"),
    shotCount: ["product", "food_beverage", "jewelry"].includes(String(parsed.serviceType)) && Number(parsed.shotCount) > 0 ? Number(parsed.shotCount) : null,
    hours: ["corporate_event", "party_family_event", "interior", "portrait"].includes(String(parsed.serviceType)) && Number(parsed.shootHours) > 0 ? Number(parsed.shootHours) : null,
    crewSize: Number(parsed.crewPhotographers) > 0 ? Number(parsed.crewPhotographers) : null,
    items: parsed.suggestedItems,
  };
  const reused = typeof parsed.pricingRuleVersion === "string" && parsed.originalPricingMid != null;
  const hasExplicitQuantity = input.shotCount != null || input.hours != null;
  const baseline = hasExplicitQuantity && parsed.quantitySource !== "assumed" && parsed.pricingScopeConflict !== true ? getBaselinePrice(input) : null;
  const eligibleIndexes = parsed.suggestedItems.flatMap((item: InquiryQuoteDraftItem, index: number) =>
    item.quantity > 0 && item.unitPrice > 0 && isBaselinePhotographyItem(item) ? [index] : [],
  );
  const assumptions: string[] = Array.isArray(parsed.assumptions) ? [...parsed.assumptions] : [];
  const addNote = (note: string) => { if (!assumptions.includes(note)) assumptions.push(note); };
  if (!reused && baseline && eligibleIndexes.length) {
    // Scale every paid photography row to the one approved baseline, never extras/waivers.
    for (const index of eligibleIndexes) {
      const item = parsed.suggestedItems[index];
      item.unitPrice = baseline.unitPrice;
      item.amount = item.quantity * item.unitPrice;
    }
    addNote(`攝影基價規則 ${PRICING_RULE_VERSION}（${baseline.kind}）；數量級距交界採總額保底，單價為有效單價，需人手覆核。`);
    if (input.crewSize == null && input.hours != null) addNote("未確認攝影師人數；基價暫按 1 位攝影師，需人手確認。無成本資料，不能推算利潤。 ".trim());
    parsed.pricingSource = "baseline";
  } else if (!reused && (!baseline || !eligibleIndexes.length)) {
    if (parsed.semanticPricingPending === true) {
      parsed.suggestedItems = parsed.suggestedItems.map((item: InquiryQuoteDraftItem) => item.unitPrice === 1 ? { ...item, unitPrice: 0, amount: 0 } : item);
    }
    addNote("服務或數量／背景／多範圍未能符合固定基價；保留未確認項目估算，需人手覆核，不套用歷史修正。 ".trim());
    parsed.pricingSource = "manual_review";
  }
  syncInquiryPricingFromItems(parsed);
  if (!reused) {
    parsed.originalPricingMid = parsed.pricingMid;
    parsed.originalPhotographyMid = baseline && eligibleIndexes.length ? eligibleIndexes.reduce((sum: number, index: number) => sum + parsed.suggestedItems[index].amount, 0) : null;
    parsed.pricingRuleVersion = PRICING_RULE_VERSION;
    parsed.pricingCorrectionFactor = 1;
    parsed.pricingCalibrationSampleSize = 0;
    parsed.baselineEligible = !!baseline && eligibleIndexes.length > 0;
  }
  parsed.requiresPricingReview = true;
  parsed.costStatus = "unknown";
  parsed.marginStatus = "unknown";
  parsed.semanticPricingPending = false;
  parsed.assumptions = assumptions;
  if (!Array.isArray(parsed.missingFields)) parsed.missingFields = [];
  return { parsed, input, baseline, eligibleIndexes, reused };
}

/** Apply a factor from the same reliable comparable pipeline, never a legacy AI estimate ratio. */
export function applyInquiryBaselineCorrection(
  prepared: InquiryBaselinePreparation,
  correction?: { correctionFactor?: number | null; sampleSize?: number; reliable?: boolean; source?: string } | null,
): Record<string, any> {
  const { parsed, baseline, eligibleIndexes, reused } = prepared;
  const factor = Number(correction?.correctionFactor);
  if (!reused && baseline && eligibleIndexes.length && correction?.reliable === true && correction.source === "learning" && (correction.sampleSize ?? 0) >= 8 && Number.isFinite(factor) && factor >= 0.8 && factor <= 1.2) {
    for (const index of eligibleIndexes) {
      const item = parsed.suggestedItems[index];
      item.unitPrice *= factor;
      item.amount = item.quantity * item.unitPrice;
    }
    parsed.pricingCorrectionFactor = factor;
    parsed.pricingCalibrationSampleSize = correction.sampleSize;
    parsed.pricingSource = "learning";
    const note = `同範圍獨立成交 ${correction.sampleSize} 筆，攝影項目修正係數 ${factor.toFixed(6)}；交通、附加費及豁免不修正。`;
    if (!parsed.assumptions.includes(note)) parsed.assumptions.push(note);
  }
  // RAW/transport/included rows have already been normalized and are in this exact sum.
  syncInquiryPricingFromItems(parsed);
  return parsed;
}

export { INCLUDED_RETOUCH_DESCRIPTION };
