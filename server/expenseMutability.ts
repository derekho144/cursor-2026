/** Expenses synced from quote_costs must be changed via quoteCosts, not expenses CRUD. */
export function isSyncedQuoteCostExpense(
  quoteCostId: number | null | undefined
): boolean {
  return quoteCostId != null;
}
