import { createHash } from "node:crypto";

export type PricingPredictionScopeInput = {
  serviceType?: string | null;
  shotCount?: number | string | null;
  shootHours?: number | string | null;
  hours?: number | string | null;
  durationPackage?: string | null;
  leadSource?: string | null;
  currency?: string | null;
  [key: string]: unknown;
  items?: Array<{ description?: string | null; quantity?: number | string | null; category?: string | null; amount?: number | string | null; unitPrice?: number | string | null; isIncluded?: boolean }>;
};
const roleKeys = ["crewPhotographers", "crewAssistants", "crewVideographers", "crewOthers", "crewLightingTechnicians", "crewLightingAssistants", "crewSoundRecordists", "crewSoundAssistants", "crewCameraAssistants", "crewDirectors", "crewAssistantDirectors", "crewSetAssistants"] as const;
const positive = (x: unknown) => Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : null;
const clean = (x: unknown) => String(x ?? "").trim().replace(/\s+/g, " ").toLowerCase();
/** Excludes monetary choices; changing prices alone is the prediction's outcome. */
export function normalizePricingPredictionScope(input: PricingPredictionScopeInput) {
  return {
    serviceType: clean(input.serviceType),
    shotCount: positive(input.shotCount),
    hours: positive(input.shootHours ?? input.hours),
    durationPackage: clean(input.durationPackage),
    leadSource: clean(input.leadSource),
    currency: clean(input.currency || "HKD"),
    crew: roleKeys.map((key) => positive(input[key]) ?? 0),
    items: (input.items ?? []).map((item) => ({
      description: clean(item.description),
      quantity: positive(item.quantity) ?? 0,
      category: clean(item.category),
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
}
export function pricingPredictionScopeFingerprint(input: PricingPredictionScopeInput): string {
  return createHash("sha256").update(JSON.stringify(normalizePricingPredictionScope(input))).digest("hex");
}
export function pricingScopeCrewSize(input: PricingPredictionScopeInput): number | null {
  const count = roleKeys.reduce((sum, key) => sum + (positive(input[key]) ?? 0), 0);
  return count > 0 ? count : null;
}
