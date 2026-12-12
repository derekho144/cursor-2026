/**
 * Extract shoot fundamentals from structured fields + free-text quote fields.
 * Foundations for pricing learning: hours · shoot type · crew.
 */

import { extractHoursFromText } from "../shared/quoteHoursText";
import {
  shotCountBucket,
  SHOT_COUNT_SERVICE_TYPES,
  type ShotCountBucket,
} from "../shared/quotePricingMode";

export { extractHoursFromText };
import { lineAmount, resolveLearningTotal, resolveQuoteLineItemKind, type QuoteLineAmountInput } from "../shared/quoteLineItemKind";

export type HoursBucket = "unknown" | "lte_2" | "h2_4" | "h4_8" | "gt_8";
export type CrewBucket = "unknown" | "solo" | "pair" | "team";
export type { ShotCountBucket };

export interface CrewBreakdown {
  photographers: number;
  assistants: number;
  videographers: number;
  others: number;
  lightingTechnicians: number;
  lightingAssistants: number;
  soundRecordists: number;
  soundAssistants: number;
  cameraAssistants: number;
  directors: number;
  assistantDirectors: number;
  setAssistants: number;
  /** Estimated headcount (sum of roles, or 0 if unknown) */
  headcount: number;
}

export interface QuoteShootFeatures {
  hours: number | null;
  hoursBucket: HoursBucket;
  hoursSource: "structured" | "items" | "notes" | "team" | "inferred" | null;
  crew: CrewBreakdown;
  crewBucket: CrewBucket;
  crewLabel: string;
  crewSource: "structured" | "team" | "items" | "notes" | null;
  /** Delivered photo count (張數) for product-style quotes */
  shotCount: number | null;
  shotCountBucket: ShotCountBucket;
  shotCountSource: "structured" | "items" | "notes" | null;
  /** Price-per-hour when hours known; uses photographer-crew money when split available */
  pricePerHour: number | null;
  /** Price per delivered shot when shotCount known */
  pricePerShot: number | null;
  /** Photographer-only subtotal when line items classify cleanly */
  photographerCrewSubtotal: number | null;
  /** Full quote / items total passed in */
  quoteTotal: number | null;
  /** Money used for learning rates (crew photo ≠ photobooth mix) */
  learningTotal: number | null;
  learningTotalSource: "photographer_crew" | "quote_total" | null;
}

function hoursBucket(h: number | null): HoursBucket {
  if (h == null || !Number.isFinite(h) || h <= 0) return "unknown";
  if (h <= 2) return "lte_2";
  if (h <= 4) return "h2_4";
  if (h <= 8) return "h4_8";
  return "gt_8";
}

export function hoursBucketLabel(bucket: HoursBucket): string {
  switch (bucket) {
    case "lte_2":
      return "≤ 2 小時";
    case "h2_4":
      return "2–4 小時";
    case "h4_8":
      return "4–8 小時";
    case "gt_8":
      return "> 8 小時";
    default:
      return "時數未標明";
  }
}

export function crewBucketLabel(bucket: CrewBucket): string {
  switch (bucket) {
    case "solo":
      return "1 人";
    case "pair":
      return "2 人";
    case "team":
      return "3 人以上";
    default:
      return "人手未標明";
  }
}

function crewBucketFromHeadcount(n: number): CrewBucket {
  if (n <= 0) return "unknown";
  if (n === 1) return "solo";
  if (n === 2) return "pair";
  return "team";
}

function countRole(text: string, patterns: RegExp[]): number {
  let total = 0;
  const occupied: Array<[number, number]> = [];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const end = m.index + m[0].length;
      // Reverse role-number matches must not consume the following duration.
      if (/^\s*(?:小時|小时|hrs?\b|hours?\b)/i.test(text.slice(end))) continue;
      if (occupied.some(([a, b]) => m!.index < b && end > a)) continue;
      const n = m[1] != null ? Number(m[1]) : 1;
      if (Number.isFinite(n) && n > 0 && n <= 20) {
        total += n;
        occupied.push([m.index, end]);
      }
    }
  }
  return total;
}

/** English word quantities for crew, e.g. "ONE photographer", "two photographers". */
function countWordPhotographers(text: string): number {
  const wordToN: Record<string, number> = {
    one: 1,
    a: 1,
    an: 1,
    single: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  };
  let total = 0;
  const re =
    /\b(one|a|an|single|two|three|four|five|six|seven|eight|nine|ten)\s+photographers?\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = wordToN[m[1].toLowerCase()];
    if (n) total += n;
  }
  return total;
}

/** Parse crew roles from team / notes / item descriptions. */
export function extractCrewFromText(text: string): CrewBreakdown {
  const empty: CrewBreakdown = {
    photographers: 0,
    assistants: 0,
    videographers: 0,
    others: 0,
    lightingTechnicians: 0,
    lightingAssistants: 0,
    soundRecordists: 0,
    soundAssistants: 0,
    cameraAssistants: 0,
    directors: 0,
    assistantDirectors: 0,
    setAssistants: 0,
    headcount: 0,
  };
  if (!text?.trim()) return empty;
  // A single dual-role person is not two people. This remains text-only;
  // ambiguous dual roles are never promoted by the high-confidence parser.
  text = text.replace(/攝影師兼錄影|摄影师兼录影|photographer\s*(?:and|\/)\s*videographer/gi, "攝影師");

  const photographers = Math.max(
    countRole(text, [
      /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝影師|摄影师|photographers?|photogs?)/gi,
      /(?:攝影師|摄影师|photographers?|photogs?)\s*[x×*]?\s*(\d+)/gi,
    ]),
    countWordPhotographers(text)
  );
  let photogs = photographers;
  if (photogs === 0 && /攝影師|摄影师|\bphotographer\b|\bphotog\b/i.test(text)) {
    photogs = 1;
  }

  const assistants = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?<![一-龥])(?:助理|助手)/gi,
    /(\d+)\s*(?:位|名|x|×|\*)?\s*\b(assistants?)\b/gi,
    /(?:^|[+,\n])\s*(?:助理|助手|assistants?)\s*[x×*]?\s*(\d+)/gi,
  ]);
  let asst = assistants;
  if (asst === 0 && /助理|助手|\bassistant\b/i.test(text) && !/(?:燈光|灯光|收音|攝錄|摄录|場務|场务)助理|assistant\s*(?:director|lighting|sound|camera|set)/i.test(text)) {
    asst = 1;
  }

  const videographers = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝影師兼錄影|錄影師|摄像师|videographers?|cinematographers?|cameramen?)/gi,
    /(?:錄影師|摄像师|videographers?)\s*[x×*]?\s*(\d+)/gi,
  ]);
  let video = videographers;
  if (video === 0 && /錄影師|摄像师|\bvideographer\b|\bcinematographer\b/i.test(text)) {
    video = 1;
  }

  const others = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:化妝|妆|makeup|造型|stylist|製作|制作|producer)/gi,
  ]);

  const lightingTechnicians = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:燈光師|灯光师|lighting technicians?|gaffers?)/gi, /(?:燈光師|灯光师|lighting technicians?|gaffers?)\s*[x×*]?\s*(\d+)/gi]);
  const lightingAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:燈光助理|灯光助理|lighting assistants?)/gi, /(?:燈光助理|灯光助理|lighting assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const soundRecordists = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:收音師|收音师|sound recordists?|sound engineers?)/gi, /(?:收音師|收音师|sound recordists?|sound engineers?)\s*[x×*]?\s*(\d+)/gi]);
  const soundAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:收音助理|sound assistants?)/gi, /(?:收音助理|sound assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const cameraAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝錄助理|摄录助理|camera assistants?)/gi, /(?:攝錄助理|摄录助理|camera assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const directors = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:(?<!輔)(?<!副)導演|(?<!assistant )directors?)/gi, /(?:(?<!輔)(?<!副)導演|(?<!assistant )directors?)\s*[x×*]?\s*(\d+)/gi]);
  const assistantDirectors = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:輔導演|副導演|副导演|assistant directors?)/gi, /(?:輔導演|副導演|副导演|assistant directors?)\s*[x×*]?\s*(\d+)/gi]);
  const setAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:場務助理|场务助理|set assistants?|production assistants?)/gi, /(?:場務助理|场务助理|set assistants?|production assistants?)\s*[x×*]?\s*(\d+)/gi]);

  // Patterns like "1+1" or "2pax" / "2人"
  let pax = 0;
  const paxMatch = text.match(/(\d+)\s*(?:人|位|pax|persons?|people)(?![a-zA-Z])/i);
  if (paxMatch) pax = Number(paxMatch[1]) || 0;
  const plusMatch = text.match(/(\d+)\s*\+\s*(\d+)/);
  if (plusMatch) {
    const a = Number(plusMatch[1]);
    const b = Number(plusMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) pax = Math.max(pax, a + b);
  }

  // Shorthand "1P" / "2P" / "Team 1P" common in team field and line items
  const pShorthand = text.match(/(?:team\s*)?(\d+)\s*[Pp]\b/);
  if (pShorthand) {
    const n = Number(pShorthand[1]);
    if (Number.isFinite(n) && n > 0 && n <= 20) pax = Math.max(pax, n);
  }

  const roleSum = photogs + asst + video + others + lightingTechnicians + lightingAssistants + soundRecordists + soundAssistants + cameraAssistants + directors + assistantDirectors + setAssistants;
  const headcount = Math.max(roleSum, pax > 0 && pax <= 20 ? pax : 0);

  return {
    photographers: photogs,
    assistants: asst,
    videographers: video,
    others,
    lightingTechnicians,
    lightingAssistants,
    soundRecordists,
    soundAssistants,
    cameraAssistants,
    directors,
    assistantDirectors,
    setAssistants,
    headcount,
  };
}

/**
 * High-confidence crew parse for backfill — requires numeric / Team XP signals.
 * Skips bare role words (e.g. lone「攝影師」→1) that are too ambiguous to write.
 */
export function extractCrewHighConfidence(text: string): CrewBreakdown | null {
  if (!text?.trim() || /兼|dual[ -]?role|photographer\s*(?:and|\/)\s*videographer/i.test(text)) return null;

  const photographers = Math.max(
    countRole(text, [
      /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝影師|摄影师|photographers?|photogs?)/gi,
      /(?:攝影師|摄影师|photographers?|photogs?)\s*[x×*]?\s*(\d+)/gi,
    ]),
    countWordPhotographers(text)
  );
  const assistants = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?<![一-龥])(?:助理|助手)/gi,
    /(\d+)\s*(?:位|名|x|×|\*)?\s*\b(assistants?)\b/gi,
    /(?:^|[+,\n])\s*(?:助理|助手|assistants?)\s*[x×*]?\s*(\d+)/gi,
  ]);
  const videographers = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝影師兼錄影|錄影師|摄像师|videographers?|cinematographers?|cameramen?)/gi,
    /(?:錄影師|摄像师|videographers?)\s*[x×*]?\s*(\d+)/gi,
  ]);
  const others = countRole(text, [
    /(\d+)\s*(?:位|名|x|×|\*)?\s*(?:化妝|妆|makeup|造型|stylist|製作|制作|producer)/gi,
  ]);

  const lightingTechnicians = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:燈光師|灯光师|lighting technicians?|gaffers?)/gi, /(?:燈光師|灯光师|lighting technicians?|gaffers?)\s*[x×*]?\s*(\d+)/gi]);
  const lightingAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:燈光助理|灯光助理|lighting assistants?)/gi, /(?:燈光助理|灯光助理|lighting assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const soundRecordists = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:收音師|收音师|sound recordists?|sound engineers?)/gi, /(?:收音師|收音师|sound recordists?|sound engineers?)\s*[x×*]?\s*(\d+)/gi]);
  const soundAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:收音助理|sound assistants?)/gi, /(?:收音助理|sound assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const cameraAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:攝錄助理|摄录助理|camera assistants?)/gi, /(?:攝錄助理|摄录助理|camera assistants?)\s*[x×*]?\s*(\d+)/gi]);
  const directors = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:(?<!輔)(?<!副)導演|(?<!assistant )directors?)/gi, /(?:(?<!輔)(?<!副)導演|(?<!assistant )directors?)\s*[x×*]?\s*(\d+)/gi]);
  const assistantDirectors = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:輔導演|副導演|副导演|assistant directors?)/gi, /(?:輔導演|副導演|副导演|assistant directors?)\s*[x×*]?\s*(\d+)/gi]);
  const setAssistants = countRole(text, [/(\d+)\s*(?:位|名|x|×|\*)?\s*(?:場務助理|场务助理|set assistants?|production assistants?)/gi, /(?:場務助理|场务助理|set assistants?|production assistants?)\s*[x×*]?\s*(\d+)/gi]);

  let pax = 0;
  const paxMatch = text.match(/(\d+)\s*(?:人|位|pax|persons?|people)(?![a-zA-Z])/i);
  if (paxMatch) pax = Number(paxMatch[1]) || 0;
  const plusMatch = text.match(/(\d+)\s*\+\s*(\d+)/);
  if (plusMatch) {
    const a = Number(plusMatch[1]);
    const b = Number(plusMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) pax = Math.max(pax, a + b);
  }
  const pShorthand = text.match(/(?:team\s*)?(\d+)\s*[Pp]\b/);
  if (pShorthand) {
    const n = Number(pShorthand[1]);
    if (Number.isFinite(n) && n > 0 && n <= 20) pax = Math.max(pax, n);
  }

  const roleSum = photographers + assistants + videographers + others + lightingTechnicians + lightingAssistants + soundRecordists + soundAssistants + cameraAssistants + directors + assistantDirectors + setAssistants;
  const hasNumericSignal = roleSum > 0 || pax > 0;
  if (!hasNumericSignal) return null;

  const headcount = Math.max(roleSum, pax > 0 && pax <= 20 ? pax : 0);
  if (headcount <= 0) return null;

  // Team XP with no role breakdown → photographers = headcount (studio convention)
  const photogs = roleSum > 0 ? photographers : headcount;
  return {
    photographers: photogs,
    assistants,
    videographers,
    others,
    lightingTechnicians,
    lightingAssistants,
    soundRecordists,
    soundAssistants,
    cameraAssistants,
    directors,
    assistantDirectors,
    setAssistants,
    headcount,
  };
}

/** True when text has an explicit hours / half-day / full-day signal. */
export function hasHighConfidenceHoursSignal(text: string): boolean {
  return extractHoursFromText(text) != null;
}

/** True when text has an explicit shot-count signal (張 / photos / pcs). */
export function hasHighConfidenceShotCountSignal(text: string): boolean {
  return extractShotCountFromText(text) != null;
}

export function formatCrewLabel(crew: CrewBreakdown): string {
  if (crew.headcount <= 0) return "人手未標明";
  const parts: string[] = [];
  if (crew.photographers > 0) parts.push(`攝影師×${crew.photographers}`);
  if (crew.videographers > 0) parts.push(`錄影×${crew.videographers}`);
  if (crew.assistants > 0) parts.push(`助理×${crew.assistants}`);
  if (crew.others > 0) parts.push(`其他×${crew.others}`);
  if (crew.lightingTechnicians > 0) parts.push(`燈光師×${crew.lightingTechnicians}`);
  if (crew.lightingAssistants > 0) parts.push(`燈光助理×${crew.lightingAssistants}`);
  if (crew.soundRecordists > 0) parts.push(`收音師×${crew.soundRecordists}`);
  if (crew.soundAssistants > 0) parts.push(`收音助理×${crew.soundAssistants}`);
  if (crew.cameraAssistants > 0) parts.push(`攝錄助理×${crew.cameraAssistants}`);
  if (crew.directors > 0) parts.push(`導演×${crew.directors}`);
  if (crew.assistantDirectors > 0) parts.push(`輔導演×${crew.assistantDirectors}`);
  if (crew.setAssistants > 0) parts.push(`場務助理×${crew.setAssistants}`);
  if (parts.length === 0) return `${crew.headcount} 人`;
  return parts.join(" + ");
}

/** Build display team string from structured crew counts. */
export function formatTeamFromStructured(crew: {
  photographers?: number;
  assistants?: number;
  videographers?: number;
  others?: number;
  lightingTechnicians?: number;
  lightingAssistants?: number;
  soundRecordists?: number;
  soundAssistants?: number;
  cameraAssistants?: number;
  directors?: number;
  assistantDirectors?: number;
  setAssistants?: number;
}): string {
  const photographers = Math.max(0, Math.floor(Number(crew.photographers) || 0));
  const assistants = Math.max(0, Math.floor(Number(crew.assistants) || 0));
  const videographers = Math.max(0, Math.floor(Number(crew.videographers) || 0));
  const others = Math.max(0, Math.floor(Number(crew.others) || 0));
  const lightingTechnicians = Math.max(0, Math.floor(Number(crew.lightingTechnicians) || 0));
  const lightingAssistants = Math.max(0, Math.floor(Number(crew.lightingAssistants) || 0));
  const soundRecordists = Math.max(0, Math.floor(Number(crew.soundRecordists) || 0));
  const soundAssistants = Math.max(0, Math.floor(Number(crew.soundAssistants) || 0));
  const cameraAssistants = Math.max(0, Math.floor(Number(crew.cameraAssistants) || 0));
  const directors = Math.max(0, Math.floor(Number(crew.directors) || 0));
  const assistantDirectors = Math.max(0, Math.floor(Number(crew.assistantDirectors) || 0));
  const setAssistants = Math.max(0, Math.floor(Number(crew.setAssistants) || 0));
  return formatCrewLabel({
    photographers,
    assistants,
    videographers,
    others,
    lightingTechnicians,
    lightingAssistants,
    soundRecordists,
    soundAssistants,
    cameraAssistants,
    directors,
    assistantDirectors,
    setAssistants,
    headcount: photographers + assistants + videographers + others + lightingTechnicians + lightingAssistants + soundRecordists + soundAssistants + cameraAssistants + directors + assistantDirectors + setAssistants,
  }).replace("人手未標明", "");
}

function validCrewCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 20 ? Math.floor(n) : 0;
}

function crewFromStructured(input: {
  crewPhotographers?: number | null;
  crewAssistants?: number | null;
  crewVideographers?: number | null;
  crewOthers?: number | null;
  crewLightingTechnicians?: number | null;
  crewLightingAssistants?: number | null;
  crewSoundRecordists?: number | null;
  crewSoundAssistants?: number | null;
  crewCameraAssistants?: number | null;
  crewDirectors?: number | null;
  crewAssistantDirectors?: number | null;
  crewSetAssistants?: number | null;
}): CrewBreakdown | null {
  const photographers = validCrewCount(input.crewPhotographers);
  const assistants = validCrewCount(input.crewAssistants);
  const videographers = validCrewCount(input.crewVideographers);
  const others = validCrewCount(input.crewOthers);
  const lightingTechnicians = validCrewCount(input.crewLightingTechnicians);
  const lightingAssistants = validCrewCount(input.crewLightingAssistants);
  const soundRecordists = validCrewCount(input.crewSoundRecordists);
  const soundAssistants = validCrewCount(input.crewSoundAssistants);
  const cameraAssistants = validCrewCount(input.crewCameraAssistants);
  const directors = validCrewCount(input.crewDirectors);
  const assistantDirectors = validCrewCount(input.crewAssistantDirectors);
  const setAssistants = validCrewCount(input.crewSetAssistants);
  const headcount = photographers + assistants + videographers + others + lightingTechnicians + lightingAssistants + soundRecordists + soundAssistants + cameraAssistants + directors + assistantDirectors + setAssistants;
  if (headcount <= 0) return null;
  return { photographers, assistants, videographers, others, lightingTechnicians, lightingAssistants, soundRecordists, soundAssistants, cameraAssistants, directors, assistantDirectors, setAssistants, headcount };
}

function parseStructuredHours(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 72) return null;
  return Math.round(n * 10) / 10;
}

function parseStructuredShotCount(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 5000) return null;
  return Math.floor(n);
}

/** Explicit final-image counts only; never choose the largest unrelated qty. */
export function extractShotCountFromText(text: string): number | null {
  if (!text?.trim()) return null;
  const values: number[] = [];
  for (const clause of text.split(/\n|[;,；，]/)) {
    if (/retouch|修圖|修图|後期|后期|editing/i.test(clause) && !/final|deliver|交付|成品|精修/i.test(clause)) continue;
    if (/supplied|provided|source|raw\b|原圖|原图|products?|件產品|件产品|每件|angles?|角度/i.test(clause) &&
        !/final|deliver|交付|交相|成品/i.test(clause)) continue;
    const re = /(\d+)\s*(?:(?:final|edited)\s+)?(?:張|款圖|款图|photos?|images?|shots?|pictures?)(?![a-zA-Z])/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clause)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0 && n <= 5000) values.push(n);
    }
  }
  const unique = Array.from(new Set(values));
  return unique.length === 1 ? unique[0] : null;
}

/** Paid photo rows with per-image quantities, not retouch/transport quantities. */
export function paidPhotographyQuantity(items: QuoteLineAmountInput[] = []): {
  quantity: number | null; ambiguous: boolean;
} {
  let sum = 0;
  let found = false;
  let ambiguous = false;
  for (const item of items) {
    const d = String(item.description ?? "");
    const q = Number(item.quantity);
    if (!(q > 0) || !Number.isFinite(q) || !(lineAmount(item) > 0)) continue;
    if (/retouch|修圖|修图|後期|后期|workshop|工作坊|體驗班|体验班/i.test(d)) continue;
    const photographic = resolveQuoteLineItemKind(item) === "photographer_crew" ||
      /products?\s*(?:with|and).*angles?/i.test(d);
    if (!photographic || /extra\s*hour|photographer|攝影師|攝影師|小時|小时|hours?/i.test(d)) continue;
    // A lump-sum product/angle package is not verified as one delivered image.
    if (q === 1 && /\d+\s*products?|\d+\s*angles?|每件|角度/i.test(d)) {
      ambiguous = true;
      continue;
    }
    if (!Number.isInteger(q)) { ambiguous = true; continue; }
    found = true;
    sum += q;
  }
  return { quantity: found && !ambiguous ? sum : null, ambiguous };
}

/** Isolate unreliable history; never rewrite its stored service/count fields. */
export function pricingSampleContentReasons(input: {
  serviceType: string; shotCount?: number | string | null;
  items?: QuoteLineAmountInput[] | null;
}): string[] {
  if (!SHOT_COUNT_SERVICE_TYPES.has(input.serviceType)) return [];
  const items = input.items ?? [];
  const paid = items.filter((i) => Number(i.quantity) > 0 && lineAmount(i) > 0);
  const reasons: string[] = [];
  const photo = paid.filter((i) =>
    !/retouch|修圖|修图|workshop|工作坊|體驗班|体验班/i.test(String(i.description)) &&
    (resolveQuoteLineItemKind(i) === "photographer_crew" || /products?.*angles?/i.test(String(i.description))));
  if (!photo.length && paid.some((i) => resolveQuoteLineItemKind(i) === "video")) reasons.push("video_only_product_sample");
  if (!photo.length && paid.length) reasons.push("no_paid_photography_scope");
  if (!photo.length && paid.some((i) => /workshop|工作坊|體驗班|体验班/i.test(String(i.description)))) reasons.push("workshop_only_product_sample");
  const qty = paidPhotographyQuantity(items);
  const structured = parseStructuredShotCount(input.shotCount);
  if (qty.ambiguous) reasons.push("ambiguous_paid_photography_quantity");
  if (structured != null && qty.quantity != null && structured !== qty.quantity) reasons.push("structured_shot_count_conflicts_paid_photography_quantity");
  return reasons;
}

/**
 * Derive shoot fundamentals from structured columns first, then free-text fallback.
 */
export function extractQuoteShootFeatures(input: {
  shootHours?: number | string | null;
  shotCount?: number | string | null;
  crewPhotographers?: number | null;
  crewAssistants?: number | null;
  crewVideographers?: number | null;
  crewOthers?: number | null;
  crewLightingTechnicians?: number | null;
  crewLightingAssistants?: number | null;
  crewSoundRecordists?: number | null;
  crewSoundAssistants?: number | null;
  crewCameraAssistants?: number | null;
  crewDirectors?: number | null;
  crewAssistantDirectors?: number | null;
  crewSetAssistants?: number | null;
  team?: string | null;
  notes?: string | null;
  equipment?: string | null;
  items?: Array<{
    description?: string | null;
    quantity?: number | string | null;
    unitPrice?: number | string | null;
    amount?: number | string | null;
    category?: string | null;
  }>;
  total?: number | null;
}): QuoteShootFeatures {
  const selectedItems = (input.items ?? []).filter((i) => i.quantity == null || Number(i.quantity) > 0);
  const itemText = selectedItems
    .map((i) => i.description ?? "")
    .filter(Boolean)
    .join("\n");
  const team = input.team ?? "";
  const notes = input.notes ?? "";
  const equipment = input.equipment ?? "";

  // Hours: prefer structured column
  let hours = parseStructuredHours(input.shootHours);
  let hoursSource: QuoteShootFeatures["hoursSource"] = hours != null ? "structured" : null;
  if (hours == null) {
    hours = extractHoursFromText(itemText);
    if (hours != null) hoursSource = "items";
  }
  if (hours == null) {
    hours = extractHoursFromText(notes);
    if (hours != null) hoursSource = "notes";
  }
  if (hours == null) {
    hours = extractHoursFromText(team);
    if (hours != null) hoursSource = "team";
  }

  // Shot count (張數)
  let shotCount = parseStructuredShotCount(input.shotCount);
  let shotCountSource: QuoteShootFeatures["shotCountSource"] =
    shotCount != null ? "structured" : null;
  if (shotCount == null) {
    const paidQty = paidPhotographyQuantity(selectedItems);
    shotCount = paidQty.ambiguous ? null : paidQty.quantity ?? extractShotCountFromText(itemText);
    if (shotCount != null) shotCountSource = "items";
  }
  if (shotCount == null) {
    shotCount = extractShotCountFromText(notes);
    if (shotCount != null) shotCountSource = "notes";
  }

  // Crew: prefer structured counts
  let crew = crewFromStructured(input);
  let crewSource: QuoteShootFeatures["crewSource"] = crew ? "structured" : null;
  if (!crew) {
    crew = extractCrewFromText(team);
    if (crew.headcount > 0) crewSource = "team";
  }
  if (!crew || crew.headcount <= 0) {
    crew = extractCrewFromText(itemText);
    if (crew.headcount > 0) crewSource = "items";
  }
  if (!crew || crew.headcount <= 0) {
    crew = extractCrewFromText(`${notes}\n${equipment}`);
    if (crew.headcount > 0) crewSource = "notes";
  }
  if (!crew) {
    crew = {
      photographers: 0,
      assistants: 0,
      videographers: 0,
      others: 0,
      lightingTechnicians: 0,
      lightingAssistants: 0,
      soundRecordists: 0,
      soundAssistants: 0,
      cameraAssistants: 0,
      directors: 0,
      assistantDirectors: 0,
      setAssistants: 0,
      headcount: 0,
    };
  }

  const money = resolveLearningTotal({
    items: input.items,
    quoteTotal: input.total,
  });
  const learningTotal =
    Number.isFinite(money.learningTotal) && money.learningTotal >= 0 ? money.learningTotal : null;
  const quoteTotal = money.quoteTotal > 0 ? money.quoteTotal : null;
  const photographerCrewSubtotal = money.split.hasPhotographerCrewLines
    ? money.split.photographerCrewSubtotal
    : null;
  const rateBase = learningTotal;
  const pricePerHour =
    hours != null && hours > 0 && rateBase != null && rateBase > 0
      ? Math.round(rateBase / hours)
      : null;
  const pricePerShot =
    shotCount != null && shotCount > 0 && rateBase != null && rateBase > 0
      ? Math.round(rateBase / shotCount)
      : null;

  return {
    hours,
    hoursBucket: hoursBucket(hours),
    hoursSource,
    crew,
    crewBucket: crewBucketFromHeadcount(crew.headcount),
    crewLabel: formatCrewLabel(crew),
    crewSource,
    shotCount,
    shotCountBucket: shotCountBucket(shotCount),
    shotCountSource,
    pricePerHour,
    pricePerShot,
    photographerCrewSubtotal,
    quoteTotal,
    learningTotal,
    learningTotalSource: learningTotal != null
      ? money.split.hasPhotographerCrewLines ? "photographer_crew" : "quote_total"
      : null,
  };
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

/** Drop extreme outliers via IQR fence when sample is large enough. */
export function trimOutliers(values: number[], minForTrim = 5): number[] {
  const sorted = [...values].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (sorted.length < minForTrim) return sorted;
  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const iqr = q3 - q1;
  if (iqr <= 0) return sorted;
  const lo = q1 - 1.5 * iqr;
  const hi = q3 + 1.5 * iqr;
  const trimmed = sorted.filter((n) => n >= lo && n <= hi);
  return trimmed.length >= 3 ? trimmed : sorted;
}

export function summarizeTotals(totals: number[], opts?: { trim?: boolean }) {
  const raw = [...totals].filter((n) => Number.isFinite(n) && n > 0);
  const sorted = opts?.trim === false ? raw.sort((a, b) => a - b) : trimOutliers(raw);
  if (sorted.length === 0) {
    return {
      count: 0,
      rawCount: raw.length,
      avg: 0,
      min: 0,
      max: 0,
      p25: 0,
      p50: 0,
      p75: 0,
      trimmed: 0,
    };
  }
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    rawCount: raw.length,
    avg: Math.round(sum / sorted.length),
    min: Math.round(sorted[0]),
    max: Math.round(sorted[sorted.length - 1]),
    p25: Math.round(percentile(sorted, 0.25)),
    p50: Math.round(percentile(sorted, 0.5)),
    p75: Math.round(percentile(sorted, 0.75)),
    trimmed: Math.max(0, raw.length - sorted.length),
  };
}

/** Retain row identity through IQR: counts, timestamps and features stay aligned. */
export function retainPricingRows<T>(rows: T[], value: (row: T) => number): T[] {
  const valid = rows.filter((r) => Number.isFinite(value(r)) && value(r) > 0);
  const kept = new Set(trimOutliers(valid.map(value)));
  return valid.filter((r) => kept.has(value(r)));
}

/** Time-weighted median uses the same IQR-retained rows as the quartiles. */
export function timeWeightedMedian(
  points: Array<{ value: number; at: Date | string | null | undefined }>,
  asOf: Date = new Date(),
  opts?: { trim?: boolean }
): number | null {
  const now = asOf.getTime();
  const timestamp = (at: Date | string | null | undefined) => typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)
    ? new Date(`${at}T00:00:00+08:00`).getTime() : at ? new Date(at).getTime() : NaN;
  const halfLifeMs = 180 * 24 * 60 * 60 * 1000;
  const eligible = points.filter((p) => {
    const t = timestamp(p.at);
    return Number.isFinite(t) && t <= now && Number.isFinite(p.value) && p.value > 0;
  });
  const retained = opts?.trim === false ? eligible : retainPricingRows(eligible, (p) => p.value);
  const rows = retained.map((p) => ({
    value: p.value,
    weight: Math.pow(0.5, (now - timestamp(p.at)) / halfLifeMs),
  })).sort((a, b) => a.value - b.value);
  if (!rows.length) return null;
  const totalW = rows.reduce((sum, r) => sum + r.weight, 0);
  if (!(totalW > 0)) return Math.round(percentile(rows.map((r) => r.value), 0.5));
  let acc = 0;
  for (const row of rows) {
    acc += row.weight;
    if (acc >= totalW / 2) return Math.round(row.value);
  }
  return Math.round(rows[rows.length - 1].value);
}

/** Legacy quotes have no prediction; prospective quotes require frozen matching outcome. */
export function prospectivePricingEvidenceReasons(input: {
  prediction?: { id: number; capturedAt: Date | string } | null;
  outcome?: { predictionId: number; status: string; scopeMatches: boolean; observedAt: Date | string } | null;
  status: string; asOf?: Date;
}): string[] {
  if (!input.prediction || input.status !== "accepted") return [];
  const now = (input.asOf ?? new Date()).getTime();
  if (new Date(input.prediction.capturedAt).getTime() > now) return ["prediction_after_as_of"];
  if (!input.outcome || input.outcome.predictionId !== input.prediction.id) return ["missing_prospective_accepted_outcome"];
  const reasons: string[] = [];
  if (input.outcome.status !== "accepted") reasons.push("prospective_outcome_not_accepted");
  if (!input.outcome.scopeMatches) reasons.push("prospective_scope_changed");
  if (new Date(input.outcome.observedAt).getTime() > now) reasons.push("outcome_after_as_of");
  return reasons;
}
