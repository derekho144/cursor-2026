import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, getQuoteById } from "./db";
import { pricingPredictions, pricingPredictionOutcomes, quotes, quoteCosts } from "../drizzle/schema";
import { suggestPriceFromLearning } from "./pricingLearning";
import { PRICING_RULE_VERSION } from "../shared/pricingEngine";
import { PRICING_LEARNING_RULE_VERSION } from "../shared/pricingLearningConfig";
import { resolveLearningTotal } from "../shared/quoteLineItemKind";
import { normalizePricingPredictionScope, pricingPredictionScopeFingerprint, pricingScopeCrewSize, type PricingPredictionScopeInput } from "../shared/pricingPredictionScope";
import { summarizePredictionValidation } from "../shared/pricingPredictionValidation";

export type PreparedPricingPrediction = {
  capturedAt: Date;
  scopeFingerprint: string;
  inputJson: unknown;
  sampleQuoteIds: number[];
  ruleVersion: string;
  baselineNet: string | null;
  predictedNet: string | null;
  confidence: string;
  captureStatus: string;
};
const money = (n: unknown): string | null => Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n).toFixed(2) : null;

/** Compute BEFORE inserting the new quote. A terminal quote can never be backfilled. */
export async function prepareNewQuotePrediction(input: PricingPredictionScopeInput): Promise<PreparedPricingPrediction | null> {
  const status = String(input.status ?? "draft");
  if (status !== "draft" && status !== "sent") return null;
  if (String(input.currency ?? "HKD").toUpperCase() !== "HKD") return null;
  const capturedAt = new Date();
  const result = await suggestPriceFromLearning({
    serviceType: String(input.serviceType ?? "other"),
    hours: Number(input.shootHours ?? input.hours) > 0 ? Number(input.shootHours ?? input.hours) : null,
    shotCount: Number(input.shotCount) > 0 ? Number(input.shotCount) : null,
    crewSize: pricingScopeCrewSize(input),
    durationPackage: (input.durationPackage ?? null) as any,
    leadSource: input.leadSource ?? null,
    asOf: capturedAt,
    items: (input.items ?? []).map(item => ({description: String(item.description ?? ""), quantity: Number(item.quantity) || 0, category: item.category ?? null})),
  });
  return {
    capturedAt,
    scopeFingerprint: pricingPredictionScopeFingerprint(input),
    inputJson: normalizePricingPredictionScope(input),
    sampleQuoteIds: result.sampleQuoteIds ?? [],
    ruleVersion: result.ruleVersion ?? PRICING_RULE_VERSION,
    baselineNet: money(result.baseline?.mid),
    predictedNet: money(result.showSuggestion ? result.suggestion?.mid : null),
    confidence: result.confidence,
    captureStatus: status,
  };
}

export async function savePreparedQuotePrediction(quoteId: number, prediction: PreparedPricingPrediction | null): Promise<boolean> {
  if (!prediction) return false;
  const db = await getDb();
  if (!db) throw new Error("Pricing prediction database unavailable");
  // Unique quote_id prevents a retry or later edit from replacing the original.
  await db.insert(pricingPredictions).values({...prediction, quoteId});
  return true;
}

/** Compatibility entry; only call in new-quote creation, never from GET or editing. */
export async function captureNewQuotePrediction(quoteId: number, input: PricingPredictionScopeInput): Promise<void> {
  const prediction = await prepareNewQuotePrediction(input);
  await savePreparedQuotePrediction(quoteId, prediction);
}

/** Freeze the first accepted/rejected decision, before that sample can teach new work. */
export async function recordQuotePricingOutcome(quoteId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Pricing outcome database unavailable");
  const [prediction] = await db.select().from(pricingPredictions).where(eq(pricingPredictions.quoteId, quoteId)).limit(1);
  if (!prediction) return false; // Never invent a historical prediction.
  const [existing] = await db.select().from(pricingPredictionOutcomes).where(eq(pricingPredictionOutcomes.predictionId, prediction.id)).limit(1);
  if (existing) return true;
  const quote = await getQuoteById(quoteId);
  if (!quote || (quote.status !== "accepted" && quote.status !== "rejected")) return false;
  const learning = resolveLearningTotal({items: quote.items, quoteTotal: Number(quote.total)});
  const outcome = {
    predictionId: prediction.id,
    quoteId,
    observedAt: new Date(),
    status: quote.status,
    scopeMatches: prediction.scopeFingerprint === pricingPredictionScopeFingerprint(quote),
    actualNet: Math.max(0, learning.learningTotal).toFixed(2),
    actualTotal: Math.max(0, Number(quote.total)).toFixed(2),
  };
  // Read plus unique constraint is race-safe: a competing first outcome wins.
  try { await db.insert(pricingPredictionOutcomes).values(outcome); }
  catch (error) {
    const [winner] = await db.select().from(pricingPredictionOutcomes).where(eq(pricingPredictionOutcomes.predictionId, prediction.id)).limit(1);
    if (!winner) throw error;
  }
  return true;
}

/** Pure GET: no outcome backfill, no DDL, and no writes to financial records. */
export async function getPricingPredictionValidation() {
  const db = await getDb();
  if (!db) throw new Error("Pricing validation database unavailable");
  const evidence = await db.select({prediction: pricingPredictions, outcome: pricingPredictionOutcomes, quoteNumber: quotes.quoteNumber, currentStatus: quotes.status})
    .from(pricingPredictions)
    .leftJoin(pricingPredictionOutcomes, eq(pricingPredictionOutcomes.predictionId, pricingPredictions.id))
    .leftJoin(quotes, eq(quotes.id, pricingPredictions.quoteId))
    .orderBy(desc(pricingPredictions.capturedAt));
  const ids = evidence.map(row => row.prediction.quoteId);
  const costs = ids.length ? await db.select({quoteId: quoteCosts.quoteId, amount: quoteCosts.amount}).from(quoteCosts).where(inArray(quoteCosts.quoteId, ids)) : [];
  const costByQuote = new Map<number, number>();
  for (const row of costs) {
    const amount = Number(row.amount);
    if (Number.isFinite(amount) && amount >= 0) costByQuote.set(row.quoteId, (costByQuote.get(row.quoteId) ?? 0) + amount);
  }
  return summarizePredictionValidation(evidence.map(({prediction, outcome, quoteNumber, currentStatus}) => ({
    quoteId: prediction.quoteId,
    quoteNumber: quoteNumber ?? `#${prediction.quoteId}（已移除）`,
    capturedAt: prediction.capturedAt.toISOString(),
    ruleVersion: prediction.ruleVersion,
    status: outcome?.status ?? currentStatus ?? "deleted",
    predictedNet: Number(prediction.predictedNet) || 0,
    baselineNet: prediction.baselineNet == null ? null : Number(prediction.baselineNet),
    actualNet: outcome ? Number(outcome.actualNet) : null,
    actualTotal: outcome ? Number(outcome.actualTotal) : null,
    scopeMatches: outcome?.scopeMatches ?? null,
    outcomeRecorded: !!outcome,
    cost: costByQuote.get(prediction.quoteId) ?? null,
  })), PRICING_LEARNING_RULE_VERSION);
}
