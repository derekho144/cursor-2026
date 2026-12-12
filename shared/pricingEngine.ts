/** Approved photography selling-price rules. No cost or margin is inferred. */
export const PRICING_RULE_VERSION = "jd-photography-baseline-v1";

export type PricingInput = {
  serviceType: string;
  shotCount?: number | null;
  hours?: number | null;
  crewSize?: number | null;
  items?: Array<{ description: string; quantity: number; category?: string | null }> | null;
};

export type BaselinePrice = {
  mid: number;
  /** Effective rate, including a tier-boundary total floor where needed. */
  unitPrice: number;
  kind: string;
  ruleVersion: string;
  requiresReview: true;
};

type Tier = readonly [max: number, rate: number];
const RULES: Record<string, readonly Tier[]> = {
  product_white: [[9, 130], [19, 120], [49, 110], [99, 100], [Infinity, 90]],
  product_styled: [[9, 200], [19, 185], [49, 170], [Infinity, 155]],
  food_beverage_white: [[9, 130], [19, 120], [49, 110], [Infinity, 100]],
  food_beverage_styled: [[9, 200], [19, 185], [49, 170], [Infinity, 155]],
  jewelry: [[9, 300], [19, 270], [29, 250], [49, 230], [Infinity, 210]],
  corporate_event: [[2, 1000], [5, 950], [8, 900], [Infinity, 850]],
  party_family_event: [[2, 700], [4, 650], [Infinity, 600]],
  interior: [[2, 1000], [4, 950], [7, 900], [Infinity, 850]],
  portrait: [[2, 1000], [4, 950], [Infinity, 900]],
};

const SHOT_SERVICES = new Set(["product", "food_beverage", "jewelry"]);
const HOUR_SERVICES = new Set(["corporate_event", "party_family_event", "interior", "portrait"]);
const WHITE = /\bwhite\b|白底/i;
const STYLED = /\bstyled\b|造景|\bmoody\b/i;
const CONFLICT = /video|videograph|filming|film\b|reels?\b|錄影|錄像|影片|短片|攝錄|workshop|training|course\b|工作坊|課程|教學|lump|package|flat[ -]?(?:fee|rate)|all[ -]?inclusive|一口價|全包|套餐|multi[ -]?day|多日/i;
const EXTRA = /transport|交通|運輸|車費|retouch|修圖|photo\s*editing|image\s*editing|post\s*image\s*editing|raw|arw|原檔|原始檔|equipment|器材|lighting|燈光|studio\s*setup|background\s*design|designer\s*background|佈景|included|免費|SECTION\s+B|^(?:B1(?:\.1)?|B2)\b/i;
const PHOTO = /photo|photographer|攝影|拍照|拍攝|白底|造景|\bwhite\b|\bstyled\b|\bmoody\b/i;

/** Only primary photography rows; add-ons cannot determine the baseline scope. */
export function isBaselinePhotographyItem(item: { description: string; category?: string | null }): boolean {
  const d = String(item.description ?? "").trim();
  const scope = d.replace(/retouch(?:ing)?\s*(?:is\s*)?included|included\s*retouch(?:ing)?/gi, "");
  if (!d || CONFLICT.test(d) || EXTRA.test(scope)) return false;
  if (item.category && !["photographer_crew", "other"].includes(item.category)) return false;
  return PHOTO.test(d);
}

function positive(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

/** Returns photography subtotal only. Unsupported or ambiguous scopes have no fixed price. */
export function getBaselinePrice(input: PricingInput): BaselinePrice | null {
  const service = String(input.serviceType ?? "").trim().toLowerCase();
  if (!SHOT_SERVICES.has(service) && !HOUR_SERVICES.has(service)) return null;
  const items = input.items ?? [];
  if (!Array.isArray(items)) return null;
  // A mixed photo/video, workshop, or lump scope is not a comparable fixed-rate job.
  if (items.some((it) => CONFLICT.test(String(it.description ?? "")) || it.category === "video" || it.category === "photobooth")) return null;
  const primary = items.filter(isBaselinePhotographyItem);
  if (items.some((it) => !isBaselinePhotographyItem(it) && !EXTRA.test(String(it.description ?? "")))) return null;
  // Do not price two different requested photographic services as one baseline.
  const serviceSignals: Array<[string, RegExp]> = [
    ["product", /product|產品/i], ["food_beverage", /food|beverage|餐飲|食物/i],
    ["jewelry", /jewel(?:ry|lery)|珠寶|首飾/i], ["interior", /interior|室內|建築/i],
    ["portrait", /portrait|headshot|人像|形象照/i],
    ["event", /event|活動|party|birthday|派對/i],
  ];
  const expectedScope = ["corporate_event", "party_family_event"].includes(service) ? "event" : service;
  if (primary.some((it) => serviceSignals.some(([key, pattern]) => key !== expectedScope && pattern.test(it.description)))) return null;

  let kind = service;
  let quantity: number;
  if (SHOT_SERVICES.has(service)) {
    if (positive(input.hours)) return null;
    if (service !== "jewelry") {
      if (!primary.length) return null;
      const kinds = primary.map((it) => {
        const white = WHITE.test(it.description);
        const styled = STYLED.test(it.description);
        return white === styled ? null : white ? "white" : "styled";
      });
      if (kinds.some((k) => k == null) || new Set(kinds).size !== 1) return null;
      kind = `${service}_${kinds[0]}`;
    }
    const itemQuantity = primary.reduce((sum, it) => sum + it.quantity, 0);
    quantity = positive(input.shotCount) ? input.shotCount : itemQuantity;
    if (!positive(quantity) || !Number.isInteger(quantity)) return null;
    if (primary.length && (!primary.every((it) => positive(it.quantity) && Number.isInteger(it.quantity)) || itemQuantity !== quantity)) return null;
    // Jewelry without rows is allowed only with an explicit delivered-shot count.
    if (service === "jewelry" && !primary.length && !positive(input.shotCount)) return null;
    if (input.crewSize != null && input.crewSize !== 1) return null;
  } else {
    if (!positive(input.hours) || positive(input.shotCount)) return null;
    quantity = input.hours;
    if (primary.length > 1 || (items.length > 0 && primary.length === 0)) return null;
    if (primary.length && (!positive(primary[0]!.quantity) || primary[0]!.quantity !== quantity)) return null;
  }
  const crew = HOUR_SERVICES.has(service) ? input.crewSize ?? 1 : 1;
  if (!positive(crew) || !Number.isInteger(crew)) return null;
  const tiers = RULES[kind];
  if (!tiers) return null;
  let floor = 0;
  let rate = tiers[tiers.length - 1]![1];
  for (const [max, tierRate] of tiers) {
    if (quantity <= max) {
      rate = tierRate;
      break;
    }
    floor = Math.max(floor, max * tierRate);
  }
  const mid = Math.max(quantity * rate, floor) * crew;
  return { mid, unitPrice: mid / quantity, kind, ruleVersion: PRICING_RULE_VERSION, requiresReview: true };
}

/** Generated description is the sole prompt reference for approved photography tiers. */
export function pricingRulesDescription(): string {
  const lines = Object.entries(RULES).map(([kind, tiers]) => {
    let start = 1;
    const ranges = tiers.map(([max, rate]) => {
      const label = Number.isFinite(max) ? `${start}–${max}` : `${start}+`;
      start = max + 1;
      return `${label}: HKD ${rate}`;
    });
    return `${kind} (${kind.includes("product") || kind.includes("food_beverage") || kind === "jewelry" ? "per delivered image" : "per hour per photographer"}): ${ranges.join("; ")}`;
  });
  return [
    `Approved photography baseline ${PRICING_RULE_VERSION}:`,
    ...lines,
    "The server, NOT the LLM, calculates eligible photography prices. Total = max(quantity × tier rate, every previous tier endpoint total) × photographer count. The tier-boundary floor can produce an effective unit price above the nominal discounted tier rate; describe it honestly as a tier-boundary floor, not an exact old discount rate.",
    "Only explicit white/白底 or styled/造景/moody descriptions select product/food tiers. Unknown background, mixed scopes, video/workshop/lump packages require manual review. Jewelry requires a delivered-shot count. Hourly photography needs explicit hours; missing crew assumes one photographer subject to manual confirmation. All baselines require review; costs and margin are unknown.",
    "Included/waived rows stay zero. Transportation is fixed HKD 320. RAW/ARW is a separate add-on. Extras are not part of the photography baseline or its correction. Do not invent extra services or costs.",
  ].join("\n");
}

/** Caller supplies one ratio per independent, eligible comparable quote. */
export function calibrateBaseline(baselineMid: number, ratios: number[]): { mid: number; correctionFactor: number; sampleSize: number } {
  const values = ratios.filter((r) => Number.isFinite(r) && r > 0).sort((a, b) => a - b);
  const median = (a: number[]) => a.length % 2 ? a[Math.floor(a.length / 2)]! : (a[a.length / 2 - 1]! + a[a.length / 2]!) / 2;
  let clean = values;
  if (values.length >= 8) {
    const center = median(values);
    const mad = median(values.map((r) => Math.abs(r - center)).sort((a, b) => a - b));
    // A zero MAD is common in fixed-rate history; still discard extreme deviations.
    const tolerance = Math.max(3 * 1.4826 * mad, center * 0.1);
    clean = values.filter((r) => Math.abs(r - center) <= tolerance);
  }
  const sampleSize = clean.length;
  let correctionFactor = 1;
  if (Number.isFinite(baselineMid) && baselineMid > 0 && sampleSize >= 8) {
    const trim = Math.floor(sampleSize * 0.1);
    const trimmed = trim ? clean.slice(trim, -trim) : clean;
    const weight = sampleSize / (sampleSize + 20);
    correctionFactor = Math.max(0.8, Math.min(1.2, 1 + (median(trimmed) - 1) * weight));
  }
  const safeMid = Number.isFinite(baselineMid) && baselineMid > 0 ? baselineMid : 0;
  return { mid: safeMid * correctionFactor, correctionFactor, sampleSize };
}
