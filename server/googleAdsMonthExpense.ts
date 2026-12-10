/**
 * Persist one Google Ads calendar-month cost into ad_expenses.
 *
 * Previously sync skipped months with totalCostHKD === 0, so a later API
 * result of $0 (credit/refund to zero, paused empty month, wrong account)
 * left stale positive spend in the ledger while the sync was marked success.
 * Dashboard SUM(ad_expenses.amount) then understated netProfit.
 */
import {
  deleteAdExpense,
  getAdExpenses,
  upsertAdExpense,
} from "./db";

export type GoogleAdsMonthExpenseInput = {
  year: number;
  month: number;
  totalCostHKD: number;
  totalImpressions?: number;
  totalClicks?: number;
};

/** Pure decision helper for tests. */
export function decideGoogleAdsMonthExpenseAction(
  totalCostHKD: number,
  existingPositiveSpend: boolean
): "upsert" | "clear" | "noop" {
  const amount = Math.round(totalCostHKD * 100) / 100;
  if (amount > 0) return "upsert";
  if (existingPositiveSpend) return "clear";
  return "noop";
}

/**
 * Upsert when API reports spend; clear existing positive rows when API reports $0.
 * Does not insert brand-new $0 rows for months that never had spend.
 * @returns true if the ledger was written or cleared
 */
export async function applyGoogleAdsMonthExpense(
  input: GoogleAdsMonthExpenseInput
): Promise<boolean> {
  const platform = "google_ads" as const;
  const amount = Math.round(input.totalCostHKD * 100) / 100;
  const existing = await getAdExpenses({
    platform,
    year: input.year,
    month: input.month,
  });
  const existingPositiveSpend = existing.some((row) => Number(row.amount) > 0);
  const action = decideGoogleAdsMonthExpenseAction(
    input.totalCostHKD,
    existingPositiveSpend
  );

  if (action === "upsert") {
    await upsertAdExpense({
      platform,
      year: input.year,
      month: input.month,
      amount: String(amount),
      currency: "HKD",
      impressions:
        input.totalImpressions && input.totalImpressions > 0
          ? input.totalImpressions
          : undefined,
      clicks:
        input.totalClicks && input.totalClicks > 0
          ? input.totalClicks
          : undefined,
      isAutoSynced: 1,
    });
    return true;
  }

  if (action === "clear") {
    // Delete every matching row (including TOCTOU siblings) so SUM cannot keep ghost spend.
    for (const row of existing) {
      if (Number(row.amount) > 0) {
        await deleteAdExpense(row.id);
      }
    }
    return true;
  }

  return false;
}
