/**
 * Pricing learning analytics over accepted (+ rejected for coverage/backfill).
 * Price mids / suggestions use accepted only; rejected are backfilled for learning features.
 * Accuracy focus: prefer structured fields, trim outliers, time-weight, coverage quality.
 */
import { and, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "./db";
import { emailInquiries, quoteItems, quotes, pricingPredictions, pricingPredictionOutcomes } from "../drizzle/schema";
import {
  crewBucketLabel,
  extractCrewHighConfidence,
  extractHoursFromText,
  extractQuoteShootFeatures,
  extractShotCountFromText,
  formatTeamFromStructured,
  hoursBucketLabel,
  summarizeTotals,
  timeWeightedMedian,
  retainPricingRows,
  pricingSampleContentReasons,
  paidPhotographyQuantity,
  prospectivePricingEvidenceReasons,
  type CrewBucket,
  type HoursBucket,
  type QuoteShootFeatures,
  type ShotCountBucket,
} from "./pricingLearningExtract";
import {
  isPricingLearningServiceType,
  quotePricingMode,
  shotCountBucketLabel,
  SHOT_COUNT_SERVICE_TYPES,
} from "../shared/quotePricingMode";
import {
  durationPackageLabel,
  inferDurationPackageFromHours,
  resolveDurationPackage,
  type DurationPackage,
} from "../shared/quoteDurationPackage";
import {
  rejectReasonByLabel,
  rejectReasonCategoryLabel,
} from "../shared/quoteRejectReasons";
import {
  evaluateSuggestConfidence,
  formatPricingLearningStartAtLabel,
  getPricingLearningStartAt,
  getPricingLearningStartDateYmd,
  isLearningReadyForAutoDraft,
  isPricingLearningQuoteNumber,
  pricingLearningStartAtIso,
  PRICING_LEARNING_EXCLUDED_QUOTE_NUMBERS,
  SUGGEST_TRUST,
  pricingLearningTemporalReasons,
  PRICING_LEARNING_RULE_VERSION,
  fixedBaselineConfidence,
} from "../shared/pricingLearningConfig";
import { resolvePlatformSuggestRows } from "../shared/pricingLeadSourcePolicy";
import {
  buildItemPriceSuggestions,
  type ItemSuggestInput,
} from "../shared/itemPriceSuggestions";

import { getBaselinePrice, calibrateBaseline } from "../shared/pricingEngine";
import { lineAmount } from "../shared/quoteLineItemKind";
import { pricingPredictionScopeFingerprint } from "../shared/pricingPredictionScope";

const MIN_BUCKET_SAMPLES = 2;

/** createdAt ≥ start OR shootingDate (YYYY-MM-DD) ≥ start day (HKT). */
function pricingLearningStartCondition() {
  const startAt = getPricingLearningStartAt();
  const startYmd = getPricingLearningStartDateYmd();
  return or(
    gte(quotes.createdAt, startAt),
    and(
      ne(quotes.shootingDate, ""),
      sql`LEFT(${quotes.shootingDate}, 10) >= ${startYmd}`
    )
  )!;
}

export interface PricingLearningQuoteRow {
  id: number;
  quoteNumber: string;
  clientName: string;
  clientCompany: string | null;
  serviceType: string;
  status: "accepted" | "rejected";
  /** Learning money (photographer crew when split available) */
  total: number;
  /** Full quote total including photobooth / other add-ons */
  quoteTotal: number;
  photographerCrewSubtotal: number | null;
  learningTotalSource: "photographer_crew" | "quote_total" | null;
  shootingDate: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  exclusionReasons: string[];
  reliableFundamentals: boolean;
  team: string | null;
  features: QuoteShootFeatures;
  itemSummaries: string[];
  /** Full line items for per-item unit-price suggestions */
  items: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    amount: number | null;
    category: string | null;
  }>;
  estimatedTotal: number | null;
  accuracyPct: number | null;
  hasStructuredHours: boolean;
  hasStructuredShotCount: boolean;
  hasStructuredCrew: boolean;
  durationPackage: DurationPackage;
  rejectedReason: string | null;
  rejectedReasonCategory: string;
  rejectedBudgetMax: number | null;
  rejectedCompetitorPrice: number | null;
  priceRelatedReject: boolean;
  /** Quote form 詢價來源（HelloToby / PRO360 / Google / …） */
  leadSource: string | null;
}

function bucketStats<T extends string>(
  rows: Array<{ total: number; key: T }>,
  order: T[],
  labelFn: (k: T) => string
) {
  return order.map((key) => {
    const totals = rows.filter((r) => r.key === key).map((r) => r.total);
    const s = summarizeTotals(totals);
    return {
      key,
      label: labelFn(key),
      ...s,
      reliable: s.count >= MIN_BUCKET_SAMPLES,
    };
  });
}

async function loadLearningQuotesWithItems(opts?: {
  serviceType?: string;
  limit?: number;
  /** Default: accepted + rejected (both useful for price learning). */
  statuses?: Array<"accepted" | "rejected">;
  excludeQuoteId?: number | null;
  asOf?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  // Excluded types (其他、平面設計、KOL/MI、廣告影片, …) — never learn from them.
  if (opts?.serviceType && !isPricingLearningServiceType(opts.serviceType)) {
    return [];
  }

  const statuses = opts?.statuses ?? (["accepted", "rejected"] as const);
  // Keep excluded rows available for the overview's explainable exclusion list.
  const conditions = [
    inArray(quotes.status, statuses as any),
    sql`CAST(${quotes.total} AS DECIMAL(12,2)) > 0`,
  ];
  if (opts?.serviceType) {
    conditions.push(eq(quotes.serviceType, opts.serviceType as any));
  }

  const qRows = await db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      clientName: quotes.clientName,
      clientCompany: quotes.clientCompany,
      serviceType: quotes.serviceType,
      status: quotes.status,
      total: quotes.total,
      shootingDate: quotes.shootingDate,
      createdAt: quotes.createdAt,
      updatedAt: quotes.updatedAt,
      team: quotes.team,
      notes: quotes.notes,
      equipment: quotes.equipment,
      emailInquiryId: quotes.emailInquiryId,
      shootHours: quotes.shootHours,
      shotCount: quotes.shotCount,
      durationPackage: quotes.durationPackage,
      crewPhotographers: quotes.crewPhotographers,
      crewAssistants: quotes.crewAssistants,
      crewVideographers: quotes.crewVideographers,
      crewOthers: quotes.crewOthers,
      crewLightingTechnicians: quotes.crewLightingTechnicians,
      crewLightingAssistants: quotes.crewLightingAssistants,
      crewSoundRecordists: quotes.crewSoundRecordists,
      crewSoundAssistants: quotes.crewSoundAssistants,
      crewCameraAssistants: quotes.crewCameraAssistants,
      crewDirectors: quotes.crewDirectors,
      crewAssistantDirectors: quotes.crewAssistantDirectors,
      crewSetAssistants: quotes.crewSetAssistants,
      rejectedReason: quotes.rejectedReason,
      rejectedBudgetMax: quotes.rejectedBudgetMax,
      rejectedCompetitorPrice: quotes.rejectedCompetitorPrice,
      leadSource: quotes.leadSource,
      currency: quotes.currency,
    })
    .from(quotes)
    .where(and(...conditions))
    .orderBy(desc(quotes.createdAt))
    .limit(opts?.limit ?? 3000);

  if (qRows.length === 0) return [];

  const ids = qRows.map((q) => q.id);
  const items = await db
    .select({
      quoteId: quoteItems.quoteId,
      description: quoteItems.description,
      quantity: quoteItems.quantity,
      unitPrice: quoteItems.unitPrice,
      amount: quoteItems.amount,
      category: quoteItems.category,
    })
    .from(quoteItems)
    .where(inArray(quoteItems.quoteId, ids));

  // Read-only immutable evidence. No snapshot means a legacy pre-cutover quote.
  const predictions = await db.select({ id: pricingPredictions.id, quoteId: pricingPredictions.quoteId,
    capturedAt: pricingPredictions.capturedAt, scopeFingerprint: pricingPredictions.scopeFingerprint }).from(pricingPredictions).where(inArray(pricingPredictions.quoteId, ids));
  const outcomes = predictions.length ? await db.select({ predictionId: pricingPredictionOutcomes.predictionId,
    status: pricingPredictionOutcomes.status, scopeMatches: pricingPredictionOutcomes.scopeMatches,
    observedAt: pricingPredictionOutcomes.observedAt, actualNet: pricingPredictionOutcomes.actualNet,
    actualTotal: pricingPredictionOutcomes.actualTotal }).from(pricingPredictionOutcomes)
    .where(inArray(pricingPredictionOutcomes.predictionId, predictions.map((p) => p.id))) : [];
  const predictionByQuote = new Map(predictions.map((p) => [p.quoteId, p]));
  const outcomeByPrediction = new Map(outcomes.map((o) => [o.predictionId, o]));

  const itemsByQuote = new Map<number, typeof items>();
  for (const it of items) {
    const list = itemsByQuote.get(it.quoteId) ?? [];
    list.push(it);
    itemsByQuote.set(it.quoteId, list);
  }

  const inquiryIds = qRows
    .map((q) => q.emailInquiryId)
    .filter((id): id is number => id != null);
  const estimateByInquiry = new Map<number, number>();
  if (inquiryIds.length > 0) {
    const inqRows = await db
      .select({
        id: emailInquiries.id,
        estimatedTotal: emailInquiries.estimatedTotal,
      })
      .from(emailInquiries)
      .where(inArray(emailInquiries.id, inquiryIds));
    for (const row of inqRows) {
      const n = Number(row.estimatedTotal);
      if (Number.isFinite(n) && n > 0) estimateByInquiry.set(row.id, n);
    }
  }

  return qRows.map((q) => {
    const qItems = itemsByQuote.get(q.id) ?? [];
    const quoteTotal = Number(q.total);
    const features = extractQuoteShootFeatures({
      shootHours: q.shootHours,
      shotCount: q.shotCount,
      crewPhotographers: q.crewPhotographers,
      crewAssistants: q.crewAssistants,
      crewVideographers: q.crewVideographers,
      crewOthers: q.crewOthers,
      crewLightingTechnicians: q.crewLightingTechnicians,
      crewLightingAssistants: q.crewLightingAssistants,
      crewSoundRecordists: q.crewSoundRecordists,
      crewSoundAssistants: q.crewSoundAssistants,
      crewCameraAssistants: q.crewCameraAssistants,
      crewDirectors: q.crewDirectors,
      crewAssistantDirectors: q.crewAssistantDirectors,
      crewSetAssistants: q.crewSetAssistants,
      team: q.team,
      notes: q.notes,
      equipment: q.equipment,
      items: qItems,
      total: quoteTotal,
    });
    // Crew/time learning uses photographer-only money when photobooth/etc. are mixed in.
    let total = features.learningTotal ?? quoteTotal;
    const estimatedTotal =
      q.emailInquiryId != null
        ? estimateByInquiry.get(q.emailInquiryId) ?? null
        : null;
    const accuracyPct =
      estimatedTotal != null && estimatedTotal > 0 && quoteTotal > 0
        ? Math.round(((quoteTotal - estimatedTotal) / estimatedTotal) * 1000) / 10
        : null;

    // Flags follow the actual validated extraction (all 12 crew roles).
    const hasStructuredHours = features.hoursSource === "structured";
    const hasStructuredShotCount = features.shotCountSource === "structured";
    const hasStructuredCrew = features.crewSource === "structured";
    const prediction = predictionByQuote.get(q.id);
    const outcome = prediction ? outcomeByPrediction.get(prediction.id) : null;
    const exclusionReasons = [
      ...prospectivePricingEvidenceReasons({ prediction, outcome: prediction ? outcomeByPrediction.get(prediction.id) : null,
        status: q.status, asOf: opts?.asOf }),
      ...pricingLearningTemporalReasons({ id: q.id, createdAt: q.createdAt, shootingDate: q.shootingDate,
        updatedAt: q.updatedAt, asOf: opts?.asOf, excludeQuoteId: opts?.excludeQuoteId }),
      ...pricingSampleContentReasons({ serviceType: q.serviceType, shotCount: q.shotCount, items: qItems }),
    ];
    if (prediction && prediction.scopeFingerprint !== pricingPredictionScopeFingerprint({ ...q, items: qItems })) {
      exclusionReasons.push("prospective_current_scope_changed");
    }
    // Post-acceptance price edits cannot become new training evidence. Freeze the
    // first accepted net; if current lines changed, do not suggest their prices.
    if (outcome?.status === "accepted" && outcome.scopeMatches) {
      const frozenNet = Number(outcome.actualNet);
      if (Number.isFinite(frozenNet) && frozenNet >= 0) {
        if (Math.abs(total - frozenNet) > 0.01 || Math.abs(quoteTotal - Number(outcome.actualTotal)) > 0.01) {
          exclusionReasons.push("prospective_price_changed_after_outcome");
        }
        total = frozenNet;
        features.learningTotal = frozenNet;
        features.pricePerHour = features.hours ? Math.round(frozenNet / features.hours) : null;
        features.pricePerShot = features.shotCount ? Math.round(frozenNet / features.shotCount) : null;
      }
    }
    if (!isPricingLearningServiceType(q.serviceType)) exclusionReasons.push("excluded_service_type");
    if (!isPricingLearningQuoteNumber(q.quoteNumber)) exclusionReasons.push("manually_excluded_quote_number");
    if (!(total > 0)) exclusionReasons.push("no_paid_learning_scope");
    const selectedText = qItems.filter((i) => Number(i.quantity) > 0).map((i) => i.description).join("\n");
    const explicitCrew = [q.team, selectedText, q.notes].some((text) => extractCrewHighConfidence(text ?? "") != null);
    const sampleMode = quotePricingMode(q.serviceType);
    const reliableFundamentals = sampleMode === "shot_count"
      ? features.shotCount != null
      : sampleMode === "time_crew"
        ? features.hours != null && (hasStructuredCrew || explicitCrew)
        : true;

    const status =
      q.status === "rejected" ? ("rejected" as const) : ("accepted" as const);
    const reasonDef = rejectReasonByLabel(q.rejectedReason);
    const durationPackage = resolveDurationPackage({
      durationPackage: q.durationPackage,
      shootHours: features.hours,
    });

    return {
      id: q.id,
      quoteNumber: q.quoteNumber,
      clientName: q.clientName,
      clientCompany: q.clientCompany,
      serviceType: q.serviceType,
      status,
      /** Learning money: photographer crew only when split is available */
      total,
      /** Full quote total (may include photobooth / other add-ons) */
      quoteTotal,
      photographerCrewSubtotal: features.photographerCrewSubtotal,
      learningTotalSource: features.learningTotalSource,
      shootingDate: q.shootingDate,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt,
      exclusionReasons,
      reliableFundamentals,
      team: q.team,
      features,
      itemSummaries: qItems
        .slice(0, 4)
        .map(
          (i) =>
            `${i.description} ×${Number(i.quantity)} @ ${Number(i.unitPrice)}`
        ),
      items: qItems.map((i) => ({
        description: String(i.description ?? ""),
        quantity: Number(i.quantity) || 0,
        unitPrice: Number(i.unitPrice) || 0,
        amount: i.amount != null && Number.isFinite(Number(i.amount)) ? Number(i.amount) : null,
        category: i.category != null ? String(i.category) : null,
      })),
      estimatedTotal,
      accuracyPct,
      hasStructuredHours,
      hasStructuredShotCount,
      hasStructuredCrew,
      durationPackage,
      rejectedReason: q.rejectedReason ?? null,
      rejectedReasonCategory: rejectReasonCategoryLabel(q.rejectedReason),
      rejectedBudgetMax:
        q.rejectedBudgetMax != null && Number.isFinite(Number(q.rejectedBudgetMax))
          ? Number(q.rejectedBudgetMax)
          : null,
      rejectedCompetitorPrice:
        q.rejectedCompetitorPrice != null &&
        Number.isFinite(Number(q.rejectedCompetitorPrice))
          ? Number(q.rejectedCompetitorPrice)
          : null,
      priceRelatedReject: !!reasonDef?.priceRelated,
      leadSource: q.leadSource?.trim() ? q.leadSource.trim() : null,
    } satisfies PricingLearningQuoteRow;
  });
}

function winRateStats(rows: PricingLearningQuoteRow[]) {
  const decided = rows.filter(
    (r) => r.status === "accepted" || r.status === "rejected"
  );
  const accepted = decided.filter((r) => r.status === "accepted").length;
  const rejected = decided.length - accepted;
  return {
    decided: decided.length,
    accepted,
    rejected,
    winPct:
      decided.length === 0
        ? null
        : Math.round((accepted / decided.length) * 1000) / 10,
  };
}

function buildWinAnalytics(allRows: PricingLearningQuoteRow[]) {
  const photoish = allRows.filter(
    (r) => quotePricingMode(r.serviceType) === "time_crew"
  );
  const durationOrder: DurationPackage[] = [
    "hours",
    "half_day",
    "full_day",
    "multi_day",
    "unknown",
  ];
  const byDuration = durationOrder.map((key) => {
    const slice = photoish.filter((r) => r.durationPackage === key);
    return {
      key,
      label: durationPackageLabel(key),
      ...winRateStats(slice),
      avgAccepted:
        summarizeTotals(
          slice.filter((r) => r.status === "accepted").map((r) => r.total)
        ).avg || null,
      avgRejected:
        summarizeTotals(
          slice.filter((r) => r.status === "rejected").map((r) => r.total)
        ).avg || null,
    };
  });

  const reasonMap = new Map<string, PricingLearningQuoteRow[]>();
  for (const r of allRows.filter((x) => x.status === "rejected")) {
    const key = r.rejectedReasonCategory;
    const list = reasonMap.get(key) ?? [];
    list.push(r);
    reasonMap.set(key, list);
  }
  const byRejectReason = Array.from(reasonMap.entries())
    .map(([label, list]) => ({
      label,
      count: list.length,
      avgTotal: summarizeTotals(list.map((r) => r.total)).avg,
      priceRelated: list.some((r) => r.priceRelatedReject),
      withBudget: list.filter((r) => r.rejectedBudgetMax != null).length,
      withCompetitor: list.filter((r) => r.rejectedCompetitorPrice != null)
        .length,
      avgBudgetGap:
        (() => {
          const gaps = list
            .filter((r) => r.rejectedBudgetMax != null && r.rejectedBudgetMax! > 0)
            .map((r) => r.total - r.rejectedBudgetMax!);
          if (gaps.length === 0) return null;
          return Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
        })(),
    }))
    .sort((a, b) => b.count - a.count);

  const eventRows = allRows.filter((r) => r.serviceType === "corporate_event");
  return {
    overall: winRateStats(allRows),
    timeCrew: winRateStats(photoish),
    corporateEvent: winRateStats(eventRows),
    byDuration: byDuration.filter((d) => d.decided > 0),
    byRejectReason,
    tip:
      "半日／全日／多日用「時長套餐」標記；拒絕時填細原因＋預算／對手價，學習先準。",
  };
}

export async function getPricingLearningOverview() {
  const loadedRows = await loadLearningQuotesWithItems({
    limit: 3000,
    statuses: ["accepted", "rejected"],
  });
  return pricingLearningOverviewFromRows(loadedRows);
}

/** Pure overview aggregation: missing totals are counted before the 40-row UI cap. */
export function pricingLearningOverviewFromRows(loadedRows: PricingLearningQuoteRow[]) {
  const excludedQuotes = loadedRows.filter((r) => r.exclusionReasons.length > 0).map((r) => ({
    id: r.id, quoteNumber: r.quoteNumber, serviceType: r.serviceType, reasons: r.exclusionReasons,
  }));
  const allRows = loadedRows.filter((r) => r.exclusionReasons.length === 0);
  /** Winning prices only — rejected totals must not skew mid/avg. */
  const rows = allRows.filter((r) => r.status === "accepted");
  const rejectedCount = allRows.filter((r) => r.status === "rejected").length;
  const byTypeMap = new Map<string, number[]>();
  for (const r of rows) {
    const list = byTypeMap.get(r.serviceType) ?? [];
    list.push(r.total);
    byTypeMap.set(r.serviceType, list);
  }

  const byServiceType = Array.from(byTypeMap.entries())
    .filter(([serviceType]) => isPricingLearningServiceType(serviceType))
    .map(([serviceType, totals]) => {
      const typeRows = rows.filter((r) => r.serviceType === serviceType);
      return {
        serviceType,
        ...summarizeTotals(totals),
        withHours: typeRows.filter((r) => r.features.hoursBucket !== "unknown")
          .length,
        withCrew: typeRows.filter((r) => r.features.crewBucket !== "unknown")
          .length,
        withShots: typeRows.filter(
          (r) => r.features.shotCountBucket !== "unknown"
        ).length,
        withStructuredHours: typeRows.filter((r) => r.hasStructuredHours).length,
        withStructuredCrew: typeRows.filter((r) => r.hasStructuredCrew).length,
        withStructuredShots: typeRows.filter((r) => r.hasStructuredShotCount)
          .length,
        pricingMode: quotePricingMode(serviceType),
        recentWeightedMid: timeWeightedMedian(
          typeRows.map((r) => ({
            value: r.total,
            at: r.shootingDate || r.createdAt,
          }))
        ),
      };
    })
    .sort((a, b) => b.count - a.count);

  const hoursOrder: HoursBucket[] = ["lte_2", "h2_4", "h4_8", "gt_8", "unknown"];
  const crewOrder: CrewBucket[] = ["solo", "pair", "team", "unknown"];
  const shotOrder: ShotCountBucket[] = [
    "lte_10",
    "n11_20",
    "n21_50",
    "gt_50",
    "unknown",
  ];

  const hoursBuckets = bucketStats(
    rows.map((r) => ({ total: r.total, key: r.features.hoursBucket })),
    hoursOrder,
    hoursBucketLabel
  );
  const crewBuckets = bucketStats(
    rows.map((r) => ({ total: r.total, key: r.features.crewBucket })),
    crewOrder,
    crewBucketLabel
  );
  const shotBuckets = bucketStats(
    rows
      .filter((r) => SHOT_COUNT_SERVICE_TYPES.has(r.serviceType))
      .map((r) => ({ total: r.total, key: r.features.shotCountBucket })),
    shotOrder,
    shotCountBucketLabel
  );

  const withHoursRows = rows.filter((r) => r.features.hours != null && r.features.hours > 0);
  const pricePerHourStats = summarizeTotals(
    withHoursRows
      .map((r) => r.features.pricePerHour)
      .filter((n): n is number => n != null && n > 0)
  );
  const withShotRows = rows.filter(
    (r) => SHOT_COUNT_SERVICE_TYPES.has(r.serviceType) && r.features.shotCount != null && r.features.shotCount > 0
  );
  const pricePerShotStats = summarizeTotals(
    withShotRows
      .map((r) => r.features.pricePerShot)
      .filter((n): n is number => n != null && n > 0)
  );

  const paired = rows.filter((r) => r.estimatedTotal != null && r.accuracyPct != null);
  const absErr = paired.map((r) => Math.abs(r.accuracyPct!));
  const aiAccuracy =
    paired.length === 0
      ? null
      : {
          pairedCount: paired.length,
          avgAbsErrorPct: Math.round(
            (absErr.reduce((a, b) => a + b, 0) / absErr.length) * 10
          ) / 10,
          within15Pct: paired.filter((r) => Math.abs(r.accuracyPct!) <= 15).length,
          within30Pct: paired.filter((r) => Math.abs(r.accuracyPct!) <= 30).length,
        };

  const monthlyAiAccuracy = Array.from(
    paired.reduce((map, row) => {
      const rawDate = row.shootingDate || row.createdAt?.toISOString() || "";
      const month = rawDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) return map;
      const bucket = map.get(month) ?? { errors: [] as number[], signed: [] as number[] };
      bucket.errors.push(Math.abs(row.accuracyPct!));
      bucket.signed.push(row.accuracyPct!);
      map.set(month, bucket);
      return map;
    }, new Map<string, { errors: number[]; signed: number[] }>())
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, bucket]) => ({
      month,
      pairedCount: bucket.errors.length,
      avgAbsErrorPct: Math.round((bucket.errors.reduce((a, b) => a + b, 0) / bucket.errors.length) * 10) / 10,
      avgSignedErrorPct: Math.round((bucket.signed.reduce((a, b) => a + b, 0) / bucket.signed.length) * 10) / 10,
      within15Pct: bucket.errors.filter((n) => n <= 15).length,
      within15Rate: Math.round((bucket.errors.filter((n) => n <= 15).length / bucket.errors.length) * 1000) / 10,
    }));

  const incompleteRows = allRows
    .filter((r) => {
      const mode = quotePricingMode(r.serviceType);
      if (mode === "shot_count") return r.features.shotCountBucket === "unknown";
      if (mode === "time_crew") {
        return (
          r.features.hoursBucket === "unknown" ||
          r.features.crewBucket === "unknown"
        );
      }
      return false;
    });
  const incomplete = incompleteRows.slice(0, 40).map((r) => ({
      id: r.id,
      quoteNumber: r.quoteNumber,
      clientName: r.clientCompany || r.clientName,
      serviceType: r.serviceType,
      status: r.status,
      total: r.total,
      quoteTotal: r.quoteTotal,
      missingHours:
        quotePricingMode(r.serviceType) === "time_crew" &&
        r.features.hoursBucket === "unknown",
      missingCrew:
        quotePricingMode(r.serviceType) === "time_crew" &&
        r.features.crewBucket === "unknown",
      missingShots:
        quotePricingMode(r.serviceType) === "shot_count" &&
        r.features.shotCountBucket === "unknown",
      hoursSource: r.features.hoursSource,
      crewSource: r.features.crewSource,
      shotCountSource: r.features.shotCountSource,
    }));

  const structuredBoth = rows.filter((r) => {
    const mode = quotePricingMode(r.serviceType);
    if (mode === "shot_count") return r.hasStructuredShotCount;
    if (mode === "time_crew") return r.hasStructuredHours && r.hasStructuredCrew;
    return false;
  }).length;
  const textOnlyHours = rows.filter(
    (r) =>
      !r.hasStructuredHours &&
      r.features.hoursBucket !== "unknown" &&
      r.features.hoursSource !== "structured"
  ).length;
  const textOnlyCrew = rows.filter(
    (r) =>
      !r.hasStructuredCrew &&
      r.features.crewBucket !== "unknown" &&
      r.features.crewSource !== "structured"
  ).length;

  const incompleteAccepted = incompleteRows.filter((r) => r.status === "accepted")
    .length;
  const incompleteRejected = incompleteRows.filter((r) => r.status === "rejected")
    .length;

  return {
    generatedAt: new Date().toISOString(),
    excludedQuotes,
    excludedQuoteCount: excludedQuotes.length,
    learningStartAt: pricingLearningStartAtIso(),
    learningStartLabel: formatPricingLearningStartAtLabel(),
    learningScopeNote: `只計 ${formatPricingLearningStartAtLabel()}（香港時間）起：開單日或拍攝日任一達標即納入；兩者都早過起點嘅舊單唔作學習參考。`,
    acceptedCount: rows.length,
    rejectedCount,
    coverage: {
      withHours: rows.filter((r) => r.features.hoursBucket !== "unknown").length,
      withCrew: rows.filter((r) => r.features.crewBucket !== "unknown").length,
      withShots: rows.filter((r) => r.features.shotCountBucket !== "unknown")
        .length,
      withBothFundamentals: rows.filter((r) => {
        const mode = quotePricingMode(r.serviceType);
        if (mode === "shot_count") return r.features.shotCountBucket !== "unknown";
        if (mode === "time_crew") {
          return (
            r.features.hoursBucket !== "unknown" &&
            r.features.crewBucket !== "unknown"
          );
        }
        return true;
      }).length,
      withStructuredHours: rows.filter((r) => r.hasStructuredHours).length,
      withStructuredCrew: rows.filter((r) => r.hasStructuredCrew).length,
      withStructuredShots: rows.filter((r) => r.hasStructuredShotCount).length,
      withStructuredBoth: structuredBoth,
      textOnlyHours,
      textOnlyCrew,
      withAiPair: paired.length,
      incompleteCount: incompleteRows.length,
      incompleteAccepted,
      incompleteRejected,
    },
    dataQuality: {
      score:
        rows.length === 0
          ? 0
          : Math.round(
              (rows.filter((r) => {
                const mode = quotePricingMode(r.serviceType);
                if (mode === "shot_count") {
                  return r.features.shotCountBucket !== "unknown";
                }
                if (mode === "time_crew") {
                  return (
                    r.features.hoursBucket !== "unknown" &&
                    r.features.crewBucket !== "unknown"
                  );
                }
                return true;
              }).length /
                rows.length) *
                100
            ),
      tips: [
        `只計 ${formatPricingLearningStartAtLabel()}（香港時間）之後建立嘅報價；舊單已排除。`,
        `建議價門檻：≥${SUGGEST_TRUST.MIN_SHOW_ACCEPTED} 筆先顯示；≥${SUGGEST_TRUST.MIN_USABLE_ACCEPTED} 筆＋結構化≥50% 先「可參考」；≥${SUGGEST_TRUST.MIN_TRUSTED_ACCEPTED} 筆＋結構化≥70% 先「較可信」。`,
        "無法保證 100% 自動回填：只會寫入文字／項目裏已有明確訊號嘅欄位（例如「4小時」「Team 1P」「20張」）。",
        "已接受＋已拒絕都會回填結構化欄位；成交中位／建議價仍然只用已接受，避免拒單價拉歪。",
        "產品／食物／珠寶等：填「交付張數」；活動／錄影：填時數同人手。",
        "統計已自動剔除極端離群成交價（IQR），近半年成交權重較高。",
        incompleteRows.length > 0
          ? `尚有約 ${incompleteAccepted} 筆已接受、${incompleteRejected} 筆已拒絕缺對應基礎資料（見下表）；無訊號嘅要人手補。`
          : "基礎資料覆蓋良好。",
      ],
      incomplete,
    },
    overall: summarizeTotals(rows.map((r) => r.total)),
    overallRecentMid: timeWeightedMedian(
      rows.map((r) => ({ value: r.total, at: r.shootingDate || r.createdAt }))
    ),
    pricePerHour: pricePerHourStats.count > 0 ? pricePerHourStats : null,
    pricePerShot: pricePerShotStats.count > 0 ? pricePerShotStats : null,
    byServiceType,
    hoursBuckets,
    crewBuckets,
    shotBuckets,
    aiAccuracy,
    monthlyAiAccuracy,
    winAnalytics: buildWinAnalytics(allRows),
  };
}

export async function getPricingLearningByServiceType(serviceType: string) {
  const allRows = (await loadLearningQuotesWithItems({
    serviceType,
    limit: 1000,
    statuses: ["accepted", "rejected"],
  })).filter((r) => r.exclusionReasons.length === 0);
  const rows = allRows.filter((r) => r.status === "accepted");
  const rejectedCount = allRows.filter((r) => r.status === "rejected").length;

  const hoursOrder: HoursBucket[] = ["lte_2", "h2_4", "h4_8", "gt_8", "unknown"];
  const crewOrder: CrewBucket[] = ["solo", "pair", "team", "unknown"];

  const hoursBuckets = bucketStats(
    rows.map((r) => ({ total: r.total, key: r.features.hoursBucket })),
    hoursOrder,
    hoursBucketLabel
  );
  const crewBuckets = bucketStats(
    rows.map((r) => ({ total: r.total, key: r.features.crewBucket })),
    crewOrder,
    crewBucketLabel
  );

  const shotOrder: ShotCountBucket[] = [
    "lte_10",
    "n11_20",
    "n21_50",
    "gt_50",
    "unknown",
  ];
  const shotBuckets = bucketStats(
    rows.map((r) => ({ total: r.total, key: r.features.shotCountBucket })),
    shotOrder,
    shotCountBucketLabel
  );

  const withHours = rows.filter((r) => r.features.hours != null && r.features.hours > 0);
  const pricePerHour = summarizeTotals(
    withHours
      .map((r) => r.features.pricePerHour)
      .filter((n): n is number => n != null && n > 0)
  );
  const withShots = rows.filter(
    (r) => r.features.shotCount != null && r.features.shotCount > 0
  );
  const pricePerShot = summarizeTotals(
    withShots
      .map((r) => r.features.pricePerShot)
      .filter((n): n is number => n != null && n > 0)
  );

  const cross: Array<{
    hoursBucket: HoursBucket;
    hoursLabel: string;
    crewBucket: CrewBucket;
    crewLabel: string;
    count: number;
    avg: number;
    p50: number;
    reliable: boolean;
  }> = [];
  for (const hb of hoursOrder) {
    for (const cb of crewOrder) {
      if (hb === "unknown" && cb === "unknown") continue;
      const totals = rows
        .filter(
          (r) =>
            r.features.hoursBucket === hb && r.features.crewBucket === cb
        )
        .map((r) => r.total);
      if (totals.length === 0) continue;
      const s = summarizeTotals(totals);
      cross.push({
        hoursBucket: hb,
        hoursLabel: hoursBucketLabel(hb),
        crewBucket: cb,
        crewLabel: crewBucketLabel(cb),
        count: s.count,
        avg: s.avg,
        p50: s.p50,
        reliable: s.count >= MIN_BUCKET_SAMPLES,
      });
    }
  }
  cross.sort((a, b) => b.count - a.count);

  return {
    serviceType,
    pricingMode: quotePricingMode(serviceType),
    acceptedCount: rows.length,
    rejectedCount,
    summary: summarizeTotals(rows.map((r) => r.total)),
    recentWeightedMid: timeWeightedMedian(
      rows.map((r) => ({ value: r.total, at: r.shootingDate || r.createdAt }))
    ),
    coverage: {
      withHours: rows.filter((r) => r.features.hoursBucket !== "unknown").length,
      withCrew: rows.filter((r) => r.features.crewBucket !== "unknown").length,
      withShots: rows.filter((r) => r.features.shotCountBucket !== "unknown")
        .length,
      withStructuredHours: rows.filter((r) => r.hasStructuredHours).length,
      withStructuredCrew: rows.filter((r) => r.hasStructuredCrew).length,
      withStructuredShots: rows.filter((r) => r.hasStructuredShotCount).length,
    },
    pricePerHour: pricePerHour.count > 0 ? pricePerHour : null,
    pricePerShot: pricePerShot.count > 0 ? pricePerShot : null,
    hoursBuckets,
    crewBuckets,
    shotBuckets,
    cross,
    recent: allRows.slice(0, 40).map((r) => ({
      id: r.id,
      quoteNumber: r.quoteNumber,
      clientName: r.clientCompany || r.clientName,
      status: r.status,
      total: r.total,
      quoteTotal: r.quoteTotal,
      shootingDate: r.shootingDate,
      hours: r.features.hours,
      hoursLabel: hoursBucketLabel(r.features.hoursBucket),
      hoursSource: r.features.hoursSource,
      durationPackage: r.durationPackage,
      durationLabel: durationPackageLabel(r.durationPackage),
      shotCount: r.features.shotCount,
      shotCountLabel: shotCountBucketLabel(r.features.shotCountBucket),
      shotCountSource: r.features.shotCountSource,
      crewLabel: r.features.crewLabel,
      crewBucket: r.features.crewBucket,
      crewSource: r.features.crewSource,
      pricePerHour: r.features.pricePerHour,
      pricePerShot: r.features.pricePerShot,
      rejectedReason: r.rejectedReason,
      rejectedReasonCategory: r.rejectedReasonCategory,
      structured:
        r.hasStructuredHours ||
        r.hasStructuredCrew ||
        r.hasStructuredShotCount,
      items: r.itemSummaries,
      estimatedTotal: r.estimatedTotal,
      accuracyPct: r.accuracyPct,
    })),
    winAnalytics: buildWinAnalytics(allRows),
  };
}

/**
 * Auto email drafts wait until this service type has usable/trusted learning
 * (not just BILLING_RULES). Rule-card totals often diverge from human packages.
 */
export async function getLearningAutoDraftGate(serviceType: string): Promise<{
  ready: boolean;
  acceptedCount: number;
  confidence: ReturnType<typeof evaluateSuggestConfidence>["confidence"];
}> {
  if (!serviceType || !isPricingLearningServiceType(serviceType)) {
    return { ready: false, acceptedCount: 0, confidence: "none" };
  }
  const data = await suggestPriceFromLearning({ serviceType });
  return {
    ready: isLearningReadyForAutoDraft(data.confidence),
    acceptedCount: data.sampleCount,
    confidence: data.confidence,
  };
}

/**
 * Statistical price suggestion from accepted history, filtered by fundamentals.
 * Also returns win-rate context (accepted vs rejected) and 3-tier package hints.
 */
export interface PricingLearningSuggestInput {
  serviceType: string;
  hours?: number | null;
  crewSize?: number | null;
  shotCount?: number | null;
  durationPackage?: string | null;
  leadSource?: string | null;
  items?: ItemSuggestInput[] | null;
  excludeQuoteId?: number | null;
  asOf?: Date;
}

export async function suggestPriceFromLearning(input: PricingLearningSuggestInput) {
  const loaded = await loadLearningQuotesWithItems({
    serviceType: input.serviceType, limit: 1000, statuses: ["accepted", "rejected"],
    asOf: input.asOf, excludeQuoteId: input.excludeQuoteId,
  });
  return suggestPriceFromRows(input, loaded);
}

/** Pure core: no query/writes, usable for independent validation and regressions. */
export function suggestPriceFromRows(input: PricingLearningSuggestInput, loaded: PricingLearningQuoteRow[]) {
  const asOf = input.asOf ?? new Date();
  const allRows = loaded.filter((r) => r.serviceType === input.serviceType && r.exclusionReasons.length === 0 &&
    pricingLearningTemporalReasons({ id: r.id, createdAt: r.createdAt, shootingDate: r.shootingDate,
      updatedAt: r.updatedAt, asOf, excludeQuoteId: input.excludeQuoteId }).length === 0);
  const rows = allRows.filter((r) => r.status === "accepted" && r.reliableFundamentals);
  const mode = quotePricingMode(input.serviceType);
  const durationPkg = resolveDurationPackage({
    durationPackage: input.durationPackage,
    shootHours: input.hours,
  });

  const targetHours =
    input.hours != null && input.hours > 0
      ? extractQuoteShootFeatures({
          shootHours: input.hours,
        }).hoursBucket
      : null;
  const targetCrew =
    input.crewSize != null && input.crewSize > 0
      ? ((input.crewSize === 1
          ? "solo"
          : input.crewSize === 2
            ? "pair"
            : "team") as CrewBucket)
      : null;
  const targetShots =
    input.shotCount != null && input.shotCount > 0
      ? extractQuoteShootFeatures({
          shotCount: input.shotCount,
        }).shotCountBucket
      : null;

  // Fundamental requested constraints are hard filters: never broaden silently.
  const invalidRequested = (input.hours != null && (!Number.isFinite(input.hours) || input.hours <= 0 || input.hours > 72)) ||
    (input.shotCount != null && (!Number.isInteger(input.shotCount) || input.shotCount <= 0 || input.shotCount > 5000)) ||
    (input.crewSize != null && (!Number.isInteger(input.crewSize) || input.crewSize <= 0 || input.crewSize > 20));
  const scopeText = (input.items ?? []).filter((i) => i.quantity > 0).map((i) => i.description).join("\n");
  const background = /white|白底/i.test(scopeText) !== /styled|moody|造景/i.test(scopeText)
    ? /white|白底/i.test(scopeText) ? "white" : "styled" : null;
  const requestedConflict = mode === "shot_count" && /video|videograph|short film|錄影|短片|workshop|工作坊|體驗班/i.test(scopeText);
  let matched = rows.filter((r) => {
    if (invalidRequested || requestedConflict) return false;
    if (mode === "shot_count" && background) {
      const text = r.items.filter((i) => i.quantity > 0 && lineAmount(i) > 0 && !/retouch/i.test(i.description)).map((i) => i.description).join("\n");
      if (background === "white" && (!/white|白底/i.test(text) || /styled|moody|造景/i.test(text))) return false;
      if (background === "styled" && (!/styled|moody|造景/i.test(text) || /white|白底/i.test(text))) return false;
    }
    if (mode === "shot_count") return !targetShots || targetShots === "unknown" || r.features.shotCountBucket === targetShots;
    if (durationPkg !== "unknown" && r.durationPackage !== durationPkg) return false;
    if (targetHours && targetHours !== "unknown" && r.features.hoursBucket !== targetHours) return false;
    if (targetCrew && targetCrew !== "unknown" && r.features.crewBucket !== targetCrew) return false;
    return true;
  });
  const structuredMatched = matched.filter((r) => mode === "shot_count"
    ? r.hasStructuredShotCount : mode === "time_crew" ? r.hasStructuredHours && r.hasStructuredCrew : true);
  const baselineInput = { serviceType: input.serviceType, hours: input.hours, crewSize: input.crewSize,
    shotCount: input.shotCount, items: input.items };
  let baseline = invalidRequested || requestedConflict ? null : getBaselinePrice(baselineInput);
  // The shared baseline prices primary photography only; a paid separate retouch
  // line changes our learned photographer+retouch scope and cannot be calibrated.
  const hasSeparateRetouch = (items: Array<{ description: string; quantity: number; amount?: number | string | null; unitPrice?: number | string | null }>) =>
    items.some((i) => i.quantity > 0 && /retouch|修圖|修图/i.test(i.description) &&
      !/retouch(?:ing)?\s*(?:is\s*)?included|included\s*retouch(?:ing)?/i.test(i.description) &&
      (i.amount == null ? i.unitPrice == null || Number(i.unitPrice) > 0 : Number(i.amount) > 0));
  if (hasSeparateRetouch(input.items ?? [])) baseline = null;
  const ownBaselines = new Map<number, NonNullable<ReturnType<typeof getBaselinePrice>>>();
  if (baseline) {
    matched = matched.filter((r) => {
      if (!r.hasStructuredShotCount && mode === "shot_count") return false;
      if (mode === "time_crew" && !(r.hasStructuredHours && r.hasStructuredCrew)) return false;
      if (hasSeparateRetouch(r.items)) return false;
      const own = getBaselinePrice({ serviceType: r.serviceType,
        shotCount: mode === "shot_count" ? r.features.shotCount : null,
        hours: mode === "time_crew" ? r.features.hours : null,
        crewSize: r.features.crew.headcount || null,
        items: r.items.filter((i) => i.quantity > 0 && lineAmount(i) > 0) });
      if (!own || own.kind !== baseline!.kind || !(own.mid > 0)) return false;
      ownBaselines.set(r.id, own);
      return true;
    });
  }
  const value = (r: PricingLearningQuoteRow) => baseline ? r.total / ownBaselines.get(r.id)!.mid : r.total;
  const retained = (list: PricingLearningQuoteRow[]) => {
    let kept = retainPricingRows(list, value);
    if (!baseline) return kept;
    const median = (a: number[]) => a.length % 2 ? a[Math.floor(a.length / 2)] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
    while (kept.length >= 8) {
      const sorted = kept.map(value).sort((a, b) => a - b);
      const center = median(sorted);
      const mad = median(sorted.map((r) => Math.abs(r - center)).sort((a, b) => a - b));
      const tolerance = Math.max(3 * 1.4826 * mad, center * 0.1);
      const next = kept.filter((r) => Math.abs(value(r) - center) <= tolerance);
      if (next.length === kept.length) break;
      kept = next;
    }
    return kept;
  };
  const platformPick = resolvePlatformSuggestRows({ matchedAccepted: matched, leadSource: input.leadSource,
    retainRows: retained });
  const useRows = platformPick.rows;
  // Selected row identities define ALL statistics and gates. Do not re-trim an
  // auxiliary unit-price array and accidentally change its support set.
  const totals = useRows.map((r) => baseline ? value(r) * baseline.mid : r.total);
  const summary = summarizeTotals(totals, { trim: false });
  const weightedMid = timeWeightedMedian(useRows.map((r, i) => ({ value: totals[i],
    at: r.shootingDate || r.createdAt })), asOf, { trim: false });
  const perHour = summarizeTotals(useRows.map((r) => r.features.pricePerHour ?? 0), { trim: false });
  const perShot = summarizeTotals(useRows.map((r) => r.features.pricePerShot ?? 0), { trim: false });
  const hoursHint = input.hours != null && input.hours > 0 && perHour.count >= MIN_BUCKET_SAMPLES
    ? Math.round(perHour.p50 * input.hours) : null;
  const shotsHint = input.shotCount != null && input.shotCount > 0 && perShot.count >= MIN_BUCKET_SAMPLES
    ? Math.round(perShot.p50 * input.shotCount) : null;
  const calibration = baseline ? calibrateBaseline(baseline.mid, useRows.map(value)) : null;
  const learnedCorrection = baseline != null && useRows.length >= SUGGEST_TRUST.MIN_SHOW_ACCEPTED &&
    (calibration?.sampleSize ?? 0) >= SUGGEST_TRUST.MIN_SHOW_ACCEPTED;
  const fixedOnly = baseline != null && !learnedCorrection;
  const mid = baseline ? Math.round(fixedOnly ? baseline.mid : calibration!.mid)
    : Math.max(summary.p25, Math.min(summary.p75, weightedMid ?? summary.p50));
  // A baseline has an explicit range including the fixed/calibrated mid; legacy
  // history uses P25/P75 and a clamped median from exactly those retained rows.
  const low = baseline ? fixedOnly ? mid : Math.min(summary.p25, mid) : summary.p25;
  const high = baseline ? fixedOnly ? mid : Math.max(summary.p75, mid) : summary.p75;
  const structuredInFundamentals = useRows.filter((r) => mode === "shot_count"
    ? r.hasStructuredShotCount : mode === "time_crew" ? r.hasStructuredHours && r.hasStructuredCrew : true).length;
  const learnedTrust = evaluateSuggestConfidence({ acceptedCount: useRows.length, structuredCount: structuredInFundamentals });
  const trust = fixedOnly ? fixedBaselineConfidence(learnedTrust) : learnedTrust;
  const standardNote =
    platformPick.scope === "exact"
      ? `對齊「${platformPick.leadSource}」已接受成交中位`
      : platformPick.scope === "tier"
        ? platformPick.tier === "low"
          ? "對齊 HelloToby／PRO360 合併已接受成交中位"
          : "對齊 Google 已接受成交中位"
        : "對齊整體已接受成交中位（平台樣本未夠）";

  const packages =
    trust.showSuggestion && !fixedOnly &&
    useRows.length >= SUGGEST_TRUST.MIN_SHOW_ACCEPTED
      ? {
          essential: {
            label: "Essential（減範圍保質素）",
            mid: low,
            note:
              platformPick.scope !== "global" && platformPick.tier === "low"
                ? "該平台成交偏下四分位：縮範圍保質素，唔好盲減時薪"
                : "縮時數／張數／人手，唔減每小時質素標價",
          },
          standard: {
            label: "Standard（成交帶）",
            mid,
            note: standardNote,
          },
          coverage: {
            label: "Coverage（完整覆蓋）",
            mid: high,
            note:
              platformPick.scope !== "global" &&
              platformPick.tier === "mid_high"
                ? "該平台成交偏上四分位；仍要對成本底線"
                : durationPkg === "half_day" ||
                    durationPkg === "full_day" ||
                    durationPkg === "multi_day"
                  ? "長套餐建議日費思維；高檔勝率通常較低"
                  : "加人／加時完整方案",
          },
        }
      : null;

  // Win rate among decided quotes in same duration / type band
  let winPool = allRows;
  if (mode !== "shot_count" && durationPkg !== "unknown") {
    const byPkg = allRows.filter((r) => r.durationPackage === durationPkg);
    if (byPkg.length >= 3) winPool = byPkg;
  }
  const win = winRateStats(winPool);
  const durationWin = buildWinAnalytics(allRows).byDuration;

  const platformWinPool = platformPick.leadSource
    ? allRows.filter((r) => r.leadSource === platformPick.leadSource)
    : [];
  const platformWin =
    platformWinPool.length >= 3 ? winRateStats(platformWinPool) : null;

  const priceRejects = allRows.filter(
    (r) => r.status === "rejected" && r.priceRelatedReject
  );
  const avgOverBudget =
    (() => {
      const gaps = priceRejects
        .filter((r) => r.rejectedBudgetMax != null && r.rejectedBudgetMax! > 0)
        .map((r) => r.total - r.rejectedBudgetMax!);
      if (gaps.length < 2) return null;
      return Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    })();

  const platformRejects = platformPick.leadSource
    ? priceRejects.filter((r) => r.leadSource === platformPick.leadSource)
    : [];
  const platformAvgOverBudget =
    (() => {
      const gaps = platformRejects
        .filter((r) => r.rejectedBudgetMax != null && r.rejectedBudgetMax! > 0)
        .map((r) => r.total - r.rejectedBudgetMax!);
      if (gaps.length < 2) return null;
      return Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    })();

  return {
    serviceType: input.serviceType,
    pricingMode: mode,
    learningStartAt: pricingLearningStartAtIso(),
    learningStartLabel: formatPricingLearningStartAtLabel(),
    filters: {
      hours: input.hours ?? null,
      hoursBucket: targetHours,
      crewSize: input.crewSize ?? null,
      crewBucket: targetCrew,
      shotCount: input.shotCount ?? null,
      shotCountBucket: targetShots,
      durationPackage: durationPkg,
      leadSource: platformPick.leadSource,
      leadBudgetTier: platformPick.tier,
      platformScope: platformPick.scope,
    },
    sampleCount: useRows.length,
    sampleQuoteIds: useRows.map((r) => r.id),
    ruleVersion: PRICING_LEARNING_RULE_VERSION,
    baseline,
    correctionFactor: learnedCorrection ? calibration!.correctionFactor : 1,
    platformSampleCount: useRows.length,
    structuredCount: structuredInFundamentals,
    preferredStructured: structuredMatched.length === matched.length && matched.length > 0,
    confidence: trust.confidence,
    confidenceLabel: trust.label,
    confidenceShortLabel: trust.shortLabel,
    trustProgress: trust.progress,
    showSuggestion: trust.showSuggestion,
    suggestion:
      trust.showSuggestion
        ? {
            low,
            mid,
            high,
            avg: fixedOnly ? mid : summary.avg,
            fromPerHour: hoursHint,
            fromPerShot: shotsHint,
          }
        : null,
    packages,
    winRate: win,
    platformWinRate: platformWin,
    durationWinRates: durationWin,
    avgOverBudgetOnPriceRejects: avgOverBudget,
    platformAvgOverBudgetOnPriceRejects: platformAvgOverBudget,
    leadSourceContext: {
      leadSource: platformPick.leadSource,
      tier: platformPick.tier,
      scope: platformPick.scope,
      platformAcceptedCount: platformPick.scope === "global" ? platformPick.platformAcceptedCount : useRows.length,
      softFactor: 1,
      note: platformPick.note,
    },
    costFloorNote:
      "唔好為成交砍穿成本底線；客人嫌貴優先出 Essential（減範圍），唔係減質素時薪。",
    note: trust.showSuggestion
      ? `${trust.note}${
          useRows.length < rows.length
            ? ` 已按${mode === "shot_count" ? "張數" : "時長／時數／人手"}、平台與可靠性篩選至 ${useRows.length} / ${rows.length} 筆。`
            : ""
        } ${platformPick.note}`
      : trust.note,
    comparables: useRows.slice(0, 8).map((r) => ({
      id: r.id,
      quoteNumber: r.quoteNumber,
      total: r.total,
      hours: r.features.hours,
      shotCount: r.features.shotCount,
      durationPackage: r.durationPackage,
      crewLabel: r.features.crewLabel,
      clientName: r.clientCompany || r.clientName,
      leadSource: r.leadSource,
      structured:
        r.hasStructuredHours ||
        r.hasStructuredCrew ||
        r.hasStructuredShotCount,
    })),
    /** Only items with a usable suggested unit price (no insufficient-data rows). */
    itemSuggestions: buildItemPriceSuggestions({
      items: input.items ?? [],
      allowLearned: !fixedOnly && isLearningReadyForAutoDraft(trust.confidence),
      history: useRows.map((r) => ({
        id: r.id, status: r.status,
        items: r.items.map((item) => {
          const full = r.items.reduce((sum, line) => sum + Math.max(0, lineAmount(line)), 0);
          const netFactor = full > 0 ? Math.max(0, r.quoteTotal / full) : 0;
          return { ...item, amount: lineAmount(item) * netFactor };
        }),
      })),
    }),
  };
}

/**
 * Backfill structured fields from high-confidence free-text signals.
 * Targets accepted + rejected quotes. Mode-aware:
 * - shot_count → shotCount only
 * - time_crew → shootHours + crew
 * - design → skip
 *
 * Cannot reach 100% when quotes lack explicit signals in text/items.
 */
export async function backfillStructuredShootFields(opts?: {
  limit?: number;
  dryRun?: boolean;
}) {
  const db = await getDb();
  const emptyReport = {
    updated: 0,
    scanned: 0,
    dryRun: !!opts?.dryRun,
    filled: [] as Array<{
      id: number;
      quoteNumber: string;
      status: string;
      fields: string[];
    }>,
    skippedNoSignal: 0,
    skippedAlreadyComplete: 0,
    skippedDesign: 0,
    skippedDraftOrOther: 0,
    unfillableSample: [] as Array<{
      id: number;
      quoteNumber: string;
      status: string;
      serviceType: string;
      reason: string;
    }>,
    accuracyNote:
      "自動回填只處理學習起點之後嘅報價；只寫入文字／項目裏有明確訊號嘅欄位。",
  };
  if (!db) return emptyReport;

  const limit = opts?.limit ?? 2000;
  const dryRun = !!opts?.dryRun;

  const candidates = await db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      createdAt: quotes.createdAt,
      shootingDate: quotes.shootingDate,
      updatedAt: quotes.updatedAt,
      status: quotes.status,
      serviceType: quotes.serviceType,
      team: quotes.team,
      notes: quotes.notes,
      equipment: quotes.equipment,
      shootHours: quotes.shootHours,
      shotCount: quotes.shotCount,
      durationPackage: quotes.durationPackage,
      crewPhotographers: quotes.crewPhotographers,
      crewAssistants: quotes.crewAssistants,
      crewVideographers: quotes.crewVideographers,
      crewOthers: quotes.crewOthers,
      crewLightingTechnicians: quotes.crewLightingTechnicians,
      crewLightingAssistants: quotes.crewLightingAssistants,
      crewSoundRecordists: quotes.crewSoundRecordists,
      crewSoundAssistants: quotes.crewSoundAssistants,
      crewCameraAssistants: quotes.crewCameraAssistants,
      crewDirectors: quotes.crewDirectors,
      crewAssistantDirectors: quotes.crewAssistantDirectors,
      crewSetAssistants: quotes.crewSetAssistants,
    })
    .from(quotes)
    .where(
      and(
        inArray(quotes.status, ["accepted", "rejected"]),
        sql`CAST(${quotes.total} AS DECIMAL(12,2)) > 0`,
        pricingLearningStartCondition(),
        ...(PRICING_LEARNING_EXCLUDED_QUOTE_NUMBERS.size > 0
          ? [
              notInArray(
                quotes.quoteNumber,
                Array.from(PRICING_LEARNING_EXCLUDED_QUOTE_NUMBERS) as any
              ),
            ]
          : []),
        or(
          isNull(quotes.shootHours),
          isNull(quotes.shotCount),
          isNull(quotes.durationPackage),
          and(
            eq(quotes.crewPhotographers, 0),
            eq(quotes.crewAssistants, 0),
            eq(quotes.crewVideographers, 0),
            eq(quotes.crewOthers, 0),
            eq(quotes.crewLightingTechnicians, 0),
            eq(quotes.crewLightingAssistants, 0),
            eq(quotes.crewSoundRecordists, 0),
            eq(quotes.crewSoundAssistants, 0),
            eq(quotes.crewCameraAssistants, 0),
            eq(quotes.crewDirectors, 0),
            eq(quotes.crewAssistantDirectors, 0),
            eq(quotes.crewSetAssistants, 0)
          )
        )
      )
    )
    .orderBy(desc(quotes.updatedAt))
    .limit(limit);

  if (candidates.length === 0) {
    return { ...emptyReport, dryRun };
  }

  const ids = candidates.map((c) => c.id);
  const items = await db
    .select({
      quoteId: quoteItems.quoteId,
      description: quoteItems.description,
      quantity: quoteItems.quantity,
    })
    .from(quoteItems)
    .where(inArray(quoteItems.quoteId, ids));

  const itemsByQuote = new Map<number, typeof items>();
  for (const it of items) {
    const list = itemsByQuote.get(it.quoteId) ?? [];
    list.push(it);
    itemsByQuote.set(it.quoteId, list);
  }

  let updated = 0;
  let skippedNoSignal = 0;
  let skippedAlreadyComplete = 0;
  let skippedDesign = 0;
  const filled: typeof emptyReport.filled = [];
  const unfillableSample: typeof emptyReport.unfillableSample = [];

  const pushUnfillable = (
    q: (typeof candidates)[0],
    reason: string
  ) => {
    if (unfillableSample.length >= 30) return;
    unfillableSample.push({
      id: q.id,
      quoteNumber: q.quoteNumber,
      status: q.status,
      serviceType: q.serviceType,
      reason,
    });
  };

  for (const q of candidates) {
    if (!isPricingLearningQuoteNumber(q.quoteNumber) || pricingLearningTemporalReasons(q).length > 0) continue;
    const mode = quotePricingMode(q.serviceType);
    if (mode === "design" || !isPricingLearningServiceType(q.serviceType)) {
      skippedDesign += 1;
      continue;
    }

    const qItems = itemsByQuote.get(q.id) ?? [];
    const itemText = qItems
      .filter((i) => Number(i.quantity) > 0)
      .map((i) => i.description ?? "")
      .filter(Boolean)
      .join("\n");
    const blob = [q.team ?? "", q.notes ?? "", q.equipment ?? "", itemText]
      .filter(Boolean)
      .join("\n");

    const needHours = q.shootHours == null || Number(q.shootHours) <= 0;
    const needShots = q.shotCount == null || Number(q.shotCount) <= 0;
    const existingCrew =
      (q.crewPhotographers ?? 0) +
      (q.crewAssistants ?? 0) +
      (q.crewVideographers ?? 0) +
      (q.crewOthers ?? 0) +
      (q.crewLightingTechnicians ?? 0) +
      (q.crewLightingAssistants ?? 0) +
      (q.crewSoundRecordists ?? 0) +
      (q.crewSoundAssistants ?? 0) +
      (q.crewCameraAssistants ?? 0) +
      (q.crewDirectors ?? 0) +
      (q.crewAssistantDirectors ?? 0) +
      (q.crewSetAssistants ?? 0);
    const needCrew = existingCrew <= 0;
    const needDuration = !(q.durationPackage ?? "").trim();

    const alreadyComplete =
      mode === "shot_count"
        ? !needShots
        : !needHours && !needCrew && !needDuration;
    if (alreadyComplete) {
      skippedAlreadyComplete += 1;
      continue;
    }

    const patch: Partial<{
      shootHours: string;
      shotCount: number;
      durationPackage: string;
      crewPhotographers: number;
      crewAssistants: number;
      crewVideographers: number;
      crewOthers: number;
      crewLightingTechnicians: number;
      crewLightingAssistants: number;
      crewSoundRecordists: number;
      crewSoundAssistants: number;
      crewCameraAssistants: number;
      crewDirectors: number;
      crewAssistantDirectors: number;
      crewSetAssistants: number;
      team: string;
    }> = {};
    const fields: string[] = [];

    if (mode === "shot_count") {
      if (needShots) {
        const paid = paidPhotographyQuantity(qItems);
        const shots = paid.ambiguous ? null : paid.quantity ??
          extractShotCountFromText(itemText) ??
          extractShotCountFromText(q.notes ?? "") ??
          extractShotCountFromText(blob);
        if (shots != null && shots > 0) {
          patch.shotCount = shots;
          fields.push("shotCount");
        }
      }
    } else {
      // time_crew
      if (needHours) {
        const hours =
          extractHoursFromText(itemText) ??
          extractHoursFromText(q.notes ?? "") ??
          extractHoursFromText(q.team ?? "") ??
          extractHoursFromText(blob);
        if (hours != null && hours > 0) {
          patch.shootHours = String(hours);
          fields.push("shootHours");
        }
      }
      if (needCrew) {
        const crew =
          extractCrewHighConfidence(q.team ?? "") ??
          extractCrewHighConfidence(itemText) ??
          extractCrewHighConfidence(`${q.notes ?? ""}\n${q.equipment ?? ""}`);
        if (crew && crew.headcount > 0) {
          patch.crewPhotographers = crew.photographers;
          patch.crewAssistants = crew.assistants;
          patch.crewVideographers = crew.videographers;
          patch.crewOthers = crew.others;
          patch.crewLightingTechnicians = crew.lightingTechnicians;
          patch.crewLightingAssistants = crew.lightingAssistants;
          patch.crewSoundRecordists = crew.soundRecordists;
          patch.crewSoundAssistants = crew.soundAssistants;
          patch.crewCameraAssistants = crew.cameraAssistants;
          patch.crewDirectors = crew.directors;
          patch.crewAssistantDirectors = crew.assistantDirectors;
          patch.crewSetAssistants = crew.setAssistants;
          fields.push("crew");
          if (!q.team?.trim()) {
            const label = formatTeamFromStructured({
              photographers: patch.crewPhotographers ?? 0,
              assistants: patch.crewAssistants ?? 0,
              videographers: patch.crewVideographers ?? 0,
              others: patch.crewOthers ?? 0,
              lightingTechnicians: patch.crewLightingTechnicians ?? 0,
              lightingAssistants: patch.crewLightingAssistants ?? 0,
              soundRecordists: patch.crewSoundRecordists ?? 0,
              soundAssistants: patch.crewSoundAssistants ?? 0,
              cameraAssistants: patch.crewCameraAssistants ?? 0,
              directors: patch.crewDirectors ?? 0,
              assistantDirectors: patch.crewAssistantDirectors ?? 0,
              setAssistants: patch.crewSetAssistants ?? 0,
            });
            if (label) patch.team = label.slice(0, 128);
          }
        }
      }
      if (needDuration) {
        const hoursForPkg =
          patch.shootHours != null
            ? Number(patch.shootHours)
            : q.shootHours != null
              ? Number(q.shootHours)
              : null;
        const pkg = resolveDurationPackage({
          durationPackage: null,
          shootHours: hoursForPkg,
        });
        if (pkg !== "unknown") {
          patch.durationPackage = pkg;
          fields.push("durationPackage");
        }
      }
    }

    if (fields.length === 0) {
      skippedNoSignal += 1;
      pushUnfillable(
        q,
        mode === "shot_count"
          ? "文字／項目無明確張數訊號"
          : "文字／項目無明確時數或人手訊號"
      );
      continue;
    }

    updated += 1;
    filled.push({
      id: q.id,
      quoteNumber: q.quoteNumber,
      status: q.status,
      fields,
    });
    if (!dryRun) {
      await db.update(quotes).set(patch).where(eq(quotes.id, q.id));
    }
  }

  return {
    updated,
    scanned: candidates.length,
    dryRun,
    filled: filled.slice(0, 50),
    skippedNoSignal,
    skippedAlreadyComplete,
    skippedDesign,
    skippedDraftOrOther: 0,
    unfillableSample,
    accuracyNote: emptyReport.accuracyNote,
  };
}

/**
 * Re-infer durationPackage after rule changes.
 * Runs structured backfill for remaining gaps when `alsoBackfill` is true.
 */
export async function refreshDurationPackageBackfill(opts?: {
  limit?: number;
  dryRun?: boolean;
  alsoBackfill?: boolean;
}) {
  const db = await getDb();
  const dryRun = !!opts?.dryRun;
  const limit = opts?.limit ?? 3000;
  const alsoBackfill = opts?.alsoBackfill !== false;

  const empty = {
    dryRun,
    scanned: 0,
    durationUpdated: 0,
    hoursUpdated: 0,
    changes: [] as Array<{
      id: number;
      quoteNumber: string;
      fields: string[];
      before: { shootHours: string | null; durationPackage: string | null };
      after: { shootHours: string | null; durationPackage: string | null };
    }>,
    backfill: null as Awaited<
      ReturnType<typeof backfillStructuredShootFields>
    > | null,
  };
  if (!db) return empty;

  const rows = await db
    .select({
      id: quotes.id,
      quoteNumber: quotes.quoteNumber,
      status: quotes.status,
      serviceType: quotes.serviceType,
      team: quotes.team,
      notes: quotes.notes,
      equipment: quotes.equipment,
      shootHours: quotes.shootHours,
      durationPackage: quotes.durationPackage,
    })
    .from(quotes)
    .where(
      and(
        inArray(quotes.status, ["accepted", "rejected"]),
        sql`CAST(${quotes.total} AS DECIMAL(12,2)) > 0`,
        pricingLearningStartCondition(),
        ...(PRICING_LEARNING_EXCLUDED_QUOTE_NUMBERS.size > 0
          ? [
              notInArray(
                quotes.quoteNumber,
                Array.from(PRICING_LEARNING_EXCLUDED_QUOTE_NUMBERS) as any
              ),
            ]
          : [])
      )
    )
    .orderBy(desc(quotes.updatedAt))
    .limit(limit);

  if (rows.length === 0) return empty;

  let durationUpdated = 0;
  const changes: typeof empty.changes = [];

  for (const q of rows) {
    if (!isPricingLearningQuoteNumber(q.quoteNumber)) continue;
    const mode = quotePricingMode(q.serviceType);
    if (mode !== "time_crew" || !isPricingLearningServiceType(q.serviceType)) {
      continue;
    }

    const beforeHours =
      q.shootHours != null && Number(q.shootHours) > 0
        ? Number(q.shootHours)
        : null;
    const beforePkg = (q.durationPackage ?? "").trim() || null;

    const nextPkg =
      beforeHours != null
        ? inferDurationPackageFromHours(beforeHours)
        : ("unknown" as const);
    const nextPkgStr = nextPkg === "unknown" ? null : nextPkg;

    if (
      !nextPkgStr ||
      nextPkgStr === beforePkg ||
      (beforeHours == null && beforePkg)
    ) {
      continue;
    }

    durationUpdated += 1;
    changes.push({
      id: q.id,
      quoteNumber: q.quoteNumber,
      fields: ["durationPackage"],
      before: {
        shootHours: q.shootHours ?? null,
        durationPackage: beforePkg,
      },
      after: {
        shootHours: q.shootHours ?? null,
        durationPackage: nextPkgStr,
      },
    });

    if (!dryRun) {
      await db
        .update(quotes)
        .set({ durationPackage: nextPkgStr })
        .where(eq(quotes.id, q.id));
    }
  }

  const backfill = alsoBackfill
    ? await backfillStructuredShootFields({ limit, dryRun })
    : null;

  return {
    dryRun,
    scanned: rows.length,
    durationUpdated,
    hoursUpdated: 0,
    changes: changes.slice(0, 80),
    backfill,
  };
}
