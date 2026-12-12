/**
 * Pricing Learning — learn bid ranges from accepted quotes
 * Foundations: shoot type · hours · crew arrangement
 */
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { SERVICE_LABELS } from "@/lib/serviceLabels";
import { useState } from "react";
import { useLocation } from "wouter";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  GraduationCap,
  Clock,
  Users,
  Camera,
  Target,
  Loader2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  isPricingLearningServiceType,
  quotePricingMode,
} from "@shared/quotePricingMode";
import { DURATION_PACKAGE_OPTIONS } from "@shared/quoteDurationPackage";

function money(n: number) {
  return `HK$ ${n.toLocaleString("en-HK")}`;
}

function percent(n: number | null | undefined) {
  return n == null || !Number.isFinite(n) ? "—" : `${n.toLocaleString("zh-HK", { maximumFractionDigits: 1 })}%`;
}

const EXCLUSION_REASON_LABELS: Record<string, string> = {
  before_learning_start: "日期政策：早於學習起點",
  excluded_service_type: "服務政策：此服務不納入學習",
  manually_excluded_quote_number: "政策：報價編號已手動排除",
  edited_quote_self_sample: "自樣本保護：排除正在編輯的報價",
  future_created_at: "時間政策：開單日期晚於評估時間",
  future_shooting_date: "時間政策：拍攝日期尚未到",
  updated_after_as_of: "時間政策：更新晚於評估時間",
  prediction_after_as_of: "時間政策：預測保存晚於評估時間",
  outcome_after_as_of: "時間政策：成交結果晚於評估時間",
  invalid_as_of: "無法識別評估時間",
  invalid_created_at: "無法識別開單日期",
  invalid_updated_at: "無法識別更新日期",
  invalid_shooting_date: "無法識別拍攝日期",
  missing_prospective_accepted_outcome: "尚缺已接受結果的前瞻證據",
  prospective_outcome_not_accepted: "前瞻結果不是已接受成交",
  no_paid_learning_scope: "未有可學習的已收費範圍 · 需人手覆核",
  no_paid_photography_scope: "未有已收費攝影項目 · 需人手覆核",
  video_only_product_sample: "產品類只有錄影收費 · 需人手覆核服務範圍",
  workshop_only_product_sample: "產品類只有工作坊收費 · 需人手覆核服務範圍",
  ambiguous_paid_photography_quantity: "已收費攝影數量不明確 · 需人手覆核",
  structured_shot_count_conflicts_paid_photography_quantity: "交付張數與已收費攝影數量不符 · 需人手覆核",
  prospective_current_scope_changed: "目前報價範圍已變更 · 需人手覆核",
  prospective_scope_changed: "成交時範圍與原預測不符 · 需人手覆核",
  prospective_price_changed_after_outcome: "成交後價格已變更 · 需人手覆核",
};

function StatCard({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
}) {
  return (
    <div
      className="p-4 rounded"
      style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.12)" }}
    >
      <div className="flex items-center gap-2 mb-2">
        <Icon className="h-3.5 w-3.5" style={{ color: "#d4a843" }} />
        <div
          style={{
            fontSize: "0.58rem",
            letterSpacing: "0.15em",
            color: "#888",
            textTransform: "uppercase",
          }}
        >
          {label}
        </div>
      </div>
      <div className="text-xl font-light" style={{ color: "#e8e0d0" }}>
        {value}
      </div>
      {sub && (
        <div className="text-xs text-muted-foreground mt-1">{sub}</div>
      )}
    </div>
  );
}

function BucketTable({
  title,
  rows,
}: {
  title: string;
  rows: Array<{
    label: string;
    count: number;
    avg: number;
    p50: number;
    p25: number;
    p75: number;
  }>;
}) {
  const visible = rows.filter((r) => r.count > 0);
  return (
    <div
      className="rounded overflow-hidden"
      style={{ border: "1px solid rgba(212,168,67,0.12)" }}
    >
      <div
        className="px-4 py-3 text-xs"
        style={{
          background: "#111",
          color: "#d4a843",
          letterSpacing: "0.12em",
          textTransform: "uppercase",
        }}
      >
        {title}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr style={{ color: "#777", fontSize: "0.7rem" }}>
              <th className="text-left px-4 py-2 font-normal">分段</th>
              <th className="text-right px-4 py-2 font-normal">筆數</th>
              <th className="text-right px-4 py-2 font-normal">中位</th>
              <th className="text-right px-4 py-2 font-normal">平均</th>
              <th className="text-right px-4 py-2 font-normal">P25–P75</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground text-xs">
                  暫無足夠已標明資料（請在報價單填寫時數／人手）
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr
                  key={r.label}
                  style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}
                >
                  <td className="px-4 py-2.5" style={{ color: "#e8e0d0" }}>
                    {r.label}
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">
                    {r.count}
                  </td>
                  <td className="px-4 py-2.5 text-right" style={{ color: "#d4a843" }}>
                    {money(r.p50)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">
                    {money(r.avg)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground text-xs">
                    {money(r.p25)} – {money(r.p75)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function PricingLearning() {
  const [, setLocation] = useLocation();
  const [serviceType, setServiceType] = useState<string>("product");
  const [hours, setHours] = useState<string>("");
  const [crewSize, setCrewSize] = useState<string>("");
  const [shotCount, setShotCount] = useState<string>("");
  const [durationPackage, setDurationPackage] = useState<string>("");
  const [leadSource, setLeadSource] = useState<string>("");

  const pricingMode = quotePricingMode(serviceType);

  const { data: overview, isLoading } = trpc.pricingLearning.overview.useQuery(
    undefined,
    { refetchOnWindowFocus: false }
  );
  const validationQuery = trpc.pricingLearning.validation.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  const validation = validationQuery.data;
  const utils = trpc.useUtils();
  const backfillMutation = trpc.pricingLearning.backfillStructured.useMutation({
    onSuccess: (r) => {
      const unfillable = r.skippedNoSignal ?? 0;
      toast.success(
        r.dryRun
          ? `預覽：可高信心回填 ${r.updated} / ${r.scanned}（無訊號 ${unfillable}）`
          : `已回填 ${r.updated} / ${r.scanned} 筆（已接受＋已拒絕；無明確訊號 ${unfillable} 筆需人手）`
      );
      utils.pricingLearning.overview.invalidate();
      utils.pricingLearning.byServiceType.invalidate();
    },
    onError: (e) => toast.error(`回填失敗：${e.message}`),
  });
  const { data: detail, isLoading: detailLoading } =
    trpc.pricingLearning.byServiceType.useQuery(
      { serviceType: serviceType as any },
      { enabled: !!serviceType, refetchOnWindowFocus: false }
    );

  const hoursNum = hours.trim() ? Number(hours) : null;
  const crewNum = crewSize.trim() ? Number(crewSize) : null;
  const shotNum = shotCount.trim() ? Number(shotCount) : null;
  const { data: suggestion } = trpc.pricingLearning.suggest.useQuery(
    {
      serviceType: serviceType as any,
      hours: hoursNum && Number.isFinite(hoursNum) ? hoursNum : null,
      crewSize: crewNum && Number.isFinite(crewNum) ? crewNum : null,
      shotCount: shotNum && Number.isFinite(shotNum) ? shotNum : null,
      durationPackage:
        durationPackage === "hours" ||
        durationPackage === "half_day" ||
        durationPackage === "full_day" ||
        durationPackage === "multi_day"
          ? (durationPackage as any)
          : null,
      leadSource: leadSource || null,
    },
    { enabled: !!serviceType, refetchOnWindowFocus: false }
  );

  const typeOptions =
    overview?.byServiceType?.map((t) => t.serviceType) ??
    Object.keys(SERVICE_LABELS).filter((t) => isPricingLearningServiceType(t));

  const hoursChart =
    detail?.hoursBuckets
      ?.filter((b) => b.key !== "unknown" && b.count > 0)
      .map((b) => ({ name: b.label, 中位: b.p50, 平均: b.avg, 筆數: b.count })) ??
    [];

  if (isLoading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64 text-muted-foreground text-sm gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          分析已接受報價中…
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-8">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <GraduationCap className="h-5 w-5" style={{ color: "#d4a843" }} />
            <h1
              className="text-xl font-light"
              style={{ color: "#e8e0d0", letterSpacing: "0.08em" }}
            >
              定價學習
            </h1>
          </div>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {overview?.learningScopeNote ??
              "只計指定日期起：開單日或拍攝日任一達標即納入；兩者都早過起點嘅舊單唔作學習參考。"}
            「其他」服務類型不計入學習。新單請填齊時長套餐、時數／張數、人手；拒絕時填原因＋預算。
            出價會視乎詢價來源：優先用該平台（或 HelloToby＋PRO360 同層）已接受成交中位；樣本不足則用整體，唔做無證據折扣。
          </p>
        </div>

        {/* Overview */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard
            icon={Camera}
            label="已接受報價"
            value={String(overview?.acceptedCount ?? 0)}
            sub={`已拒絕 ${overview?.rejectedCount ?? 0} · 中位 ${money(overview?.overall.p50 ?? 0)}${
              overview?.overallRecentMid
                ? ` · 近況加權 ${money(overview.overallRecentMid)}`
                : ""
            }`}
          />
          <StatCard
            icon={Clock}
            label="有時數資料"
            value={`${overview?.coverage.withHours ?? 0}`}
            sub={`覆蓋 ${
              overview?.acceptedCount
                ? Math.round(
                    ((overview.coverage.withHours ?? 0) /
                      overview.acceptedCount) *
                      100
                  )
                : 0
            }% · 結構化 ${overview?.coverage.withStructuredHours ?? 0}`}
          />
          <StatCard
            icon={Users}
            label="有人手資料"
            value={`${overview?.coverage.withCrew ?? 0}`}
            sub={`覆蓋 ${
              overview?.acceptedCount
                ? Math.round(
                    ((overview.coverage.withCrew ?? 0) /
                      overview.acceptedCount) *
                      100
                  )
                : 0
            }% · 結構化 ${overview?.coverage.withStructuredCrew ?? 0}`}
          />
          <StatCard
            icon={Target}
            label="基本欄位完整度"
            value={`${overview?.dataQuality?.score ?? 0}%`}
            sub="只代表基本欄位齊全；不是價格預測準確率，100% 也不保證價格正確"
          />
        </div>

        <section className="p-4 rounded space-y-4" style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.18)" }}>
          <h2 className="text-sm" style={{ color: "#d4a843" }}>固定基線 → 同條件可比修正 → 新報價前瞻驗證</h2>
          <ol className="grid md:grid-cols-3 gap-3 text-xs text-muted-foreground">
            <li><strong className="text-foreground">1. 固定基線</strong><p className="mt-1">以版本化固定規則作起點，屬人工覆核參考，不是已學習可信價。</p></li>
            <li><strong className="text-foreground">2. 同條件可比修正</strong><p className="mt-1">只以同服務及可比拍攝範圍的歷史修正；隔離資料、未來成交及自身報價不作樣本。</p></li>
            <li><strong className="text-foreground">3. 新報價前瞻驗證</strong><p className="mt-1">新單建立時自動保存接受前原始預測、基線和規則版本；之後不回寫原預測，等真實結果再驗證。查閱建議不會建立快照。</p></li>
          </ol>
          {validationQuery.isLoading ? (
            <p className="text-xs text-muted-foreground" role="status">載入新報價驗證…</p>
          ) : validationQuery.isError ? (
            <p className="text-xs text-muted-foreground" role="alert">新報價驗證暫時未能載入；尚未證明更準。</p>
          ) : (
            <>
              <p className="text-xs" style={{ color: "#fbbf24" }}>
                {!validation?.ruleVersion || !validation.evaluatedCount || validation.meanAbsoluteErrorPct == null || validation.baselineMeanAbsoluteErrorPct == null
                  ? "尚未證明更準：暫無足夠同口徑新報價結果可與固定基線比較。"
                  : `後端驗證狀態：${validation.improvementStatus}；只代表已評估新單的結果，不保證下一張報價更準。`}
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard icon={Camera} label="新報價快照" value={String(validation?.totalSnapshots ?? 0)} sub={`規則 ${validation?.ruleVersion || "—"} · 待結果 ${validation?.pendingCount ?? 0}`} />
                <StatCard icon={Target} label="已評估成交" value={String(validation?.evaluatedCount ?? 0)} sub={`接受 ${validation?.acceptedCount ?? 0} · 拒絕 ${validation?.rejectedCount ?? 0} · 接受率 ${percent(validation?.acceptanceRate)}`} />
                <StatCard icon={Target} label="預測平均絕對誤差" value={percent(validation?.meanAbsoluteErrorPct)} sub={`同組固定基線 ${percent(validation?.baselineMeanAbsoluteErrorPct)}`} />
                <StatCard icon={Target} label="已記錄成本餘額比率" value={percent(validation?.grossMarginPct)} sub={`有成本記錄 ${validation?.costCoverageCount ?? 0} 筆；並非完整毛利`} />
              </div>
              <div className="text-xs text-muted-foreground space-y-1">
                <p>±15% 內 {percent(validation?.within15Pct)} · ±30% 內 {percent(validation?.within30Pct)} · 範圍不符 {validation?.scopeMismatchCount ?? 0}（排除評估）</p>
                <p>同組基線配對 {validation?.pairedComparisonCount ?? 0} 筆 · 舊版本快照 {validation?.previousVersionSnapshots ?? 0} 筆（不納入當期統計）。</p>
                <p>誤差＝（預測攝影淨額 − 已成交攝影淨額）／已成交攝影淨額 × 100%。模型與固定基線的平均絕對誤差只以同一組已接受配對樣本比較；拒單只計接受率，不計價格準確性。舊版本及已變更範圍不混入當期驗證。</p>
                <p>沒有基線配對時，模型誤差僅供單獨觀察，不能比較基線優劣；不足新單結果仍然尚未證明更準。</p>
                <p>成本只包括已記錄的報價成本；成本未確認完整，並非完整毛利。無成本記錄顯示「—」，不當作零成本。</p>
                <p>成本餘額以已成交全單淨額減已記錄成本計算，與上面的攝影淨額誤差口徑不同。{validation?.costNote}</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="text-muted-foreground">
                    <th className="text-left py-2 font-normal">新報價／預測保存時間</th><th className="text-left py-2 font-normal">狀態</th>
                    <th className="text-right py-2 font-normal">原預測淨額</th><th className="text-right py-2 font-normal">固定基線</th>
                    <th className="text-right py-2 font-normal">成交淨額</th><th className="text-right py-2 font-normal">誤差</th>
                    <th className="text-right py-2 font-normal">已記錄成本</th><th className="text-right py-2 font-normal">已記錄成本餘額／比率</th>
                  </tr></thead>
                  <tbody>
                    {(validation?.rows ?? []).length === 0 ? <tr><td colSpan={8} className="py-4 text-center text-muted-foreground">暫無新報價驗證資料；尚未證明更準。</td></tr> : (validation?.rows ?? []).map((row) => (
                      <tr key={`${row.quoteId}-${row.capturedAt}`} style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}>
                        <td className="py-2"><button type="button" className="text-left hover:underline" style={{ color: "#d4a843" }} onClick={() => setLocation(`/quotes/${row.quoteId}`)}>{row.quoteNumber}</button><div className="text-muted-foreground mt-0.5">{row.capturedAt}</div><div className="text-muted-foreground">{row.ruleVersion}{row.ruleVersion !== validation?.ruleVersion ? " · 舊版本（不納入）" : ""}{row.scopeMatches === false ? " · 範圍不符（不納入）" : ""}</div></td>
                        <td className="py-2 text-muted-foreground">{({ accepted: "已接受", rejected: "已拒絕", pending: "待結果", scope_mismatch: "範圍不符" } as Record<string, string>)[row.status] ?? row.status}</td>
                        <td className="py-2 text-right">{money(row.predictedNet)}</td><td className="py-2 text-right">{row.baselineNet == null ? "—" : money(row.baselineNet)}</td>
                        <td className="py-2 text-right">{row.status === "rejected" ? "—（拒絕，非成交）" : row.status !== "accepted" || row.actualNet == null ? "—" : money(row.actualNet)}</td><td className="py-2 text-right">{percent(row.errorPct)}</td>
                        <td className="py-2 text-right">{row.cost == null ? "—" : money(row.cost)}</td><td className="py-2 text-right">{row.cost == null || row.actualTotal == null || row.grossMarginPct == null ? "—" : `${money(row.actualTotal - row.cost)} / ${percent(row.grossMarginPct)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="p-4 rounded space-y-3" style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.18)" }}>
          <h2 className="text-sm" style={{ color: "#d4a843" }}>不納入學習（包括日期及服務政策） · {overview?.excludedQuoteCount ?? 0} 筆</h2>
          <p className="text-xs text-muted-foreground">日期、服務及排除政策不代表報價有錯；只有範圍不符、收費缺失或數量衝突等標記需人手覆核。此處為唯讀，不會修正、重新分類或改寫報價。總數使用後端全部筆數，僅顯示前 20 筆。</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-muted-foreground"><th className="text-left py-1 font-normal">報價</th><th className="text-left py-1 font-normal">服務類型</th><th className="text-left py-1 font-normal">不納入原因／覆核標記</th></tr></thead>
              <tbody>{(overview?.excludedQuotes ?? []).length === 0 ? <tr><td colSpan={3} className="py-3 text-muted-foreground">暫無不納入學習的報價資料。</td></tr> : (overview?.excludedQuotes ?? []).slice(0, 20).map((row) => (
                <tr key={row.id} style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}><td className="py-2"><button type="button" className="hover:underline" style={{ color: "#d4a843" }} onClick={() => setLocation(`/quotes/${row.id}`)}>{row.quoteNumber}</button></td><td className="py-2 text-muted-foreground">{SERVICE_LABELS[row.serviceType] ?? row.serviceType}</td><td className="py-2 text-muted-foreground">{row.reasons.map((reason) => EXCLUSION_REASON_LABELS[reason] ?? `其他不納入條件（${reason}）`).join("；")}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>

        {/* Data quality */}
        <div
          className="p-4 rounded space-y-3"
          style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.18)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="text-xs"
              style={{ color: "#d4a843", letterSpacing: "0.12em", textTransform: "uppercase" }}
            >
              基本欄位完整度 · 歷史 AI 對照（非前瞻驗證）
            </div>
            <button
              type="button"
              disabled={backfillMutation.isPending}
              onClick={() =>
                backfillMutation.mutate({ limit: 2000, dryRun: false })
              }
              className="text-xs px-3 py-1.5 rounded transition-opacity disabled:opacity-40"
              style={{
                border: "1px solid rgba(212,168,67,0.35)",
                color: "#d4a843",
                background: "rgba(212,168,67,0.08)",
              }}
            >
              {backfillMutation.isPending
                ? "回填中…"
                : "高信心回填（已接受＋已拒絕）"}
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs text-muted-foreground">
            <div>
              雙基礎齊全{" "}
              <span style={{ color: "#e8e0d0" }}>
                {overview?.coverage.withBothFundamentals ?? 0}
              </span>
            </div>
            <div>
              結構化雙齊{" "}
              <span style={{ color: "#e8e0d0" }}>
                {overview?.coverage.withStructuredBoth ?? 0}
              </span>
            </div>
            <div>
              缺基本欄位（後端全部筆數）{" "}
              <span style={{ color: "#e8e0d0" }}>
                {overview?.coverage.incompleteCount ?? 0}
              </span>
            </div>
            <div>
              時薪中位{" "}
              <span style={{ color: "#e8e0d0" }}>
                {overview?.pricePerHour
                  ? money(overview.pricePerHour.p50)
                  : "—"}
              </span>
              {overview?.pricePerHour ? "/h" : ""}
            </div>
          </div>
          {(overview?.monthlyAiAccuracy?.length ?? 0) > 0 && (
            <div className="pt-3 space-y-2">
              <p className="text-xs text-muted-foreground">此舊指標以目前全單報價對照已保存 AI 估價，百分比以 AI 估價為分母；不是實付價格、成本或接受前固定預測的準確率。已拒絕報價的對照亦不是成交結果。</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs" style={{ color: "#d4a843", letterSpacing: "0.08em" }}>
                  歷史 AI 對照 · 按拍攝月（無拍攝日則開單月）
                </div>
                <div className="text-[10px] text-muted-foreground">
                  目前全單報價對照已保存 AI 估價；非接受前固定預測，不證明更準
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={overview?.monthlyAiAccuracy ?? []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="month" tick={{ fill: "#888", fontSize: 10 }} />
                    <YAxis unit="%" tick={{ fill: "#888", fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ background: "#111", border: "1px solid rgba(212,168,67,0.3)", fontSize: 11 }}
                      formatter={(value: number, name: string, item: { payload?: { pairedCount?: number } }) => [
                        `${value}%${name === "平均絕對誤差" ? `（${item.payload?.pairedCount ?? 0} 筆）` : ""}`,
                        name,
                      ]}
                    />
                    <Line type="monotone" dataKey="avgAbsErrorPct" name="平均絕對誤差" stroke="#d4a843" strokeWidth={2} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="within15Rate" name="±15% 內比例" stroke="#7cb9a7" strokeWidth={2} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr style={{ color: "#777" }}><th className="text-left py-1 font-normal">月份</th><th className="text-right py-1 font-normal">樣本</th><th className="text-right py-1 font-normal">平均絕對誤差</th><th className="text-right py-1 font-normal">±15% 內</th></tr></thead>
                  <tbody>{(overview?.monthlyAiAccuracy ?? []).map((r) => (
                    <tr key={r.month} style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}>
                      <td className="py-1.5" style={{ color: "#e8e0d0" }}>{r.month}</td>
                      <td className="py-1.5 text-right text-muted-foreground">{r.pairedCount}</td>
                      <td className="py-1.5 text-right" style={{ color: "#d4a843" }}>{r.avgAbsErrorPct}%</td>
                      <td className="py-1.5 text-right text-muted-foreground">{r.within15Rate}%{r.pairedCount < 5 ? " · 低樣本" : ""}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </div>
          )}
          <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
            {(overview?.dataQuality?.tips ?? []).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          {(overview?.dataQuality?.incomplete?.length ?? 0) > 0 && (
            <div className="overflow-x-auto pt-1">
              <p className="text-xs text-muted-foreground mb-2">缺基本欄位共 {overview?.coverage.incompleteCount ?? 0} 筆（後端全部筆數）；下表僅顯示最多 16 筆，不以列表長度作總數。</p>
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ color: "#777" }}>
                    <th className="text-left py-1 font-normal">缺資料報價</th>
                    <th className="text-left py-1 font-normal">狀態</th>
                    <th className="text-left py-1 font-normal">客戶</th>
                    <th className="text-right py-1 font-normal">金額</th>
                    <th className="text-left py-1 font-normal">缺</th>
                  </tr>
                </thead>
                <tbody>
                  {overview!.dataQuality.incomplete.slice(0, 16).map((r) => (
                    <tr
                      key={r.id}
                      className="cursor-pointer hover:bg-white/[0.03]"
                      onClick={() => setLocation(`/quotes/${r.id}`)}
                    >
                      <td className="py-1.5" style={{ color: "#d4a843" }}>
                        {r.quoteNumber}
                      </td>
                      <td className="py-1.5 text-muted-foreground">
                        {(r as { status?: string }).status === "rejected"
                          ? "已拒絕"
                          : "已接受"}
                      </td>
                      <td className="py-1.5" style={{ color: "#e8e0d0" }}>
                        {r.clientName}
                      </td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {money(r.total)}
                        {"quoteTotal" in r &&
                          typeof (r as { quoteTotal?: number }).quoteTotal ===
                            "number" &&
                          Number((r as { quoteTotal?: number }).quoteTotal) >
                            Number(r.total) + 1 && (
                            <div className="text-[10px] opacity-70">
                              全單{" "}
                              {money(
                                Number(
                                  (r as { quoteTotal?: number }).quoteTotal
                                )
                              )}
                            </div>
                          )}
                      </td>
                      <td className="py-1.5 text-muted-foreground">
                        {[
                          r.missingHours ? "時數" : null,
                          r.missingCrew ? "人手" : null,
                          (r as { missingShots?: boolean }).missingShots
                            ? "張數"
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Win-rate analytics */}
        {(overview as any)?.winAnalytics && (
          <div
            className="p-4 rounded space-y-3"
            style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.18)" }}
          >
            <div
              className="text-xs"
              style={{ color: "#d4a843", letterSpacing: "0.12em", textTransform: "uppercase" }}
            >
              歷史接受率 · 時長套餐 · 拒絕原因相關性
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs text-muted-foreground">
              <div>
                整體歷史接受率{" "}
                <span style={{ color: "#e8e0d0" }}>
                  {(overview as any).winAnalytics.overall?.winPct ?? "—"}%
                </span>
                <span className="ml-1">
                  （{(overview as any).winAnalytics.overall?.accepted}/
                  {(overview as any).winAnalytics.overall?.decided}）
                </span>
              </div>
              <div>
                活動攝影歷史接受率{" "}
                <span style={{ color: "#e8e0d0" }}>
                  {(overview as any).winAnalytics.corporateEvent?.winPct ?? "—"}%
                </span>
              </div>
              <div>
                時數類歷史接受率{" "}
                <span style={{ color: "#e8e0d0" }}>
                  {(overview as any).winAnalytics.timeCrew?.winPct ?? "—"}%
                </span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {(overview as any).winAnalytics.tip}
            </p>
            <p className="text-xs text-muted-foreground">以下只反映歷史相關性，不能證明價格造成拒單，亦不能推斷降價會提高接受率。</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ color: "#777" }}>
                    <th className="text-left py-1 font-normal">時長套餐</th>
                    <th className="text-right py-1 font-normal">勝率</th>
                    <th className="text-right py-1 font-normal">成交／決標</th>
                    <th className="text-right py-1 font-normal">成交均價</th>
                    <th className="text-right py-1 font-normal">拒單均價</th>
                  </tr>
                </thead>
                <tbody>
                  {((overview as any).winAnalytics.byDuration ?? []).map(
                    (d: any) => (
                      <tr key={d.key}>
                        <td className="py-1.5" style={{ color: "#e8e0d0" }}>
                          {d.label}
                        </td>
                        <td className="py-1.5 text-right" style={{ color: "#d4a843" }}>
                          {d.winPct != null ? `${d.winPct}%` : "—"}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          {d.accepted}/{d.decided}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          {d.avgAccepted != null ? money(d.avgAccepted) : "—"}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          {d.avgRejected != null ? money(d.avgRejected) : "—"}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto pt-1">
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ color: "#777" }}>
                    <th className="text-left py-1 font-normal">拒絕原因（歸類）</th>
                    <th className="text-right py-1 font-normal">筆數</th>
                    <th className="text-right py-1 font-normal">平均報價</th>
                    <th className="text-left py-1 font-normal">學習標記</th>
                  </tr>
                </thead>
                <tbody>
                  {((overview as any).winAnalytics.byRejectReason ?? [])
                    .slice(0, 10)
                    .map((r: any) => (
                      <tr key={r.label}>
                        <td className="py-1.5" style={{ color: "#e8e0d0" }}>
                          {r.label}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          {r.count}
                        </td>
                        <td className="py-1.5 text-right text-muted-foreground">
                          {money(r.avgTotal)}
                        </td>
                        <td className="py-1.5 text-muted-foreground">
                          {r.priceRelated ? "歷史價格相關（非因果）" : "其他歷史原因"}
                          {r.withBudget ? ` · 有預算 ${r.withBudget}` : ""}
                          {r.withCompetitor
                            ? ` · 有對手價 ${r.withCompetitor}`
                            : ""}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Service type ranking */}
        <div
          className="rounded overflow-hidden"
          style={{ border: "1px solid rgba(212,168,67,0.12)" }}
        >
          <div
            className="px-4 py-3 text-xs"
            style={{
              background: "#111",
              color: "#d4a843",
              letterSpacing: "0.12em",
              textTransform: "uppercase",
            }}
          >
            按拍攝類型 · 已接受成交
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ color: "#777", fontSize: "0.7rem" }}>
                  <th className="text-left px-4 py-2 font-normal">拍攝類型</th>
                  <th className="text-right px-4 py-2 font-normal">筆數</th>
                  <th className="text-right px-4 py-2 font-normal">中位價</th>
                  <th className="text-right px-4 py-2 font-normal">P25–P75</th>
                  <th className="text-right px-4 py-2 font-normal">時數標明</th>
                  <th className="text-right px-4 py-2 font-normal">人手標明</th>
                </tr>
              </thead>
              <tbody>
                {(overview?.byServiceType ?? []).map((row) => (
                  <tr
                    key={row.serviceType}
                    className="cursor-pointer hover:bg-white/[0.03]"
                    style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}
                    onClick={() => setServiceType(row.serviceType)}
                  >
                    <td className="px-4 py-2.5" style={{ color: "#e8e0d0" }}>
                      {SERVICE_LABELS[row.serviceType] ?? row.serviceType}
                      {serviceType === row.serviceType && (
                        <span
                          className="ml-2 text-[10px]"
                          style={{ color: "#d4a843" }}
                        >
                          ● 已選
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {row.count}
                    </td>
                    <td
                      className="px-4 py-2.5 text-right"
                      style={{ color: "#d4a843" }}
                    >
                      {money(row.p50)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground text-xs">
                      {money(row.p25)} – {money(row.p75)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {row.withHours}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {row.withCrew}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Suggestor */}
        <div
          className="p-4 md:p-5 rounded space-y-4"
          style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.18)" }}
        >
          <div
            className="text-xs"
            style={{ color: "#d4a843", letterSpacing: "0.12em", textTransform: "uppercase" }}
          >
            出價建議（依歷史成交）
          </div>
          {suggestion?.baseline && (
            <div className="rounded p-3 text-xs space-y-1" style={{ background: "rgba(212,168,67,0.06)", border: "1px solid rgba(212,168,67,0.15)" }}>
              <div style={{ color: "#d4a843" }}>固定基線 · 人工覆核參考（非學習可信價）</div>
              <div>{money(suggestion.baseline.mid)}{suggestion.baseline.unitPrice == null ? "" : ` · 單價 ${money(suggestion.baseline.unitPrice)}`} · {suggestion.baseline.kind} · 規則 {suggestion.baseline.ruleVersion}</div>
              <p className="text-muted-foreground">{suggestion.confidence === "none" ? "可比成交不足，尚無已驗證學習修正。" : "歷史修正只屬參考，仍須透過新報價結果驗證。"}成本未確認完整，並非完整毛利；未知成本不能視為零成本。</p>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">拍攝類型</div>
              <Select value={serviceType} onValueChange={setServiceType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {typeOptions.map((t) => (
                    <SelectItem key={t} value={t}>
                      {SERVICE_LABELS[t] ?? t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">詢價來源</div>
              <Select
                value={leadSource || "none"}
                onValueChange={(v) => setLeadSource(v === "none" ? "" : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="不指定" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不指定（整體）</SelectItem>
                  <SelectItem value="HelloToby">HelloToby</SelectItem>
                  <SelectItem value="PRO360">PRO360</SelectItem>
                  <SelectItem value="Google">Google</SelectItem>
                  <SelectItem value="FreelanceHunter">FreelanceHunter</SelectItem>
                  <SelectItem value="Organic">Organic</SelectItem>
                  <SelectItem value="AI">AI</SelectItem>
                  <SelectItem value="Referral">朋友介紹</SelectItem>
                  <SelectItem value="Website">Website</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              {pricingMode === "shot_count" ? (
                <>
                  <div className="text-xs text-muted-foreground mb-1.5">張數（可選）</div>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="例如 20"
                    value={shotCount}
                    onChange={(e) => setShotCount(e.target.value)}
                  />
                </>
              ) : (
                <>
                  <div className="text-xs text-muted-foreground mb-1.5">時長套餐</div>
                  <Select
                    value={durationPackage || "none"}
                    onValueChange={(v) =>
                      setDurationPackage(v === "none" ? "" : v)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="可選" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不指定</SelectItem>
                      {DURATION_PACKAGE_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="text-xs text-muted-foreground mb-1.5 mt-2">時數（可選）</div>
                  <Input
                    type="number"
                    min={0.5}
                    step={0.5}
                    placeholder="例如 4"
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                  />
                </>
              )}
            </div>
            <div>
              {pricingMode === "shot_count" ? (
                <div className="text-xs text-muted-foreground pt-6">
                  產品類以張數計價
                  {detailLoading
                    ? " · 正在載入所選服務…"
                    : detail?.pricePerShot
                      ? ` · ${SERVICE_LABELS[serviceType] ?? serviceType} 歷史每張中位 ${money(detail.pricePerShot.p50)}`
                      : " · 所選服務暫無每張價格資料"}
                </div>
              ) : (
                <>
                  <div className="text-xs text-muted-foreground mb-1.5">人手人數（可選）</div>
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="例如 2"
                    value={crewSize}
                    onChange={(e) => setCrewSize(e.target.value)}
                  />
                </>
              )}
            </div>
            <div className="flex flex-col justify-end">
              {suggestion?.confidenceLabel && (
                <div
                  className="text-xs mb-1.5"
                  style={{
                    color:
                      suggestion.confidence === "trusted"
                        ? "#86efac"
                        : suggestion.confidence === "usable"
                          ? "#d4a843"
                          : suggestion.confidence === "advisory"
                            ? "#fbbf24"
                            : "#999",
                  }}
                >
                  {suggestion.confidenceLabel}
                  {suggestion.trustProgress
                    ? ` · ${suggestion.trustProgress.accepted}/${suggestion.trustProgress.needForTrusted} 筆`
                    : ""}
                </div>
              )}
              {suggestion?.showSuggestion && suggestion.confidence !== "none" && suggestion.suggestion ? (
                <div>
                  <div className="text-xs text-muted-foreground">可比成交參考中位</div>
                  <div className="text-2xl font-light" style={{ color: "#d4a843" }}>
                    {money(suggestion.suggestion.mid)}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    低 {money(suggestion.suggestion.low)} · 高{" "}
                    {money(suggestion.suggestion.high)}
                  </div>
                  {suggestion.winRate?.winPct != null && (
                    <div className="text-xs text-muted-foreground mt-1">
                      歷史接受率 {suggestion.winRate.winPct}%
                      {suggestion.platformWinRate?.winPct != null
                        ? ` · 該平台 ${suggestion.platformWinRate.winPct}%`
                        : ""}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-muted-foreground">
                  {suggestion?.note ?? "載入中…"}
                </div>
              )}
            </div>
          </div>
          {suggestion?.showSuggestion && suggestion.confidence !== "none" && suggestion.packages && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
              {[
                suggestion.packages.essential,
                suggestion.packages.standard,
                suggestion.packages.coverage,
              ].map((pkg) => (
                <div
                  key={pkg.label}
                  className="p-3 rounded"
                  style={{ background: "rgba(0,0,0,0.35)" }}
                >
                  <div className="text-muted-foreground">{pkg.label}</div>
                  <div className="text-lg" style={{ color: "#d4a843" }}>
                    {money(pkg.mid)}
                  </div>
                  <div className="text-muted-foreground mt-1">{pkg.note}</div>
                </div>
              ))}
            </div>
          )}
          {suggestion?.leadSourceContext?.note && (
            <div className="text-xs" style={{ color: "rgba(212,168,67,0.85)" }}>
              {suggestion.leadSourceContext.note}
            </div>
          )}
          {suggestion?.note && suggestion.suggestion && (
            <div className="text-xs text-muted-foreground">{suggestion.note}</div>
          )}
          {suggestion?.ruleVersion && <p className="text-xs text-muted-foreground">規則 {suggestion.ruleVersion} · 可比報價 ID：{suggestion.sampleQuoteIds.join("、") || "無"}。歷史接受率只是相關性，不代表採用此價格就會成交。</p>}
        </div>

        {/* Detail for selected type */}
        <div className="space-y-4">
          <h2 className="text-sm" style={{ color: "#e8e0d0" }}>
            {SERVICE_LABELS[serviceType] ?? serviceType} ·{" "}
            {pricingMode === "shot_count" ? "張數分析" : "時數 × 人手分析"}
            {detailLoading && (
              <Loader2 className="inline h-3.5 w-3.5 ml-2 animate-spin text-muted-foreground" />
            )}
          </h2>

          {hoursChart.length > 0 && (
            <div
              className="p-4 rounded h-64"
              style={{ background: "#0f0f0f", border: "1px solid rgba(212,168,67,0.12)" }}
            >
              <div className="text-xs text-muted-foreground mb-3">按時數分段 · 成交價</div>
              <ResponsiveContainer width="100%" height="85%">
                <BarChart data={hoursChart}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: "#888", fontSize: 11 }} />
                  <YAxis tick={{ fill: "#888", fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      background: "#111",
                      border: "1px solid rgba(212,168,67,0.3)",
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="中位" fill="#d4a843" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="平均" fill="#555" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            {pricingMode === "shot_count" ? (
              <BucketTable
                title="按張數"
                rows={(detail as any)?.shotBuckets ?? []}
              />
            ) : (
              <>
                <BucketTable
                  title="按時數"
                  rows={detail?.hoursBuckets ?? []}
                />
                <BucketTable
                  title="按人手安排"
                  rows={detail?.crewBuckets ?? []}
                />
              </>
            )}
          </div>

          {(detail?.cross?.length ?? 0) > 0 && (
            <div
              className="rounded overflow-hidden"
              style={{ border: "1px solid rgba(212,168,67,0.12)" }}
            >
              <div
                className="px-4 py-3 text-xs"
                style={{
                  background: "#111",
                  color: "#d4a843",
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                }}
              >
                時數 × 人手交叉（有資料嘅組合）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr style={{ color: "#777", fontSize: "0.7rem" }}>
                      <th className="text-left px-4 py-2 font-normal">時數</th>
                      <th className="text-left px-4 py-2 font-normal">人手</th>
                      <th className="text-right px-4 py-2 font-normal">筆數</th>
                      <th className="text-right px-4 py-2 font-normal">中位</th>
                      <th className="text-right px-4 py-2 font-normal">平均</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail!.cross.slice(0, 12).map((c) => (
                      <tr
                        key={`${c.hoursBucket}-${c.crewBucket}`}
                        style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}
                      >
                        <td className="px-4 py-2" style={{ color: "#e8e0d0" }}>
                          {c.hoursLabel}
                        </td>
                        <td className="px-4 py-2 text-muted-foreground">
                          {c.crewLabel}
                        </td>
                        <td className="px-4 py-2 text-right text-muted-foreground">
                          {c.count}
                        </td>
                        <td
                          className="px-4 py-2 text-right"
                          style={{ color: "#d4a843" }}
                        >
                          {money(c.p50)}
                        </td>
                        <td className="px-4 py-2 text-right text-muted-foreground">
                          {money(c.avg)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div
            className="rounded overflow-hidden"
            style={{ border: "1px solid rgba(212,168,67,0.12)" }}
          >
            <div
              className="px-4 py-3 text-xs"
              style={{
                background: "#111",
                color: "#d4a843",
                letterSpacing: "0.12em",
                textTransform: "uppercase",
              }}
            >
              近期同類（已接受＋已拒絕，最多 40 筆）
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ color: "#777", fontSize: "0.7rem" }}>
                    <th className="text-left px-4 py-2 font-normal">報價</th>
                    <th className="text-left px-4 py-2 font-normal">狀態</th>
                    <th className="text-left px-4 py-2 font-normal">客戶</th>
                    <th className="text-right px-4 py-2 font-normal">金額</th>
                    <th className="text-left px-4 py-2 font-normal">時數</th>
                    <th className="text-left px-4 py-2 font-normal">人手</th>
                    <th className="text-right px-4 py-2 font-normal">歷史 AI／全單價偏差</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.recent ?? []).length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-6 text-center text-muted-foreground text-xs"
                      >
                        此類型暫無已接受／已拒絕報價
                      </td>
                    </tr>
                  ) : (
                    detail!.recent.map((r) => (
                      <tr
                        key={r.id}
                        className="cursor-pointer hover:bg-white/[0.03]"
                        style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}
                        onClick={() => setLocation(`/quotes/${r.id}`)}
                      >
                        <td className="px-4 py-2.5" style={{ color: "#d4a843" }}>
                          {r.quoteNumber}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground">
                          {(r as { status?: string }).status === "rejected"
                            ? "已拒絕"
                            : "已接受"}
                        </td>
                        <td className="px-4 py-2.5" style={{ color: "#e8e0d0" }}>
                          {r.clientName}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {money(r.total)}
                          {"quoteTotal" in r &&
                            typeof (r as { quoteTotal?: number }).quoteTotal ===
                              "number" &&
                            Number((r as { quoteTotal?: number }).quoteTotal) >
                              Number(r.total) + 1 && (
                              <div className="text-[10px] text-muted-foreground">
                                全單{" "}
                                {money(
                                  Number(
                                    (r as { quoteTotal?: number }).quoteTotal
                                  )
                                )}
                              </div>
                            )}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground text-xs">
                          {r.hours != null ? `${r.hours}h` : r.hoursLabel}
                          {r.hoursSource === "structured" ? " ★" : ""}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground text-xs">
                          {r.crewLabel}
                          {r.crewSource === "structured" ? " ★" : ""}
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs text-muted-foreground">
                          {r.accuracyPct == null
                            ? "—"
                            : `${r.accuracyPct > 0 ? "+" : ""}${r.accuracyPct}%`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div
          className="text-xs text-muted-foreground p-3 rounded"
          style={{ background: "rgba(212,168,67,0.06)", border: "1px solid rgba(212,168,67,0.12)" }}
        >
          學習起點：{overview?.learningStartLabel ?? "—"}（香港時間）— 開單日或拍攝日達標即計；兩者都早過起點先唔計。
          建議價門檻：≥8 筆先顯示；≥15 筆＋結構化≥50%「可參考」；≥25 筆＋結構化≥70%「較可信」。
          新單請填齊結構化欄位；回填只處理起點達標嘅報價。
        </div>
      </div>
    </DashboardLayout>
  );
}
