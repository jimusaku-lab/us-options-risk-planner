import type { RiskWarning, StockTransferEvent, TradeSimulation, WheelCycle, WorkflowTask } from "@/types/domain";
import type { AccountInputs, WorkspaceMode } from "@/store/useOptionsStore";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Pencil, Trash2, LineChart } from "lucide-react";
import { AccountExpiryPayoffDialog } from "./AccountExpiryPayoffDialog";
import { calculateDenominators, getPrimaryDenominator } from "@/domain/denominators";
import { calculateDashboardPremiumDisplay } from "@/domain/dashboardDisplay";
import { calculateCurrentPositionEstimate, getSyntheticPutAssignmentPolicy } from "@/domain/currentPositionEstimate";
import { getCompositeOptionLifecycle, isCompositeOptionStrategy } from "@/domain/compositeOptionPosition";
import { resolveEffectiveCoveredCallSimulation } from "@/domain/coveredCallCoverage";
import { getJournalStatusLabel, getJournalStatusTone } from "@/domain/entryRationaleJournal";
import { calculateHistoryPerformance } from "@/domain/historyPerformance";
import { generateRiskWarnings } from "@/domain/riskRules";
import { getStatusLabel, getStrategyLabel } from "@/domain/strategyLabels";
import { getPrimaryWorkflowTask, getWorkflowTasks } from "@/domain/workflowTasks";
import { isPendingSaxoStockAcquisition } from "@/domain/saxoAssignmentState";
import { PendingAcquisitionCard } from "@/components/wheel/PendingAcquisitionCard";
import { projectHoldings, stockObservationIdentity, type HoldingsCoverage } from "@/domain/holdingsProjection";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { findRegisteredHolding } from "@/components/wheel/registeredHoldingView";
import { getClosedSyntheticLegHistoryItems, getOptionCloseCompletion, getOptionLegCloseProgress, type ClosedSyntheticLegHistoryItem } from "@/domain/optionCloseExecutions";
import { formatJPY, formatPct, formatUSD } from "@/lib/format";
import type { FxQuote } from "@/lib/marketData";
import { formatCurrentEstimateFxEvidence } from "@/domain/currentEstimateFx";
import { formatCurrentPriceStrikeDifference, formatCurrentPriceStrikePercent, getCurrentPriceStrikeDisplay } from "@/domain/currentPriceStrikeDisplay";
import { getBulkApplicableTargetIds, getBulkOptionPricePreviewCounts, type CurrentOptionPricePreviewRow, type CurrentStockPricePreviewRow } from "@/domain/bulkOptionPrice";
import { parentPriceBasis, valuationProblem } from "@/domain/saxoValuation";
import { projectPriceAdoption } from "@/domain/priceAdoptionProjection";
import { getSaxoExitOrderReviews, type SaxoApiOrderSnapshot } from "@/features/saxo/saxoAccountSync";
import { calculateBearPutSpreadEstimate, getBearPutSpreadLifecycle } from "@/domain/bearPutSpread";
import { calculateVerticalSpreadEstimate, getVerticalSpreadDefinition } from "@/domain/verticalSpread";
import { calculateHistoryCashflowDisplay } from "@/domain/historyCashflowDisplay";
import { spreadEntryBasis } from "@/domain/spreadCashflows";
import { calculatePositionBasisEvaluation } from "@/domain/positionBasisEvaluation";
import { diagnosePriceUpdate, type PriceUpdateAdoption, type PriceUpdateDiagnostic } from "@/domain/priceUpdateDiagnostic";
import { BasisMetric, PositionBasisCard, formatBasisAmount } from "./PositionBasisCard";
import { resolveCloseCommissionUSD } from "@/domain/closeCommissionStandard";
import { needsOptionEntryConfirmation } from "@/domain/optionEntryExecutions";
import { aggregateDashboardReferenceProfit } from "@/domain/dashboardReferenceProfitTotal";

function formatObservationTime(value?: string): string {
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) return "未確認";
  return `${new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(new Date(value))}（日本時間）`;
}
const statusClassName = {
  planned: "bg-sky-100 text-sky-800",
  entry_confirmation: "bg-amber-100 text-amber-800",
  open: "bg-emerald-100 text-emerald-800",
  closed: "bg-slate-200 text-slate-700",
  assigned: "bg-violet-100 text-violet-800",
  expired: "bg-amber-100 text-amber-800",
};

const endedStatuses = new Set(["closed", "assigned", "expired"]);

function formatSignedUSD(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${formatUSD(Math.abs(value))}`;
}

function formatRealizedUSD(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${formatUSD(Math.abs(value))}`;
}

function CurrentEstimateMetric({ label, annualizedReturnPct, profitLabel = "概算損益", profitAmount, profitPct, note, missingReason, showAnnual = true, children }: {
  label: string; annualizedReturnPct?: number; profitLabel?: string; profitAmount?: string; profitPct?: number; note?: string; missingReason?: string; showAnnual?: boolean; children?: ReactNode;
}) {
  const tone = annualizedReturnPct !== undefined ? annualizedReturnPct >= 0 ? "text-emerald-700" : "text-red-700" : profitPct !== undefined ? profitPct >= 0 ? "text-emerald-700" : "text-red-700" : "text-slate-500";
  return <span className="block" data-testid="current-estimate-metric">
    <span className="block text-[11px] font-bold leading-4 text-slate-500">{label}</span>
    {!showAnnual ? null : annualizedReturnPct === undefined ? <span className="block text-base font-extrabold leading-5 text-slate-500">未計算</span> : <span className={`block text-base font-extrabold leading-5 ${tone}`}>{annualizedReturnPct >= 0 ? "+" : ""}{formatPct(annualizedReturnPct)}</span>}
    {profitAmount !== undefined ? <span className={`block text-[11px] font-semibold leading-4 ${profitPct !== undefined && profitPct < 0 ? "text-red-700" : "text-emerald-700"}`}>{profitLabel} {profitAmount}{profitPct !== undefined ? <> / {profitPct >= 0 ? "+" : ""}{formatPct(profitPct)}</> : null}</span> : missingReason ? <span className="block text-[11px] font-medium leading-4 text-slate-500">{missingReason}</span> : null}
    {note ? <span className="block text-[10px] font-normal leading-4 text-slate-500">{note}</span> : null}
    {children}
  </span>;
}

function formatCompactStrike(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value)
    ? "未確認"
    : value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatCompactProfit(amount: number | undefined, currency: "USD" | "JPY"): string {
  if (amount === undefined) return "未計算";
  if (amount === 0) return currency === "USD" ? "$0.00" : "0円";
  const sign = amount > 0 ? "+" : "-";
  return currency === "USD"
    ? `${sign}$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${sign}${Math.abs(amount).toLocaleString("ja-JP", { maximumFractionDigits: 0 })}円`;
}

function compactWorkflowActionLabel(label: string): string {
  if (/決済/.test(label)) return "決済確認";
  if (/約定|建玉|開始/.test(label)) return "約定確認";
  return "対応";
}

function ReferenceProfitTotal({ totals }: { totals: ReturnType<typeof aggregateDashboardReferenceProfit> }) {
  const currencyTotal = (currency: "USD" | "JPY") => {
    const total = totals[currency];
    if (total.eligibleCount === 0) return null;
    const amountText = formatCompactProfit(total.amount, currency);
    return <span className="whitespace-nowrap tabular-nums" data-testid={`reference-profit-total-${currency.toLowerCase()}`} aria-label={`${currency} 参考損益 ${amountText}、計算済み ${total.computedCount}/${total.eligibleCount}`}>
      {currency} {amountText} <span className="font-normal text-slate-500">計算済み {total.computedCount}/{total.eligibleCount}</span>
    </span>;
  };
  return <div aria-label="参考損益合計" data-testid="dashboard-reference-profit-total" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-semibold text-slate-700">
    <span className="font-bold text-slate-500">参考損益合計</span>
    {currencyTotal("USD")}
    {currencyTotal("JPY")}
    {totals.unknownCurrencyCount > 0 ? <span className="whitespace-nowrap font-normal text-amber-700">通貨未確認 {totals.unknownCurrencyCount}件</span> : null}
    {totals.unknownCurrencyCount === 0 && totals.USD.eligibleCount === 0 && totals.JPY.eligibleCount === 0 ? <span className="text-slate-500">対象なし</span> : null}
  </div>;
}

const historyRiskWarningIds = new Set<RiskWarning["id"]>([
  "option-entry-unconfirmed",
  "option-close-execution-unconfirmed",
  "closed-without-option-close-execution",
  "expired-without-option-expiry-record",
  "assigned-put-without-stock-acquisition",
  "assigned-call-without-stock-settlement",
  "assigned-uncovered-call",
  "invalid-dte",
]);

/** Rows for confirmed legs of a still-open synthetic parent.  These are history
 * rows, deliberately rendered in the normal history tbody rather than as a
 * second dashboard card. */
function ClosedLegHistoryRows({ items, onOpen }: { items: ClosedSyntheticLegHistoryItem[]; onOpen?: (simulationId: string, executionId: string) => void }) {
  return <>{items.map((item) => {
      const isN = item.simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
      const parentRemaining = getOptionLegCloseProgress(item.simulation).legs.filter((leg) => leg.legId !== item.legId).reduce((sum, leg) => sum + (leg.remainingContracts ?? 0), 0);
      const primaryResults = item.closeResults.filter((result) => isN ? Number.isFinite(result.execution.realizedPnlUSD) : Number.isFinite(result.execution.brokerRealizedPnlJPY));
      const primaryComplete = primaryResults.length === item.executions.length;
      const totalPrimary = primaryResults.reduce((sum, result) => sum + (isN ? result.realizedPnlUSD : result.realizedPnlJPY), 0);
      const referenceComplete = isN && item.closeResults.length === item.executions.length && item.executions.every((execution) => Number.isFinite(execution.brokerExchangeRateJPY ?? execution.fxRateJPY) && (execution.brokerExchangeRateJPY ?? execution.fxRateJPY)! > 0);
      const label = item.leg.type === "call" ? "C買い" : "P売り";
      const firstResult = item.closeResults[0];
      const denominatorValues = item.closeResults.map((result) => isN ? result.denominatorUSD : result.denominatorJPY);
      const denominatorComplete = denominatorValues.length === item.executions.length && denominatorValues.every((value) => value !== undefined && Number.isFinite(value) && value > 0);
      const denominatorTotal = denominatorComplete
        ? denominatorValues.reduce<number>((sum, value) => sum + (value as number), 0)
        : undefined;
      const periodReturnPct = primaryComplete && denominatorTotal !== undefined ? totalPrimary / denominatorTotal * 100 : undefined;
      const holdingDays = item.closeResults.map((result) => result.holdingDays);
      const annualExposure = denominatorComplete && holdingDays.every((days) => days !== undefined && days > 0)
        ? item.closeResults.reduce((sum, result, index) => sum + (denominatorValues[index] as number) * (result.holdingDays as number), 0)
        : undefined;
      const annualReturnPct = primaryComplete && annualExposure !== undefined && annualExposure > 0 ? totalPrimary / annualExposure * 365 * 100 : undefined;
      const displayedHoldingDays = holdingDays.length > 0 && holdingDays.every((days) => days !== undefined) ? Math.max(...holdingDays.map((days) => days ?? 0)) : undefined;
      const action = () => onOpen?.(item.simulationId, item.executionIds[0]);
      return <tr
        key={item.id}
        data-history-kind="closed_leg"
        className="cursor-pointer border-b border-slate-100 bg-slate-50 text-slate-600 hover:bg-slate-100"
        onClick={action}
      >
        <td className="py-3 pr-3 font-bold text-slate-950">{getSimulationTickerDisplayLabel(item.simulation)}</td>
        <td className="py-3 pr-3"><span className="rounded bg-slate-200 px-2 py-1 text-xs font-bold text-slate-700">決済済み・親戦略継続中</span></td>
        <td className="py-3 pr-3">{item.simulation.accountCode} / {item.simulation.accountCurrency}</td>
        <td className="py-3 pr-3 font-semibold">Synthetic Forward内 {label}</td>
        <td className="numeric-input py-3 pr-3 text-right">{item.leg.type === "call" ? "C" : "P"} {formatUSD(item.leg.strikeUSD)}</td>
        <td className="py-3 pr-3">{item.leg.expiryDate}</td>
        <td className="numeric-input py-3 pr-3 text-right">
          {primaryComplete ? <><span className="block text-[10px] font-bold text-slate-500">{totalPrimary >= 0 ? "実現利益" : "実現損失"}</span><span className={`block text-base font-extrabold ${totalPrimary >= 0 ? "text-emerald-700" : "text-red-700"}`}>{isN ? formatRealizedUSD(totalPrimary) : formatJPY(totalPrimary, { signed: true })}</span><span className="block text-[11px] text-slate-500">建玉時/決済時 {firstResult ? `${formatUSD(firstResult.entryPremiumUSD / (100 * Math.max(1, item.executions[0].contracts)))} / ${item.executions[0].closeKind === "expired" ? "満期" : item.executions[0].closePriceUSD === undefined ? "未確認" : formatUSD(item.executions[0].closePriceUSD)}` : "未確認"}</span></> : <span>実現損益 未確認</span>}
          {isN ? <span className="block text-[11px] text-slate-500">{referenceComplete ? `参考 ${formatJPY(item.closeResults.reduce((sum, result) => sum + result.realizedPnlJPY, 0))}` : "参考JPY未確認"}</span> : null}
        </td>
        <td className="numeric-input py-3 pr-3 text-right">{isN ? <>{periodReturnPct !== undefined ? <><span className="block text-[10px] font-bold text-slate-500">損益率（保有期間）</span><span className={`block text-base font-extrabold ${periodReturnPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>{periodReturnPct >= 0 ? "+" : ""}{formatPct(periodReturnPct)}</span></> : <span>損益率 未計算</span>}<span className="block text-[10px] text-slate-500">{item.leg.side === "buy" ? "購入総額" : "選択資金基準"} {denominatorTotal === undefined ? "未確認" : formatUSD(denominatorTotal)}</span></> : denominatorTotal !== undefined ? <><span className="block text-[10px] text-slate-500">{item.leg.side === "buy" ? "購入総額" : "選択資金基準"}</span>{formatJPY(denominatorTotal)}</> : "未確認"}</td>
        <td className="numeric-input py-3 pr-3 text-right">{isN ? <><span className="block text-[10px] font-bold text-slate-500">年率換算（参考）</span><span className="block font-semibold text-slate-700">{annualReturnPct === undefined ? "未計算" : `${annualReturnPct >= 0 ? "+" : ""}${formatPct(annualReturnPct)}`}</span>{displayedHoldingDays !== undefined ? <span className="block text-[10px] text-slate-500">保有{displayedHoldingDays}日</span> : null}</> : primaryComplete && firstResult?.annualReturnPct !== undefined ? formatPct(firstResult.annualReturnPct) : "未計算"}</td>
        <td className="py-3 pr-3 text-right text-xs font-bold text-emerald-700">{primaryComplete && periodReturnPct !== undefined ? "警告なし" : firstResult?.annualReturnMissingReason ? `未確認: ${firstResult.annualReturnMissingReason}` : `${isN ? "USD" : "JPY"}実現損益 未確認`}</td>
        <td className="py-3 pr-3 text-xs lg:sticky lg:right-[60px] lg:z-10 lg:bg-slate-50">親戦略は継続中（{item.leg.type === "call" ? "P売り" : "C買い"}{parentRemaining}枚残存）<span className="block text-slate-500">決済日 {item.closeDate}</span></td>
        <td className="py-3 pr-3 text-right lg:sticky lg:right-0 lg:z-10 lg:bg-slate-50"><button type="button" className="rounded-md border border-teal-300 bg-white px-2 py-1 text-xs font-bold text-teal-800 hover:bg-teal-50" onClick={(event) => { event.stopPropagation(); action(); }}>決済実績を確認</button></td>
      </tr>;
    })}</>;
}

function PriceDiagnosticDetails({ result }: { result: PriceUpdateDiagnostic }) {
  return <section className="my-2 min-w-0 break-words rounded border p-2 text-xs" aria-label={`${result.ticker}の価格取得結果`}>
    <h4 className="font-bold outline-offset-2 focus:outline">{result.ticker}: {result.summary}</h4>
    <p>取得: {result.acquisition === "received" ? "全脚応答あり" : result.acquisition === "partial" ? "一部応答なし" : "取得失敗・照合不可"} / 中間値評価: {result.evaluation === "ready" ? "評価可能" : result.evaluation === "confirmation_required" ? "使用確認待ち" : "評価不可"} / 親採用: {result.adoption === "eligible" ? "採用可能" : result.adoption === "confirmation_required" ? "確認待ち" : "採用不可"} / 保存: {result.storage === "updated" ? "今回更新済み" : result.storage === "previous" ? "前回の中間値を保持" : result.storage === "not_applied" ? "未反映" : "中間値なし"}</p>
    <p className="text-amber-800">{result.reason}</p>
    {result.legs.map(leg => <p key={leg.legId}>{leg.label}: Bid {leg.bid ?? "—"} / Ask {leg.ask ?? "—"} / 品質 Bid {leg.priceTypeBid ?? "未確認"}・Ask {leg.priceTypeAsk ?? "未確認"} / 取得元 {leg.source ?? "未保持"} / 取得 {leg.fetchedAt ?? "時刻未保持"} / {leg.reason}</p>)}
  </section>;
}

export function BulkOptionPricePreview({ rows, stockRows, diagnostics, simulations, referenceConfirmed, onReferenceConfirmedChange, onApply, currentFx }: { rows: CurrentOptionPricePreviewRow[]; diagnostics: Map<string, PriceUpdateDiagnostic>; stockRows: CurrentStockPricePreviewRow[]; simulations: TradeSimulation[]; referenceConfirmed: boolean; onReferenceConfirmedChange: (checked: boolean) => void; onApply?: () => void; currentFx?: FxQuote | null }) {
  const counts = getBulkOptionPricePreviewCounts(rows,simulations,currentFx);
  const applicable = getBulkApplicableTargetIds(rows, simulations, referenceConfirmed,currentFx);
  const projections = projectPriceAdoption(simulations,rows,stockRows,referenceConfirmed,currentFx);
  const ready = applicable.size;
  const valuationCount = rows.filter(row=>!valuationProblem(row.saxoValuation,true)).length;
  const awaitingReferenceConfirmation = counts.confirmableReference > 0 && !referenceConfirmed;
  const stockReady = stockRows.filter((row) => row.status === "ready").length;
  const applyLabel = counts.ready === 0 && referenceConfirmed
    ? `確認済み参考価格 ${ready}脚を一括反映`
    : referenceConfirmed && counts.confirmableReference > 0
      ? `通常${counts.ready}脚 + 確認済み参考価格${counts.confirmableReference}脚を一括反映`
      : `取得成功分${ready}脚を一括反映`;
  return <div className="mt-3 overflow-x-auto">
    <p className="mb-2 text-xs">API価格応答 {rows.filter(row => row.candidate !== undefined).length}脚 / 中間値評価可能 {rows.filter(row => row.referenceQuote?.kind === "available").length}脚 / 中間値使用確認待ち {rows.filter(row => row.referenceQuote?.kind === "confirmable_reference").length}脚（保存件数ではありません）</p>
    <div className="mb-3 rounded border border-slate-200 bg-slate-50 p-2"><p className="font-bold">現在株価（オプション価格と別取得）</p>{stockRows.map((row) => <p key={row.ticker} className="mt-1">{row.ticker}: {row.quote ? `${row.quote.price} / ${row.quote.source} / 市場日 ${row.quote.date ?? "未取得"} / 取得 ${row.quote.fetchedAt ?? row.quote.time ?? "未取得"}` : `取得失敗 / ${row.reason}`}</p>)}<p className="mt-1 text-slate-500">日次・遅延値の可能性があります。オプション気配から株価を推定しません。</p></div>
    <table className="w-full min-w-[760px] text-xs">
      <thead><tr className="border-b text-left text-slate-500"><th className="py-1">銘柄 / 脚</th><th>方向</th><th className="text-right">保存中</th><th className="text-right">Bid / Ask / Mid / Last</th><th className="text-right">採用候補</th><th>状態</th></tr></thead>
      <tbody>{rows.map((row) => <tr className="border-b border-slate-100" key={row.target.targetId}>
        <td className="py-1.5">{row.target.ticker} / {row.target.optionType === "call" ? "C" : "P"} {row.target.strike} {row.target.expiry}</td>
        <td>{row.target.side === "buy" ? "売却候補" : "買戻し候補"}</td>
        <td className="text-right">{row.target.savedPriceUSD ?? "—"}</td>
        <td className="text-right">{[row.candidate?.bid, row.candidate?.ask, row.candidate?.mid, row.candidate?.last].map((v) => v ?? "—").join(" / ")}</td>
        <td className="text-right">{row.selectedPriceUSD ?? "—"}{row.selectedField ? ` (${row.selectedField})` : ""}<span className="block text-[10px] text-slate-500">参考Mid {row.referenceQuote?.mid === undefined ? "未取得" : row.referenceQuote.mid}</span></td>
        <td>{(() => {
          const parent=simulations.find(s=>s.id===row.target.simulationId);
          if(row.adoptionBlocked)return row.adoptionBlocked;
          const basis=parent && parentPriceBasis(parent,rows,referenceConfirmed,currentFx);
          if(basis==="saxo-position") return "Saxo評価（親の全残存脚）を採用可能";
          if(basis==="midpoint") return "中間値を採用可能";
          return !valuationProblem(row.saxoValuation,true) ? "Saxo参考評価・確認待ち／親全脚の一致が必要" : row.reason;
        })()}<details className="mt-1"><summary>評価根拠</summary>{row.saxoValuation ? <span>評価価格 {row.saxoValuation.currentPrice??"未取得"} / 損益USD {row.saxoValuation.profitLossOnTrade??"未取得"} / 符号付き費用USD {row.saxoValuation.tradeCostsTotal??"未取得"} / {row.saxoValuation.currentPriceType} / {row.saxoValuation.calculationReliability} / 遅延 {row.saxoValuation.delayedByMinutes===undefined?"未確認":row.saxoValuation.delayedByMinutes+"分"} / 取得 {row.saxoValuation.fetchedAt} / {row.valuationReason}</span>:row.valuationReason ?? diagnostics.get(row.target.simulationId)?.reason}</details></td>
      </tr>)}</tbody>
    </table>
    <details className="mt-2 text-xs" aria-label="反映後の評価見込み診断"><summary>反映後の評価見込み（未保存）</summary>
      {projections.map(p=><div key={p.simulationId} className="mt-2 border-t pt-1"><strong>{p.ticker}</strong> / {p.optionChanged ? "今回の候補を採用した場合" : "今回の候補は未採用・保存済み値"} / {p.basis === "saxo-position" ? "Saxo評価" : "中間値"}
        <div>参考評価: {p.reference.kind === "available" ? formatBasisAmount(p.reference) : `未計算 / ${p.reference.reason}`}</div>
        <div>保守的な決済見込み: {p.conservative.kind === "available" ? formatBasisAmount(p.conservative) : `未計算 / ${p.conservative.reason}`}</div>
        {p.legs.map(l=><div key={l.legId}>{l.label} 契約倍率: 保存 {l.beforeMultiplier ?? "未確認"} / API候補 {l.candidateMultiplier ?? "未取得"} / 反映後 {l.afterMultiplier ?? "未確認"}{l.multiplierSource ? ` / ${l.multiplierSource}` : ""}</div>)}
      </div>)}
    </details>
    <p className="mt-2 text-xs text-slate-600">取得成功 {counts.successful}脚 / 通常 {counts.ready}脚 / 参考値・要確認 {counts.confirmableReference}脚 / 反映不可 {counts.unavailable}脚</p>
    {counts.confirmableReference > 0 ? <label className="mt-2 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950"><input type="checkbox" checked={referenceConfirmed} onChange={(event) => onReferenceConfirmedChange(event.target.checked)} /><span>{valuationCount ? "表示中のOldIndicative・Saxo参考評価（条件付き／遅延を含む）" : `表示中のOldIndicative ${counts.confirmableReference}脚`}を取得時点の参考価格として使用することを確認</span></label> : null}
    <div className="mt-2 flex flex-wrap items-center gap-3">{awaitingReferenceConfirmation ? <p className="text-xs font-semibold text-amber-800">参考値の確認が必要です。確認するまで株価だけの一括反映もできません。</p> : null}<button type="button" disabled={ready + stockReady === 0 || awaitingReferenceConfirmation} className="rounded bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-300" onClick={onApply}>{stockReady > 0 ? `株価${stockReady}銘柄・${applyLabel}` : applyLabel}</button><span className="text-xs text-slate-500">合成建玉は二脚がそろう場合だけ同時に反映します。</span></div>
  </div>;
}

export function getSimulationTickerDisplayLabel(simulation: TradeSimulation): string {
  const direct = simulation.ticker.trim();
  if (direct) return direct.toUpperCase();
  const saxoSymbol = simulation.fixtureMeta?.saxoInstrumentCode ?? simulation.optionLegs.find((leg) => leg.brokerSymbol)?.brokerSymbol ?? "";
  const optionSymbolTicker = saxoSymbol.match(/^([A-Z][A-Z0-9.]{0,9})(?:[/:\s_-]|$)/i)?.[1]?.toUpperCase();
  if (optionSymbolTicker && !["PUT", "CALL", "STOCKOPTION", "OPTION"].includes(optionSymbolTicker)) return optionSymbolTicker;
  const underlying = simulation.underlyingName?.trim();
  return underlying || "銘柄未設定";
}

export function Dashboard({
  simulations,
  stockTransfers = [],
  wheelCycles = [],
  selectedId,
  onSelect,
  onEdit,
  onDelete,
  workspace,
  accountInputs,
  historyOpen,
  onHistoryOpenChange,
  onWarningAction,
  onWorkflowTaskAction,
  onHistoryLegAction,
  onHistoryEntryAction,
  onJournalAction,
  onCurrentEstimateAction,
  journalFocusSimulationId,
  onClearJournalFocus,
  positionFocusSimulationId,
  onPositionFocus,
  onClearPositionFocus,
  currentEstimateFxQuote,
  onRefreshFx,
  bulkOptionPricePreview,
  bulkOptionPricePreviewWorkspace,
  bulkOptionPriceOpenRequest = 0,
  bulkOptionPriceAdoption,
  bulkStockPricePreview = [],
  bulkOptionPriceMessage,
  bulkOptionPriceAvailable = false,
  onFetchBulkOptionPrices,
  onApplyBulkOptionPrices,
  bulkOptionPriceLoading = false,
  bulkOptionPriceProgress = { total: 0, completed: 0 },
  bulkOptionPriceReferenceConfirmed = false,
  onBulkOptionPriceReferenceConfirmedChange,
  onBulkOptionPriceDialogClose,
  saxoOrders = [],
  onSaxoExitOrderAction,
  holdingObservation,
  onOpenStockObservation,
  onOpenWheelCycle,
  onOpenHoldingConnection,
}: {
  simulations: TradeSimulation[];
  holdingObservation?: { positions: SaxoApiPositionSnapshot[]; coverage: HoldingsCoverage; connected: boolean; phase: string };
  onOpenStockObservation?: (identity: string) => void;
  onOpenWheelCycle?: (cycleId: string) => void;
  onOpenHoldingConnection?: () => void;
  stockTransfers?: StockTransferEvent[];
  wheelCycles?: WheelCycle[];
  selectedId: string;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  workspace: WorkspaceMode;
  accountInputs: AccountInputs;
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  onWarningAction?: (simulationId: string, warning: RiskWarning) => void;
  onWorkflowTaskAction?: (simulationId: string, task: WorkflowTask) => void;
  onHistoryLegAction?: (simulationId: string, executionId: string) => void;
  /** Opens the existing 3-A entry evidence for a historical annual-return issue. */
  onHistoryEntryAction?: (simulationId: string) => void;
  onJournalAction?: (simulationId: string) => void;
  onCurrentEstimateAction?: (simulationId: string, legId?: string, field?: string) => void;
  journalFocusSimulationId?: string | null;
  onClearJournalFocus?: () => void;
  /** Ephemeral detail view. It is intentionally not persisted with simulations. */
  positionFocusSimulationId?: string | null;
  onPositionFocus?: (simulationId: string) => void;
  onClearPositionFocus?: () => void;
  currentEstimateFxQuote?: FxQuote | null;
  onRefreshFx?: () => void;
  bulkOptionPricePreview?: CurrentOptionPricePreviewRow[] | null;
  bulkOptionPricePreviewWorkspace?: string | null;
  bulkOptionPriceOpenRequest?: number;
  bulkOptionPriceScope?: string;
  bulkOptionPriceAdoption?: PriceUpdateAdoption;
  bulkStockPricePreview?: CurrentStockPricePreviewRow[] | null;
  bulkOptionPriceMessage?: string;
  bulkOptionPriceAvailable?: boolean;
  onFetchBulkOptionPrices?: (simulationId?: string) => void;
  onApplyBulkOptionPrices?: (simulationId?: string) => void;
  bulkOptionPriceLoading?: boolean;
  bulkOptionPriceProgress?: { total: number; completed: number };
  bulkOptionPriceReferenceConfirmed?: boolean;
  onBulkOptionPriceReferenceConfirmedChange?: (checked: boolean) => void;
  onBulkOptionPriceDialogClose?: () => void;
  saxoOrders?: SaxoApiOrderSnapshot[];
  onSaxoExitOrderAction?: (simulationId: string, legId: string) => void;
}) {
  const [isBulkDialogOpen, setIsBulkDialogOpen] = useState(false);
  const previousPriceWorkspace = useRef(workspace);
  useEffect(() => {
    if (previousPriceWorkspace.current !== workspace) {
      previousPriceWorkspace.current = workspace;
      setIsBulkDialogOpen(false);
    }
  }, [workspace]);
  const [payoffPositionId, setPayoffPositionId] = useState<string>();
  const payoffPosition = simulations.find((position) => position.id === payoffPositionId && position.status === "open");
  useEffect(() => {
    if (bulkOptionPriceOpenRequest > 0 && bulkOptionPricePreviewWorkspace === workspace) setIsBulkDialogOpen(true);
  }, [bulkOptionPriceOpenRequest, bulkOptionPricePreviewWorkspace, workspace]);
  const priceDiagnostics = new Map(simulations.flatMap(simulation => {
    const result = diagnosePriceUpdate(simulation, bulkOptionPricePreview ?? [], bulkOptionPriceReferenceConfirmed, bulkOptionPriceAdoption);
    return result ? [[simulation.id, result] as const] : [];
  }));
  const bulkDialogCloseRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!isBulkDialogOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    bulkDialogCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") { setIsBulkDialogOpen(false); onBulkOptionPriceDialogClose?.(); } };
    window.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", onKeyDown); };
  }, [isBulkDialogOpen, onBulkOptionPriceDialogClose]);
  const showHistory = historyOpen;
  const hasReusablePricePreview = bulkOptionPricePreviewWorkspace === workspace && !bulkOptionPriceAdoption && ((bulkOptionPricePreview?.length ?? 0) > 0 || (bulkStockPricePreview?.length ?? 0) > 0);
  const pendingAcquisitions = simulations.filter(isPendingSaxoStockAcquisition);
  const currentSimulations = simulations.filter((simulation) => !isPendingSaxoStockAcquisition(simulation) && (simulation.status === "planned" || simulation.status === "entry_confirmation" || simulation.status === "open"));
  const calculableCurrentSimulations = currentSimulations.filter(simulation => simulation.saxoSyntheticImport?.accountingStatus !== "unmatched");
  const currentSimulationContexts = new Map(calculableCurrentSimulations.map((simulation) => {
    const simulationWithAccountBase = {
      ...simulation,
      availableCashJPY: simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
        ? accountInputs.N.cashBalance * (simulation.referenceFxRateJPY ?? simulation.fxRateJPY)
        : accountInputs.P.cashBalance,
    };
    const resolved = resolveEffectiveCoveredCallSimulation(simulationWithAccountBase, { wheelCycles, stockTransfers });
    return [simulation.id, {
      simulation: resolved.simulation,
      coverage: resolved.coverage,
      basisEvaluation: simulation.optionLegs.length ? calculatePositionBasisEvaluation(resolved.simulation, currentEstimateFxQuote) : undefined,
    }] as const;
  }));
  const referenceProfitTotals = aggregateDashboardReferenceProfit(calculableCurrentSimulations.map((simulation) => {
    const context = currentSimulationContexts.get(simulation.id);
    return {
      eligible: simulation.status === "open" && simulation.optionLegs.length > 0 && !needsOptionEntryConfirmation(simulation),
      fallbackCurrency: simulation.accountCurrency,
      reference: context?.basisEvaluation?.reference ?? { kind: "missing" as const, currency: simulation.accountCurrency },
    };
  }));
  const historySimulations = simulations.filter((simulation) => endedStatuses.has(simulation.status) && !isPendingSaxoStockAcquisition(simulation));
  const closedLegHistoryItems = !journalFocusSimulationId ? getClosedSyntheticLegHistoryItems(simulations) : [];
  const exitOrderReviews = getSaxoExitOrderReviews(simulations, saxoOrders);
  const pendingExitOrderReviews = exitOrderReviews.filter((review) => review.status === "pending");
  const confirmedExitOrderReviews = exitOrderReviews.filter((review) => review.status === "confirmed");
  const focusedSimulation = positionFocusSimulationId
    ? simulations.find((simulation) => simulation.id === positionFocusSimulationId)
    : journalFocusSimulationId
    ? simulations.find((simulation) => simulation.id === journalFocusSimulationId)
    : undefined;
  const isPositionFocusMode = Boolean(positionFocusSimulationId && focusedSimulation);
  const isJournalFocusMode = Boolean(!isPositionFocusMode && focusedSimulation);
  const visibleSimulations = focusedSimulation ? (isPendingSaxoStockAcquisition(focusedSimulation) ? [] : [focusedSimulation]) : [...currentSimulations, ...(showHistory ? historySimulations : [])];
  const visiblePendingAcquisitions = focusedSimulation ? pendingAcquisitions.filter(s => s.id === focusedSimulation.id) : pendingAcquisitions;
  const hiddenByJournalFocusCount = focusedSimulation ? Math.max(0, simulations.length - 1) : 0;
  const holdings = holdingObservation ? projectHoldings(simulations, holdingObservation.positions, holdingObservation.coverage, holdingObservation.connected) : undefined;

  return (
    <section id="position-dashboard" tabIndex={-1} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm focus:outline-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold text-slate-950">建玉ダッシュボード</h2>
          <ReferenceProfitTotal totals={referenceProfitTotals} />
          {workspace === "demo" ? null : <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">REAL 実資金管理</span>}
        </div>
        <span className="text-sm text-slate-500">登録済み {simulations.length}件</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {isPositionFocusMode && focusedSimulation ? (
            <>
              <span className="font-semibold text-slate-900">{getSimulationTickerDisplayLabel(focusedSimulation)}を確認中</span>
              {hiddenByJournalFocusCount > 0 ? <span className="text-slate-500">他{hiddenByJournalFocusCount}件を非表示</span> : null}
            </>
          ) : isJournalFocusMode && focusedSimulation ? (
            <>
              <span className="font-semibold text-slate-900">根拠入力中: {getJournalFocusLabel(focusedSimulation)}</span>
              {hiddenByJournalFocusCount > 0 ? <span className="text-slate-500">他{hiddenByJournalFocusCount}件は折りたたみ中</span> : null}
            </>
          ) : (
            <>
              <span className="font-semibold text-slate-900">現在管理中 {currentSimulations.length}件</span>
              {pendingAcquisitions.length ? <span>過去の株式取得記録の確認待ち {pendingAcquisitions.length}件</span> : null}
              <span className="text-slate-500">注文前・約定確認待ち・建玉中を優先表示</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {bulkOptionPriceAvailable || onFetchBulkOptionPrices ? <button type="button" title={hasReusablePricePreview ? "未反映候補の確認を再開します。取得済みの候補は再取得しません" : "取得時点の現在決済候補価格をread-onlyで確認します"} aria-description="決済実績・状態・数量は変更しません" disabled={bulkOptionPriceLoading} className="rounded bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white disabled:bg-slate-400" onClick={() => { setIsBulkDialogOpen(true); if (!hasReusablePricePreview) onFetchBulkOptionPrices?.(); }}>{bulkOptionPriceLoading ? `${bulkOptionPriceProgress.total}脚中 ${bulkOptionPriceProgress.completed}脚` : hasReusablePricePreview ? "未反映候補を確認・反映" : "価格を一括更新"}</button> : <span className="text-xs text-amber-700">Saxo価格取得は利用できません（未接続・未対応または公開版）。</span>}
        {onFetchBulkOptionPrices && hasReusablePricePreview ? <button type="button" disabled={bulkOptionPriceLoading} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 disabled:opacity-40" onClick={() => { setIsBulkDialogOpen(true); onFetchBulkOptionPrices(); }}>最新建玉の価格を再取得</button> : null}
        {isPositionFocusMode ? (
          <button
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            onClick={onClearPositionFocus}
          >
            <ChevronDown size={14} />
            全建玉一覧に戻る
          </button>
        ) : isJournalFocusMode ? (
          <button
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            onClick={onClearJournalFocus}
          >
            <ChevronDown size={14} />
            他の建玉を表示
          </button>
        ) : (
          <button
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => onHistoryOpenChange(!showHistory)}
          >
            {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            履歴 終了建玉{historySimulations.length}件・継続中戦略の決済済み脚{closedLegHistoryItems.length}件を{showHistory ? "畳む" : "表示"}
          </button>
        )}
        </div>
      </div>
      {bulkOptionPriceMessage && !isBulkDialogOpen ? <p className="mt-2 text-right text-xs text-slate-500">{bulkOptionPriceMessage}</p> : null}
      {isBulkDialogOpen && bulkOptionPricePreviewWorkspace === workspace ? <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/40 p-4 pt-12" role="presentation">
        <div role="dialog" aria-modal="true" aria-labelledby="bulk-option-price-dialog-title" className="w-full max-w-5xl rounded-lg bg-white p-4 shadow-xl">
          <div className="flex items-start justify-between gap-3"><div>
            <h3 id="bulk-option-price-dialog-title" className="text-base font-bold">現在オプション価格を一括更新</h3>
            <p className="mt-1 text-xs text-slate-600">Bid/Askから中間値の参考損益と決済目安を更新します。決済実績・状態・数量は変更しません。</p>
          </div><button ref={bulkDialogCloseRef} type="button" aria-label="現在オプション価格の確認を閉じる" className="rounded border px-2 py-1 text-xs" onClick={() => { setIsBulkDialogOpen(false); onBulkOptionPriceDialogClose?.(); }}>閉じる</button></div>
          {bulkOptionPriceLoading ? <p className="mt-4 text-sm">株価と候補価格を取得中...</p> : null}
          {bulkOptionPriceMessage ? <p className="mt-3 text-xs text-slate-600">{bulkOptionPriceMessage}</p> : null}
          {priceDiagnostics.size > 0 ? <details className="mt-2 text-xs"><summary className="cursor-pointer">価格の取得根拠・診断</summary>{Array.from(priceDiagnostics.values()).map(result => <PriceDiagnosticDetails key={result.simulationId} result={result} />)}</details> : null}
          {onFetchBulkOptionPrices ? <button type="button" disabled={bulkOptionPriceLoading} className="my-2 rounded border px-2 py-1 text-xs disabled:opacity-40" onClick={() => onFetchBulkOptionPrices()}>全建玉の価格を再取得</button> : null}
          {!bulkOptionPriceLoading && bulkOptionPricePreview && bulkOptionPricePreviewWorkspace === workspace ? <BulkOptionPricePreview currentFx={currentEstimateFxQuote} rows={bulkOptionPricePreview} stockRows={bulkStockPricePreview ?? []} diagnostics={priceDiagnostics} simulations={simulations} referenceConfirmed={bulkOptionPriceReferenceConfirmed} onReferenceConfirmedChange={onBulkOptionPriceReferenceConfirmedChange ?? (() => {})} onApply={() => { onApplyBulkOptionPrices?.(); setIsBulkDialogOpen(false); onBulkOptionPriceDialogClose?.(); }} /> : null}
        </div>
      </div> : null}
      {simulations.length === 0 ? (
        <div className="mt-4 rounded-md border border-dashed border-slate-300 bg-slate-50 p-5 text-sm leading-6 text-slate-600">
          このワークスペースにはまだ建玉がありません。上部の「新規建玉」から、Saxo画面を見ながら建玉を登録できます。
        </div>
      ) : null}
      {visiblePendingAcquisitions.length ? <details className="mt-4"><summary className="cursor-pointer font-semibold">過去の株式取得記録の確認待ち {visiblePendingAcquisitions.length}件</summary><div className="mt-2 grid gap-2 sm:grid-cols-2" aria-label="過去の株式取得記録の確認待ち">{visiblePendingAcquisitions.map(simulation => <PendingAcquisitionCard key={simulation.id} simulation={simulation} onReview={id => { const task = getWorkflowTasks(simulation)[0]; if (task) onWorkflowTaskAction?.(id, task); }} />)}</div></details> : null}
      {simulations.length > 0 && currentSimulations.length + pendingAcquisitions.length === 0 ? (
        <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-600">
          現在の注文前・約定確認待ち・建玉中の建玉はありません。過去の結果は「履歴を表示」から確認できます。
        </div>
      ) : null}
      {showHistory && (historySimulations.some((simulation) => simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT") || closedLegHistoryItems.some((item) => item.simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT")) ? (
        <p className="mt-3 text-xs text-slate-500">N口座の実現損益は米ドル建て・手数料控除後・税引前です。円換算は取得済み為替がある場合だけ参考表示します。</p>
      ) : null}
      {visibleSimulations.length > 0 ? <div className="mt-4 max-w-full overflow-x-auto focus-visible:outline focus-visible:outline-2" tabIndex={0} role="region" aria-label="建玉一覧（左右にスクロールできます）">
        <p className="mb-1 text-xs text-slate-500">一覧は左右にスクロールできます。</p><table className="w-full min-w-[1365px] table-fixed text-sm">
          <colgroup>
            <col style={{width:80}} /><col style={{width:85}} /><col style={{width:120}} /><col style={{width:160}} />
            <col style={{width:175}} /><col style={{width:105}} /><col style={{width:125}} /><col style={{width:125}} />
            <col style={{width:130}} /><col style={{width:50}} /><col style={{width:150}} /><col style={{width:60}} />
          </colgroup>
          <thead>
            <tr className="border-b border-slate-200 text-left text-slate-500">
              <th className="py-2 pr-3">銘柄</th>
              <th className="py-2 pr-3">状態</th>
              <th className="py-2 pr-3">口座</th>
              <th className="py-2 pr-3">戦略</th>
              <th className="py-2 pr-2 text-right">契約 / 株価</th>
              <th className="whitespace-nowrap py-2 pr-2">満期</th>
              <th className="py-2 pr-2 text-right">建玉時</th>
              <th className="py-2 pr-2 text-right">分母 / 期間損益率</th>
              <th className="py-2 pr-2 text-right">損益 / 参考年率</th>
              <th className="py-2 pr-3 text-right">警告</th>
              <th className="py-2 pr-2 lg:sticky lg:right-[60px] lg:z-20 lg:bg-white">次の操作</th>
              <th className="py-2 pr-1 text-right lg:sticky lg:right-0 lg:z-20 lg:bg-white">操作</th>
            </tr>
          </thead>
          <tbody>
            {visibleSimulations.map((simulation, index) => {
              if (simulation.saxoSyntheticImport?.accountingStatus === "unmatched") return <tr key={simulation.id} className="border-b border-slate-200 bg-slate-50"><td colSpan={12} className="px-3 py-3 text-sm"><div className="font-bold">{simulation.ticker} / Synthetic Forward</div><div className="mt-1 text-xs">現在保有を保存済み・開始実績未照合。開始日、約定価格、費用、損益、年率は未確認のため計算対象外です。</div><div className="mt-1 text-xs">保有確認時点: {simulation.saxoSyntheticImport.positionAsOf}</div></td></tr>;
              const simulationWithAccountBase = {
                ...simulation,
availableCashJPY:
                  simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                    ? accountInputs.N.cashBalance * (simulation.referenceFxRateJPY ?? simulation.fxRateJPY)
                    : accountInputs.P.cashBalance,
              };
              const { simulation: simulationWithAccount, coverage: coveredCallCoverage } = resolveEffectiveCoveredCallSimulation(
                simulationWithAccountBase,
                { wheelCycles, stockTransfers },
              );
              const isHistoryRow = endedStatuses.has(simulation.status);
              const compositeLifecycle = getCompositeOptionLifecycle(simulation);
              const historyPerformance = isHistoryRow ? calculateHistoryPerformance(simulationWithAccount) : null;
              const holdingPeriodReturnPct = historyPerformance?.holdingPeriodReturnPct;
              const realizedOptionDays = historyPerformance?.realizedOptionDays;
              const premiumDisplay = calculateDashboardPremiumDisplay(simulationWithAccount);
              const currentEstimate = !isHistoryRow ? calculateCurrentPositionEstimate(simulationWithAccount, new Date(), currentEstimateFxQuote) : { kind: "not_applicable" } as const;
              const basisEvaluation = !isHistoryRow && simulation.optionLegs.length ? calculatePositionBasisEvaluation(simulationWithAccount, currentEstimateFxQuote) : undefined;
              const referencePositionEstimate = basisEvaluation?.reference;
              const bearPutEstimate = !isHistoryRow && simulation.strategyType === "bear_put_spread"
                ? calculateBearPutSpreadEstimate(simulationWithAccount)
                : undefined;
              const verticalDefinition = getVerticalSpreadDefinition(simulation.strategyType);
              const verticalOpeningBasis = verticalDefinition ? spreadEntryBasis(simulationWithAccount) : undefined;
              const verticalEstimate = !isHistoryRow && verticalDefinition && simulation.strategyType !== "bear_put_spread"
                ? calculateVerticalSpreadEstimate(simulationWithAccount)
                : undefined;
              const bearPutLifecycle = simulation.strategyType === "bear_put_spread" ? getBearPutSpreadLifecycle(simulationWithAccount) : undefined;
              const bearPutLong = simulation.strategyType === "bear_put_spread" ? simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "buy") : undefined;
              const bearPutShort = simulation.strategyType === "bear_put_spread" ? simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell") : undefined;
              const bearPutPairs = bearPutLong && bearPutShort ? Math.min(bearPutLong.quantity, bearPutShort.quantity) : undefined;
              const bearPutUsesOldIndicative = simulation.strategyType === "bear_put_spread" && simulation.optionLegs.some((leg) => leg.closePlan?.priceType?.toLowerCase() === "oldindicative");
              const currentEstimateIsRemainingLeg = currentEstimate.kind === "available" && currentEstimate.evaluationScope === "remaining_leg";
              const longOptionDisplay = !isHistoryRow ? premiumDisplay.longOptionOrderDisplay : undefined;
              const historyCloseResults = historyPerformance?.optionCloseExecutionResults ?? [];
              const historyCashflow = isHistoryRow && historyCloseResults.length > 0
                ? calculateHistoryCashflowDisplay(simulationWithAccount, historyCloseResults)
                : null;
              const historyRealizedUsd = historyCloseResults.reduce((sum, result) => sum + result.realizedPnlUSD, 0);
              const historyRealizedJpy = historyCloseResults.reduce((sum, result) => sum + result.realizedPnlJPY, 0);
              const isNAccountRow = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
              const hasHistoryCloseResults = isHistoryRow && historyCloseResults.length > 0;
              const premium = historyPerformance?.premiumJPY ?? premiumDisplay.premiumJPY;
              const displayPremiumJPY = hasHistoryCloseResults ? historyRealizedJpy : premium;
              const premiumDisplayUSD = hasHistoryCloseResults && isNAccountRow
                ? historyRealizedUsd
                : isHistoryRow
                ? displayPremiumJPY / ((simulation.referenceFxRateJPY ?? simulation.fxRateJPY) || 1)
                : premiumDisplay.premiumUSD;
              const hasEffectiveFx = premiumDisplay.effectiveFxRateJPY !== null;
              const primary =
                historyPerformance?.primaryDenominator ??
                getPrimaryDenominator(calculateDenominators(simulationWithAccount, premium));
              const stockTransfer = getStockTransferForSimulation(simulation, stockTransfers);
              const warnings = generateRiskWarnings(simulationWithAccount, {
                stockTransferRecorded: Boolean(stockTransfer),
                coveredCallCoverage,
              });
              const workflowTasks = getWorkflowTasks(simulationWithAccount);
              const simulationExitOrderReviews = pendingExitOrderReviews.filter((review) => review.simulationId === simulation.id);
              const simulationConfirmedExitOrderReviews = confirmedExitOrderReviews.filter((review) => review.simulationId === simulation.id);
              const primaryTask = getPrimaryWorkflowTask(simulationWithAccount);
              const rowPrimaryTask = workflowTasks.find((task) => task.id === primaryTask.id) ?? workflowTasks[0];
              const rowAdditionalTasks = workflowTasks.filter((task) => task.id !== rowPrimaryTask?.id);
              const closeCompletion = getOptionCloseCompletion(simulationWithAccount);
              const partialCloseSummary = closeCompletion.state === "partial"
                ? getOptionLegCloseProgress(simulationWithAccount).legs
                    .map((leg) => {
                      const name = `${leg.type === "call" ? "C買い" : "P売り"}`;
                      return leg.state === "closed"
                        ? `${name}${leg.confirmedClosedContracts}枚決済済み`
                        : `${name}${leg.remainingContracts}枚残り`;
                    })
                    .join(" / ")
                : null;
              const countableWarnings = warnings.filter((warning) =>
                warning.severity !== "info" && (!isHistoryRow || historyRiskWarningIds.has(warning.id)),
              );
              const callLeg = simulation.optionLegs.find((leg) => leg.type === "call");
              const putLeg = simulation.optionLegs.find((leg) => leg.type === "put");
              const currentPriceStrikeDisplay = getCurrentPriceStrikeDisplay(simulation);
              const tickerLabel = getSimulationTickerDisplayLabel(simulation);
              const blockingCount = countableWarnings.filter((warning) => warning.blocking).length;
              const attentionCount = countableWarnings.filter((warning) => !warning.blocking).length;
              const warningLabel = blockingCount > 0 ? `NG${blockingCount}` : attentionCount > 0 ? `注意${attentionCount}` : "—";
              const actionableWarning = countableWarnings.find((warning) => warning.actionAnchorId);
              const firstVisibleWarning = countableWarnings[0];
              const stockAcquisitionSummary = getStockAcquisitionSummary(simulation);
              const journalStatusLabel = getJournalStatusLabel(simulation.entryRationaleJournal, simulation.status);
              const journalStatusTone = getJournalStatusTone(journalStatusLabel);
              const isFirstHistory = !isJournalFocusMode && !isPositionFocusMode && showHistory && index === currentSimulations.length && historySimulations.length > 0;
              const isSyntheticAnnualRateNotApplicable = premiumDisplay.annualReturnApplicability === "not_applicable_synthetic";
              const isFocusedPositionRow = isPositionFocusMode && simulation.id === focusedSimulation?.id;
              const togglePositionFocus = () => {
                if (isHistoryRow) {
                  onSelect(simulation.id);
                  return;
                }
                if (isFocusedPositionRow) {
                  onClearPositionFocus?.();
                  return;
                }
                onPositionFocus?.(simulation.id);
              };
              const usesCurrentEstimate = !isHistoryRow && currentEstimate.kind !== "not_applicable";
              const annualReturnLabel =
                isSyntheticAnnualRateNotApplicable
                  ? "適用外"
                  : !isHistoryRow && !premiumDisplay.hasPremiumInput
                  ? "未入力"
                  : referencePositionEstimate?.kind === "available"
                  ? `${referencePositionEstimate.valuationSource === "saxo-position" ? "Saxo評価（USD）" : "参考損益（中間値）"} ${formatBasisAmount(referencePositionEstimate)}`
                  : longOptionDisplay
                    ? longOptionDisplay.referenceAnnualizedReturnPct !== undefined
                      ? `参考損益（中間値） ${longOptionDisplay.referenceProfitUSD !== undefined && longOptionDisplay.referenceProfitUSD > 0 ? "+" : ""}${longOptionDisplay.referenceProfitUSD === undefined ? "未計算" : formatUSD(longOptionDisplay.referenceProfitUSD)} / ${longOptionDisplay.referenceAnnualizedReturnPct > 0 ? "+" : ""}${formatPct(longOptionDisplay.referenceAnnualizedReturnPct)}`
                      : longOptionDisplay.referenceProfitUSD === undefined
                      ? "参考損益（中間値）未計算"
                      : longOptionDisplay.currentCloseAnnualizedReturnPct !== undefined
                      ? `現在決済 ${longOptionDisplay.currentCloseAnnualizedReturnPct > 0 ? "+" : ""}${formatPct(longOptionDisplay.currentCloseAnnualizedReturnPct)}`
                      : "現在決済 未計算"
                  : isHistoryRow && historyPerformance?.historicalAnnualReturnMissingReason
                  ? `未確認: ${historyPerformance.historicalAnnualReturnMissingReason}`
                  : isHistoryRow && primary.annualReturnPct !== undefined
                  ? `${formatPct(primary.annualReturnPct)} / ${primary.netAnnualReturnPct !== undefined
                      ? formatPct(primary.netAnnualReturnPct)
                      : simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                        ? "税後参考未確定"
                        : "税後未確定"}`
                  : premiumDisplay.annualReturnPct !== undefined
                    ? `${premiumDisplay.basis === "planned" ? "予定 " : premiumDisplay.basis === "open_unconfirmed" ? "約定未確認 " : ""}${formatPct(premiumDisplay.annualReturnPct)}${
                        premiumDisplay.netAnnualReturnPct !== undefined ? ` / 手数料後 ${formatPct(premiumDisplay.netAnnualReturnPct)}` : ""
                      }`
                    : `${premiumDisplay.basis === "planned" ? "予定 " : premiumDisplay.basis === "open_unconfirmed" ? "約定未確認 " : ""}${formatPct(primary.annualReturnPct)}`;
              return (
                <Fragment key={simulation.id}>
                {isFirstHistory ? (
                  <>
                    <tr className="bg-slate-100">
                      <td colSpan={12} className="py-2 pr-3 text-xs font-bold text-slate-600">
                        履歴: 決済済み・権利行使済み・満期終了
                      </td>
                    </tr>
                    <ClosedLegHistoryRows items={closedLegHistoryItems} onOpen={onHistoryLegAction} />
                  </>
                ) : null}
                <tr
                  key={simulation.id}
                    tabIndex={!isHistoryRow ? 0 : undefined}
                    aria-selected={!isHistoryRow ? isFocusedPositionRow : undefined}
                  aria-label={!isHistoryRow ? `${tickerLabel}の詳細を${isFocusedPositionRow ? "閉じる" : "表示する"}` : undefined}
                  className={`border-b border-slate-100 outline-none transition-colors ${
                    isFocusedPositionRow
                      ? "cursor-pointer bg-emerald-100 ring-2 ring-inset ring-emerald-500"
                      : endedStatuses.has(simulation.status)
                        ? "bg-slate-50 text-slate-500"
                        : !isHistoryRow
                          ? "cursor-pointer bg-white hover:bg-emerald-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
                          : "bg-white"
                  }`}
                  onClick={togglePositionFocus}
                  onKeyDown={(event) => {
                    // Nested controls retain their own keyboard activation without toggling the row.
                    if (event.target !== event.currentTarget) return;
                    if (!isHistoryRow && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      togglePositionFocus();
                    }
                  }}
                >
                  <td className="py-3 pr-3 font-bold text-slate-950">
                    <span className="block">{tickerLabel}</span>
                    <button
                      type="button"
                      className={`mt-1 inline-flex rounded px-1.5 py-0.5 text-[11px] font-bold hover:ring-2 hover:ring-offset-1 ${
                      journalStatusTone === "teal"
                        ? "bg-teal-50 text-teal-800 ring-1 ring-teal-200"
                        : journalStatusTone === "amber"
                          ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                          : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                    }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onJournalAction?.(simulation.id);
                      }}
                    >
                      {journalStatusLabel}
                    </button>
                    {stockAcquisitionSummary ? (
                      <details className="mt-1 max-w-[220px] text-[10px] text-violet-900"><summary className="cursor-pointer">株取得済み</summary>
                      <div className="rounded-md border border-violet-200 bg-violet-50 px-2 py-1.5 text-[11px] font-semibold leading-5 text-violet-950">
                        <div>現物株取得: {stockAcquisitionSummary.shares}株 @ {stockAcquisitionSummary.price}</div>
                        <div>取得日: {stockAcquisitionSummary.date}</div>
                        <div>口座: {stockAcquisitionSummary.account}</div>
                        <div>入力状態: 完了</div>
                        {stockTransfer ? (
                          <>
                            <div>移管履歴: {stockTransfer.transferDate} P口座からN口座へ{stockTransfer.shares}株を移管</div>
                            <div>現在: N口座で{stockTransfer.shares}株保有</div>
                          </>
                        ) : null}
                        <div className="mt-1 border-t border-violet-200 pt-1 text-violet-900">
                          {stockTransfer
                            ? "P→N株式移管は記録済みです。現在はN口座で株式保有中です。JSONバックアップを保存し、カバードコールを始める場合はC売り候補を確認します。"
                            : "今回の権利行使反映は完了です。次はJSONバックアップを保存してください。P→N移管を実行した場合のみ、移管記録へ進みます。"}
                        </div>
                      </div></details>
                    ) : null}
                  </td>
                  <td className="py-3 pr-3">
                    <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${statusClassName[simulation.status]}`} title={compositeLifecycle?.label ?? getStatusLabel(simulation.status)}>
                      {closeCompletion.state === "partial" ? "一部決済" : compositeLifecycle?.label ?? getStatusLabel(simulation.status)}
                    </span>
                  </td>
                  <td className="py-3 pr-3">
                    <span className={simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "rounded bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800" : "rounded bg-amber-100 px-2 py-1 text-xs font-bold text-amber-800"}>
                      {getAccountEnvironmentLabel(simulation.accountEnvironment)}
                    </span>
                    {simulation.status === "open" ? <button type="button" className="mt-1 block rounded border border-sky-300 px-2 py-1 text-xs font-bold text-sky-800 focus-visible:outline focus-visible:outline-2" aria-label={`${simulation.ticker} · ${getAccountEnvironmentLabel(simulation.accountEnvironment)}の損益チャートを開く`} aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); setPayoffPositionId(simulation.id); }}><span className="inline-flex items-center gap-0.5"><LineChart aria-hidden="true" size={12} />損益チャート</span></button> : null}
                  </td>
                  <td className="py-3 pr-3 text-slate-700">
                    <div>{simulation.strategyType === "bear_put_spread" ? "ベア・プット" : verticalDefinition ? `${verticalDefinition.label}・スプレッド` : getStrategyLabel(simulation.strategyType)}</div>
                    {simulation.strategyType === "bear_put_spread" ? <p className="text-[11px] text-slate-500">P{formatCompactStrike(bearPutLong?.strikeUSD)}買い／P{formatCompactStrike(bearPutShort?.strikeUSD)}売り・{bearPutPairs ?? "未確認"}組</p> : null}
                    {verticalDefinition && simulation.strategyType !== "bear_put_spread" ? <div className="mt-0.5 whitespace-nowrap text-[10px] font-semibold text-indigo-700">{verticalDefinition.optionType === "call" ? "C" : "P"}買い / {verticalDefinition.optionType === "call" ? "C" : "P"}売り</div> : null}
                    {bearPutLifecycle ? <div className="mt-0.5 text-[10px] font-semibold text-indigo-700">{bearPutLifecycle.label}</div> : null}
                    {isCompositeOptionStrategy(simulation) ? <div className="mt-0.5 whitespace-nowrap text-[10px] font-semibold text-indigo-700">C{callLeg?.quantity ?? 0} / P{putLeg?.quantity ?? 0}</div> : null}
                    {simulation.strategyType === "synthetic_forward" ? (
                      <details className="mt-0.5 text-[10px] text-indigo-700"><summary className="cursor-pointer">詳細</summary><div className="mt-0.5">ネット約定 {simulation.syntheticForwardTicket?.netFillPriceUSD === undefined ? "未確認" : formatUSD(simulation.syntheticForwardTicket.netFillPriceUSD)} / 総手数料 {simulation.syntheticForwardTicket?.actualTotalCommissionUSD === undefined ? "未確認" : formatUSD(simulation.syntheticForwardTicket.actualTotalCommissionUSD)} / 方針 {getSyntheticPutAssignmentPolicy(simulation) ?? "未確認"} / 注文時証拠金 {simulation.syntheticForwardTicket?.requiredMarginUSD === undefined ? "未確認" : formatUSD(simulation.syntheticForwardTicket.requiredMarginUSD)}</div></details>
                    ) : null}
                  </td>
                  <td className="numeric-input py-3 pr-3 text-right font-semibold text-slate-700">
                    {isHistoryRow ? (
                      <>
                        <span className="block text-[10px] font-bold text-slate-500">契約</span>
                        {currentPriceStrikeDisplay.legs.map((leg) => (
                          <span key={leg.id} className="block text-xs font-semibold text-slate-700">
                            {leg.strikeUSD === undefined ? `${leg.label} 権利行使価格 未取得` : `${leg.label} ${formatUSD(leg.strikeUSD)}`}
                          </span>
                        ))}
                      </>
                    ) : currentPriceStrikeDisplay.currentPriceUSD === undefined ? (
                      <>
                        <span className="block text-amber-800">現在株価 未取得</span>
                        <span className="block text-[11px] font-normal text-slate-500">上部の「価格を一括更新」で取得</span>
                      </>
                    ) : (
                      <>
                        <span className="block font-bold text-slate-950">現在株価 {formatUSD(currentPriceStrikeDisplay.currentPriceUSD)}</span>
                        {currentPriceStrikeDisplay.legs.map((leg) => (
                          <span key={leg.id} className="block text-xs font-semibold text-slate-700">
                            {leg.strikeUSD === undefined ? `${leg.label} 権利行使価格 未取得` : (
                              <>{leg.label} {formatUSD(leg.strikeUSD)}{formatCurrentPriceStrikeDifference(leg.differenceUSD) && formatCurrentPriceStrikePercent(leg.differencePct) ? ` / ${formatCurrentPriceStrikeDifference(leg.differenceUSD)} / ${formatCurrentPriceStrikePercent(leg.differencePct)}` : ""}</>
                            )}
                          </span>
                        ))}
                      </>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-2 text-slate-700">{simulation.expiryDate}</td>
                  <td className="numeric-input py-3 pr-3 text-right font-semibold">
                    {bearPutEstimate && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">建玉時の手数料込み支払額</span>
                        <span className={`block ${bearPutEstimate.entryAllInDebitUSD !== undefined ? "text-slate-950" : "text-slate-500"}`}>
                          {bearPutEstimate.entryAllInDebitUSD !== undefined ? formatUSD(bearPutEstimate.entryAllInDebitUSD) : "未確認"}
                        </span>
                      </>
                    ) : verticalEstimate && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">{verticalOpeningBasis?.state === "known" ? verticalOpeningBasis.value >= 0 ? "建玉時の手数料込み支払額" : "建玉時の手数料差引受取額" : "建玉時の受払"}</span>
                        <span className="block text-slate-950">{verticalOpeningBasis?.state === "known" ? formatUSD(Math.abs(verticalOpeningBasis.value)) : "未確認"}</span>
                      </>
                    ) : longOptionDisplay && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">{premiumDisplay.basis === "confirmed" ? "支払プレミアム" : "予定の支払プレミアム"}</span>
                        <span className="block text-slate-950">{formatUSD(longOptionDisplay.paidPremiumUSD)}</span>
                        <span className="block text-xs text-slate-500">手数料込 {formatUSD(longOptionDisplay.totalCostUSD)}</span>
                      </>
                    ) : !premiumDisplay.hasPremiumInput && !isHistoryRow ? (
                      <span className="font-bold text-slate-500">未入力</span>
                    ) : simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">{isHistoryRow ? (premiumDisplayUSD >= 0 ? "実現利益" : "実現損失") : premiumDisplay.label}</span>
                        <span className={`block ${isHistoryRow ? `text-base font-extrabold ${premiumDisplayUSD >= 0 ? "text-emerald-700" : "text-red-700"}` : ""}`}>{isHistoryRow ? formatRealizedUSD(premiumDisplayUSD) : formatUSD(premiumDisplayUSD)}</span>
                        {historyCashflow ? (
                          <span className="block text-xs font-normal text-slate-600" data-testid="history-cashflow-display">
                            {historyCashflow.available
                              ? `${historyCashflow.entry.label} ${formatSignedUSD(historyCashflow.entry.amountUSD)} / ${historyCashflow.close.label} ${formatSignedUSD(historyCashflow.close.amountUSD)}（手数料込み${historyCashflow.executionCount > 1 ? `・${historyCashflow.executionCount}件集計` : ""}）`
                              : historyCashflow.reason}
                          </span>
                        ) : null}
                        {!isHistoryRow && premiumDisplay.netAfterFeesUSD !== undefined && Math.abs(premiumDisplay.netAfterFeesUSD - premiumDisplay.premiumUSD) > 0.005 ? (
                          <span className="block text-xs text-slate-500">手数料後 {formatUSD(premiumDisplay.netAfterFeesUSD)}</span>
                        ) : null}
                        <span className="block text-xs text-slate-500">
                          {hasEffectiveFx && Math.abs(displayPremiumJPY) > 0.5 ? `参考 ${formatJPY(displayPremiumJPY)}` : "参考JPY未計算"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">{isHistoryRow ? (displayPremiumJPY >= 0 ? "実現利益" : "実現損失") : premiumDisplay.label}</span>
                        <span className={`block ${isHistoryRow ? `text-base font-extrabold ${displayPremiumJPY >= 0 ? "text-emerald-700" : "text-red-700"}` : ""}`}>{isHistoryRow ? formatJPY(displayPremiumJPY, { signed: true }) : formatJPY(displayPremiumJPY)}</span>
                        {!isHistoryRow && premiumDisplay.netAfterFeesJPY !== undefined && Math.abs(premiumDisplay.netAfterFeesJPY - premiumDisplay.premiumJPY) > 0.5 ? (
                          <span className="block text-xs text-slate-500">手数料後 {formatJPY(premiumDisplay.netAfterFeesJPY)}</span>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td className="numeric-input py-3 pr-3 text-right font-semibold">
                    {referencePositionEstimate ? <><span className="block text-xs">参考評価の分母</span><span className="block">{referencePositionEstimate.denominator === undefined ? "未確認" : referencePositionEstimate.currency === "JPY" ? formatJPY(referencePositionEstimate.denominator) : formatUSD(referencePositionEstimate.denominator)}</span><span className="block text-xs">保有期間損益率 {referencePositionEstimate.periodReturnPct === undefined ? "未計算" : formatPct(referencePositionEstimate.periodReturnPct)}</span></> : bearPutEstimate && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">実績分母 <span className="font-normal">（開始時手数料込み純支払）</span></span>
                        {bearPutEstimate.entryAllInDebitUSD !== undefined ? <span className="block text-slate-950">{formatUSD(bearPutEstimate.entryAllInDebitUSD)}</span> : <span className="block text-slate-500">未確認</span>}
                        {bearPutEstimate.kind === "available" ? <span className={`block text-[11px] font-semibold ${bearPutEstimate.periodReturnPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>保有期間損益率 {bearPutEstimate.periodReturnPct >= 0 ? "+" : ""}{formatPct(bearPutEstimate.periodReturnPct)}</span> : <span className="block text-[10px] text-slate-500">保有期間損益率 未計算 / {bearPutEstimate.reasons.join(" / ")}</span>}
                      </>
                    ) : verticalEstimate && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">実績分母</span>
                        <span className="block text-slate-950">{verticalEstimate.kind === "available" && verticalEstimate.denominatorUSD !== undefined ? formatUSD(verticalEstimate.denominatorUSD) : "未計算"}</span>
                        {verticalEstimate.kind === "available" && verticalEstimate.periodReturnPct !== undefined ? <span className={`block text-[11px] font-semibold ${verticalEstimate.periodReturnPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>保有期間損益率 {verticalEstimate.periodReturnPct >= 0 ? "+" : ""}{formatPct(verticalEstimate.periodReturnPct)}</span> : <span className="block text-[10px] text-slate-500">保有期間損益率 未計算 / {verticalEstimate.kind === "available" ? verticalEstimate.rateMissingReason : verticalEstimate.reasons.join(" / ")}</span>}
                      </>
                    ) : longOptionDisplay && !isHistoryRow ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">実績分母 <span className="font-normal">（{currentEstimate.kind !== "not_applicable" && currentEstimate.denominator ? currentEstimate.denominator.label : "確認済み開始実績"}）</span></span>
                        {currentEstimate.kind !== "not_applicable" && currentEstimate.denominator ? <span className="block text-slate-950">{currentEstimate.denominator.currency === "JPY" ? formatJPY(currentEstimate.denominator.amount) : formatUSD(currentEstimate.denominator.amount)}</span> : <span className="block text-slate-500">未確認</span>}
                        {currentEstimate.kind === "available" ? <span className={`block text-[11px] font-semibold ${currentEstimate.profitPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>保有期間損益率 {currentEstimate.profitPct >= 0 ? "+" : ""}{formatPct(currentEstimate.profitPct)}</span> : currentEstimate.kind === "missing" ? <span className="block text-[10px] text-slate-500">保有期間損益率 未計算 / {currentEstimate.reason}</span> : null}
                      </>
                    ) : usesCurrentEstimate ? (
                      <>
                        <span className="block text-[11px] font-bold text-slate-500">実績分母 <span className="font-normal">（{currentEstimate.denominator ? currentEstimate.denominator.label : "確認済み開始実績"}）</span></span>
                        {currentEstimate.denominator ? <span className="block text-slate-950">{currentEstimate.denominator.currency === "JPY" ? formatJPY(currentEstimate.denominator.amount) : formatUSD(currentEstimate.denominator.amount)}</span> : <span className="block text-slate-500">未確認</span>}
                        {currentEstimate.kind === "available" ? <span className={`block text-[11px] font-semibold ${currentEstimate.profitPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>保有期間損益率 {currentEstimate.profitPct >= 0 ? "+" : ""}{formatPct(currentEstimate.profitPct)}</span> : currentEstimate.kind === "missing" ? <span className="block text-[10px] text-slate-500">保有期間損益率 未計算 / {currentEstimate.reason}</span> : null}
                      </>
                    ) : isHistoryRow && historyPerformance?.historicalAnnualReturnMissingReason ? (
                      <>
                        <span className="mb-1 block text-[11px] font-bold text-slate-500">実績分母</span>
                        <span className="block text-slate-500">未確認</span>
                        <span className="block text-[10px] text-slate-500">{historyPerformance.historicalAnnualReturnMissingReason}</span>
                      </>
                    ) : isHistoryRow && isNAccountRow ? (
                      <>
                        {holdingPeriodReturnPct === undefined ? (
                          <span className="block text-slate-500">損益率 未計算</span>
                        ) : (
                          <>
                            <span className="block text-[11px] font-bold text-slate-500">損益率（保有期間）</span>
                            <span className={`block text-base font-extrabold ${holdingPeriodReturnPct >= 0 ? "text-emerald-700" : "text-red-700"}`}>{holdingPeriodReturnPct >= 0 ? "+" : ""}{formatPct(holdingPeriodReturnPct)}</span>
                          </>
                        )}
                        <span className="block text-[10px] text-slate-500">実績分母（{primary.label}） {primary.amountUSD === undefined ? "未確認" : formatUSD(primary.amountUSD)}</span>
                      </>
                    ) : primary.currency === "USD" ? (
                      <>
                        {isHistoryRow ? <span className="mb-1 block text-[11px] font-bold text-slate-500">実績分母 <span className="font-normal">（{primary.label}）</span></span> : null}
                        <span className="block">{primary.amountUSD === undefined ? "未確認" : formatUSD(primary.amountUSD)}</span>
                        <span className="block text-xs text-slate-500">
                          {hasEffectiveFx && Math.abs(primary.amountJPY) > 0.5 ? `参考 ${formatJPY(primary.amountJPY)}` : "参考JPY未計算"}
                        </span>
                      </>
                    ) : (
                      <>
                        {isHistoryRow ? <span className="mb-1 block text-[11px] font-bold text-slate-500">実績分母</span> : null}
                        {formatJPY(primary.amountJPY)}
                      </>
                    )}
                  </td>
                  <td className="numeric-input py-3 pr-3 text-right font-semibold">
{referencePositionEstimate ? <BasisMetric result={referencePositionEstimate} compact /> : isHistoryRow && isNAccountRow ? (
                      historyPerformance?.historicalAnnualReturnMissingReason || primary.annualReturnPct === undefined ? (
                        <>
                          <span className="block text-[11px] font-bold text-slate-500">年率換算（参考）</span>
                          <span className="block text-slate-500">未計算</span>
                          <span className="block text-[10px] text-slate-500">{historyPerformance?.historicalAnnualReturnMissingReason ?? "実績分母"}</span>
                        </>
                      ) : (
                        <>
                          <span className="block text-[11px] font-bold text-slate-500">年率換算（参考）</span>
                          <span className="block font-semibold text-slate-700">{primary.annualReturnPct >= 0 ? "+" : ""}{formatPct(primary.annualReturnPct)}</span>
                          {realizedOptionDays !== undefined ? <span className="block text-[10px] font-normal text-slate-500">保有{realizedOptionDays}日</span> : null}
                        </>
                      )
                    ) : (
                      <span className="whitespace-nowrap">{annualReturnLabel}</span>
                    )}
                    {isHistoryRow && !isNAccountRow ? <span className="mt-1 block text-[11px] font-semibold text-slate-500">税前 / 税後</span> : null}
                    {!isHistoryRow && premiumDisplay.coveredCallAssignmentEstimate ? (
                      <details className="mt-1 text-[10px] text-sky-900"><summary className="cursor-pointer">権利行使想定</summary>
                      <span className="block rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-left text-[10px] font-semibold leading-4 text-sky-950">
                        <span className="block text-sky-800">主分母: 取得原価 {formatUSD(premiumDisplay.coveredCallAssignmentEstimate.costBasisDenominatorUSD)}</span>
                        {premiumDisplay.coveredCallAssignmentEstimate.currentPriceDenominatorUSD !== undefined &&
                        Math.abs(premiumDisplay.coveredCallAssignmentEstimate.currentPriceDenominatorUSD - premiumDisplay.coveredCallAssignmentEstimate.costBasisDenominatorUSD) > 0.005 ? (
                          <span className="block text-sky-700">参考: 現在株価ベース {formatUSD(premiumDisplay.coveredCallAssignmentEstimate.currentPriceDenominatorUSD)}</span>
                        ) : null}
                        <span className="block">株式売却益 {formatUSD(premiumDisplay.coveredCallAssignmentEstimate.stockSaleGainUSD)}</span>
                        <span className="block">プレミアム込み想定益 {formatUSD(premiumDisplay.coveredCallAssignmentEstimate.totalWithPremiumUSD)}</span>
                        <span className="block">手数料後想定益 {formatUSD(premiumDisplay.coveredCallAssignmentEstimate.totalAfterFeesUSD)}</span>
                        {premiumDisplay.coveredCallAssignmentEstimate.annualReturnPct !== undefined ? (
                          <span className="block">
                            想定年率 {formatPct(premiumDisplay.coveredCallAssignmentEstimate.annualReturnPct)}
                            {premiumDisplay.coveredCallAssignmentEstimate.netAnnualReturnPct !== undefined
                              ? ` / 手数料後 ${formatPct(premiumDisplay.coveredCallAssignmentEstimate.netAnnualReturnPct)}`
                              : ""}
                          </span>
                        ) : null}
                      </span>
                      </details>
                    ) : null}
                  </td>
                  <td
                    className={`py-3 pr-3 text-right text-xs font-bold ${
                      blockingCount > 0 ? "text-red-700" : countableWarnings.length > 0 ? "text-amber-700" : "text-emerald-700"
                    }`}
                    title="NGは注文前に解消すべき重大警告、注意は確認項目です。"
                  >
                    <span className="block" aria-label={countableWarnings.length === 0 ? "警告なし" : warningLabel} title={firstVisibleWarning?.message}>{warningLabel}</span>
                    {actionableWarning ? (
                      <button
                        type="button"
                        aria-label={`${actionableWarning.actionLabel ?? "反対売買判断へ"}: ${actionableWarning.message}`}
                        className="mt-1 rounded border border-current px-1.5 py-0.5 text-[10px] font-bold hover:bg-white"
                        onClick={(event) => {
                          event.stopPropagation();
                          onWarningAction?.(simulation.id, actionableWarning);
                        }}
                      >
                        確認
                      </button>
                    ) : null}
                    {!isHistoryRow &&
                    simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" &&
                    coveredCallCoverage.coveredShares > 0 &&
                    coveredCallCoverage.requiredShares > 0 ? (
                      <details className="mt-1 text-[10px] text-emerald-800"><summary className="cursor-pointer">カバー済み {coveredCallCoverage.coveredShares}/{coveredCallCoverage.requiredShares}株</summary><span className="block">N口座の株式カバー状況</span></details>
                    ) : null}
                  </td>
                  <td className={`py-3 pr-3 lg:sticky lg:right-[60px] lg:z-10 ${isFocusedPositionRow ? "lg:bg-emerald-100" : isHistoryRow ? "lg:bg-slate-50" : "lg:bg-white"}`}>
                    {partialCloseSummary ? <p className="mb-1 whitespace-nowrap text-[10px] font-semibold leading-4 text-slate-600" title={`一部決済済み: ${partialCloseSummary}`}>一部決済: {partialCloseSummary}</p> : null}
                    {simulationExitOrderReviews.length > 0 ? <details className="text-[10px]"><summary className="cursor-pointer">未約定注文 {simulationExitOrderReviews.length}件</summary><div className="mt-1">{simulationExitOrderReviews.map((review) => {
                      const prices = [review.takeProfitOrder?.price, review.upperExitOrder?.stopPrice ?? review.upperExitOrder?.price]
                        .filter((price): price is number => typeof price === "number" && Number.isFinite(price) && price > 0)
                        .map((price) => formatUSD(price));
                      return (
                        <div key={`${review.simulationId}:${review.legId}`} className="mb-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-left text-xs text-sky-950">
                          <div className="font-bold">
                            {review.upperExitOrder && !review.takeProfitOrder ? "逆指値注文あり（未約定）" : "決済注文あり（未約定）"}
                            {prices.length > 0 ? ` / ${prices.join(" / ")}` : ""}
                          </div>
                          <button
                            type="button"
                            className="mt-1 rounded border border-sky-300 bg-white px-2 py-1 font-bold text-sky-900 hover:bg-sky-100"
                            onClick={(event) => {
                              event.stopPropagation();
                              onSaxoExitOrderAction?.(review.simulationId, review.legId);
                            }}
                          >
                            Saxoの注文を見る（任意）
                          </button>
                        </div>
                      );
                    })}</div></details> : null}
                    {simulationConfirmedExitOrderReviews.length > 0 ? <span className="mb-1 inline-flex whitespace-nowrap rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">注文照合済み {simulationConfirmedExitOrderReviews.length}件</span> : null}
                    {!isHistoryRow && (simulation.strategyType === "bear_put_spread" || verticalDefinition) ? (
                      <button type="button" className="rounded-md border border-teal-300 bg-teal-50 px-2 py-1 text-left text-xs font-bold text-teal-900 hover:bg-teal-100" onClick={(event) => { event.stopPropagation(); onCurrentEstimateAction?.(simulation.id, bearPutEstimate?.kind === "available" ? bearPutEstimate.evaluatedLegs[0]?.legId : verticalEstimate?.kind === "available" ? verticalEstimate.evaluatedLegIds[0] : undefined, "exit_price"); }}>
                        戦略の決済を確認
                      </button>
                    ) : isHistoryRow && historyPerformance?.historicalAnnualReturnMissingReason ? (
                      <button
                        type="button"
                        className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-left text-xs font-bold text-amber-800 hover:bg-amber-100"
                        onClick={(event) => {
                          event.stopPropagation();
                          onHistoryEntryAction?.(simulation.id);
                        }}
                      >
                        購入時約定を確認
                      </button>
                    ) : primaryTask.type === "complete" ? (
                      <span
                        className="inline-flex rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800"
                        title={primaryTask.detail}
                      >
                        完了（追加操作なし）
                      </span>
                    ) : (
                      <div className="grid gap-1">
                        {rowPrimaryTask ? <button
                            key={rowPrimaryTask.id}
                            type="button"
                            aria-label={`${rowPrimaryTask.label}: ${rowPrimaryTask.detail}`}
                            className={`rounded-md border px-1.5 py-1 text-left text-[11px] font-bold ${rowPrimaryTask.severity === "danger" ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100" : rowPrimaryTask.severity === "warning" ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-white"}`}
                            title={rowPrimaryTask.detail}
                            onClick={(event) => { event.stopPropagation(); onWorkflowTaskAction?.(simulation.id, rowPrimaryTask); }}
                          >{compactWorkflowActionLabel(rowPrimaryTask.label)}</button> : null}
                        {rowAdditionalTasks.length > 0 ? <details className="text-[10px]"><summary className="cursor-pointer whitespace-nowrap text-slate-500">他の確認 {rowAdditionalTasks.length}件</summary><div className="mt-1 grid gap-1">{rowAdditionalTasks.map((workflowTask) => (
                          <button
                            key={workflowTask.id}
                            type="button"
                            className={`rounded-md border px-2 py-1 text-left text-xs font-bold ${
                              workflowTask.severity === "danger"
                                ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
                                : workflowTask.severity === "warning"
                                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                  : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-white"
                            }`}
                            title={workflowTask.detail}
                            onClick={(event) => {
                              event.stopPropagation();
                              onWorkflowTaskAction?.(simulation.id, workflowTask);
                            }}
                          >
                            {workflowTask.label}
                          </button>
                        ))}</div></details> : null}
                      </div>
                    )}
                  </td>
                  <td className={`py-2 pr-1 text-right lg:sticky lg:right-0 lg:z-10 ${isFocusedPositionRow ? "lg:bg-emerald-100" : isHistoryRow ? "lg:bg-slate-50" : "lg:bg-white"}`}>
                    <div className="flex flex-col items-end gap-1">
                    <button
                      aria-label={`${tickerLabel}を編集`}
                      className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-700"
                      title="この建玉を編集"
                      onClick={(event) => {
                        event.stopPropagation();
                        onEdit(simulation.id);
                      }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      aria-label={`${tickerLabel}を削除`}
                      className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                      title="この建玉を削除"
                      disabled={Boolean(simulation.strategyGroupId)}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDelete(simulation.id);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                    </div>
                  </td>
                </tr>
                </Fragment>
              );
            })}
            {showHistory && historySimulations.length === 0 && closedLegHistoryItems.length > 0 ? <>
              <tr className="bg-slate-100"><td colSpan={12} className="py-2 pr-3 text-xs font-bold text-slate-600">履歴: 決済済み・権利行使済み・満期終了</td></tr>
              <ClosedLegHistoryRows items={closedLegHistoryItems} onOpen={onHistoryLegAction} />
            </> : null}
          </tbody>
        </table>
      </div> : null}
      {workspace === "live" && !isPositionFocusMode && holdingObservation ? <details className="mt-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm">
        <summary className="cursor-pointer font-semibold text-slate-950">現在保有の照合・取得（必要な場合だけ開く）</summary>
        <section aria-label="現在の保有確認" className="pt-2">
        <h3 className="font-bold text-slate-950">現在の保有確認</h3>
        {holdings?.observed.length ? <><p className="mt-1">Saxoの現在保有（取得時点）</p><div className="mt-2 flex flex-wrap gap-2">{holdings.observed.map(position => { const identity = stockObservationIdentity(position)!, registered=findRegisteredHolding(position,holdingObservation.positions,holdingObservation.coverage,holdingObservation.connected,wheelCycles); return <div key={identity} className="rounded border border-teal-200 bg-white p-2"><p>{position.symbol} / {position.accountAssignment}口座 / {typeof position.quantity === "number" && Number.isFinite(position.quantity) ? `${position.quantity.toLocaleString()}株` : "株数未確認"}</p><p className="text-xs text-slate-600">Saxo取得日時: {formatObservationTime(position.fetchedAt)}</p>{registered ? <><p className="font-semibold text-teal-800">ホイール管理に登録済み・追加の登録操作は不要です</p><p className="text-xs">Saxoの現在保有と登録済みの管理台帳を照合しています。</p><details className="text-xs"><summary>過去の取得経緯（未照合）</summary><p>過去の取得経緯・費用は未照合です。移管や過去取引との紐づけを確定しません。</p></details></> : <p className="text-xs text-slate-600">取得経緯は未照合です。</p>}<button type="button" className="mt-1 rounded bg-teal-700 px-3 py-2 font-bold text-white" onClick={() => registered ? onOpenWheelCycle?.(registered.id) : onOpenStockObservation?.(identity)}>{position.symbol}{registered ? "のホイール管理を開く" : "の現在保有を確認"}（{position.accountAssignment}口座）</button></div>; })}</div>{holdingObservation.coverage !== "complete" ? <p className="mt-1">一部の取得範囲は未確認です。</p> : null}</> : <><p className="mt-1">{holdingObservation.phase === "failed" ? "現在建玉を取得できませんでした。再確認してください。" : holdingObservation.phase === "disconnected" ? "Saxo未接続のため、現在保有は未照合です。接続後に現在建玉だけを取得できます。" : holdingObservation.phase === "fetching" ? "現在建玉を取得中です。" : holdingObservation.phase === "partial" ? "取得は一部のみです。現在保有全体は未照合です。" : holdingObservation.phase === "complete" ? "取得結果を確認してください。銘柄や口座が確認できない保有はここに確定表示しません。" : "現在保有はまだ取得していません。"}</p><button type="button" className="mt-2 rounded bg-slate-900 px-3 py-2 font-bold text-white" onClick={onOpenHoldingConnection}>{holdingObservation.phase === "disconnected" ? "Saxoの接続・診断を開く" : "現在建玉の取得画面を開く"}</button></>}
        {pendingAcquisitions.length ? <p className="mt-2 text-xs text-slate-700">過去の株式取得記録の確認待ち {pendingAcquisitions.length}件。現在の保有とは別に確認できます。</p> : null}
      </section></details> : null}
      {focusedSimulation && focusedSimulation.optionLegs.length > 0 && !endedStatuses.has(focusedSimulation.status) ? <PositionBasisCard simulation={focusedSimulation} fx={currentEstimateFxQuote} /> : null}
      {payoffPosition ? <AccountExpiryPayoffDialog key={payoffPosition.id} initial={payoffPosition} account={getAccountEnvironmentLabel(payoffPosition.accountEnvironment)} positions={simulations.filter((position) => position.status === "open" && position.accountEnvironment === payoffPosition.accountEnvironment && position.accountCode === payoffPosition.accountCode && position.accountCurrency === payoffPosition.accountCurrency)} onClose={() => setPayoffPositionId(undefined)} /> : null}
    </section>
  );
}

function getAccountEnvironmentLabel(environment: TradeSimulation["accountEnvironment"]): string {
  if (environment === "DEMO_JPY_BASE") return "DEMO / JPYベース";
  if (environment === "PROD_N_USD_SETTLEMENT") return "N / USD";
  return "P / JPY";
}

function getJournalFocusLabel(simulation: TradeSimulation): string {
  const leg = simulation.optionLegs[0];
  const legLabel = leg
    ? `${leg.type === "call" ? "C" : "P"}${formatUSD(leg.strikeUSD)} ${leg.expiryDate || simulation.expiryDate}`
    : simulation.expiryDate;
  return [getSimulationTickerDisplayLabel(simulation), legLabel].filter(Boolean).join(" ");
}

function getStockAcquisitionSummary(simulation: TradeSimulation): { shares: number; price: string; date: string; account: string } | null {
  const acquisition = simulation.stockAcquisition;
  if (simulation.status !== "assigned" || !acquisition?.enabled) return null;
  if (!Number.isFinite(acquisition.shares) || acquisition.shares <= 0) return null;
  if (!Number.isFinite(acquisition.priceUSD) || acquisition.priceUSD <= 0) return null;
  return {
    shares: acquisition.shares,
    price: formatUSD(acquisition.priceUSD),
    date: acquisition.acquisitionDate || simulation.expiryDate || "未入力",
    account: getAccountEnvironmentLabel(acquisition.accountEnvironment),
  };
}

function getStockTransferForSimulation(simulation: TradeSimulation, stockTransfers: StockTransferEvent[]): StockTransferEvent | undefined {
  const shares = simulation.stockPosition?.shares ?? simulation.stockAcquisition?.shares ?? 0;
  if (shares <= 0) return undefined;
  return stockTransfers.find(
    (transfer) =>
      transfer.sourceSimulationId === simulation.id &&
      transfer.toAccountCode === "N" &&
      Math.abs(transfer.shares - shares) <= 0.0001,
  );
}
