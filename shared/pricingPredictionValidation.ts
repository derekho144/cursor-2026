export type PredictionValidationInput = {
  quoteId: number;
  quoteNumber: string;
  capturedAt: string;
  ruleVersion: string;
  status: string;
  predictedNet: number;
  baselineNet: number | null;
  actualNet: number | null;
  actualTotal: number | null;
  scopeMatches: boolean | null;
  outcomeRecorded: boolean;
  cost: number | null;
};
const round = (n: number) => Math.round(n * 10) / 10;
const mean = (values: number[]) => values.length ? round(values.reduce((s, n) => s + n, 0) / values.length) : null;
const finitePositive = (n: number | null): n is number => n != null && Number.isFinite(n) && n > 0;
/** Error denominator is actual accepted net photography fee, not AI's recycled estimate. */
export function summarizePredictionValidation(input: PredictionValidationInput[], ruleVersion: string) {
  const rows = input.map(row => {
    const evaluated = row.ruleVersion === ruleVersion && row.outcomeRecorded && row.scopeMatches === true && row.status === "accepted" && finitePositive(row.actualNet) && finitePositive(row.predictedNet);
    const errorPct = evaluated ? round((row.predictedNet - row.actualNet!) / row.actualNet! * 100) : null;
    const baselineErrorPct = evaluated && finitePositive(row.baselineNet) ? round((row.baselineNet - row.actualNet!) / row.actualNet! * 100) : null;
    // Recorded costs may be incomplete; this is NOT a certified full gross margin.
    const grossMarginPct = evaluated && row.cost != null && Number.isFinite(row.cost) && finitePositive(row.actualTotal) ? round((row.actualTotal - row.cost) / row.actualTotal * 100) : null;
    return {...row, errorPct, baselineErrorPct, grossMarginPct};
  });
  const current = rows.filter(row => row.ruleVersion === ruleVersion);
  const terminal = current.filter(row => row.outcomeRecorded && row.scopeMatches === true && (row.status === "accepted" || row.status === "rejected"));
  const accepted = terminal.filter(row => row.status === "accepted");
  const evaluated = accepted.filter(row => row.errorPct != null);
  const paired = evaluated.filter(row => row.baselineErrorPct != null);
  const pairedError = mean(paired.map(row => Math.abs(row.errorPct!)));
  const baselineError = mean(paired.map(row => Math.abs(row.baselineErrorPct!)));
  const costRows = evaluated.filter(row => row.grossMarginPct != null);
  const totalRevenue = costRows.reduce((sum, row) => sum + (row.actualTotal ?? 0), 0);
  const recordedCosts = costRows.reduce((sum, row) => sum + (row.cost ?? 0), 0);
  const improved = paired.length >= 8 && pairedError != null && baselineError != null && pairedError <= baselineError - 5;
  return {
    ruleVersion,
    totalSnapshots: current.length,
    previousVersionSnapshots: rows.length - current.length,
    evaluatedCount: evaluated.length,
    pairedComparisonCount: paired.length,
    acceptedCount: accepted.length,
    rejectedCount: terminal.length - accepted.length,
    acceptanceRate: terminal.length ? round(accepted.length / terminal.length * 100) : null,
    // Fair comparison: both model and baseline use exactly the same paired accepted rows.
    meanAbsoluteErrorPct: paired.length ? pairedError : mean(evaluated.map(row => Math.abs(row.errorPct!))),
    baselineMeanAbsoluteErrorPct: baselineError,
    within15Pct: evaluated.length ? round(evaluated.filter(row => Math.abs(row.errorPct!) <= 15).length / evaluated.length * 100) : null,
    within30Pct: evaluated.length ? round(evaluated.filter(row => Math.abs(row.errorPct!) <= 30).length / evaluated.length * 100) : null,
    costCoverageCount: costRows.length,
    grossMarginPct: totalRevenue > 0 ? round((totalRevenue - recordedCosts) / totalRevenue * 100) : null,
    improvementStatus: paired.length < 8 ? "新單樣本不足，尚未證明更準" : improved ? "同版本新單的配對價格偏差較基準低；仍需持續觀察" : "未證明優於固定基準，保留人工覆核",
    scopeMismatchCount: current.filter(row => row.scopeMatches === false).length,
    pendingCount: current.filter(row => !row.outcomeRecorded).length,
    costNote: "只計已記錄項目成本，未確認完整，不是完整毛利。",
    errorFormula: "(預測攝影淨額 − 已成交攝影淨額) ÷ 已成交攝影淨額 × 100%",
    rows,
  };
}
