import type { OptionLeg, TradeSimulation } from "@/types/domain";
import { calculatePutAssignmentCapitalTotalUSD } from "./calculations";
import { resolveCloseCommissionUSD } from "./closeCommissionStandard";
import { resolveCurrentEstimateFx, type ResolvedCurrentEstimateFx } from "./currentEstimateFx";
import { getOptionCloseCompletion, getRemainingOptionLegs } from "./optionCloseExecutions";
import { getCanonicalOptionEntryExecutions } from "./optionEntryExecutions";
import { isValidCalendarDate, resolveSyntheticPositionDates } from "./syntheticPositionDates";
import type { FxQuote } from "@/lib/marketData";

export type PutAssignmentPolicy = "accept" | "avoid" | "unknown";
export type CurrentPositionEstimateRequirement = { legId?: string; field: "exit_price" | "entry_execution" | "close_fee" | "denominator" };
export type CurrentPositionEstimateDenominator = { amount: number; currency: "USD" | "JPY"; label: string; evaluationScope?: "synthetic_combined" | "remaining_leg"; evaluatedLegId?: string };
export type CurrentPositionEstimate =
  | { kind: "not_applicable" }
  | { kind: "missing"; primaryLabel: "現在決済年率"; reason: string; missingRequirements: CurrentPositionEstimateRequirement[]; denominator?: CurrentPositionEstimateDenominator }
  | { kind: "available"; primaryLabel: "現在決済年率"; annualizedReturnPct: number; profitUSD: number; profitPct: number; denominator: CurrentPositionEstimateDenominator; currency?: "USD"; evaluationScope?: "synthetic_combined" | "remaining_leg"; evaluatedLegId?: string; evaluatedLegLabel?: "C買い" | "P売り" }
  | { kind: "available"; primaryLabel: "現在決済年率"; annualizedReturnPct: number; profitJPY: number; profitPct: number; denominator: CurrentPositionEstimateDenominator; currency: "JPY"; fx: ResolvedCurrentEstimateFx; evaluationScope?: "synthetic_combined" | "remaining_leg"; evaluatedLegId?: string; evaluatedLegLabel?: "C買い" | "P売り" };

/** Display-only, leg-scoped evidence for a partial synthetic.  The parent
 * ticket's net debit/credit must never become the surviving leg's entry cost. */
export type SyntheticRemainingLegMoneySummary = {
  leg: OptionLeg;
  remainingContracts: number;
  entryPremiumUSD?: number;
  entryFeeUSD?: number;
  entryNetCashflowUSD?: number;
  exitPriceUSD?: number;
  closeFeeUSD?: number;
  closeCashflowUSD?: number;
  closedExecutions: TradeSimulation["optionCloseExecutions"];
};

function isPositiveFinite(value: number | undefined): value is number { return value !== undefined && Number.isFinite(value) && value > 0; }
function currentExitPrice(leg: OptionLeg): number | undefined { return isPositiveFinite(leg.closeCostUSD) ? leg.closeCostUSD : undefined; }
function isExplicitFee(value: number | undefined): value is number { return value !== undefined && Number.isFinite(value) && value >= 0; }
function roundUsdMoney(value: number): number { return Math.round((value + Number.EPSILON) * 100) / 100; }
function missing(reason: string, missingRequirements: CurrentPositionEstimateRequirement[], denominator?: CurrentPositionEstimateDenominator): CurrentPositionEstimate { return { kind: "missing", primaryLabel: "現在決済年率", reason, missingRequirements, denominator }; }
/** USD current estimates require confirmed USD entry executions; P/JPY report values are never converted here. */
function getConfirmedEntryNetCashflowUSD(simulation: TradeSimulation, legs: OptionLeg[]): number | undefined { const executions=getCanonicalOptionEntryExecutions(simulation); let net=0; for (const leg of legs) { const entry=executions.find((item)=>item.legId===leg.id&&item.confirmed); if (!entry || entry.settlementCurrency!=="USD" || !Number.isFinite(entry.fillPriceUSD) || entry.fillPriceUSD<=0 || !Number.isFinite(entry.contracts) || entry.contracts<=0 || !isExplicitFee(entry.commissionUSD)) return undefined; const premium=entry.fillPriceUSD*entry.contracts*100; net+=(leg.side==="sell"?premium:-premium)-entry.commissionUSD; } return net; }

function getConfirmedEntryNetCashflowUSDForRemainingLeg(simulation: TradeSimulation, leg: OptionLeg, remaining: number): number | undefined {
  const entry=getCanonicalOptionEntryExecutions(simulation).find((item)=>item.legId===leg.id&&item.confirmed);
  if (!entry || entry.settlementCurrency!=="USD" || !Number.isFinite(entry.fillPriceUSD) || entry.fillPriceUSD<=0 || !Number.isFinite(entry.contracts) || entry.contracts<=0 || entry.contracts<remaining || !isExplicitFee(entry.commissionUSD)) return undefined;
  return (leg.side === "sell" ? entry.fillPriceUSD * remaining * 100 : -entry.fillPriceUSD * remaining * 100) - entry.commissionUSD * (remaining / entry.contracts);
}

/** Exact rate denominator, independent of the current quote. P/JPY remains JPY. */
export function resolveCurrentPositionEstimateDenominator(simulation: TradeSimulation): CurrentPositionEstimateDenominator | undefined {
  if (simulation.status !== "open") return undefined;
  if (simulation.strategyType === "synthetic_forward") {
    const completion=getOptionCloseCompletion(simulation);
    if (completion.state === "invalid" || completion.state === "complete") return undefined;
    if (completion.state === "partial") {
      const remaining=getRemainingOptionLegs(simulation);
      if (remaining.length !== 1 || !isPositiveFinite(remaining[0].progress.remainingContracts)) return undefined;
      const leg=remaining[0].leg; const contracts=remaining[0].progress.remainingContracts;
      const entry=getConfirmedEntryNetCashflowUSDForRemainingLeg(simulation,leg,contracts);
      if (entry===undefined) return undefined;
      const amount=leg.side==="buy"?Math.max(0,-entry):leg.strikeUSD*100*contracts;
      return isPositiveFinite(amount)?{amount:roundUsdMoney(amount),currency:"USD",label:leg.side==="buy"?"残存C買い支払額":"残存P売り割当資金",evaluationScope:"remaining_leg",evaluatedLegId:leg.id}:undefined;
    }
    const call=simulation.optionLegs.find((leg)=>leg.type==="call"&&leg.side==="buy"); const put=simulation.optionLegs.find((leg)=>leg.type==="put"&&leg.side==="sell");
    if (!call||!put) return undefined;
    const entry=getConfirmedEntryNetCashflowUSD(simulation,[call,put]); if (entry===undefined) return undefined;
    const amount=calculatePutAssignmentCapitalTotalUSD(simulation)+Math.max(0,-entry);
    return isPositiveFinite(amount)?{amount:roundUsdMoney(amount),currency:"USD",label:"割当資金＋建玉時純支払",evaluationScope:"synthetic_combined"}:undefined;
  }
  const long=simulation.optionLegs.find((leg)=>leg.side==="buy"&&(leg.type==="call"||leg.type==="put")); const put=simulation.optionLegs.find((leg)=>leg.side==="sell"&&leg.type==="put"); const leg=long??put;
  if (!leg) return undefined;
  if (simulation.accountEnvironment === "PROD_P_JPY_SETTLEMENT") {
    if (!long) return undefined;
    const entry=getCanonicalOptionEntryExecutions(simulation).find((item)=>item.legId===leg.id&&item.confirmed&&item.settlementCurrency==="JPY"); const amount=entry?.brokerBookedAmountJPY===undefined?undefined:Math.abs(entry.brokerBookedAmountJPY);
    return isPositiveFinite(amount)?{amount,currency:"JPY",label:"確認済み開始記帳額"}:undefined;
  }
  if (simulation.accountEnvironment!=="PROD_N_USD_SETTLEMENT") return undefined;
  const entry=getConfirmedEntryNetCashflowUSD(simulation,[leg]); if (entry===undefined) return undefined;
  const amount=long?Math.max(0,-entry):calculatePutAssignmentCapitalTotalUSD(simulation);
  return isPositiveFinite(amount)?{amount:roundUsdMoney(amount),currency:"USD",label:long?"確認済み開始支払額":"P売り割当資金"}:undefined;
}

function calculateRemainingLegEstimate(simulation: TradeSimulation, leg: OptionLeg, remaining: number, elapsedDays: number): CurrentPositionEstimate {
  const denominator=resolveCurrentPositionEstimateDenominator(simulation);
  const exit=currentExitPrice(leg); const label=leg.type === "call" ? "C買い" : "P売り";
  if (!exit) return missing(leg.side === "buy" ? "現在売却価格 未取得" : "買戻し価格 未取得", [{ legId: leg.id, field: "exit_price" }],denominator);
  const entry=getCanonicalOptionEntryExecutions(simulation).find((item)=>item.legId===leg.id&&item.confirmed);
  if (!entry || entry.settlementCurrency!=="USD" || !Number.isFinite(entry.fillPriceUSD) || entry.fillPriceUSD<=0 || !Number.isFinite(entry.contracts) || entry.contracts<=0 || entry.contracts<remaining || !isExplicitFee(entry.commissionUSD)) return missing("建玉時実績 未確認", [{ legId: leg.id, field: "entry_execution" }]);
  const close=resolveCloseCommissionUSD(simulation,leg); if (close.kind!=="resolved") return missing(close.reason??"決済想定手数料 未確認", [{ legId: leg.id, field: "close_fee" }]);
  const ratio=remaining/entry.contracts; const entryCashflow=(leg.side === "sell" ? entry.fillPriceUSD * remaining * 100 : -entry.fillPriceUSD * remaining * 100) - entry.commissionUSD * ratio;
  const profitUSD=(leg.side === "buy" ? exit : -exit)*remaining*100 + entryCashflow - close.amountUSD*(remaining/leg.quantity);
  const denominatorUSD=denominator?.currency==="USD"?denominator.amount:undefined;
  if (!isPositiveFinite(denominatorUSD)) return missing("正本分母 未確認", [{field:"denominator"}]);
  return {kind:"available",primaryLabel:"現在決済年率",annualizedReturnPct:(profitUSD/denominatorUSD)*(365/elapsedDays)*100,profitUSD,profitPct:(profitUSD/denominatorUSD)*100,denominator:denominator!,evaluationScope:"remaining_leg",evaluatedLegId:leg.id,evaluatedLegLabel:label};
}

export function getSyntheticRemainingLegMoneySummary(simulation: TradeSimulation): SyntheticRemainingLegMoneySummary | undefined {
  if (simulation.strategyType !== "synthetic_forward" || simulation.status !== "open") return undefined;
  const completion=getOptionCloseCompletion(simulation); const remaining=getRemainingOptionLegs(simulation);
  if (completion.state !== "partial" || remaining.length !== 1) return undefined;
  const {leg,progress}=remaining[0]; const remainingContracts=progress.remainingContracts;
  if (typeof remainingContracts!=="number" || !Number.isFinite(remainingContracts) || remainingContracts<=0) return undefined;
  const entry=getCanonicalOptionEntryExecutions(simulation).find((item)=>item.legId===leg.id&&item.confirmed);
  const usable=entry!==undefined && entry.settlementCurrency==="USD" && typeof entry.fillPriceUSD==="number" && Number.isFinite(entry.fillPriceUSD) && entry.fillPriceUSD>0 && typeof entry.contracts==="number" && Number.isFinite(entry.contracts) && entry.contracts>=remainingContracts && isExplicitFee(entry.commissionUSD);
  const ratio=usable&&entry ? remainingContracts/entry.contracts : undefined;
  const entryPremiumUSD=usable&&entry ? entry.fillPriceUSD*remainingContracts*100 : undefined;
  const entryFeeUSD=usable&&entry&&ratio!==undefined&&entry.commissionUSD!==undefined ? entry.commissionUSD*ratio : undefined;
  const entryNetCashflowUSD=entryPremiumUSD!==undefined && entryFeeUSD!==undefined ? (leg.side==="sell" ? entryPremiumUSD : -entryPremiumUSD)-entryFeeUSD : undefined;
  const exitPriceUSD=currentExitPrice(leg); const close=resolveCloseCommissionUSD(simulation,leg);
  const closeFeeUSD=close.kind==="resolved" ? close.amountUSD*(remainingContracts/leg.quantity) : undefined;
  const closeCashflowUSD=exitPriceUSD!==undefined && closeFeeUSD!==undefined ? (leg.side==="sell" ? -1 : 1)*exitPriceUSD*remainingContracts*100-closeFeeUSD : undefined;
  const closedExecutions=(simulation.optionCloseExecutions??[]).filter((execution)=>execution.confirmed&&execution.legId!==leg.id);
  return {leg,remainingContracts,entryPremiumUSD,entryFeeUSD,entryNetCashflowUSD,exitPriceUSD,closeFeeUSD,closeCashflowUSD,closedExecutions};
}

export function getSyntheticPutAssignmentPolicy(simulation: TradeSimulation): PutAssignmentPolicy {
  if (simulation.strategyType !== "synthetic_forward") return "unknown";
  const put = simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell");
  return put?.assignmentPolicy === "accept" || put?.assignmentPolicy === "avoid" ? put.assignmentPolicy : "unknown";
}

export function applySyntheticPutAssignmentPolicy(simulation: TradeSimulation, policy: Exclude<PutAssignmentPolicy, "unknown">): TradeSimulation {
  if (simulation.strategyType !== "synthetic_forward") return simulation;
  return { ...simulation, optionLegs: simulation.optionLegs.map((leg) => leg.type === "put" && leg.side === "sell" ? { ...leg, assignmentPolicy: policy, putIntent: policy === "accept" ? "accept_assignment" : "avoid_assignment" } : leg) };
}

export function calculateCurrentPositionEstimate(simulation: TradeSimulation, now = new Date(), currentFxQuote?: FxQuote | null): CurrentPositionEstimate {
  if (simulation.status !== "open") return { kind: "not_applicable" };
  if (simulation.saxoSyntheticImport?.accountingStatus === "unmatched") return missing("開始実績 未照合", [{ field: "entry_execution" }]);
  const isPJPY = simulation.accountEnvironment === "PROD_P_JPY_SETTLEMENT";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const syntheticDates = simulation.strategyType === "synthetic_forward" ? resolveSyntheticPositionDates(simulation, today) : undefined;
  const entryDate = simulation.strategyType === "synthetic_forward" ? syntheticDates?.status === "ready" ? syntheticDates.entryDate : undefined : isValidCalendarDate(simulation.entryDate) ? simulation.entryDate : undefined;
  if (!entryDate) {
    const conflict = syntheticDates?.status === "entry_date_conflict" || syntheticDates?.status === "expiry_conflict";
    return missing(conflict ? "建玉日・満期日 競合" : "建玉日 未確認", [{ field: "denominator" }]);
  }
  const elapsed = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${entryDate}T00:00:00Z`)) / 86400000;
  const elapsedDays = Number.isFinite(elapsed) && elapsed >= 0 ? Math.max(1, Math.floor(elapsed)) : Number.NaN;
  if (!Number.isFinite(elapsedDays)) return missing("建玉日 未取得", [{ field: "denominator" }]);
  const denominator=resolveCurrentPositionEstimateDenominator(simulation);
  if (simulation.strategyType === "synthetic_forward") {
    const completion=getOptionCloseCompletion(simulation);
    if (completion.state === "invalid" || completion.state === "complete") return { kind: "not_applicable" };
    if (completion.state === "partial") { const remaining=getRemainingOptionLegs(simulation); return remaining.length === 1 ? calculateRemainingLegEstimate(simulation,remaining[0].leg,remaining[0].progress.remainingContracts??0,elapsedDays) : {kind:"not_applicable"}; }
    const call = simulation.optionLegs.find((leg) => leg.type === "call" && leg.side === "buy");
    const put = simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell");
    const callExit = call && currentExitPrice(call); const putExit = put && currentExitPrice(put);
    if (!callExit || !putExit) return missing(!callExit && !putExit ? "C売却価格・P買戻し価格 未取得" : !callExit ? "C売却価格 未取得" : "P買戻し価格 未取得", [!callExit ? { legId: call?.id, field: "exit_price" as const } : null, !putExit ? { legId: put?.id, field: "exit_price" as const } : null].filter(Boolean) as CurrentPositionEstimateRequirement[],denominator);
    const entryCashflow = getConfirmedEntryNetCashflowUSD(simulation,[call,put]); const callClose=resolveCloseCommissionUSD(simulation,call); const putClose=resolveCloseCommissionUSD(simulation,put);
    if (entryCashflow===undefined) return missing("建玉時実績 未確認", [{ legId: call.id, field: "entry_execution" }, { legId: put.id, field: "entry_execution" }]);
    if (callClose.kind!=="resolved" || putClose.kind!=="resolved") { const reason=callClose.kind!=="resolved"?callClose.reason:putClose.kind!=="resolved"?putClose.reason:undefined; return missing(reason??"決済想定手数料 未確認", [callClose.kind!=="resolved" ? { legId: call.id, field: "close_fee" as const } : null, putClose.kind!=="resolved" ? { legId: put.id, field: "close_fee" as const } : null].filter(Boolean) as CurrentPositionEstimateRequirement[]); }
    const closeFees=callClose.amountUSD+putClose.amountUSD;
    const profitUSD = callExit * call.quantity * 100 - putExit * put.quantity * 100 + entryCashflow - closeFees;
    const denominatorUSD = denominator?.currency==="USD"?denominator.amount:undefined;
    if (!isPositiveFinite(denominatorUSD)) return missing("正本分母 未確認", [{ field: "denominator" }]);
    return { kind: "available", primaryLabel: "現在決済年率", annualizedReturnPct: (profitUSD / denominatorUSD) * (365 / elapsedDays) * 100, profitUSD, profitPct: (profitUSD / denominatorUSD) * 100, denominator:denominator!, evaluationScope: "synthetic_combined" };
  }
  const long = simulation.optionLegs.find((leg) => leg.side === "buy" && (leg.type === "call" || leg.type === "put"));
  const put = simulation.optionLegs.find((leg) => leg.side === "sell" && leg.type === "put");
  if (!long && !put) return { kind: "not_applicable" };
  const leg = long ?? put!; const exit = currentExitPrice(leg);
  if (!exit) return missing(long ? "現在売却価格 未取得" : "買戻し価格 未取得", [{ legId: leg.id, field: "exit_price" }],denominator);
  if (isPJPY) {
    if (!long) return { kind: "not_applicable" };
    const entry=getCanonicalOptionEntryExecutions(simulation).find((item)=>item.legId===leg.id&&item.confirmed&&item.settlementCurrency==="JPY");
    if (!entry || entry.brokerBookedAmountJPY===undefined || !Number.isFinite(entry.brokerBookedAmountJPY)) return missing("建玉時実績 未確認", [{ legId: leg.id, field: "entry_execution" }]);
    const close=resolveCloseCommissionUSD(simulation,leg);
    if (close.kind!=="resolved") return missing(close.reason??"決済想定手数料 未確認", [{ legId: leg.id, field: "close_fee" }]);
    const fx=resolveCurrentEstimateFx(simulation,currentFxQuote);
    if (fx.kind === "missing") return missing("為替レート 未確認", [{ field: "denominator" }]);
    const closeProceedsJPY=(exit*leg.quantity*100-close.amountUSD)*fx.rateJPYPerUSD; const denominatorJPY=denominator?.currency==="JPY"?denominator.amount:undefined;
    if (!isPositiveFinite(denominatorJPY)) return missing("正本分母 未確認", [{ field: "denominator" }]);
    const profitJPY=closeProceedsJPY+entry.brokerBookedAmountJPY;
    return {kind:"available",primaryLabel:"現在決済年率",annualizedReturnPct:(profitJPY/denominatorJPY)*(365/elapsedDays)*100,profitJPY,profitPct:(profitJPY/denominatorJPY)*100,denominator:denominator!,currency:"JPY",fx};
  }
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT") return { kind: "not_applicable" };
  const entryCashflow = getConfirmedEntryNetCashflowUSD(simulation,[leg]); if (entryCashflow===undefined) return missing("建玉時実績 未確認", [{ legId: leg.id, field: "entry_execution" }]);
  const close=resolveCloseCommissionUSD(simulation,leg);
  if (close.kind!=="resolved") return missing(close.reason??"決済想定手数料 未確認", [{ legId: leg.id, field: "close_fee" }]);
  const profitUSD = (long ? exit : -exit) * leg.quantity * 100 + entryCashflow - close.amountUSD;
  const denominatorUSD = denominator?.currency==="USD"?denominator.amount:undefined;
  if (!isPositiveFinite(denominatorUSD)) return missing("正本分母 未確認", [{ field: "denominator" }]);
  return { kind: "available", primaryLabel: "現在決済年率", annualizedReturnPct: (profitUSD / denominatorUSD) * (365 / elapsedDays) * 100, profitUSD, profitPct: (profitUSD / denominatorUSD) * 100, denominator:denominator! };
}
