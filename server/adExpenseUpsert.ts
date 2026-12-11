/**
 * ad_expenses must be unique per (platform, year, month).
 * The historical select-then-insert upsert raced under concurrent sync and
 * produced sibling rows that SUM(amount) double-counted into dashboard adSpend.
 */

export type AdExpenseDedupeRow = {
  id: number;
  platform: string;
  year: number;
  month: number;
};

/** Keep the newest id per platform/year/month; return ids that should be deleted. */
export function adExpenseDuplicateIdsToDelete(
  rows: AdExpenseDedupeRow[]
): number[] {
  const best = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.platform}:${row.year}:${row.month}`;
    const prev = best.get(key);
    if (prev == null || row.id > prev) best.set(key, row.id);
  }
  const deleteIds: number[] = [];
  for (const row of rows) {
    const key = `${row.platform}:${row.year}:${row.month}`;
    if (best.get(key) !== row.id) deleteIds.push(row.id);
  }
  return deleteIds;
}
