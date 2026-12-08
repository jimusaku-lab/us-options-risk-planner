import type { ChangeEvent } from "react";
import { useEffect, useState } from "react";
import { ChevronUp, JapaneseYen, RotateCw } from "lucide-react";
import type { DenominatorMode, ExitBrokerOrderType, ExitOrderPlan, ExitOrderPlanMode, ExitStopLossType, OptionCloseExecution, OptionEntryExecution, OptionEntryOpeningFieldKey, OptionLeg, PutIntent, SimulationStatus, StockTransferEvent, StrategyType, TradeSimulation } from "@/types/domain";
import { DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT, type WorkspaceMode } from "@/store/useOptionsStore";
import { calculateDte, getShortOptionLegs } from "@/domain/calculations";
import { calculateProfitTakeBuybackPriceUSD, getConfirmedBrokerExitOrder, getDefaultExitOrderPlanForLeg, getExitOrderPlanForLeg, normalizeExitOrderPlans } from "@/domain/exitOrderPlan";
import {
  DEFAULT_N_OPTION_STANDARD_COMMISSION_USD,
  applySaxoActualEntryCommission,
  calculateOptionEntryExecutionSummary,
  createOptionEntryExecutionDraft,
  ensureNOptionEntryStandardCommission,
  getNOptionStandardCommissionUSD,
  updateStandardEntryCommissionForContracts,
} from "@/domain/optionEntryExecutions";
import { getCompositeOptionLifecycle, getSyntheticForwardMarginCheck, getSyntheticForwardParentFinalization, getSyntheticForwardTicketNetPremiumUSD, isCompositeOptionStrategy, isSyntheticForwardEntrySaved, validateCompositeOptionPosition, validateSyntheticForwardTicketForOpen } from "@/domain/compositeOptionPosition";
import { applySyntheticPutAssignmentPolicy, getSyntheticPutAssignmentPolicy } from "@/domain/currentPositionEstimate";
import {
  calculateOptionCloseExecutionResults,
  createOptionCloseExecutionDraft,
  deriveSaxoHistoryRealizedPnlAutofill,
  getOptionCloseCompletion,
  hasUnconfirmedCloseExecutionDraft,
  previewOptionCloseExecutionConfirmation,
  validateSaxoHistoryCloseExecution,
} from "@/domain/optionCloseExecutions";
import { previewBearPutSpreadCloseBatch } from "@/domain/spreadCloseBatch";
import { getVerticalSpreadDefinition } from "@/domain/verticalSpread";
import { isStockSettlementRequiredFieldsComplete, normalizeStockSettlement } from "@/domain/stockSettlementState";
import { calculateStockSettlementTaxResult } from "@/domain/tax";
import { createJournalForSimulation } from "@/domain/entryRationaleJournal";
import { getStatusLabel } from "@/domain/strategyLabels";
import { EntryRationaleJournalPanel } from "@/components/journal/EntryRationaleJournalPanel";
import { NumberInput } from "@/components/ui/NumberInput";
import { findOrderCandidatesForLeg, findSaxoAssignmentStockAcquisitionItem, getSaxoHistoryCandidateKeys, isSaxoHistoryMatchingOptionLeg, parseSaxoOptionContract, resolveSaxoHistoryOptionLegMatch, type SaxoApiOrderSnapshot, type SaxoHistoryDiscoveryItem } from "@/features/saxo/saxoAccountSync";
import { formatLocalDate } from "@/lib/date";
import { formatJPY, formatPct, formatUSD } from "@/lib/format";
import { fetchStooqQuote, fetchUsdJpyRate, normalizeTicker } from "@/lib/marketData";
import { ownerAssignmentBlockReason, ownerConfirmedAssignment } from "@/domain/ownerAssignment";

type SimulationEditorProps = {
  simulation: TradeSimulation;
  workspace: WorkspaceMode;
  standardNOptionCommissionUSD?: number;
  canUseExternalQuotes: boolean;
  externalQuoteModeLabel: string;
  onChange: (simulation: TradeSimulation) => void;
  onConfirmSaxoAcquisition?: (expected: TradeSimulation, next: TradeSimulation) => { ok: boolean; reason?: string };
  onConfirmOwnerAcquisition?: (expected: TradeSimulation, next: TradeSimulation) => { ok: boolean; reason?: string };
  saxoHistoryCandidates?: SaxoHistoryDiscoveryItem[];
  saxoOrders?: SaxoApiOrderSnapshot[];
  onDiscardDraft?: (simulationId: string) => void;
  onCloseDecisionAction?: (anchorId: string) => void;
  onCloseEditor?: () => void;
  onOpenDashboard?: () => void;
  onStockAcquisitionCompleteClose?: () => void;
  onOpenPerformance?: () => void;
  onReturnToSaxoHistory?: () => void;
  onRecreateSaxoHistoryCandidate?: (sourceTradeId?: string) => void;
  stockTransfer?: StockTransferEvent;
  focusRequest?: { anchorId: string; requestId: number; saxoHistoryIssue?: "missing-close-candidate"; sourceTradeId?: string; exitOrderReview?: boolean } | null;
};

export function formatCloseHoldingDays(days: number): string {
  return String(Number(days.toFixed(2)));
}

function formatAcquisitionTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "未確認";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} JST`;
}

export function SimulationEditor({ simulation, workspace, standardNOptionCommissionUSD = DEFAULT_N_OPTION_STANDARD_COMMISSION_USD, canUseExternalQuotes, externalQuoteModeLabel, onChange, onConfirmSaxoAcquisition, onConfirmOwnerAcquisition, saxoHistoryCandidates = [], saxoOrders = [], onDiscardDraft, onCloseDecisionAction, onCloseEditor, onOpenDashboard, onStockAcquisitionCompleteClose, onOpenPerformance, onReturnToSaxoHistory, onRecreateSaxoHistoryCandidate, stockTransfer, focusRequest }: SimulationEditorProps) {
  const [saxoAcquisitionSaveError, setSaxoAcquisitionSaveError] = useState("");
  const [quoteStatus, setQuoteStatus] = useState<string>("");
  const [workflowNotice, setWorkflowNotice] = useState<{ message: string; actionLabel: string; anchorId: string } | null>(null);
  const [highlightedAnchorId, setHighlightedAnchorId] = useState<string | null>(null);
  const [entryCandidatePickerId, setEntryCandidatePickerId] = useState<string | null>(null);
  const [isJournalOpen, setIsJournalOpen] = useState(false);
  const [intentionalPartialCloseMode, setIntentionalPartialCloseMode] = useState(false);
  const [intentionalPartialExecutionIds, setIntentionalPartialExecutionIds] = useState<string[]>([]);
  useEffect(() => { setIntentionalPartialCloseMode(false); setIntentionalPartialExecutionIds([]); }, [simulation.id]);
  const callLeg = simulation.optionLegs.find((leg) => leg.type === "call");
  const putLeg = simulation.optionLegs.find((leg) => leg.type === "put");
  const needsCall = ["covered_call", "covered_call_plus_short_put", "short_strangle", "wheel", "long_call", "bull_call_spread", "bear_call_spread", "synthetic_forward", "combo"].includes(
    simulation.strategyType,
  );
  const needsPut = ["short_put", "covered_call_plus_short_put", "short_strangle", "wheel", "long_put", "bull_put_spread", "bear_put_spread", "synthetic_forward", "combo"].includes(
    simulation.strategyType,
  );
  const needsStock = ["covered_call", "covered_call_plus_short_put", "short_strangle", "wheel"].includes(
    simulation.strategyType,
  );
  const needsBrokerMarginInput = ["short_put", "covered_call_plus_short_put", "short_strangle", "wheel", "synthetic_forward", "combo", "custom"].includes(
    simulation.strategyType,
  );
  const defaultEventDate = formatLocalDate();
  const defaultStockSettlement = {
    enabled: false,
    kind: "manual_sale" as const,
    settlementDate: defaultEventDate,
    shares: simulation.stockPosition?.shares ?? 100,
    sellPriceUSD: callLeg?.strikeUSD || simulation.currentPriceUSD,
    costBasisUSD: simulation.stockPosition?.averageCostUSD ?? simulation.currentPriceUSD,
    fxRateJPY: simulation.fxRateJPY,
    commissionUSD: 0,
    commissionJPY: 0,
    source: "manual" as const,
  };
  const stockSettlement = normalizeStockSettlement(simulation.stockSettlement) ?? defaultStockSettlement;
  const defaultStockAcquisition: NonNullable<TradeSimulation["stockAcquisition"]> = {
    enabled: false,
    acquisitionDate: defaultEventDate,
    shares: (putLeg?.quantity ?? 1) * 100,
    priceUSD: putLeg?.strikeUSD ?? simulation.currentPriceUSD,
    accountEnvironment: simulation.accountEnvironment,
    commissionUSD: undefined,
    commissionJPY: undefined,
    source: "manual" as const,
    memo: "",
  };
  const stockAcquisition = simulation.stockAcquisition ?? defaultStockAcquisition;
  const isPendingSaxoAcquisition = stockAcquisition.source === "saxo_history" && stockAcquisition.confirmationStatus === "pending";
  const optionEvidence = saxoHistoryCandidates.filter(item => getSaxoHistoryCandidateKeys(item).includes(stockAcquisition.sourceCandidateId ?? "") && simulation.optionLegs.some(leg => isSaxoHistoryMatchingOptionLeg(simulation, leg, item, "assignment")));
  const directStockEvidence = optionEvidence.length === 1 ? findSaxoAssignmentStockAcquisitionItem(optionEvidence[0], saxoHistoryCandidates) : undefined;
  const directEvidenceMatches = directStockEvidence && getSaxoHistoryCandidateKeys(directStockEvidence).includes(stockAcquisition.sourceStockCandidateId ?? "") && Math.abs(directStockEvidence.quantity ?? NaN) === stockAcquisition.shares && directStockEvidence.price === stockAcquisition.priceUSD && directStockEvidence.tradeDate === stockAcquisition.acquisitionDate;
  const hasValidSaxoAcquisition = isPendingSaxoAcquisition && stockAcquisition.enabled && Number.isFinite(stockAcquisition.shares) && stockAcquisition.shares > 0 && Number.isFinite(stockAcquisition.priceUSD) && stockAcquisition.priceUSD > 0 && stockAcquisition.accountEnvironment === simulation.accountEnvironment && Boolean(directEvidenceMatches) && (!simulation.stockPosition || (simulation.status === "assigned" && simulation.stockPosition.shares === stockAcquisition.shares && simulation.stockPosition.averageCostUSD === stockAcquisition.priceUSD));
  const stockAcquisitionComplete =
    simulation.status === "assigned" &&
    stockAcquisition.enabled &&
    Number.isFinite(stockAcquisition.shares) &&
    stockAcquisition.shares > 0 &&
    Number.isFinite(stockAcquisition.priceUSD) &&
    stockAcquisition.priceUSD > 0;
  const stockSettlementComplete = isStockSettlementRequiredFieldsComplete(stockSettlement);
  const stockSettlementRealizedPnlUSD =
    (stockSettlement.sellPriceUSD - stockSettlement.costBasisUSD) * stockSettlement.shares - (stockSettlement.commissionUSD ?? 0);
  const stockSettlementTaxResult = calculateStockSettlementTaxResult({
    ...simulation,
    stockSettlement,
  });

  const update = (patch: Partial<TradeSimulation>) => onChange({ ...simulation, ...patch });
  const updateAccountEnvironment = (accountEnvironment: TradeSimulation["accountEnvironment"]) => {
    const accountCode = accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "N" : "P";
    onChange({
      ...simulation,
      accountCode,
      accountEnvironment,
      accountCurrency: accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY",
      referenceFxRateJPY: simulation.referenceFxRateJPY ?? simulation.fxRateJPY,
      brokerMarginUSD: accountEnvironment === "PROD_N_USD_SETTLEMENT" ? simulation.brokerMarginUSD ?? (simulation.fxRateJPY > 0 ? simulation.brokerMarginJPY / simulation.fxRateJPY : 0) : simulation.brokerMarginUSD,
    });
  };
  const updateStockSettlement = (patch: Partial<NonNullable<TradeSimulation["stockSettlement"]>>) => {
    const normalizedPatch =
      patch.commissionUSD === undefined
        ? patch
        : {
            ...patch,
            commissionUSD: Math.round(patch.commissionUSD * 100) / 100,
          };
    update({
      stockSettlement: normalizeStockSettlement({
        ...defaultStockSettlement,
        ...stockSettlement,
        ...normalizedPatch,
      }),
    });
  };
  const updateStockAcquisition = (patch: Partial<NonNullable<TradeSimulation["stockAcquisition"]>>) => {
    update({
      stockAcquisition: {
        ...defaultStockAcquisition,
        ...stockAcquisition,
        ...patch,
      },
    });
  };
  const closeAfterStockAcquisitionReview = () => {
    if (!isPendingSaxoAcquisition && stockAcquisitionComplete && stockAcquisition.confirmationStatus !== "confirmed") {
      updateStockAcquisition({ confirmationStatus: "confirmed" });
    }
    (stockAcquisitionComplete ? onStockAcquisitionCompleteClose ?? onCloseEditor : onCloseEditor)?.();
  };
  const confirmSaxoAcquisition = () => {
    if (!hasValidSaxoAcquisition) return;
    const result = onConfirmSaxoAcquisition?.(simulation, {
      ...simulation,
      status: "assigned",
      stockPosition: { ...simulation.stockPosition, shares: stockAcquisition.shares, averageCostUSD: stockAcquisition.priceUSD, denominatorPriceMode: simulation.stockPosition?.denominatorPriceMode ?? "current_price" },
      stockAcquisition: { ...stockAcquisition, confirmationStatus: "confirmed", historyRelationshipSource: "user_confirmed" },
    });
    setSaxoAcquisitionSaveError(result?.ok ? "" : result?.reason ?? "保存できません。確認待ちのままです。");
  };
  const ownerConfirmation = workspace === "live" ? ownerConfirmedAssignment(simulation) : undefined;
  const confirmOwnerAcquisition = () => {
    if (!ownerConfirmation) return;
    const result = onConfirmOwnerAcquisition?.(simulation, ownerConfirmation);
    setSaxoAcquisitionSaveError(result?.ok ? "" : result?.reason ?? "保存できません。確認待ちのままです。");
  };
  const updateStrategy = (strategyType: StrategyType) => {
    const nextNeedsCall = ["covered_call", "covered_call_plus_short_put", "short_strangle", "wheel", "long_call", "bull_call_spread", "bear_call_spread", "synthetic_forward", "combo"].includes(
      strategyType,
    );
    const nextNeedsPut = ["short_put", "covered_call_plus_short_put", "short_strangle", "wheel", "long_put", "bull_put_spread", "bear_put_spread", "synthetic_forward", "combo"].includes(
      strategyType,
    );
    const nextNeedsStock = ["covered_call", "covered_call_plus_short_put", "short_strangle", "wheel"].includes(
      strategyType,
    );
    const isComposite = strategyType === "synthetic_forward" || strategyType === "combo";
    const callSide: OptionLeg["side"] = strategyType === "long_call" || isComposite ? "buy" : "sell";
    const putSide: OptionLeg["side"] = strategyType === "long_put" || strategyType === "bear_put_spread" ? "buy" : "sell";
    const vertical = getVerticalSpreadDefinition(strategyType);
    if (vertical) {
      const existingLong = simulation.optionLegs.find((leg) => leg.type === vertical.optionType && leg.side === "buy");
      const existingShort = simulation.optionLegs.find((leg) => leg.type === vertical.optionType && leg.side === "sell");
      onChange({ ...simulation, strategyType, stockPosition: null, brokerMarginJPY: 0, denominatorMode: "custom", syntheticForwardTicket: undefined, optionLegs: [existingLong ?? { id: `${simulation.id}-${vertical.optionType}-long`, type: vertical.optionType, side: "buy", strikeUSD: 0, premiumUSD: 0, quantity: 1, expiryDate: simulation.expiryDate }, existingShort ?? { id: `${simulation.id}-${vertical.optionType}-short`, type: vertical.optionType, side: "sell", strikeUSD: 0, premiumUSD: 0, quantity: 1, expiryDate: simulation.expiryDate, ...(vertical.optionType === "put" ? { assignmentPolicy: "avoid" as const } : {}) }] });
      return;
    }
    const nextLegs = [
      ...(nextNeedsCall
        ? [
            {
              ...(callLeg ?? {
              id: `${simulation.id}-call`,
              type: "call" as const,
              side: callSide,
              strikeUSD: 0,
              premiumUSD: 0,
              quantity: 1,
              expiryDate: simulation.expiryDate,
              isCovered: nextNeedsStock,
              assignmentPolicy: "unknown" as const,
              }),
              side: callSide,
              isCovered: nextNeedsStock,
            },
          ]
        : []),
      ...(nextNeedsPut
        ? [
            {
              ...(putLeg ?? {
              id: `${simulation.id}-put`,
              type: "put" as const,
              side: putSide,
              strikeUSD: 0,
              premiumUSD: 0,
              quantity: 1,
              expiryDate: simulation.expiryDate,
              putIntent: "can_buy" as const,
              assignmentPolicy: "unknown" as const,
              }),
              side: putSide,
              putIntent: putSide === "sell" ? putLeg?.putIntent ?? "can_buy" : undefined,
            },
          ]
        : []),
    ];
    onChange({
      ...simulation,
      strategyType,
      optionLegs: nextLegs,
      stockPosition: nextNeedsStock
        ? simulation.stockPosition ?? {
            shares: 0,
            averageCostUSD: 0,
            denominatorPriceMode: "current_price",
          }
        : null,
      brokerMarginJPY: nextNeedsPut ? simulation.brokerMarginJPY : 0,
      denominatorMode: strategyType === "short_put" || isComposite ? "cash_secured" : simulation.denominatorMode,
      syntheticForwardTicket: strategyType === "synthetic_forward" ? simulation.syntheticForwardTicket ?? {} : undefined,
      brokerCommissionUSD: strategyType === "synthetic_forward" ? undefined : simulation.brokerCommissionUSD,
    });
  };
  const updateLeg = (id: string, patch: Partial<TradeSimulation["optionLegs"][number]>) => {
    update({
      optionLegs: simulation.optionLegs.map((leg) => (leg.id === id ? { ...leg, ...patch } : leg)),
    });
  };
  const updateSyntheticForwardTicket = (patch: Partial<NonNullable<TradeSimulation["syntheticForwardTicket"]>>) => {
    update({ syntheticForwardTicket: { ...simulation.syntheticForwardTicket, ...patch } });
  };
  const putIntentValue =
    putLeg?.putIntent === "do_not_want_to_buy" || putLeg?.putIntent === "cannot_buy" || putLeg?.putIntent === "avoid_assignment"
      ? "avoid_assignment"
      : "accept_assignment";
  const callRequiredShares = callLeg ? callLeg.quantity * 100 : 0;
  const stockShares = simulation.stockPosition?.shares ?? 0;
  const uncoveredCallShares = Math.max(0, callRequiredShares - stockShares);
  const coveredCallShares = Math.min(stockShares, callRequiredShares);
  const hasUncoveredCall = uncoveredCallShares > 0;
  const callPolicyValue =
    callLeg?.callExitIntent === "naked_buyback"
      ? "naked_buyback"
      : hasUncoveredCall && callLeg?.callExitIntent !== "covered_keep_stock" && simulation.stockPosition?.canSellAtStrike !== false
        ? "naked_buyback"
      : simulation.stockPosition?.canSellAtStrike === false || callLeg?.callExitIntent === "covered_keep_stock"
        ? "keep_stock"
        : "can_sell";
  const optionEntryExecutions = simulation.optionEntryExecutions ?? [];
  const recoveredEntryOptionLegs = recoverEntryOptionLegsFromSaxoDraft(simulation, optionEntryExecutions, saxoHistoryCandidates);
  const entryOptionLegs = simulation.optionLegs.length > 0 ? simulation.optionLegs : recoveredEntryOptionLegs;
  const optionCloseExecutions = simulation.optionCloseExecutions ?? [];
  const spreadCloseBatch = previewBearPutSpreadCloseBatch(simulation);
  const spreadCloseCandidateByLegId = new Map<string, SaxoHistoryDiscoveryItem>();
  if (spreadCloseBatch.applies) {
    for (const candidate of saxoHistoryCandidates) {
      const match = resolveSaxoHistoryOptionLegMatch([simulation], candidate, "close", simulation.id, { allowCloseAccountMismatch: true });
      if (match?.simulation.id === simulation.id && !spreadCloseCandidateByLegId.has(match.leg.id)) spreadCloseCandidateByLegId.set(match.leg.id, candidate);
    }
  }
  const shortExitLegs = getShortOptionLegs(simulation);
  const requestedExitOrderReviewLegId = focusRequest?.exitOrderReview && focusRequest.anchorId.startsWith("exit-order-review-")
    ? focusRequest.anchorId.slice("exit-order-review-".length)
    : undefined;
  const requestedExitOrderReviewLeg = requestedExitOrderReviewLegId
    ? simulation.optionLegs.find((leg) => leg.id === requestedExitOrderReviewLegId)
    : undefined;
  const requestedExitOrders = requestedExitOrderReviewLeg
    ? findOrderCandidatesForLeg(simulation, requestedExitOrderReviewLeg, saxoOrders)
    : [];
  const isComposite = isCompositeOptionStrategy(simulation);
  const isSyntheticForward = simulation.strategyType === "synthetic_forward";
  const isBearPutSpread = simulation.strategyType === "bear_put_spread";
  const compositeValidation = validateCompositeOptionPosition(simulation);
  const compositeLifecycle = getCompositeOptionLifecycle(simulation);
  const referencedCloseLegs = optionCloseExecutions
    .map((execution) => entryOptionLegs.find((leg) => leg.id === execution.legId))
    .filter((leg): leg is OptionLeg => Boolean(leg));
  const executionLegs = (isComposite ? entryOptionLegs : [...shortExitLegs, ...referencedCloseLegs]).filter(
    (leg, index, legs) => legs.findIndex((candidate) => candidate.id === leg.id) === index,
  );
  const syntheticTicketPremiumUSD = getSyntheticForwardTicketNetPremiumUSD(simulation);
  const syntheticMarginCheck = getSyntheticForwardMarginCheck(simulation);
  const syntheticParentFinalization = getSyntheticForwardParentFinalization(simulation);
  const optionEntrySummary = calculateOptionEntryExecutionSummary(simulation);
  const syntheticEntryFeeBreakdown = isSyntheticForward
    ? [callLeg, putLeg]
        .filter((leg): leg is OptionLeg => Boolean(leg))
        .map((leg) => ({
          leg,
          execution: optionEntryExecutions.find((execution) => execution.legId === leg.id),
        }))
        .filter((item) => item.execution?.commissionUSD !== undefined)
    : [];
  const syntheticEntryFeeTotalUSD = syntheticEntryFeeBreakdown.reduce(
    (sum, item) => sum + Math.abs(item.execution?.commissionUSD ?? 0),
    0,
  );
  const showOptionEntryExecutions = ["planned", "entry_confirmation", "open"].includes(simulation.status) || optionEntryExecutions.length > 0;
  const optionCloseResults = calculateOptionCloseExecutionResults(simulation);
  const showOptionCloseExecutions = ["open", "closed", "expired"].includes(simulation.status) || optionCloseExecutions.length > 0;
  const exitOrderPlans = normalizeExitOrderPlans(simulation);
  const updateExitOrderPlan = (legId: string, patch: Partial<ExitOrderPlan>) => {
    const leg = shortExitLegs.find((item) => item.id === legId);
    if (!leg) return;
    const exitOrderPlan = exitOrderPlans.find((plan) => plan.legId === legId) ?? getDefaultExitOrderPlanForLeg(leg);
    const nextPlan = {
      ...exitOrderPlan,
      ...patch,
      scope: "leg" as const,
      legId,
    };
    const stopLossType = nextPlan.stopLossType ?? "buyback_price";
    const stopLossValue =
      stopLossType === "stock_price_line"
        ? nextPlan.stopLossStockPriceUSD ?? 0
        : stopLossType === "loss_amount"
          ? simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
            ? nextPlan.stopLossAmountUSD ?? 0
            : nextPlan.stopLossAmountJPY ?? 0
          : nextPlan.stopLossBuybackPriceUSD ?? 0;
    const targetPremiumKeepPercent = nextPlan.profitTakePremiumKeepPercent ?? 60;
    onChange({
      ...simulation,
      exitOrderPlan: leg.type === "put" ? nextPlan : simulation.exitOrderPlan,
      exitOrderPlans: [
        ...exitOrderPlans.filter((plan) => plan.legId !== legId),
        {
          ...nextPlan,
          profitTakeBuybackPriceUSD: calculateProfitTakeBuybackPriceUSD(leg.premiumUSD, targetPremiumKeepPercent),
        },
      ],
      profitTakeRule:
        leg.type === "put"
          ? {
              enabled: nextPlan.profitTakeEnabled,
              targetPremiumKeepPercent,
              latestCloseDaysBeforeExpiry: nextPlan.latestCloseDaysBeforeExpiry,
            }
          : simulation.profitTakeRule,
      stopLossRule:
        leg.type === "put"
          ? {
              enabled: nextPlan.stopLossEnabled,
              type:
                stopLossType === "stock_price_line"
                  ? "stock_price_line"
                  : stopLossType === "loss_amount"
                    ? "loss_amount_jpy"
                    : "option_buyback_price",
              value: stopLossValue,
            }
          : simulation.stopLossRule,
    });
  };
  const updateExitMode = (legId: string, mode: ExitOrderPlanMode) => {
    const legPlan = exitOrderPlans.find((plan) => plan.legId === legId) ?? getDefaultExitOrderPlanForLeg(shortExitLegs.find((leg) => leg.id === legId));
    const exitBrokerOrderType = legPlan.brokerOrderType ?? "none";
    const brokerOrderType: ExitBrokerOrderType =
      mode === "manual_only"
        ? "none"
        : mode === "attached_entry_exit_order"
          ? ["ifd", "ifd_oco"].includes(exitBrokerOrderType)
            ? exitBrokerOrderType
            : "ifd_oco"
          : ["closing_limit", "closing_stop", "oco"].includes(exitBrokerOrderType)
            ? exitBrokerOrderType
            : "closing_limit";
    const profitTakeEnabled = mode === "manual_only" ? legPlan.profitTakeEnabled : ["closing_limit", "oco", "ifd", "ifd_oco"].includes(brokerOrderType);
    const stopLossEnabled = mode === "manual_only" ? legPlan.stopLossEnabled : ["closing_stop", "oco", "ifd_oco"].includes(brokerOrderType);
    updateExitOrderPlan(legId, { mode, brokerOrderType, profitTakeEnabled, stopLossEnabled });
  };
  const updateBrokerOrderType = (legId: string, brokerOrderType: ExitBrokerOrderType) => {
    const legPlan = exitOrderPlans.find((plan) => plan.legId === legId) ?? getDefaultExitOrderPlanForLeg(shortExitLegs.find((leg) => leg.id === legId));
    const isManualExitMode = legPlan.mode === "manual_only";
    updateExitOrderPlan(legId, {
      brokerOrderType,
      profitTakeEnabled: isManualExitMode ? legPlan.profitTakeEnabled : ["closing_limit", "oco", "ifd", "ifd_oco"].includes(brokerOrderType),
      stopLossEnabled: isManualExitMode ? legPlan.stopLossEnabled : ["closing_stop", "oco", "ifd_oco"].includes(brokerOrderType),
    });
  };
  const findEditorFocusInput = (target: HTMLElement | null, anchorId: string): HTMLElement | null | undefined => {
    if (!target) return null;
    if (anchorId.startsWith("exit-order-review-")) return target;
    if (anchorId.startsWith("exit-rule-")) {
      // Saxo OCO review links intentionally focus the rule card itself.  The
      // user first sees the matched pair and then chooses whether to save it.
      if (focusRequest?.exitOrderReview) return target;
      const legId = anchorId.slice("exit-rule-".length);
      const leg = shortExitLegs.find((candidate) => candidate.id === legId);
      const plan = leg ? exitOrderPlans.find((candidate) => candidate.legId === leg.id) ?? getDefaultExitOrderPlanForLeg(leg) : undefined;
      if (plan) {
        if (!plan.profitTakeEnabled) return document.getElementById(`exit-rule-profit-take-enabled-${legId}`);
        if (!plan.stopLossEnabled) return document.getElementById(`exit-rule-stop-loss-enabled-${legId}`);
        const stopValue = plan.stopLossType === "loss_amount"
          ? simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? plan.stopLossAmountUSD ?? 0 : plan.stopLossAmountJPY ?? 0
          : plan.stopLossType === "stock_price_line" ? plan.stopLossStockPriceUSD ?? 0 : plan.stopLossBuybackPriceUSD ?? 0;
        if (stopValue <= 0) return document.getElementById(`exit-rule-stop-loss-value-${legId}`);
        if (!plan.latestCloseDaysBeforeExpiryUserSet) return document.getElementById(`exit-rule-close-deadline-${legId}`);
      }
    }
    if (anchorId.startsWith("option-close-execution-")) {
      target.querySelector<HTMLDetailsElement>("details")?.setAttribute("open", "");
      return target.querySelector<HTMLInputElement>("#broker-realized-pnl-jpy") ?? target.querySelector<HTMLInputElement>('input[id^="broker-booked-amount-jpy-"]') ?? target.querySelector<HTMLInputElement>("input");
    }
    if (anchorId === "spread-close-batch-review") return document.getElementById("spread-close-batch-review-heading");
    if (anchorId === "option-close-executions") {
      return target.querySelector<HTMLInputElement>("#broker-realized-pnl-jpy") ?? target.querySelector<HTMLInputElement>("input");
    }
    return target.querySelector<HTMLInputElement>("input");
  };
  const scrollToEditorAnchor = (anchorId: string) => {
    setHighlightedAnchorId(anchorId);
    window.setTimeout(() => {
      const target = document.getElementById(anchorId);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      findEditorFocusInput(target, anchorId)?.focus();
    }, 80);
    window.setTimeout(() => setHighlightedAnchorId((current) => (current === anchorId ? null : current)), 4500);
  };
  const applyStatusTransitionDrafts = (nextStatus: SimulationStatus): Partial<TradeSimulation> => {
    if (simulation.status === "planned" && nextStatus === "open") {
      const existingLegIds = new Set(optionEntryExecutions.map((execution) => execution.legId));
      const drafts = entryOptionLegs
        .filter((leg) => !existingLegIds.has(leg.id))
        .map((leg) => createOptionEntryExecutionDraft({ simulation, leg, standardCommissionUSD: standardNOptionCommissionUSD }));
      if (drafts.length > 0 || optionEntryExecutions.length > 0) scrollToEditorAnchor("option-entry-executions");
      return drafts.length > 0 ? { optionEntryExecutions: [...optionEntryExecutions, ...drafts] } : {};
    }
    if (simulation.status !== "open" || !["closed", "assigned", "expired"].includes(nextStatus)) return {};
    if (nextStatus === "closed") {
      const existingLegIds = new Set(optionCloseExecutions.filter((execution) => (execution.closeKind ?? "buyback") === "buyback").map((execution) => execution.legId));
      const drafts = executionLegs
        .filter((leg) => !existingLegIds.has(leg.id))
        .map((leg) =>
          createOptionCloseExecutionDraft({
            simulation,
            leg,
            closePriceUSD: leg.closeCostUSD ?? leg.closePlan?.closePriceUSD,
            closeKind: "buyback",
          }),
        );
      if (drafts.length > 0) scrollToEditorAnchor("option-close-executions");
      return drafts.length > 0 ? { optionCloseExecutions: [...optionCloseExecutions, ...drafts] } : {};
    }
    if (nextStatus === "expired") {
      const existingLegIds = new Set(optionCloseExecutions.filter((execution) => execution.closeKind === "expired").map((execution) => execution.legId));
      const drafts = executionLegs
        .filter((leg) => !existingLegIds.has(leg.id))
        .map((leg) =>
          createOptionCloseExecutionDraft({
            simulation,
            leg,
            closeKind: "expired",
          }),
        );
      if (drafts.length > 0) scrollToEditorAnchor("option-close-executions");
      return drafts.length > 0 ? { optionCloseExecutions: [...optionCloseExecutions, ...drafts] } : {};
    }
    const putShares = getShortOptionLegs(simulation)
      .filter((leg) => leg.type === "put")
      .reduce((sum, leg) => sum + leg.quantity * 100, 0);
    const putStrike = getShortOptionLegs(simulation).find((leg) => leg.type === "put")?.strikeUSD ?? 0;
    const callShares = getShortOptionLegs(simulation)
      .filter((leg) => leg.type === "call")
      .reduce((sum, leg) => sum + leg.quantity * 100, 0);
    const callStrike = getShortOptionLegs(simulation).find((leg) => leg.type === "call")?.strikeUSD ?? 0;
    const patch: Partial<TradeSimulation> = {};
    if (putShares > 0 && !stockAcquisition.enabled) {
      patch.stockAcquisition = {
        ...defaultStockAcquisition,
        enabled: true,
        acquisitionDate: defaultEventDate,
        shares: putShares,
        priceUSD: putStrike,
        accountEnvironment: simulation.accountEnvironment,
        source: "manual",
        memo: "P売り権利行使による株式取得。株式取得自体は譲渡損益ではありません。",
      };
    }
    if (callShares > 0 && !stockSettlement.enabled) {
      patch.stockSettlement = {
        ...defaultStockSettlement,
        enabled: true,
        kind: "covered_call_assignment",
        settlementDate: defaultEventDate,
        shares: callShares,
        sellPriceUSD: callStrike,
        costBasisUSD: simulation.stockPosition?.averageCostUSD ?? simulation.currentPriceUSD,
        memo: "C売り権利行使による株式譲渡。オプション損益とは自動相殺しません。",
      };
    }
    if (patch.stockAcquisition) scrollToEditorAnchor("stock-acquisition-record");
    else if (patch.stockSettlement) scrollToEditorAnchor("stock-settlement-record");
    return patch;
  };
  const updateStatus = (nextStatus: SimulationStatus) => {
    const syntheticTicketMissing = nextStatus === "open" && simulation.status !== "entry_confirmation" ? validateSyntheticForwardTicketForOpen(simulation) : [];
    if (syntheticTicketMissing.length > 0) {
      setWorkflowNotice({ message: `正式保存には ${syntheticTicketMissing.join(" ")}`, actionLabel: "複合チケット入力へ戻る", anchorId: "synthetic-forward-ticket" });
      scrollToEditorAnchor("synthetic-forward-ticket");
      return;
    }
    const transitionPatch = applyStatusTransitionDrafts(nextStatus);
    let notice = getStatusWorkflowNotice(simulation.status, nextStatus);
    if (notice && nextStatus === "assigned" && getShortOptionLegs(simulation).every((leg) => leg.type === "call")) {
      notice = { ...notice, anchorId: "stock-settlement-record", actionLabel: "譲渡記録へ進む" };
    }
    if (notice) setWorkflowNotice(notice);
    onChange({
      ...simulation,
      ...transitionPatch,
      status: nextStatus,
    });
  };
  const updateOptionCloseExecution = (id: string, patch: Partial<OptionCloseExecution>) => {
    update({
      optionCloseExecutions: optionCloseExecutions.map((execution) =>
        {
          if (execution.id !== id) return execution;
          const nextExecution = { ...execution, ...patch };
          if (nextExecution.realizedPnlSource !== "saxo_derived" || Object.prototype.hasOwnProperty.call(patch, "realizedPnlUSD")) {
            return nextExecution;
          }
          const autofill = deriveSaxoHistoryRealizedPnlAutofill(simulation, nextExecution);
          return autofill.available
            ? { ...nextExecution, realizedPnlUSD: autofill.realizedPnlUSD, realizedPnlDerivation: autofill.derivation, realizedPnlAutofillMissingFields: undefined }
            : { ...nextExecution, realizedPnlUSD: undefined, realizedPnlDerivation: undefined, realizedPnlAutofillMissingFields: autofill.missingFields };
        },
      ),
    });
  };
  const updateOptionEntryExecution = (id: string, patch: Partial<OptionEntryExecution>) => {
    update({
      optionEntryExecutions: optionEntryExecutions.map((execution) =>
        execution.id === id ? { ...execution, ...patch } : execution,
      ),
    });
  };
  const confirmOptionCloseExecution = (id: string) => {
    const execution = optionCloseExecutions.find((item) => item.id === id);
    if (!execution) return;
    const validation = validateSaxoHistoryCloseExecution(simulation, execution);
    const selectedLeg = entryOptionLegs.find((leg) => leg.id === execution.legId);
    const uiInvalidReason = !selectedLeg
      ? "対象脚が現在の建玉から見つかりません。正式保存できません。"
      : !executionLegs.some((leg) => leg.id === execution.legId)
        ? "表示対象の脚と保存対象の脚が一致しません。正式保存できません。"
        : undefined;
    if (!validation.valid || uiInvalidReason) {
      updateOptionCloseExecution(id, {
        confirmationStatus: "invalid",
        invalidReason: uiInvalidReason ?? validation.reason,
      });
      return;
    }
    if (execution.executionEvidenceStatus === "detected" && execution.accountingStatus === "pending") {
      // This is deliberately not a formal close.  It only removes the
      // confirmed activity quantity from operational live surfaces until a
      // reports source supplies accounting and the user confirms it.
      updateOptionCloseExecution(id, {
        executionEvidenceStatus: "user_confirmed_pending_accounting",
        accountingStatus: "pending",
        confirmed: false,
        confirmationStatus: "pending",
        invalidReason: undefined,
      });
      return;
    }
    if (simulation.strategyType === "bear_put_spread" && !execution.confirmed) {
      const preview = previewOptionCloseExecutionConfirmation(simulation, execution);
      if (!preview.valid) {
        updateOptionCloseExecution(id, { invalidReason: preview.reason });
        return;
      }
    }
    const nextOptionCloseExecutions = optionCloseExecutions.map((item) =>
      item.id === id ? { ...item, confirmed: true, confirmationStatus: "confirmed" as const, invalidReason: undefined } : item,
    );
    const completion = getOptionCloseCompletion({ ...simulation, optionCloseExecutions: nextOptionCloseExecutions });
    update({
      optionCloseExecutions: nextOptionCloseExecutions,
      ...(completion.state === "complete" && completion.terminalStatus ? { status: completion.terminalStatus } : {}),
    });
  };
  const confirmBearPutSpreadCloseBatch = () => {
    const preview = previewBearPutSpreadCloseBatch(simulation);
    if (!preview.ready || !preview.nextSimulation) {
      setQuoteStatus(preview.reason ?? "2脚の決済内容を正式保存できません。各脚の不足理由を確認してください。");
      return;
    }
    onChange(preview.nextSimulation);
    setQuoteStatus(`2脚の決済実績を一度に正式保存しました。新たに保存した実績 ${preview.newlyConfirmedCount}件。`);
  };
  const applySaxoEntryHistoryCandidate = (executionId: string, item: SaxoHistoryDiscoveryItem) => {
    const execution = optionEntryExecutions.find((entry) => entry.id === executionId);
    if (!execution) return;
    const isNEntry = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
    const hasManualTradeDate = execution.openingFieldSources?.tradeDate === "manual";
    const hasTradeDateConflict = Boolean(
      hasManualTradeDate && item.tradeDate && execution.tradeDate && item.tradeDate !== execution.tradeDate,
    );
    const nextExecution = applySaxoActualEntryCommission({
      ...execution,
      // A date the user transcribed from the Saxo ticket is evidence in its
      // own right.  Never replace it silently when a later history response
      // disagrees; keep it visible and require reconciliation instead.
      tradeDate: hasManualTradeDate ? execution.tradeDate : (item.tradeDate ?? execution.tradeDate),
      contracts: item.quantity !== undefined ? Math.max(1, Math.abs(item.quantity)) : execution.contracts,
      fillPriceUSD: item.price ?? execution.fillPriceUSD,
      brokerBookedAmountJPY: !isNEntry ? item.bookedAmount ?? item.profitLossBase ?? execution.brokerBookedAmountJPY : execution.brokerBookedAmountJPY,
      brokerPremiumJPY: !isNEntry ? item.premiumAmount ?? execution.brokerPremiumJPY : execution.brokerPremiumJPY,
      brokerTransactionCostJPY: execution.brokerTransactionCostJPY,
      brokerTotalTransactionCostJPY: !isNEntry ? item.transactionCost ?? execution.brokerTotalTransactionCostJPY : execution.brokerTotalTransactionCostJPY,
      brokerFeeJPY: !isNEntry ? item.feeAmount ?? execution.brokerFeeJPY : execution.brokerFeeJPY,
      brokerExchangeFeeJPY: !isNEntry ? item.exchangeFee ?? execution.brokerExchangeFeeJPY : execution.brokerExchangeFeeJPY,
      brokerExchangeRateJPY: !isNEntry ? item.exchangeRate ?? execution.brokerExchangeRateJPY : execution.brokerExchangeRateJPY,
      brokerTaxIncludedFeeJPY: !isNEntry ? item.taxIncludedFee ?? execution.brokerTaxIncludedFeeJPY : execution.brokerTaxIncludedFeeJPY,
      referenceFxRateJPY: item.exchangeRate ?? execution.referenceFxRateJPY,
      source: "saxo_api_estimate",
      saxoSourceType: "current_position",
      historyCandidateIds: Array.from(new Set([...(execution.historyCandidateIds ?? []), item.id])),
    }, isNEntry ? item.transactionCost : undefined);
    const missingItems = getEntryExecutionMissingItems(nextExecution, isNEntry);
    updateOptionEntryExecution(executionId, {
      ...nextExecution,
      historyCompletionStatus: hasTradeDateConflict
        ? "source_conflict"
        : missingItems.length > 0 ? "history_match_missing_fields" : "history_match_complete",
      memo:
        hasTradeDateConflict
          ? "入力元: 手入力の取引日 + Saxo取引履歴 / 履歴補完: 取引日が競合しています。Saxo画面で確認してください。"
          : missingItems.length > 0
          ? `入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 要手入力。不足項目: ${missingItems.join("、")}`
          : "入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 補完済み。正式保存前にSaxo履歴と照合してください。",
    });
    setEntryCandidatePickerId(null);
    setQuoteStatus(
      missingItems.length > 0
        ? `Saxo取引履歴から一部補完しました。不足項目: ${missingItems.join("、")}。Saxo画面の取引履歴に表示されている値を手入力してください。`
        : "Saxo取引履歴から建玉開始の約定候補を補完しました。内容を確認して正式保存してください。",
    );
  };
  const complementSaxoEntryHistory = (execution: OptionEntryExecution) => {
    const candidates = findSaxoEntryCandidatesForExecution(simulation, execution, saxoHistoryCandidates);
    if (candidates.length === 1) {
      applySaxoEntryHistoryCandidate(execution.id, candidates[0]);
      return;
    }
    if (candidates.length > 1) {
      setEntryCandidatePickerId(execution.id);
      setQuoteStatus("Saxo取引履歴に複数の候補があります。該当する建玉開始履歴を選んでください。");
      return;
    }
    updateOptionEntryExecution(execution.id, {
      historyCompletionStatus: "history_no_usable_match",
      memo: "入力元: Saxo現在建玉 / 履歴補完: 要手入力。Saxo取引履歴から補完できませんでした。履歴を再取得するか、不足項目だけ手入力してください。",
    });
    setQuoteStatus("Saxo取引履歴から補完できませんでした。履歴を再取得するか、不足項目だけ手入力してください。");
  };
  const addOptionEntryExecution = (leg: OptionLeg) => {
    update({
      optionEntryExecutions: [
        ...optionEntryExecutions,
        createOptionEntryExecutionDraft({ simulation, leg, standardCommissionUSD: standardNOptionCommissionUSD }),
      ],
    });
  };
  const removeOptionEntryExecution = (id: string) => {
    update({ optionEntryExecutions: optionEntryExecutions.filter((execution) => execution.id !== id) });
  };
  const addOptionCloseExecution = (leg: OptionLeg) => {
    update({
      optionCloseExecutions: [
        ...optionCloseExecutions,
        createOptionCloseExecutionDraft({
          simulation,
          leg,
          closePriceUSD: leg.closeCostUSD ?? leg.closePlan?.closePriceUSD,
          closeKind: simulation.status === "expired" ? "expired" : "buyback",
        }),
      ],
    });
  };
  const removeOptionCloseExecution = (id: string) => {
    update({ optionCloseExecutions: optionCloseExecutions.filter((execution) => execution.id !== id) });
  };

  useEffect(() => {
    if (!focusRequest?.anchorId) return;
    if (focusRequest.anchorId === "entry-rationale-journal") {
      setIsJournalOpen(true);
    }
    const runFocus = () => {
      const target = document.getElementById(focusRequest.anchorId);
      if (!target) return false;
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      findEditorFocusInput(target, focusRequest.anchorId)?.focus();
      setHighlightedAnchorId(focusRequest.anchorId);
      return true;
    };
    const timers = [80, 250, 650].map((delay) => window.setTimeout(runFocus, delay));
    window.setTimeout(() => setHighlightedAnchorId((current) => (current === focusRequest.anchorId ? null : current)), 4500);
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [focusRequest?.requestId, focusRequest?.anchorId]);
  useEffect(() => {
    if (simulation.optionLegs.length > 0 || recoveredEntryOptionLegs.length === 0) return;
    update({ optionLegs: recoveredEntryOptionLegs });
  }, [
    simulation.id,
    simulation.optionLegs.length,
    recoveredEntryOptionLegs.map((leg) => `${leg.id}:${leg.type}:${leg.side}:${leg.strikeUSD}:${leg.expiryDate}:${leg.quantity}:${leg.premiumUSD}`).join("|"),
  ]);
  useEffect(() => {
    if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT" || optionEntryExecutions.length === 0) return;
    const nextExecutions = optionEntryExecutions.map((execution) =>
      ensureNOptionEntryStandardCommission(simulation, execution, standardNOptionCommissionUSD),
    );
    if (nextExecutions.some((execution, index) => execution !== optionEntryExecutions[index])) {
      update({ optionEntryExecutions: nextExecutions });
    }
  }, [
    simulation.id,
    simulation.accountEnvironment,
    standardNOptionCommissionUSD,
    optionEntryExecutions.map((execution) => `${execution.id}:${execution.contracts}:${execution.commissionUSD}:${execution.commissionSource ?? ""}`).join("|"),
  ]);
  useEffect(() => {
    if (entryOptionLegs.length === 0 || optionEntryExecutions.length === 0) return;
    const nextExecutions = optionEntryExecutions.map((execution) => {
      if (entryOptionLegs.some((leg) => leg.id === execution.legId)) return execution;
      const fallbackLeg = entryOptionLegs[0];
      return {
        ...execution,
        legId: fallbackLeg.id,
        contracts: execution.contracts > 0 ? execution.contracts : fallbackLeg.quantity,
        fillPriceUSD: execution.fillPriceUSD > 0 ? execution.fillPriceUSD : fallbackLeg.premiumUSD,
      };
    });
    if (nextExecutions.some((execution, index) => execution !== optionEntryExecutions[index])) {
      update({ optionEntryExecutions: nextExecutions });
    }
  }, [
    simulation.id,
    entryOptionLegs.map((leg) => `${leg.id}:${leg.quantity}:${leg.premiumUSD}`).join("|"),
    optionEntryExecutions.map((execution) => `${execution.id}:${execution.legId}`).join("|"),
  ]);
  const hasMultipleAssignedRecords =
    simulation.status === "assigned" && Boolean(stockAcquisition.enabled && stockSettlement.enabled);
  const entryExecutionsConfirmed = optionEntryExecutions.length > 0 && optionEntryExecutions.every((execution) => execution.confirmed);
  const hasUnconfirmedEntryExecutions = optionEntryExecutions.some((execution) => !execution.confirmed);
  const entryExecutionsCoverAllEntryLegs = entryOptionLegs.every((leg) =>
    optionEntryExecutions.some((execution) => execution.legId === leg.id),
  );
  const allEntryExecutionsReadyForCompletion =
    entryExecutionsConfirmed &&
    entryExecutionsCoverAllEntryLegs &&
    optionEntryExecutions.every(
      (execution) => getEntryExecutionMissingItems(execution, simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT").length === 0,
    );
  const closeCompletion = getOptionCloseCompletion(simulation);
  const hasUnconfirmedCloseDraft = hasUnconfirmedCloseExecutionDraft(simulation);
  const pendingSaxoHistoryCloseExecutions = optionCloseExecutions.filter(
    (execution) =>
      !execution.confirmed &&
      execution.source === "saxo_history" &&
      execution.confirmationStatus !== "ignored" &&
      validateSaxoHistoryCloseExecution(simulation, execution).valid,
  );
  const firstPendingSaxoHistoryCloseExecution = pendingSaxoHistoryCloseExecutions[0];
  const allCloseExecutionsConfirmed = optionCloseExecutions.length > 0 && optionCloseExecutions.every((execution) => execution.confirmed);
  const missingSaxoHistoryCloseCandidate =
    focusRequest?.anchorId === "option-close-executions" && focusRequest.saxoHistoryIssue === "missing-close-candidate";
  const isSaxoApiDraft = isSaxoApiPositionDraft(simulation);
  const isSaxoFilledSyntheticForward =
    isSyntheticForward &&
    simulation.status === "entry_confirmation" &&
    optionEntryExecutions.length >= 2;
  const syntheticForwardEntrySaved = isSyntheticForwardEntrySaved(simulation);
  const saxoDraftMissingItems = getSaxoDraftMissingItems(simulation);
  const entryRationaleJournal = simulation.entryRationaleJournal ?? createJournalForSimulation(simulation);
  const buildConfirmedSaxoDraftFixtureMeta = () => ({
    source: simulation.fixtureMeta?.source ?? (workspace === "demo" ? "demo" : "live"),
    isRealMoney: simulation.fixtureMeta?.isRealMoney ?? workspace !== "demo",
    broker: simulation.fixtureMeta?.broker ?? "SaxoBank",
    purpose: simulation.fixtureMeta?.purpose ?? "development-fixture",
    createdAt: simulation.fixtureMeta?.createdAt ?? formatLocalDate(),
    ...simulation.fixtureMeta,
    notes: "Saxo API read-onlyの現在建玉候補から、ユーザー確認後に正式保存しました。API取得値だけで確認済み扱いにはしていません。",
  });
  const applyEntryExecutionConfirmation = (nextExecutions: OptionEntryExecution[]) => {
    const isNAccount = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
    const remainingUnconfirmedCount = nextExecutions.filter((execution) => !execution.confirmed).length;
    const missingEntryExecutionLegs = entryOptionLegs.filter(
      (leg) => !nextExecutions.some((execution) => execution.legId === leg.id),
    );
    const hasBlockingEntryData =
      missingEntryExecutionLegs.length > 0 ||
      nextExecutions.some((execution) => getEntryExecutionMissingItems(execution, isNAccount).length > 0);
    if (remainingUnconfirmedCount > 0 || hasBlockingEntryData) {
      update({ optionEntryExecutions: nextExecutions });
      if (remainingUnconfirmedCount > 0) {
        setQuoteStatus(`建玉開始の約定確認を正式保存しました。残り${remainingUnconfirmedCount}件を各カードで確認してください。`);
      } else if (missingEntryExecutionLegs.length > 0) {
        setQuoteStatus("建玉開始の約定確認を正式保存しました。未作成の3-Aカードが残っているため、全体完了には進みません。");
      } else {
        setQuoteStatus("建玉開始の約定確認を正式保存しました。未入力または競合項目が残るため、全体完了には進みません。");
      }
      return;
    }
    if (isSyntheticForward) {
      update({ optionEntryExecutions: nextExecutions });
      setQuoteStatus("建玉開始の約定確認を正式保存しました。残る親チケット確認を続けてください。");
      return;
    }
    const confirmedTradeDate = nextExecutions
      .filter((execution) => execution.confirmed && execution.tradeDate)
      .map((execution) => execution.tradeDate)
      .sort()[0];
    onChange({
      ...simulation,
      status: "open",
      name: isSaxoApiDraft ? simulation.name.replace(/\s*\/\s*API取込下書き/g, "") : simulation.name,
      optionEntryExecutions: nextExecutions,
      // The formal entry date must agree with the confirmed 3-A evidence.
      // This also prevents a stale draft's creation date from resurfacing after reload.
      ...(confirmedTradeDate
        ? {
            entryDate: confirmedTradeDate,
            dte: calculateDte(confirmedTradeDate, simulation.expiryDate),
          }
        : {}),
      ...(isSaxoApiDraft ? { fixtureMeta: buildConfirmedSaxoDraftFixtureMeta() } : {}),
    });
    setWorkflowNotice({
      message: "建玉開始の確認が完了しました。次は反対売買判断または満期管理です。",
      actionLabel: "反対売買判断へ進む",
      anchorId: "close-decision",
    });
    setQuoteStatus("すべての建玉開始約定を正式保存し、建玉中へ反映しました。");
  };
  const confirmEntryExecutionAndMaybeDraft = (executionId: string) => {
    const execution = optionEntryExecutions.find((item) => item.id === executionId);
    const missingItems = execution ? getEntryExecutionMissingItems(execution, simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT") : ["約定情報"];
    if (missingItems.length > 0) {
      setQuoteStatus(`正式保存できません。不足項目: ${missingItems.join("、")}`);
      return;
    }
    const nextExecutions = optionEntryExecutions.map((execution) =>
      execution.id === executionId ? { ...execution, confirmed: true } : execution,
    );
    applyEntryExecutionConfirmation(nextExecutions);
  };

  return (
    <section>
      {isSaxoApiDraft && !isSyntheticForwardEntrySaved(simulation) ? (
        <div className="mb-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold">Saxo API建玉候補の下書き</h3>
                <span className="rounded bg-white px-2 py-1 text-xs font-bold text-teal-800">正式保存前 - 内容確認が必要です</span>
              </div>
              <p className="mt-2 text-xs leading-5">
                これはAPI取得値から作成した下書きです。銘柄、口座、売買方向、数量、権利行使価格、満期、建て価格を確認し、必要な不足項目を入力してから正式保存してください。
              </p>
              <p className="mt-1 text-xs leading-5">
                必須確認: 口座区分P/N、戦略、P/C方針、手数料、主分母、NISA等比較年率、出口ルール。
              </p>
              {saxoDraftMissingItems.length > 0 ? (
                <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
                  不足・要確認: {saxoDraftMissingItems.join(" / ")}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600">
                {hasUnconfirmedEntryExecutions
                  ? "3-A各カードで正式保存してください"
                  : "3-Aカード確認は保存済みです。残る確認を続けてください"}
              </span>
              <button
                type="button"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                onClick={() => onDiscardDraft?.(simulation.id)}
              >
                下書きを破棄
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <div id="simulation-editor" className="mb-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-950">建玉入力</h2>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
          {(["planned", "open", "closed", "assigned", "expired"] as SimulationStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              className={`rounded-full border px-2 py-0.5 text-xs font-bold ${
                simulation.status === status
                  ? "border-teal-500 bg-teal-600 text-white"
                  : isLikelyNextStatus(simulation.status, status)
                    ? "border-teal-200 bg-white text-teal-800 hover:bg-teal-50"
                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
              }`}
              onClick={() => updateStatus(status)}
            >
              {getStatusLabel(status)}
            </button>
          ))}
          {simulation.status === "entry_confirmation" ? <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">約定確認待ち</span> : null}
            <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-bold text-slate-700">
              <input
                type="checkbox"
                checked={simulation.beginnerMode ?? true}
                onChange={(event) => update({ beginnerMode: event.target.checked })}
              />
              初心者
            </label>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              onClick={onCloseEditor}
            >
              <ChevronUp size={13} />
              閉じる
            </button>
          </div>
        </div>
        {workflowNotice ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
            <span className="font-semibold">{workflowNotice.message}</span>
            <button
              type="button"
              className="rounded-md border border-sky-300 bg-white px-3 py-1.5 text-xs font-bold text-sky-800 hover:bg-sky-100"
              onClick={() => scrollToEditorAnchor(workflowNotice.anchorId)}
            >
              {workflowNotice.actionLabel}
            </button>
          </div>
        ) : null}
      </div>

      <details
        id="entry-rationale-journal"
        className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm"
        open={isJournalOpen}
        onToggle={(event) => setIsJournalOpen(event.currentTarget.open)}
      >
        <summary className="cursor-pointer text-sm font-bold text-slate-950">エントリー根拠</summary>
        <div className="mt-2">
          <EntryRationaleJournalPanel
            title=""
            journal={entryRationaleJournal}
            onChange={(entryRationaleJournal) => update({ entryRationaleJournal })}
            reviewMode={["closed", "assigned", "expired"].includes(simulation.status)}
          />
        </div>
      </details>

      <div className="mt-5 grid gap-4 xl:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <h3 className="text-sm font-bold text-slate-950">1. 銘柄・価格</h3>
          <div className="mt-3 grid gap-3">
          <Select
            label="Saxo口座"
            value={simulation.accountEnvironment}
            onChange={(accountEnvironment) => updateAccountEnvironment(accountEnvironment as TradeSimulation["accountEnvironment"])}
            options={
              workspace === "demo"
                ? [["DEMO_JPY_BASE", "DEMO / JPYベース"]]
                : [
                    ["PROD_P_JPY_SETTLEMENT", "本番P口座: JPY決済"],
                    ["PROD_N_USD_SETTLEMENT", "本番N口座: USD決済"],
                  ]
            }
          />
          <Select
            label="建玉状態"
            value={simulation.status}
            onChange={(status) => updateStatus(status as SimulationStatus)}
            options={[
              ["planned", "注文前"],
              ["open", "建玉中"],
              ["closed", "決済済み"],
              ["assigned", "権利行使済み"],
              ["expired", "満期終了"],
            ]}
          />
          <Select
            label="戦略"
            value={simulation.strategyType}
            onChange={(value) => updateStrategy(value as StrategyType)}
            options={[
              ["covered_call", "カバードコール"],
              ["short_put", "プット売り"],
              ["covered_call_plus_short_put", "カバードコール＋追加P売り"],
              ["short_strangle", "ショートストラングル"],
              ["long_call", "コール買い"],
              ["long_put", "プット買い"],
              ["bull_call_spread", "ブル・コール・スプレッド（低C買い + 高C売り）"],
              ["bear_call_spread", "ベア・コール・スプレッド（高C買い + 低C売り）"],
              ["bull_put_spread", "ブル・プット・スプレッド（低P買い + 高P売り）"],
              ["bear_put_spread", "ベア・プット・スプレッド（高P買い + 低P売り）"],
              ["synthetic_forward", "シンセティックフォワード（C買い + P売り・同一行使価格）"],
              ["combo", "コンボ（C買い + P売り・別行使価格可）"],
              ["wheel", "ホイール戦略"],
            ]}
          />
          <TextInput
            label="銘柄ティッカー"
            value={simulation.ticker}
            placeholder="例: NVDA, AMZN, NFLX"
            onChange={(ticker) => update({ ticker })}
          />
          <p className="-mt-2 text-xs leading-5 text-slate-500">
            株価取得には米国株ティッカーを使います。NVIDIA、Amazon、アマゾン等は代表ティッカーへ自動変換します。
          </p>
          <div className="grid gap-1.5 text-sm font-medium text-slate-700">
            <div className="flex items-center justify-between gap-2">
              <span>現在株価</span>
              <button
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                title={canUseExternalQuotes ? "公開クオートから現在株価を取得" : externalQuoteModeLabel}
                disabled={!canUseExternalQuotes}
                onClick={async () => {
                  if (!canUseExternalQuotes) return;
                  const ticker = normalizeTicker(simulation.ticker);
                  if (!ticker) {
                    setQuoteStatus("先に銘柄ティッカーを入力してください。");
                    return;
                  }
                  setQuoteStatus("株価を取得中...");
                  try {
                    const quote = await fetchStooqQuote(ticker);
                    update({ ticker, currentPriceUSD: quote.price });
                    setQuoteStatus(
                      `${ticker}: ${quote.price.toLocaleString("en-US", {
                        maximumFractionDigits: 2,
                      })} USDを反映しました。${quote.date ?? ""} ${quote.time ?? ""}`,
                    );
                  } catch (error) {
                    setQuoteStatus(error instanceof Error ? error.message : "株価を取得できませんでした。");
                  }
                }}
              >
                <RotateCw size={13} />
                取得
              </button>
            </div>
            <NumberInput label="" value={simulation.currentPriceUSD} suffix="USD" onChange={(currentPriceUSD) => update({ currentPriceUSD })} />
            {quoteStatus ? <p className="text-xs leading-5 text-slate-500">{quoteStatus}</p> : null}
          </div>
          <div className="grid gap-1.5 text-sm font-medium text-slate-700">
            <div className="flex items-center justify-between gap-2">
              <span>為替</span>
              <button
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                title={canUseExternalQuotes ? "公開クオートからUSD/JPYを取得" : externalQuoteModeLabel}
                disabled={!canUseExternalQuotes}
                onClick={async () => {
                  if (!canUseExternalQuotes) return;
                  setQuoteStatus("USD/JPYを取得中...");
                  try {
                    const quote = await fetchUsdJpyRate();
                    update({ fxRateJPY: quote.rate });
                    setQuoteStatus(
                      `USD/JPY: ${quote.rate.toLocaleString("en-US", {
                        maximumFractionDigits: 3,
                      })} を反映しました。${quote.date ?? ""} ${quote.time ?? ""}`,
                    );
                  } catch (error) {
                    setQuoteStatus(error instanceof Error ? error.message : "為替を取得できませんでした。");
                  }
                }}
              >
                <JapaneseYen size={13} />
                取得
              </button>
            </div>
            <NumberInput
              label=""
              value={simulation.fxRateJPY}
              suffix="JPY/USD"
              onChange={(fxRateJPY) => update({ fxRateJPY, referenceFxRateJPY: simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? simulation.referenceFxRateJPY ?? fxRateJPY : fxRateJPY })}
            />
            {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? (
              <p className="-mt-2 text-xs leading-5 text-slate-500">
                N口座ではUSD損益・USD年率を主計算にします。JPYは参考換算で、税務上の確定値ではありません。
              </p>
            ) : workspace === "demo" ? (
              <p className="-mt-2 text-xs leading-5 text-slate-500">
                DEMOはJPYベース検証用です。名称としてP口座とは扱わず、本番USD決済口座の残高管理の完全検証には使いません。
              </p>
            ) : null}
          </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <h3 className="text-sm font-bold text-slate-950">2. 保有株・取引資金</h3>
          <div className="mt-3 grid gap-3">
          {needsStock ? (
            <>
              <NumberInput
                label="保有株数"
                value={simulation.stockPosition?.shares ?? 0}
                suffix="株"
                onChange={(shares) =>
                  update({
                    stockPosition: {
                      shares,
                      averageCostUSD: simulation.stockPosition?.averageCostUSD ?? simulation.currentPriceUSD,
                      denominatorPriceMode: simulation.stockPosition?.denominatorPriceMode ?? "current_price",
                    },
                  })
                }
              />
              <NumberInput
                label="現物取得単価"
                value={simulation.stockPosition?.averageCostUSD ?? 0}
                suffix="USD"
                onChange={(averageCostUSD) =>
                  update({
                    stockPosition: {
                      shares: simulation.stockPosition?.shares ?? 0,
                      averageCostUSD,
                      denominatorPriceMode: simulation.stockPosition?.denominatorPriceMode ?? "current_price",
                    },
                  })
                }
              />
            </>
          ) : (
            <div className="rounded-md border border-slate-200 bg-white p-3 text-sm leading-6 text-slate-600">
              プット売り単体では、現物株の保有入力は使いません。P権利行使時に買う資金は分母比較で確認します。
            </div>
          )}
          {isSyntheticForward ? (
            <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm leading-6 text-indigo-950">
              <div className="font-bold">複合チケットの注文時証拠金</div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <NumberInput label="注文時必要証拠金" value={simulation.syntheticForwardTicket?.requiredMarginUSD ?? Number.NaN} suffix="USD" min={0} onChange={(requiredMarginUSD) => updateSyntheticForwardTicket({ requiredMarginUSD, requiredMarginSource: "user_confirmed" })} />
                <NumberInput label="証拠金余力" value={simulation.syntheticForwardTicket?.marginAvailableUSD ?? Number.NaN} suffix="USD" min={0} onChange={(marginAvailableUSD) => updateSyntheticForwardTicket({ marginAvailableUSD })} />
              </div>
              <TextInput label="証拠金取得時刻（任意）" value={simulation.syntheticForwardTicket?.marginAsOf ?? ""} type="datetime-local" onChange={(marginAsOf) => updateSyntheticForwardTicket({ marginAsOf })} />
              <p className="mt-2 text-xs font-semibold">{syntheticMarginCheck?.status === "sufficient" ? "注文時証拠金: 充足" : syntheticMarginCheck?.status === "insufficient" ? "注文時証拠金: 不足" : "注文時証拠金: 未確認"}</p>
            </div>
          ) : needsBrokerMarginInput ? (
            <>
              <NumberInput
                label="チケット表示証拠金"
                value={simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? simulation.brokerMarginUSD ?? 0 : simulation.brokerMarginJPY}
                suffix={simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY"}
                onChange={(value) =>
                  update(
                    simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                      ? { brokerMarginUSD: value, brokerMarginJPY: value * simulation.fxRateJPY }
                      : { brokerMarginJPY: value },
                  )
                }
              />
              <NumberInput
                label="証拠金バッファ"
                value={simulation.marginBufferMultiplier}
                suffix="倍"
                min={1}
                onChange={(marginBufferMultiplier) => update({ marginBufferMultiplier })}
              />
            </>
          ) : (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
              カバードコールは保有株でカバーするため、この建玉ではチケット表示証拠金を0として扱います。Saxoの決済チケットでも必要証拠金が0なら入力不要です。
            </div>
          )}
          </div>
        </div>

        <div id={isSyntheticForward ? "synthetic-forward-ticket" : undefined} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <h3 className="text-sm font-bold text-slate-950">3. オプション脚</h3>
          <div className="mt-3 grid gap-3">
          {isComposite && callLeg && putLeg ? (
            <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm leading-6 text-indigo-950">
              <div className="font-bold">親建玉: C買い {callLeg.quantity}枚 / P売り {putLeg.quantity}枚</div>
              <p className="mt-1">Saxo照合・途中決済・成績は脚別に管理します。P売りの割当資金はネットプレミアムと相殺しません。</p>
              <NumberInput
                label="二脚の枚数"
                value={callLeg.quantity}
                suffix="枚"
                min={1}
                onChange={(quantity) =>
                  update({
                    optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, quantity })),
                    optionEntryExecutions: optionEntryExecutions.map((execution) =>
                      updateStandardEntryCommissionForContracts(execution, quantity, standardNOptionCommissionUSD),
                    ),
                  })
                }
              />
              {!compositeValidation.valid ? <p className="mt-2 font-semibold text-red-700">{compositeValidation.reasons.join(" ")}</p> : null}
              {compositeLifecycle ? <p className="mt-2 text-xs font-semibold">状態: {compositeLifecycle.label}</p> : null}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput
              label="建玉日"
              value={simulation.entryDate}
              type="date"
              onChange={(entryDate) => update({ entryDate, dte: calculateDte(entryDate, simulation.expiryDate) })}
            />
            <TextInput
              label={isSyntheticForward ? "共通満期日" : "満期日"}
              value={simulation.expiryDate}
              type="date"
              onChange={(expiryDate) =>
                update({
                  expiryDate,
                  dte: calculateDte(simulation.entryDate, expiryDate),
                  optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, expiryDate })),
                })
              }
            />
          </div>
          {isSyntheticForward && callLeg && putLeg ? (
            <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3 text-sm leading-6 text-indigo-950">
              <div className="font-bold">Saxo複合チケット: C買い + P売り</div>
              {isSaxoFilledSyntheticForward ? <p className="mt-1 text-xs font-semibold">Saxo約定済み二脚を統合済みです。親注文のネット約定価格を正として、3-Aで二脚の約定確認を保存してください。</p> : null}
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <NumberInput label="共通行使価格" value={callLeg.strikeUSD} suffix="USD" min={0} onChange={(strikeUSD) => update({ optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, strikeUSD })) })} />
                <NumberInput
                  label="各脚数量"
                  value={callLeg.quantity}
                  suffix="枚"
                  min={1}
                  onChange={(quantity) =>
                    update({
                      optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, quantity })),
                      optionEntryExecutions: optionEntryExecutions.map((execution) =>
                        updateStandardEntryCommissionForContracts(execution, quantity, standardNOptionCommissionUSD),
                      ),
                    })
                  }
                />
                <NumberInput label={isSaxoFilledSyntheticForward ? "ネット注文価格（参照）" : "ネット指値（注文前）"} value={simulation.syntheticForwardTicket?.netOrderPriceUSD ?? Number.NaN} suffix="USD/株" onChange={(netOrderPriceUSD) => updateSyntheticForwardTicket({ netOrderPriceUSD })} />
                <NumberInput label={isSaxoFilledSyntheticForward ? "想定総手数料（参照）" : "想定総手数料（注文前）"} value={simulation.syntheticForwardTicket?.estimatedTotalCommissionUSD ?? Number.NaN} suffix="USD" min={0} onChange={(estimatedTotalCommissionUSD) => updateSyntheticForwardTicket({ estimatedTotalCommissionUSD })} />
                <NumberInput label={isSaxoFilledSyntheticForward ? "親注文ネット約定価格（実績）" : "ネット約定価格（実績）"} value={simulation.syntheticForwardTicket?.netFillPriceUSD ?? Number.NaN} suffix="USD/株" onChange={(netFillPriceUSD) => updateSyntheticForwardTicket({ netFillPriceUSD, netFillSource: "manual" })} />
                <NumberInput label="実績総手数料" value={simulation.syntheticForwardTicket?.actualTotalCommissionUSD ?? Number.NaN} suffix="USD" min={0} onChange={(actualTotalCommissionUSD) => updateSyntheticForwardTicket({ actualTotalCommissionUSD, actualTotalCommissionSource: "manual" })} />
                <TextInput label="複合チケットID（任意）" value={simulation.syntheticForwardTicket?.ticketId ?? ""} onChange={(ticketId) => updateSyntheticForwardTicket({ ticketId })} />
                <TextInput label="注文ID（任意）" value={simulation.syntheticForwardTicket?.orderId ?? ""} onChange={(orderId) => updateSyntheticForwardTicket({ orderId })} />
              </div>
              <div className="mt-3 rounded bg-white px-3 py-2 font-semibold">{isSaxoFilledSyntheticForward ? "親注文ネット約定値" : "ネットプレミアム合計"}: {syntheticTicketPremiumUSD === undefined ? "未入力" : formatUSD(syntheticTicketPremiumUSD)} ({simulation.syntheticForwardTicket?.netFillPriceUSD !== undefined ? "実績" : "注文前想定"})</div>
              {simulation.syntheticForwardTicket?.entryCostUSD !== undefined ? <div className="mt-2 rounded bg-white px-3 py-2 text-xs font-semibold text-slate-800">建玉時支払額（実績）: {formatUSD(simulation.syntheticForwardTicket.entryCostUSD)}</div> : null}
              {syntheticEntryFeeBreakdown.length > 0 ? (
                <div className="mt-2 rounded bg-white px-3 py-2 text-xs font-semibold text-slate-800">
                  <div>3-A 取引費用USD</div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    {syntheticEntryFeeBreakdown.map(({ leg, execution }) => (
                      <span key={leg.id}>{leg.type === "call" ? "C買い" : "P売り"} {formatUSD(execution!.commissionUSD ?? 0)} ({formatEntryCommissionSource(execution!)})</span>
                    ))}
                    <span>合計 {formatUSD(syntheticEntryFeeTotalUSD)}</span>
                  </div>
                </div>
              ) : null}
              {isSaxoFilledSyntheticForward && simulation.syntheticForwardTicket?.actualTotalCommissionUSD === undefined ? <p className="mt-2 text-xs font-semibold text-amber-800">実績総手数料は未取得です。建玉中の状態は維持し、3-Aで確認してください。</p> : null}
              <Select
                label="シンセティックのP売り方針"
                value={getSyntheticPutAssignmentPolicy(simulation)}
                onChange={(value) => {
                  if (value === "accept" || value === "avoid") onChange(applySyntheticPutAssignmentPolicy(simulation, value));
                }}
                options={[
                  ["unknown", "方針未確認（既存値は変更しない）"],
                  ["accept", "満期まで残して株式取得を許容する"],
                  ["avoid", "満期前にC買い・P売りを二脚とも反対売買で閉じる（株取得しない）"],
                ]}
              />
              <label className="mt-3 flex items-start gap-2 text-xs font-semibold"><input type="checkbox" checked={simulation.syntheticForwardTicket?.assignmentAccepted ?? false} onChange={(event) => updateSyntheticForwardTicket({ assignmentAccepted: event.target.checked })} />割当可能性と必要資金を確認した</label>
              <p className="mt-2 text-xs">証拠金余力・買付可能額はUSD現金残高ではありません。割当資金の充足判定には使いません。</p>
            </div>
          ) : null}
          {!isSyntheticForward && needsCall && callLeg ? (
            <>
              <NumberInput label="C権利行使価格" value={callLeg.strikeUSD} suffix="USD" onChange={(strikeUSD) => updateLeg(callLeg.id, { strikeUSD })} />
              <NumberInput label="Cプレミアム" value={callLeg.premiumUSD} suffix="USD/株" onChange={(premiumUSD) => updateLeg(callLeg.id, { premiumUSD })} />
              {needsStock ? (
                <>
                  <Select
                    label="C売りの方針"
                    value={callPolicyValue}
                    onChange={(value) => {
                      const nextIntent = value === "naked_buyback" ? "naked_buyback" : value === "keep_stock" ? "covered_keep_stock" : "covered_can_sell";
                      update({
                        stockPosition: {
                          shares: simulation.stockPosition?.shares ?? 0,
                          averageCostUSD: simulation.stockPosition?.averageCostUSD ?? simulation.currentPriceUSD,
                          denominatorPriceMode: simulation.stockPosition?.denominatorPriceMode ?? "current_price",
                          canSellAtStrike: value === "can_sell",
                        },
                        optionLegs: simulation.optionLegs.map((leg) =>
                          leg.id === callLeg.id
                            ? {
                                ...leg,
                                callExitIntent: nextIntent as OptionLeg["callExitIntent"],
                                assignmentPolicy: value === "can_sell" ? "accept" : "avoid",
                              }
                            : leg,
                        ),
                      });
                    }}
                    options={([
                      ...(hasUncoveredCall
                        ? [
                            ["naked_buyback", "現物なし・上抜け時は買戻し"],
                            ["keep_stock", "株を残したい"],
                            ...(coveredCallShares > 0 ? [["can_sell", "カバー済み株は売却可・不足分は買戻し確認"]] : []),
                          ]
                        : [
                            ["can_sell", "株を売却されてもよい"],
                            ["keep_stock", "株を残したい"],
                          ]),
                    ] as [string, string][])}
                  />
                  {hasUncoveredCall ? (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
                      C売り対象株数 {callRequiredShares}株 / 保有株数 {stockShares}株 / 未カバー {uncoveredCallShares}株。
                      {coveredCallShares > 0
                        ? ` カバー済み${coveredCallShares}株と未カバー${uncoveredCallShares}株を分けて確認します。`
                        : " 現物株を保有しないC売りとして、上抜け時の買戻し方針を確認します。"}
                    </div>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {!isSyntheticForward && needsPut && putLeg ? (
            <>
              <NumberInput label={isBearPutSpread ? "高ストライクP買い 行使価格" : "P権利行使価格"} value={putLeg.strikeUSD} suffix="USD" onChange={(strikeUSD) => updateLeg(putLeg.id, { strikeUSD })} />
              <NumberInput label={isBearPutSpread ? "高ストライクP買い プレミアム" : "Pプレミアム"} value={putLeg.premiumUSD} suffix="USD/株" onChange={(premiumUSD) => updateLeg(putLeg.id, { premiumUSD })} />
              {isBearPutSpread ? <><NumberInput label="契約倍率" value={putLeg.contractSize ?? Number.NaN} suffix="倍" min={1} onChange={(contractSize) => update({ optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, contractSize })) })} /><NumberInput label="組数" value={putLeg.quantity} suffix="組" min={1} onChange={(quantity) => update({ optionLegs: simulation.optionLegs.map((leg) => ({ ...leg, quantity })) })} /></> : null}
              <Select
                label="P売りの方針"
                value={putIntentValue}
                onChange={(putIntent) =>
                  updateLeg(putLeg.id, {
                    putIntent: putIntent as PutIntent,
                    assignmentPolicy: putIntent === "accept_assignment" ? "accept" : "avoid",
                  })
                }
                options={[
                  ["accept_assignment", "株を取得してもよい"],
                  ["avoid_assignment", "株を取得したくない"],
                ]}
              />
            </>
          ) : null}
          {isBearPutSpread && simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell") ? (() => { const shortPut = simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell")!; return <div className="rounded-md border border-indigo-200 bg-indigo-50 p-3"><div className="mb-2 text-sm font-bold text-indigo-950">低ストライクP売り</div><div className="grid gap-3 sm:grid-cols-2"><NumberInput label="行使価格" value={shortPut.strikeUSD} suffix="USD" onChange={(strikeUSD) => updateLeg(shortPut.id, { strikeUSD })} /><NumberInput label="プレミアム" value={shortPut.premiumUSD} suffix="USD/株" onChange={(premiumUSD) => updateLeg(shortPut.id, { premiumUSD })} /></div><p className="mt-2 text-xs text-indigo-800">同一口座・同一満期・同一組数で管理します。P買いより低い行使価格を入力してください。</p></div>; })() : null}
          {!isSyntheticForward && simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? (
            <NumberInput
              label="取引手数料（USD）"
              value={simulation.brokerCommissionUSD ?? 0}
              suffix="USD"
              min={0}
              onChange={(brokerCommissionUSD) => update({ brokerCommissionUSD })}
            />
          ) : !isSyntheticForward ? (
            <>
              <NumberInput
                label="取引手数料・諸費用（JPY）"
                value={simulation.brokerCommissionJPY ?? Number.NaN}
                suffix="JPY"
                min={0}
                onChange={(brokerCommissionJPY) => update({ brokerCommissionJPY })}
              />
              <NumberInput
                label="取引手数料（USD）"
                value={simulation.brokerCommissionUSD ?? 0}
                suffix="USD"
                min={0}
                onChange={(brokerCommissionUSD) => update({ brokerCommissionUSD })}
              />
            </>
          ) : null}
          {!isSyntheticForward ? <p className="-mt-2 text-xs leading-5 text-slate-500">
            Saxoの取引チケットに表示される取引手数料をUSDで入力します。JPY欄は、画面上でJPY手数料が確認できる場合だけ入力します。
          </p> : null}
          </div>
        </div>
      </div>

      {showOptionEntryExecutions ? (
        <div id="option-entry-executions" className={`mt-4 rounded-lg border bg-white p-3 ${highlightedAnchorId === "option-entry-executions" ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-950">{isSaxoFilledSyntheticForward ? "3-A. Synthetic Forward 建玉開始の約定確認" : "3-A. 建玉開始の約定確認"}</h3>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                {isSaxoFilledSyntheticForward ? "Saxoで約定済みの親注文と二脚を反映しています。二脚の約定価格・数量を確認して保存してください。" : "注文前の予定値を、Saxoで実際に約定した建玉実績に確認・修正します。注文ID、ポジションID、約定時刻は通常入力に使わず、必要な場合だけメモへ残します。"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!syntheticForwardEntrySaved && entryOptionLegs.length > 0 ? (
                <button
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  type="button"
                  onClick={() => addOptionEntryExecution(entryOptionLegs.find((leg) => !optionEntryExecutions.some((execution) => execution.legId === leg.id)) ?? entryOptionLegs[0])}
                >
                  約定確認を追加
                </button>
              ) : null}
            </div>
          </div>
          {!syntheticForwardEntrySaved && simulation.status === "entry_confirmation" && optionEntryExecutions.some((execution) => !execution.confirmed) ? (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">
              約定情報未確認です。各カード内の「確認して正式保存する」で順に保存してください。P口座ではSaxo取引履歴のプレミアムJPYと開始現金費用JPYを確認し、必要に応じて為替変換費用とSaxo総取引費用も入力してください。
            </div>
          ) : null}
          {isSyntheticForward && entryExecutionsConfirmed && !syntheticForwardEntrySaved && ["planned", "entry_confirmation"].includes(simulation.status) ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
              <div>
                <div className="font-semibold">二脚の約定は保存済みですが、シンセティック建玉が未作成です。</div>
                <div className="mt-1 text-xs text-amber-800">ネット約定価格と証拠金の確認状態は保持したまま、親建玉だけを確定します。</div>
              </div>
              <button type="button" className="rounded-md border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100" onClick={() => updateStatus("open")}>シンセティック建玉を確定</button>
            </div>
          ) : null}
          {isSyntheticForward && entryExecutionsConfirmed && simulation.status === "open" && !syntheticForwardEntrySaved ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
              <div>
                <div className="font-semibold">二脚建玉中・親シンセティックの確定情報を確認</div>
                <div className="mt-1 text-xs text-amber-800">{syntheticParentFinalization?.missingFields.length ? `未確認: ${syntheticParentFinalization.missingFields.join("、")}` : "親チケットの確定情報を確認してください。"}</div>
              </div>
              <button type="button" className="rounded-md border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100" onClick={() => scrollToEditorAnchor("synthetic-forward-ticket")}>親シンセティックの確定情報を確認</button>
            </div>
          ) : null}
          {!isSyntheticForward && allEntryExecutionsReadyForCompletion && simulation.status === "planned" ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
              <span className="font-semibold">建玉開始を確認しました。建玉状態を建玉中に変更できます。</span>
              <button
                type="button"
                className="rounded-md border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                onClick={() => updateStatus("open")}
              >
                建玉中に変更
              </button>
            </div>
          ) : null}
          {!isSyntheticForward && allEntryExecutionsReadyForCompletion && simulation.status === "entry_confirmation" ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
              <span className="font-semibold">約定済み二脚の確認が完了しました。正式保存して建玉中にします。</span>
              <button type="button" className="rounded-md border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100" onClick={() => updateStatus("open")}>正式保存して建玉中にする</button>
            </div>
          ) : null}
          {syntheticForwardEntrySaved ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
              <div>
                <div className="font-semibold">シンセティックフォワードを保存済み</div>
                <div className="mt-1 text-xs text-emerald-800">C買い {callLeg?.quantity ?? 0}枚・P売り {putLeg?.quantity ?? 0}枚を保存し、建玉ダッシュボードへ反映済みです。</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-md border border-emerald-700 bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800" onClick={onOpenDashboard}>建玉ダッシュボードで確認</button>
                <button type="button" className="rounded-md border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100" onClick={() => document.getElementById("option-entry-executions")?.scrollIntoView({ behavior: "smooth", block: "start" })}>3-Aの内容を確認</button>
              </div>
            </div>
          ) : allEntryExecutionsReadyForCompletion && simulation.status === "open" ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-950">
              <div>
                <div className="font-semibold">建玉開始は確認済みです。</div>
                <div className="mt-1 text-xs text-sky-800">
                  次は、必要に応じて反対売買判断へ進むか、入力欄を閉じて俯瞰へ戻ってください。
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md border border-sky-300 bg-white px-3 py-2 text-xs font-bold text-sky-800 hover:bg-sky-100"
                  onClick={() => onCloseDecisionAction?.("close-decision")}
                >
                  反対売買判断へ進む
                </button>
                <button
                  type="button"
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  onClick={onCloseEditor}
                >
                  入力欄を閉じて俯瞰へ戻る
                </button>
              </div>
            </div>
          ) : null}
          <div className="mt-3 grid gap-3">
            {optionEntryExecutions.map((execution) => {
              const selectedLeg = entryOptionLegs.find((leg) => leg.id === execution.legId) ?? entryOptionLegs[0];
              const selectedLegId = selectedLeg?.id ?? "";
              const isN = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
              const entryCandidates = findSaxoEntryCandidatesForExecution(simulation, execution, saxoHistoryCandidates);
              const isSaxoCurrentPositionEntry = execution.saxoSourceType === "current_position";
              const entryMissingItems = getEntryExecutionMissingItems(execution, isN);
              const hasPEntryBookedAmount =
                !isN &&
                execution.brokerBookedAmountJPY !== undefined &&
                Number.isFinite(execution.brokerBookedAmountJPY) &&
                (execution.brokerPremiumJPY === undefined || execution.brokerTransactionCostJPY === undefined || execution.brokerExchangeRateJPY === undefined);
              const diagnosticCandidates = getEntryDiagnosticCandidates(execution, entryCandidates, saxoHistoryCandidates);
              const usdPremium = Math.round((execution.fillPriceUSD * 100 * execution.contracts + Number.EPSILON) * 100) / 100;
              const referenceFxRate = execution.referenceFxRateJPY ?? execution.brokerExchangeRateJPY ?? simulation.referenceFxRateJPY ?? simulation.fxRateJPY;
              const referenceJpy = usdPremium * referenceFxRate - (execution.commissionUSD ?? 0) * referenceFxRate;
              return (
                <div
                  key={execution.id}
                  className={`rounded-md border bg-slate-50 p-3 ${
                    isSaxoCurrentPositionEntry && !execution.confirmed ? "border-teal-300 ring-2 ring-teal-100" : "border-slate-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-950">{selectedLeg ? getOptionLegLabel(selectedLeg) : "対象脚未選択"}</div>
                      <div className="mt-1 text-xs font-semibold text-slate-500">
                        {execution.confirmed ? "確認済み" : "約定情報未確認"}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {syntheticForwardEntrySaved ? (
                        <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800">保存済み</span>
                      ) : (
                        <>
                          <button
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400"
                            type="button"
                            disabled={execution.confirmed}
                            onClick={() => complementSaxoEntryHistory(execution)}
                          >
                            Saxo取引履歴から補完
                          </button>
                          <button
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400"
                            type="button"
                            disabled={entryCandidates.length === 0 || execution.confirmed}
                            onClick={() => setEntryCandidatePickerId(entryCandidatePickerId === execution.id ? null : execution.id)}
                          >
                            履歴候補を選ぶ
                          </button>
                          {!execution.confirmed ? (
                            <button
                              className="rounded-md border border-emerald-300 bg-emerald-600 px-2 py-1 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                              type="button"
                              disabled={entryMissingItems.length > 0}
                              onClick={() => confirmEntryExecutionAndMaybeDraft(execution.id)}
                            >
                              確認して正式保存する
                            </button>
                          ) : (
                            <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-800">
                              確認済み
                            </span>
                          )}
                          {!execution.confirmed ? (
                            <button
                              className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50"
                              type="button"
                              onClick={() => (isSaxoApiDraft ? onDiscardDraft?.(simulation.id) : removeOptionEntryExecution(execution.id))}
                            >
                              下書きを破棄
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 rounded-md border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-700">
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span className="font-semibold">入力元: {formatEntryExecutionSource(execution)}</span>
                      <span className="font-semibold">履歴補完: {formatEntryHistoryCompletion(execution)}</span>
                      {entryCandidates.length > 0 ? <span>候補 {entryCandidates.length}件</span> : null}
                    </div>
                    {syntheticForwardEntrySaved ? <p className="mt-1 text-slate-600">監査用: 保存済みの約定内容です。履歴補完の状態は記録として保持しています。</p> : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "history_not_fetched" ? (
                      <p className="mt-1 text-amber-700">
                        履歴取得前です。同じ画面で再取得するか、不足項目だけ手入力してください。
                      </p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "history_fetch_failed" ? (
                      <p className="mt-1 text-amber-700">
                        Saxo取引履歴の取得に失敗しました。同じ画面で再取得するか、不足項目だけ手入力してください。
                      </p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "history_no_usable_match" ? (
                      <p className="mt-1 text-amber-700">
                        Saxo取引履歴から補完できませんでした。履歴を再取得するか、不足項目だけ手入力してください。
                      </p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "multiple" ? (
                      <p className="mt-1 text-amber-700">Saxo取引履歴に複数候補があります。「履歴候補を選ぶ」から該当履歴を選択してください。</p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "history_match_missing_fields" ? (
                      <p className="mt-1 text-amber-700">
                        Saxo取引履歴から一部項目を自動補完できませんでした。Saxo画面の取引履歴に表示されている値を手入力してください。
                      </p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "source_conflict" ? (
                      <p className="mt-1 text-amber-700">Saxo現在建玉と取引履歴の値が競合しています。正式保存前にSaxo画面で確認してください。</p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && execution.historyCompletionStatus === "history_match_complete" ? (
                      <p className="mt-1 text-emerald-700">Saxo現在建玉とSaxo取引履歴で補完済みです。内容を確認して正式保存してください。</p>
                    ) : null}
                    {!syntheticForwardEntrySaved && isSaxoCurrentPositionEntry && entryMissingItems.length > 0 ? (
                      <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900">
                        <div className="font-bold">不足項目: {entryMissingItems.join("、")}</div>
                        <p className="mt-1">
                          Saxo取引履歴からこの項目を自動補完できませんでした。Saxo画面の取引履歴に表示されている値を手入力してください。
                        </p>
                      </div>
                    ) : null}
                    {hasPEntryBookedAmount ? (
                      <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-900">
                        Saxo口座動向の記帳額を取得済みです。費用内訳は未取得ですが、P口座の現金増減としてはこの金額を使えます。
                      </div>
                    ) : null}
                    {isSaxoCurrentPositionEntry && diagnosticCandidates.length > 0 ? (
                      <details className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1">
                        <summary className="cursor-pointer font-bold text-slate-700">補完診断を表示</summary>
                        <div className="mt-2 grid gap-2">
                          {diagnosticCandidates.map((candidate) => (
                            <div key={candidate.id} className="rounded bg-white p-2">
                              <div className="font-bold text-slate-800">{formatSaxoEntryCandidateLabel(candidate)}</div>
                              <div className="mt-1 text-slate-600">
                                取得できた項目名: {candidate.rawFieldNames && candidate.rawFieldNames.length > 0 ? candidate.rawFieldNames.slice(0, 40).join(" / ") : "未取得"}
                              </div>
                              {(candidate.fieldDiagnostics ?? []).map((diagnostic) => (
                                <div key={diagnostic.target} className="mt-1 text-slate-600">
                                  {diagnostic.target}: 探した項目名 {diagnostic.searched.join(" / ")} /{" "}
                                  {diagnostic.matched ? `一致 ${diagnostic.matched}` : diagnostic.reason ?? "一致なし"}
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                  {!syntheticForwardEntrySaved && entryCandidatePickerId === execution.id ? (
                    <div className="mt-3 rounded-md border border-teal-200 bg-white p-3">
                      <div className="text-xs font-bold text-slate-800">Saxo取引履歴候補</div>
                      {entryCandidates.length > 0 ? (
                        <div className="mt-2 grid gap-2">
                          {entryCandidates.map((candidate) => (
                            <div key={candidate.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 p-2 text-xs">
                              <div className="leading-5 text-slate-700">{formatSaxoEntryCandidateLabel(candidate)}</div>
                              <button
                                type="button"
                                className="rounded-md border border-teal-300 bg-teal-600 px-2 py-1 font-bold text-white hover:bg-teal-700"
                                onClick={() => applySaxoEntryHistoryCandidate(execution.id, candidate)}
                              >
                                この履歴で補完
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900">
                          Saxo取引履歴から補完できませんでした。履歴を再取得するか、不足項目だけ手入力してください。
                        </p>
                      )}
                    </div>
                  ) : null}
                  <div className="mt-3 grid gap-3 xl:grid-cols-4">
                    <Select
                      label="対象脚"
                      value={selectedLegId}
                      onChange={(legId) => {
                        const leg = entryOptionLegs.find((item) => item.id === legId);
                        const nextExecution = updateStandardEntryCommissionForContracts(
                          execution,
                          leg?.quantity ?? execution.contracts,
                          standardNOptionCommissionUSD,
                        );
                        updateOptionEntryExecution(execution.id, {
                          ...nextExecution,
                          legId,
                          fillPriceUSD: leg?.premiumUSD ?? execution.fillPriceUSD,
                        });
                      }}
                      options={entryOptionLegs.map((leg) => [leg.id, getOptionLegLabel(leg)])}
                    />
                    <TextInput
                      label="取引日"
                      value={execution.tradeDate}
                      type="date"
                      onChange={(tradeDate) => updateOptionEntryExecution(
                        execution.id,
                        buildManualOpeningFieldPatch(execution, "tradeDate", { tradeDate: tradeDate || undefined }),
                      )}
                    />
                    <NumberInput
                      label="約定価格 USD"
                      value={execution.fillPriceUSD}
                      suffix="USD/株"
                      min={0}
                      onChange={(fillPriceUSD) => updateOptionEntryExecution(execution.id, { fillPriceUSD })}
                    />
                    <NumberInput
                      label="数量"
                      value={execution.contracts}
                      suffix="枚"
                      min={0}
                      onChange={(contracts) =>
                        updateOptionEntryExecution(
                          execution.id,
                          updateStandardEntryCommissionForContracts(execution, contracts, standardNOptionCommissionUSD),
                        )
                      }
                    />
                    {isN ? (
                      <>
                        <NumberInput
                          label="取引費用 USD"
                          value={execution.commissionUSD ?? 0}
                          suffix="USD"
                          min={0}
                          onChange={(commissionUSD) => updateOptionEntryExecution(execution.id, { commissionUSD, commissionSource: "manual" })}
                        />
                        <div className="-mt-2 text-xs font-semibold text-slate-600">
                          費用出所: {formatEntryCommissionSource(execution)}
                          {execution.commissionSource === "standard_default" ? "。Saxo実費の取得後に更新されます。" : ""}
                        </div>
                        <NumberInput
                          label="USDプレミアム"
                          value={usdPremium}
                          suffix="USD"
                          min={0}
                          onChange={(grossPremiumUSD) =>
                            updateOptionEntryExecution(execution.id, {
                              fillPriceUSD: execution.contracts > 0 ? grossPremiumUSD / (100 * execution.contracts) : execution.fillPriceUSD,
                            })
                          }
                        />
                        <div className="rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-600">参考為替: 対象外（N口座はUSD管理）</div>
                      </>
                    ) : (
                      <>
                        <NumberInput
                          label="記帳額 JPY"
                          value={execution.brokerBookedAmountJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY"
                          onChange={(brokerBookedAmountJPY) => updateOptionEntryExecution(execution.id, buildManualOpeningFieldPatch(execution, "brokerBookedAmountJPY", { brokerBookedAmountJPY }))}
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerBookedAmountJPY} />
                        <NumberInput
                          label="プレミアム JPY"
                          value={execution.brokerPremiumJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY"
                          onChange={(brokerPremiumJPY) => updateOptionEntryExecution(execution.id, buildManualOpeningFieldPatch(execution, "brokerPremiumJPY", { brokerPremiumJPY }))}
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerPremiumJPY} />
                        <NumberInput
                          label="開始現金費用 JPY"
                          value={execution.brokerTransactionCostJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY"
                          onChange={(brokerTransactionCostJPY) => updateOptionEntryExecution(execution.id, buildManualOpeningFieldPatch(execution, "brokerTransactionCostJPY", { brokerTransactionCostJPY }))}
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerTransactionCostJPY} />
                        {execution.openingFieldEvidence?.brokerTransactionCostJPY?.components ? (
                          <div className="-mt-2 text-xs leading-5 text-slate-500">
                            内訳:
                            {" Commission "}
                            {execution.openingFieldEvidence.brokerTransactionCostJPY.components.Commission === undefined
                              ? "-"
                              : formatJPY(execution.openingFieldEvidence.brokerTransactionCostJPY.components.Commission)}
                            {" / ExchangeFee "}
                            {execution.openingFieldEvidence.brokerTransactionCostJPY.components.ExchangeFee === undefined
                              ? "-"
                              : formatJPY(execution.openingFieldEvidence.brokerTransactionCostJPY.components.ExchangeFee)}
                            {" / StampDuty "}
                            {execution.openingFieldEvidence.brokerTransactionCostJPY.components.StampDuty === undefined
                              ? "-"
                              : formatJPY(execution.openingFieldEvidence.brokerTransactionCostJPY.components.StampDuty)}
                          </div>
                        ) : null}
                        {execution.brokerCurrencyConversionCostJPY === undefined && execution.brokerTotalTransactionCostJPY === undefined ? (
                          <p className="-mt-1 text-xs leading-5 text-slate-500">
                            為替変換費用とSaxo総取引費用は任意詳細です。APIに独立した実績がない場合は入力不要です。
                          </p>
                        ) : null}
                        <NumberInput
                          label="為替変換費用 JPY（任意詳細）"
                          value={execution.brokerCurrencyConversionCostJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY"
                          onChange={(brokerCurrencyConversionCostJPY) =>
                            updateOptionEntryExecution(
                              execution.id,
                              buildManualOpeningFieldPatch(execution, "brokerCurrencyConversionCostJPY", { brokerCurrencyConversionCostJPY }),
                            )
                          }
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerCurrencyConversionCostJPY} />
                        <NumberInput
                          label="Saxo総取引費用 JPY（任意詳細）"
                          value={execution.brokerTotalTransactionCostJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY"
                          onChange={(brokerTotalTransactionCostJPY) =>
                            updateOptionEntryExecution(
                              execution.id,
                              buildManualOpeningFieldPatch(execution, "brokerTotalTransactionCostJPY", { brokerTotalTransactionCostJPY }),
                            )
                          }
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerTotalTransactionCostJPY} />
                        <NumberInput
                          label="為替レート"
                          value={execution.brokerExchangeRateJPY ?? Number.NaN}
                          emptyAsUndefined
                          suffix="JPY/USD"
                          min={0}
                          onChange={(brokerExchangeRateJPY) => updateOptionEntryExecution(execution.id, buildManualOpeningFieldPatch(execution, "brokerExchangeRateJPY", { brokerExchangeRateJPY }))}
                        />
                        <FieldSource source={execution.openingFieldSources?.brokerExchangeRateJPY} />
                      </>
                    )}
                    <Select
                      label="入力元"
                      value={execution.source}
                      onChange={(source) => updateOptionEntryExecution(execution.id, { source: source as OptionEntryExecution["source"] })}
                      options={[
                        ["manual", "手入力"],
                        ["broker_statement", "取引報告書"],
                        ["saxo_api_estimate", "Saxo現在建玉 / 取引履歴候補"],
                      ]}
                    />
                    <label className="xl:col-span-3">
                      <span className="text-xs font-semibold text-slate-600">メモ</span>
                      <textarea
                        className="mt-1 h-20 w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                        value={execution.memo ?? ""}
                        placeholder="注文ID、ポジションID、約定時刻などを残す場合はここに記録します。"
                        onChange={(event) => updateOptionEntryExecution(execution.id, { memo: event.target.value })}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
            {optionEntryExecutions.length === 0 ? (
              <p className="rounded-md bg-slate-50 p-3 text-sm leading-6 text-slate-600">
                注文前の建玉では未入力で問題ありません。建玉状態を「建玉中」に変更すると、売り脚ごとの約定確認下書きを作成します。
              </p>
            ) : null}
          </div>
          {optionEntrySummary ? (
            <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
              <div className="font-bold">{optionEntrySummary.basis === "saxo_broker_statement" ? "Saxo実績ベース" : "概算"}</div>
              <div className="mt-1 grid gap-2 md:grid-cols-3">
                <div>
                  {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "建玉時プレミアム" : "現金反映額 JPY"}:{" "}
                  <span className="numeric-input font-bold">
                    {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                      ? formatUSD(optionEntrySummary.netPremiumUSD ?? 0)
                      : formatJPY(optionEntrySummary.cashBookedAmountJPY ?? optionEntrySummary.netPremiumJPY ?? 0)}
                  </span>
                </div>
                <div>
                  {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "取引費用" : "経済的総費用"}:{" "}
                  <span className="numeric-input font-bold">
                    {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                      ? formatUSD(optionEntrySummary.commissionUSD ?? 0)
                      : formatOptionalEntryTransactionCostJPY(optionEntrySummary.transactionCostJPY)}
                  </span>
                </div>
                <div>{optionEntryExecutions.every((execution) => execution.confirmed) ? "確認済み" : "約定情報未確認"}</div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {focusRequest?.exitOrderReview && requestedExitOrderReviewLegId ? (
        <section
          id={`exit-order-review-${requestedExitOrderReviewLegId}`}
          role="region"
          aria-label={`${simulation.ticker || "対象建玉"}の決済注文レビュー`}
          tabIndex={-1}
          className="mt-4 rounded-lg border border-sky-300 bg-sky-50 p-3 outline-none focus:ring-2 focus:ring-sky-500"
        >
          <h3 className="text-sm font-bold text-slate-950">Saxoの決済注文を確認</h3>
          <p className="mt-1 text-xs leading-5 text-slate-700">
            Saxoで設定済みの注文です。再入力は不要です。ここでの確認は注文を変更しません。
          </p>
          {requestedExitOrderReviewLeg ? (
            <>
              <div className="mt-2 text-xs font-semibold text-slate-800">
                {simulation.ticker} / {requestedExitOrderReviewLeg.type === "call" ? "C" : "P"}{requestedExitOrderReviewLeg.side === "buy" ? "買い" : "売り"} /
                行使価格 {requestedExitOrderReviewLeg.strikeUSD} / {requestedExitOrderReviewLeg.expiryDate}
              </div>
              {requestedExitOrders.length > 0 ? (
                <div className="mt-2 grid gap-2">
                  {requestedExitOrders.map((order) => {
                    const normalizedType = order.orderType?.toLowerCase() ?? "";
                    const isStop = normalizedType.includes("stop");
                    const isLimit = normalizedType === "limit";
                    const typeLabel = isStop ? "逆指値" : isLimit ? "指値" : order.orderType ?? "注文種別未取得";
                    const orderPrice = isStop ? order.stopPrice ?? order.price : order.price ?? order.stopPrice;
                    return (
                      <div key={order.id} className="grid gap-1 rounded border border-sky-200 bg-white px-3 py-2 text-xs sm:grid-cols-4">
                        <div><span className="text-slate-500">方向</span><div className="font-bold">{order.side === "sell" ? "売り" : order.side === "buy" ? "買い" : "未取得"}</div></div>
                        <div><span className="text-slate-500">数量</span><div className="font-bold">{order.quantity ?? "未取得"}</div></div>
                        <div><span className="text-slate-500">種別・価格</span><div className="font-bold">{typeLabel} / {orderPrice !== undefined ? formatUSD(orderPrice) : "未取得"}</div></div>
                        <div><span className="text-slate-500">状態・取得時刻</span><div className="font-bold">{order.status ?? "未取得"} / {order.fetchedAt || "未取得"}</div></div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                  対象脚に一致するSaxo決済注文を現在の取得結果から確認できません。建玉の先頭や別の脚には切り替えません。Saxo API詳細の注文一覧で取得状態を確認してください。
                </div>
              )}
            </>
          ) : (
            <div className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
              対象脚が現在の建玉から見つかりません。別の建玉へ推定移動せず、Saxo API詳細の注文一覧で対象を確認してください。
            </div>
          )}
        </section>
      ) : null}

      <div id="exit-rules" className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="text-sm font-bold text-slate-950">4. 出口ルール</h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          ここでは、Saxoに置く出口注文、または手動判断用の利確・損切り基準を決めます。途中決済時の現在価格は、下の反対売買判断に入力します。
        </p>
        <div className="mt-3 grid gap-3">
          {shortExitLegs.map((exitLeg) => {
            const plan = exitOrderPlans.find((item) => item.legId === exitLeg.id) ?? getDefaultExitOrderPlanForLeg(exitLeg);
            const keepPercent = plan.profitTakePremiumKeepPercent ?? 60;
            const brokerOrderType = plan.brokerOrderType ?? "none";
            const manualMode = plan.mode === "manual_only";
            const preEntry = simulation.status === "planned" || simulation.status === "entry_confirmation";
            const nakedCall = exitLeg.type === "call" && (exitLeg.callExitIntent === "naked_buyback" || (hasUncoveredCall && callPolicyValue === "naked_buyback"));
            const callCanSell = exitLeg.type === "call" && !nakedCall && simulation.stockPosition?.canSellAtStrike !== false;
            const callKeepStock = exitLeg.type === "call" && !nakedCall && simulation.stockPosition?.canSellAtStrike === false;
            const putAvoidAssignment =
              exitLeg.type === "put" &&
              (exitLeg.putIntent === "avoid_assignment" ||
                exitLeg.putIntent === "do_not_want_to_buy" ||
                exitLeg.putIntent === "cannot_buy");
            const showProfit = !callKeepStock && !nakedCall && (manualMode ? plan.profitTakeEnabled : ["closing_limit", "oco", "ifd", "ifd_oco"].includes(brokerOrderType));
            const showStop = !callKeepStock && !nakedCall && (manualMode ? plan.stopLossEnabled : ["closing_stop", "oco", "ifd_oco"].includes(brokerOrderType));
            const legLabel = `${exitLeg.type === "call" ? "C売り" : "P売り"} ${exitLeg.strikeUSD} ${exitLeg.expiryDate}`;
            const expectedCloseSide = exitLeg.side === "sell" ? "buy" : "sell";
            const matchingWorkingOrders = findOrderCandidatesForLeg(simulation, exitLeg, saxoOrders).filter((order) =>
              order.status?.toLowerCase() === "working" &&
              order.side === expectedCloseSide &&
              order.quantity !== undefined &&
              order.quantity > 0 &&
              order.quantity <= exitLeg.quantity,
            );
            const takeProfitOrder = matchingWorkingOrders.find((order) => order.orderType?.toLowerCase() === "limit");
            const upperExitOrder = matchingWorkingOrders.find((order) => /stop/.test(order.orderType?.toLowerCase() ?? ""));
            const orderRoleIsKnown = Boolean(takeProfitOrder || upperExitOrder);
            const savedOrderLink = plan.brokerOrderLink;
            const confirmedBrokerExitOrder = getConfirmedBrokerExitOrder(plan);
            const brokerProfitProtectedUSD = confirmedBrokerExitOrder
              ? exitLeg.premiumUSD - confirmedBrokerExitOrder.takeProfitPriceUSD
              : undefined;
            const brokerProfitProtectedPercent =
              brokerProfitProtectedUSD !== undefined && exitLeg.premiumUSD > 0
                ? (brokerProfitProtectedUSD / exitLeg.premiumUSD) * 100
                : undefined;
            const linkedWorkingOrderCount = confirmedBrokerExitOrder
              ? matchingWorkingOrders.filter(
                  (order) => order.id === savedOrderLink?.takeProfitOrderKey || order.id === savedOrderLink?.upperExitOrderKey,
                ).length
              : 0;
            const isSameOrderPrice = (saved: number | undefined, current: number | undefined) =>
              saved === undefined || current === undefined ? saved === current : Math.abs(saved - current) < 0.000001;
            const saxoOrderReviewConfirmed =
              savedOrderLink?.source === "saxo_orders" &&
              savedOrderLink.status === "confirmed" &&
              savedOrderLink.takeProfitOrderKey === takeProfitOrder?.id &&
              savedOrderLink.upperExitOrderKey === upperExitOrder?.id &&
              isSameOrderPrice(savedOrderLink.takeProfitPriceUSD, takeProfitOrder?.price) &&
              isSameOrderPrice(savedOrderLink.upperExitPriceUSD, upperExitOrder?.stopPrice ?? upperExitOrder?.price);
            if (callCanSell) {
              return (
                <div key={exitLeg.id} className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                  <div className="font-bold text-slate-950">{legLabel}</div>
                  <p className="mt-2 leading-6 text-slate-600">
                    株を渡してよい方針のため、通常はC買戻し判断は不要です。株を残したくなった場合だけ、反対売買判断でC買戻し価格を入力してください。
                  </p>
                </div>
              );
            }
            return (
              <div
                key={exitLeg.id}
                id={`exit-rule-${exitLeg.id}`}
                tabIndex={-1}
                className={`rounded-md border bg-white p-3 ${
                  putAvoidAssignment || nakedCall ? "border-amber-300 bg-amber-50/40" : "border-slate-200"
                }`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-950">{legLabel}</div>
                  <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-slate-500">
                    <span>
                    {nakedCall
                      ? "現物なし・上抜け時は買戻し方針です。逆指値ライン、買戻し価格ライン、許容損失額、判断期限を確認します。"
                      : callKeepStock
                      ? "株を残したい方針のため、C買戻し価格を確認して、株を残すコストを判断します。"
                      : putAvoidAssignment
                        ? "株を取得したくない方針のため、満期放置せず、利確・損切り・満期前判断期限を決めてください。"
                        : "株を取得してもよい方針のため、出口ルール未設定でも注文前NGにはしません。途中で閉じたい場合だけ設定します。"}
                    </span>
                    {putAvoidAssignment || callKeepStock || nakedCall ? (
                      <button
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        type="button"
                        onClick={() => onCloseDecisionAction?.(`close-decision-${exitLeg.type}-${exitLeg.id}`)}
                      >
                        反対売買判断へ
                      </button>
                    ) : null}
                  </div>
                </div>
                {callKeepStock ? (
                  <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-950">
                    このC売りでは、利確ではなく「株を残すための買戻しコスト確認」として反対売買判断を使います。P売り用の損切りルールや満期前タイムリミットは流用しません。
                  </div>
                ) : null}
                {nakedCall ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
                    現物株を保有せずにコールを売る前提です。株価が想定ラインを上抜けた場合は、逆指値などで買い戻して撤退する方針を確認します。急騰時や時間外の値飛びでは、想定より不利な価格で約定する可能性があります。
                  </div>
                ) : null}
                {confirmedBrokerExitOrder ? (
                  <div className="mb-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
                    <div className="font-bold">Saxoで稼働中の出口注文</div>
                    <p className="mt-1 text-xs leading-5">Saxoで稼働中・確認済み。OCOは、どちらか一方が約定するともう一方を取り消す組み合わせです。</p>
                    <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                      <div className="rounded bg-white px-2 py-2">
                        <div className="font-bold">利確側</div>
                        <div className="numeric-input mt-1 font-bold">{formatUSD(confirmedBrokerExitOrder.takeProfitPriceUSD)}で買戻す指値</div>
                        <div className="mt-1 text-slate-600">
                          建て{formatUSD(exitLeg.premiumUSD)}に対して{brokerProfitProtectedUSD === undefined ? "未計算" : `${formatUSD(brokerProfitProtectedUSD)}/株`}を確保
                          {brokerProfitProtectedPercent === undefined ? "" : `（税・手数料前 約${brokerProfitProtectedPercent.toFixed(1)}%）`}
                        </div>
                      </div>
                      <div className="rounded bg-white px-2 py-2">
                        <div className="font-bold">撤退側</div>
                        <div className="numeric-input mt-1 font-bold">{formatUSD(confirmedBrokerExitOrder.upperExitPriceUSD)}で買戻す逆指値</div>
                        <div className="mt-1 text-slate-600">オプション価格が上昇した場合の利益保護・撤退注文</div>
                      </div>
                    </div>
                    <p className="mt-2 text-xs leading-5">
                      状態: {linkedWorkingOrderCount === 2 ? "2注文ともWorking" : "確認時は2注文ともWorking（注文状態は次回取得で再確認）"}。アプリはSaxoの注文を変更していません。
                    </p>
                    {onOpenDashboard ? <button type="button" className="mt-2 rounded border border-emerald-700 bg-white px-2 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100" onClick={onOpenDashboard}>ダッシュボードへ戻る</button> : null}
                  </div>
                ) : matchingWorkingOrders.length > 0 ? (
                  <div className="mb-3 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                    <div className="font-bold">Saxo取得済みの決済注文候補</div>
                    <p className="mt-1 text-xs leading-5">稼働中の注文を照合した候補です。ここでSaxoの注文は作成・変更・取消しません。</p>
                    <div className="mt-2 grid gap-1 text-xs">
                      {matchingWorkingOrders.map((order) => {
                        const role = order.orderType?.toLowerCase() === "limit"
                          ? "決済指値（利確）"
                          : /stop/.test(order.orderType?.toLowerCase() ?? "")
                            ? "決済逆指値（上側の撤退ライン）"
                            : "注文種別未確認（役割は未分類）";
                        const price = order.price ?? order.stopPrice;
                        return <div key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2 py-1.5"><span>{role} / {order.orderRelation ?? "関連種別未取得"} / {order.duration ?? "期間未取得"}</span><span className="numeric-input font-bold">{price === undefined ? "価格未取得" : `${formatUSD(price)} / 株`}</span></div>;
                      })}
                    </div>
                    {orderRoleIsKnown ? (
                      <>
                        {saxoOrderReviewConfirmed ? (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-2 text-xs text-emerald-950">
                            <div><span className="font-bold">確認済み</span> — Saxo注文をアプリ内の出口ルールとして保存しました。Saxo注文は変更していません。</div>
                            <button type="button" className="rounded border border-emerald-700 bg-white px-2 py-1 font-bold text-emerald-800 hover:bg-emerald-100" onClick={onOpenDashboard}>ダッシュボードへ戻る</button>
                          </div>
                        ) : (
                          <>
                            <p className="mt-2 text-xs leading-5">候補: {takeProfitOrder ? "利確" : ""}{takeProfitOrder && upperExitOrder ? " / " : ""}{upperExitOrder ? "上側の撤退" : ""}。内容を確認してから、アプリ内の出口ルールとして一度だけ保存します。</p>
                            <button
                              type="button"
                              className="mt-2 rounded border border-sky-300 bg-white px-2 py-1 text-xs font-bold text-sky-800 hover:bg-sky-100"
                              onClick={() => updateExitOrderPlan(exitLeg.id, {
                                mode: "after_entry_closing_order",
                                brokerOrderType: takeProfitOrder && upperExitOrder ? "oco" : takeProfitOrder ? "closing_limit" : "closing_stop",
                                profitTakeEnabled: Boolean(takeProfitOrder),
                                stopLossEnabled: Boolean(upperExitOrder),
                                ...(upperExitOrder
                                  ? {
                                      stopLossType: "buyback_price" as const,
                                      stopLossBuybackPriceUSD: upperExitOrder.stopPrice ?? upperExitOrder.price,
                                    }
                                  : {}),
                                brokerOrderLink: {
                                  source: "saxo_orders",
                                  status: "confirmed",
                                  takeProfitOrderKey: takeProfitOrder?.id,
                                  upperExitOrderKey: upperExitOrder?.id,
                                  takeProfitPriceUSD: takeProfitOrder?.price,
                                  upperExitPriceUSD: upperExitOrder?.stopPrice ?? upperExitOrder?.price,
                                  confirmedAt: new Date().toISOString(),
                                },
                              })}
                            >この内容でアプリに保存</button>
                          </>
                        )}
                      </>
                    ) : <p className="mt-2 text-xs text-amber-800">注文種別が未取得のため、利確・撤退ラインへ自動分類しません。</p>}
                  </div>
                ) : null}
                <details className={confirmedBrokerExitOrder ? "rounded-md border border-slate-200 bg-slate-50 p-3" : ""} open={!confirmedBrokerExitOrder}>
                  {confirmedBrokerExitOrder ? (
                    <>
                      <summary className="cursor-pointer text-sm font-bold text-slate-700">アプリの参考ルールを表示・編集</summary>
                      <p className="mt-2 text-xs leading-5 text-slate-600">ここはSaxo注文とは別のアプリ内の検討基準です。既定の60%は未設定の参考値であり、Saxo注文でも利用者が選択した値でもありません。</p>
                    </>
                  ) : null}
                  <div className={`${confirmedBrokerExitOrder ? "mt-3 " : ""}grid gap-3 xl:grid-cols-4`}>
                  {callKeepStock || nakedCall ? null : (
                    <>
                      <Select
                        label="この建玉の出口は、どの方法で管理しますか？"
                        value={plan.mode}
                        onChange={(mode) => updateExitMode(exitLeg.id, mode as ExitOrderPlanMode)}
                        options={preEntry
                          ? [
                              ["manual_only", "Saxoには注文を置かず、アプリだけで判断する"],
                              ["after_entry_closing_order", "建玉後にSaxoへ決済注文を置く"],
                              ["attached_entry_exit_order", "新規注文と同時にIFD/OCOを入れる"],
                            ]
                          : [
                              ["manual_only", "Saxoには注文を置かず、アプリだけで判断する"],
                              ["after_entry_closing_order", "Saxoにある注文と照合する／建玉後に決済注文を置く"],
                              ...(plan.mode === "attached_entry_exit_order" ? [["attached_entry_exit_order", "建玉開始時の過去設定（方針を選び直す）"] as [string, string]] : []),
                            ]}
                      />
                      <Select
                        label="Saxo側の注文タイプ"
                        value={plan.brokerOrderType ?? "none"}
                        onChange={(nextType) => updateBrokerOrderType(exitLeg.id, nextType as ExitBrokerOrderType)}
                        options={
                          plan.mode === "attached_entry_exit_order"
                            ? [
                                ["ifd", "IFD"],
                                ["ifd_oco", "IFD-OCO"],
                              ]
                            : plan.mode === "after_entry_closing_order"
                              ? [
                                  ["closing_limit", "決済指値"],
                                  ["closing_stop", "決済逆指値"],
                                  ["oco", "OCO"],
                                ]
                              : [["none", "設定しない"]]
                        }
                      />
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600 xl:col-span-2">
                        {plan.mode === "manual_only"
                          ? "Saxoには出口注文を置かず、この脚のアプリ内判断基準として任意表示します。"
                          : plan.mode === "after_entry_closing_order"
                            ? "この売り脚に対して、あとから決済注文をSaxoに置く想定です。"
                            : "これは建玉開始時の過去設定です。現在建玉のSaxo注文は上の候補と照合し、方針は必要に応じて選び直してください。"}
                      </div>
                    </>
                  )}
                  {manualMode && !callKeepStock && !nakedCall ? (
                    <>
                      <label className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                        <input id={`exit-rule-profit-take-enabled-${exitLeg.id}`} className="mt-1" type="checkbox" checked={plan.profitTakeEnabled} onChange={(event) => updateExitOrderPlan(exitLeg.id, { profitTakeEnabled: event.target.checked })} />
                        <span>
                          <span className="font-semibold text-slate-900">利確ラインを表示する</span>
                          <span className="block text-xs leading-5 text-slate-500">この脚の手動判断基準として使います。</span>
                        </span>
                      </label>
                      <label className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                        <input id={`exit-rule-stop-loss-enabled-${exitLeg.id}`} className="mt-1" type="checkbox" checked={plan.stopLossEnabled} onChange={(event) => updateExitOrderPlan(exitLeg.id, { stopLossEnabled: event.target.checked })} />
                        <span>
                          <span className="font-semibold text-slate-900">損切りラインを表示する</span>
                          <span className="block text-xs leading-5 text-slate-500">この脚の手動判断基準として使います。</span>
                        </span>
                      </label>
                    </>
                  ) : null}
                  {showProfit ? (
                    <>
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                        <div className="text-xs font-semibold text-slate-500">利確買戻し価格</div>
                        <div className="numeric-input mt-1 text-lg font-bold text-slate-950">${calculateProfitTakeBuybackPriceUSD(exitLeg.premiumUSD, keepPercent).toFixed(2)}</div>
                        <div className="mt-1 text-xs leading-5 text-slate-500">建てプレミアム {exitLeg.premiumUSD.toFixed(2)} USD × {(100 - keepPercent).toFixed(0)}%</div>
                      </div>
                      <Select
                        label="利確ルール"
                        value={[50, 60, 80].includes(keepPercent) ? String(keepPercent) : "custom"}
                        onChange={(value) => {
                          if (value !== "custom") updateExitOrderPlan(exitLeg.id, { profitTakePremiumKeepPercent: Number(value) });
                        }}
                        options={[
                          ["50", "プレミアム50%確保"],
                          ["60", "プレミアム60%確保"],
                          ["80", "プレミアム80%確保"],
                          ["custom", "任意%"],
                        ]}
                      />
                      {![50, 60, 80].includes(keepPercent) ? <NumberInput label="任意の確保率" value={keepPercent} suffix="%" min={0} onChange={(profitTakePremiumKeepPercent) => updateExitOrderPlan(exitLeg.id, { profitTakePremiumKeepPercent })} /> : null}
                    </>
                  ) : null}
                  {callKeepStock || nakedCall ? null : (
                    <NumberInput inputId={`exit-rule-close-deadline-${exitLeg.id}`} label="満期何日前までに判断" value={plan.latestCloseDaysBeforeExpiry ?? 7} suffix="日前" min={0} onChange={(latestCloseDaysBeforeExpiry) => updateExitOrderPlan(exitLeg.id, { latestCloseDaysBeforeExpiry, latestCloseDaysBeforeExpiryUserSet: true })} />
                  )}
                  {nakedCall ? (
                    <>
                      <NumberInput
                        label="逆指値ライン"
                        value={exitLeg.hedgeBuyStopUSD ?? 0}
                        suffix="USD"
                        min={0}
                        onChange={(hedgeBuyStopUSD) => updateLeg(exitLeg.id, { hedgeBuyStopUSD })}
                      />
                      <NumberInput
                        label="買戻し価格ライン"
                        value={plan.stopLossBuybackPriceUSD ?? 0}
                        suffix="USD/株"
                        min={0}
                        onChange={(stopLossBuybackPriceUSD) =>
                          updateExitOrderPlan(exitLeg.id, {
                            stopLossEnabled: true,
                            stopLossType: "buyback_price",
                            stopLossBuybackPriceUSD,
                          })
                        }
                      />
                      <NumberInput
                        label="許容損失額"
                        value={simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? plan.stopLossAmountUSD ?? 0 : plan.stopLossAmountJPY ?? 0}
                        suffix={simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY"}
                        min={0}
                        onChange={(stopLossAmount) =>
                          updateExitOrderPlan(exitLeg.id, {
                            stopLossEnabled: true,
                            stopLossAmountCurrency: simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY",
                            ...(simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                              ? { stopLossAmountUSD: stopLossAmount }
                              : { stopLossAmountJPY: stopLossAmount }),
                          })
                        }
                      />
                      <NumberInput
                        label="満期何日前までに判断"
                        value={plan.latestCloseDaysBeforeExpiry ?? 7}
                        suffix="日前"
                        min={0}
                        onChange={(latestCloseDaysBeforeExpiry) => updateExitOrderPlan(exitLeg.id, { latestCloseDaysBeforeExpiry, latestCloseDaysBeforeExpiryUserSet: true })}
                      />
                      <label className="xl:col-span-2 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
                        <input
                          className="mt-1"
                          type="checkbox"
                          checked={exitLeg.nakedCallRiskAcknowledged ?? false}
                          onChange={(event) => updateLeg(exitLeg.id, { nakedCallRiskAcknowledged: event.target.checked })}
                        />
                        <span>
                          <span className="font-semibold text-amber-950">ギャップ・流動性不足による不利約定の可能性を確認した</span>
                          <span className="block text-xs leading-5 text-amber-900">逆指値を置いても、急騰時や時間外の値飛びでは想定より不利な価格で約定する可能性があります。</span>
                        </span>
                      </label>
                    </>
                  ) : null}
                  {showStop ? (
                    <>
                      <Select
                        label="損切りルール種別"
                        value={plan.stopLossType ?? "buyback_price"}
                        onChange={(stopLossType) => updateExitOrderPlan(exitLeg.id, { stopLossType: stopLossType as ExitStopLossType })}
                        options={[
                          ["buyback_price", "買戻し価格"],
                          ["stock_price_line", "株価ライン"],
                          ["loss_amount", "損失額"],
                        ]}
                      />
                      <NumberInput
                        inputId={`exit-rule-stop-loss-value-${exitLeg.id}`}
                        label={plan.stopLossType === "stock_price_line" ? "上側の撤退株価ライン" : plan.stopLossType === "loss_amount" ? "上側の撤退損失額" : "上側の撤退買戻し価格"}
                        value={plan.stopLossType === "stock_price_line" ? (plan.stopLossStockPriceUSD && plan.stopLossStockPriceUSD > 0 ? plan.stopLossStockPriceUSD : Number.NaN) : plan.stopLossType === "loss_amount" ? (simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? (plan.stopLossAmountUSD && plan.stopLossAmountUSD > 0 ? plan.stopLossAmountUSD : Number.NaN) : (plan.stopLossAmountJPY && plan.stopLossAmountJPY > 0 ? plan.stopLossAmountJPY : Number.NaN)) : (plan.stopLossBuybackPriceUSD && plan.stopLossBuybackPriceUSD > 0 ? plan.stopLossBuybackPriceUSD : Number.NaN)}
                        suffix={plan.stopLossType === "loss_amount" ? (simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY") : plan.stopLossType === "stock_price_line" ? "USD" : "USD/株"}
                        min={0}
                        onChange={(value) =>
                          updateExitOrderPlan(
                            exitLeg.id,
                            plan.stopLossType === "stock_price_line"
                              ? { stopLossStockPriceUSD: value }
                              : plan.stopLossType === "loss_amount"
                                ? simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"
                                  ? { stopLossAmountUSD: value, stopLossAmountCurrency: "USD" }
                                  : { stopLossAmountJPY: value, stopLossAmountCurrency: "JPY" }
                                : { stopLossBuybackPriceUSD: value },
                          )
                        }
                      />
                    </>
                  ) : null}
                  <label className="xl:col-span-2">
                    <span className="text-xs font-semibold text-slate-600">Saxo決済注文メモ</span>
                    <textarea
                      className="mt-1 h-24 w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                      value={plan.memo ?? ""}
                      placeholder="例: この脚だけIFD-OCOで利確0.20 USD、損切り買戻し2.00 USD"
                      onChange={(event) => updateExitOrderPlan(exitLeg.id, { memo: event.target.value })}
                    />
                  </label>
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="text-sm font-bold text-slate-950">5. 表示・比較設定</h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          年率計算の分母と、NISA等の非課税口座と比較するための前提を設定します。
        </p>
        <div className="mt-3 grid gap-3 xl:grid-cols-4">
          <Select
            label="主分母"
            value={simulation.denominatorMode}
            onChange={(denominatorMode) => update({ denominatorMode: denominatorMode as DenominatorMode })}
            options={[
              ["broker_margin_only", "証拠金のみ"],
              ["stock_plus_margin", "現物株＋使用証拠金"],
              ["cash_secured", "キャッシュセキュアード"],
              ["conservative_common", "保守的共通分母"],
            ]}
          />
          <NumberInput
            label="NISA等 比較年率"
            value={simulation.nisaExpectedAnnualReturnPct ?? DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT}
            suffix="%"
            onChange={(nisaExpectedAnnualReturnPct) => update({ nisaExpectedAnnualReturnPct })}
          />
        </div>
      </div>

      <div id="stock-acquisition-record" className={`mt-4 rounded-lg border bg-white p-3 ${highlightedAnchorId === "stock-acquisition-record" ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"}`}>
        {hasMultipleAssignedRecords ? (
          <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">
            複数の実績入力が必要です。P脚の株式取得記録とC脚の株式譲渡記録をそれぞれ確認してください。
          </div>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-950">6-A. 現物株の取得記録</h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              P売りが権利行使された場合に、株式を買い受けた記録を入力します。株式取得は売却ではないため、この時点では上場株式等の譲渡損益を確定しません。
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={stockAcquisition.enabled}
              onChange={(event) => updateStockAcquisition({ enabled: event.target.checked })}
            />
            現物株の取得を記録する
          </label>
        </div>
        {stockAcquisition.enabled ? (
          <>
            {isPendingSaxoAcquisition ? (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm" role="status">
                Saxo履歴からの確認候補です。銘柄・口座・取得日・株数・単価を確認してください。履歴同士の関連は本人確認が必要です。現金残高と移管は変更しません。
                {!directEvidenceMatches ? <p>直接の取得履歴を再確認できません。Saxo画面で履歴を再取得してください。保存値は変更しません。</p> : null}
                <button type="button" disabled={!hasValidSaxoAcquisition} onClick={confirmSaxoAcquisition} className="mt-2 block rounded bg-teal-700 px-3 py-2 font-bold text-white disabled:opacity-50">内容を確認して権利行使・株式取得を正式保存</button>
                <p className="mt-3">プット売りの権利行使で表示株数を取得済みと本人が確認した場合は、API履歴の再取得なしで確定できます。保存済みの値・出所を保持し、移管・現金は変更しません。</p>
                <button type="button" disabled={!ownerConfirmation || !onConfirmOwnerAcquisition} onClick={confirmOwnerAcquisition} className="mt-2 block rounded bg-teal-700 px-3 py-2 font-bold text-white disabled:opacity-50">本人確認で取得済みにする</button>
                {!ownerConfirmation ? <p>{workspace !== "live" ? "本人確認は実資金管理の記録でのみ実行できます。" : ownerAssignmentBlockReason(simulation)}</p> : null}
                {saxoAcquisitionSaveError ? <p role="alert">{saxoAcquisitionSaveError}</p> : null}
              </div>
            ) : null}
            {stockAcquisitionComplete && !isPendingSaxoAcquisition ? (
              <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
                <div className="font-bold">{stockAcquisition.historyRelationshipSource === "user_confirmed" ? "権利行使・株式取得は本人確認済みです。" : "現物株取得は反映済みです。"}</div>
                <p className="mt-1">
                  {stockTransfer
                    ? `P→N株式移管は記録済みです。現在はN口座で${stockTransfer.shares}株を保有しています。内容が正しければ、入力欄を閉じてN口座ホイールを確認してください。`
                    : "この画面は自動保存されるため、別の保存ボタンはありません。内容が正しければ、入力欄を閉じてダッシュボードの履歴で完了表示を確認してください。"}
                </p>
              </div>
            ) : null}
            <div className="mt-3 grid gap-3 xl:grid-cols-4">
              <TextInput
                label="取得日"
                value={stockAcquisition.acquisitionDate}
                type="date"
                onChange={(acquisitionDate) => updateStockAcquisition({ acquisitionDate })}
              />
              <NumberInput
                label="取得株数"
                value={stockAcquisition.shares}
                suffix="株"
                min={0}
                onChange={(shares) => updateStockAcquisition({ shares })}
              />
              <NumberInput
                label="取得単価"
                value={stockAcquisition.priceUSD}
                suffix="USD"
                min={0}
                onChange={(priceUSD) => updateStockAcquisition({ priceUSD })}
              />
              <Select
                label="口座分類"
                value={stockAcquisition.accountEnvironment}
                onChange={(accountEnvironment) => updateStockAcquisition({ accountEnvironment: accountEnvironment as TradeSimulation["accountEnvironment"] })}
                options={[
                  ["DEMO_JPY_BASE", "DEMO / JPYベース"],
                  ["PROD_P_JPY_SETTLEMENT", "本番P口座 / JPY決済"],
                  ["PROD_N_USD_SETTLEMENT", "本番N口座 / USD決済"],
                ]}
              />
              <NumberInput
                label="取得手数料 USD"
                value={stockAcquisition.commissionUSD ?? Number.NaN}
                suffix="USD"
                min={0}
                onChange={(commissionUSD) => updateStockAcquisition({ commissionUSD })}
              />
              <NumberInput
                label="取得手数料 JPY"
                value={stockAcquisition.commissionJPY ?? Number.NaN}
                suffix="JPY"
                min={0}
                onChange={(commissionJPY) => updateStockAcquisition({ commissionJPY })}
              />
              <Select
                label="入力元"
                value={stockAcquisition.source}
                onChange={(source) => updateStockAcquisition({ source: source as NonNullable<TradeSimulation["stockAcquisition"]>["source"] })}
                options={[
                  ["manual", "手入力"],
                  ["broker_statement", "取引報告書"],
                  ["saxo_api_estimate", "Saxo API推定"],
                  ["saxo_history", "Saxo履歴候補"],
                ]}
              />
              <label className="xl:col-span-4">
                <span className="text-xs font-semibold text-slate-600">メモ</span>
                <textarea
                  className="mt-1 h-20 w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  value={stockAcquisition.memo ?? ""}
                  placeholder="P売り権利行使、Saxo履歴との照合メモなど"
                  onChange={(event) => updateStockAcquisition({ memo: event.target.value })}
                />
              </label>
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50"
                onClick={closeAfterStockAcquisitionReview}
              >
                入力欄を閉じて俯瞰へ戻る
              </button>
            </div>
          </>
        ) : (
          <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm leading-6 text-slate-600">
            P売りの権利行使で株を買い受けた場合だけONにします。株を売却するまでは譲渡損益として扱いません。
          </p>
        )}
      </div>

      <div id="stock-settlement-record" className={`mt-4 rounded-lg border bg-white p-3 ${highlightedAnchorId === "stock-settlement-record" ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-950">6-B. 現物株の譲渡記録</h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              カバードコールで株を渡した、または現物株を売却した場合だけ入力します。この欄は入力と同時に保存され、チェックがONで必要項目が入っている場合は成績に反映されます。
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={stockSettlement.enabled}
              onChange={(event) => updateStockSettlement({ enabled: event.target.checked })}
            />
            現物株の譲渡を記録する
          </label>
        </div>
        {stockSettlement.enabled ? (
          <div className="mt-3 grid gap-3 xl:grid-cols-4">
            <Select
              label="譲渡の種類"
              value={stockSettlement.kind}
              onChange={(kind) => updateStockSettlement({ kind: kind as NonNullable<TradeSimulation["stockSettlement"]>["kind"] })}
              options={[
                ["manual_sale", "通常の現物売却"],
                ["covered_call_assignment", "C権利行使で株を渡した"],
                ["other", "その他"],
              ]}
            />
            <TextInput
              label="譲渡日"
              value={stockSettlement.settlementDate}
              type="date"
              onChange={(settlementDate) => updateStockSettlement({ settlementDate })}
            />
            <NumberInput
              label="譲渡株数"
              value={stockSettlement.shares}
              suffix="株"
              min={0}
              onChange={(shares) => updateStockSettlement({ shares })}
            />
            <NumberInput
              label="売却単価"
              value={stockSettlement.sellPriceUSD}
              suffix="USD"
              min={0}
              onChange={(sellPriceUSD) => updateStockSettlement({ sellPriceUSD })}
            />
            <NumberInput
              label="取得単価"
              value={stockSettlement.costBasisUSD}
              suffix="USD"
              min={0}
              onChange={(costBasisUSD) => updateStockSettlement({ costBasisUSD })}
            />
            <NumberInput
              label="譲渡時為替"
              value={stockSettlement.fxRateJPY ?? simulation.fxRateJPY}
              suffix="JPY/USD"
              min={0}
              onChange={(fxRateJPY) => updateStockSettlement({ fxRateJPY })}
            />
            <NumberInput
              label="売却手数料"
              value={Math.round((stockSettlement.commissionUSD ?? 0) * 100) / 100}
              suffix="USD"
              min={0}
              onChange={(commissionUSD) => updateStockSettlement({ commissionUSD })}
            />
            <NumberInput
              label="売却手数料"
              value={stockSettlement.commissionJPY ?? 0}
              suffix="JPY"
              min={0}
              onChange={(commissionJPY) => updateStockSettlement({ commissionJPY })}
            />
            {stockSettlementComplete ? (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-950 xl:col-span-4">
                <div className="font-bold">現物株の譲渡記録は成績に反映済みです。</div>
                {simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" || simulation.accountCode === "N" ? (
                  <p className="mt-1">
                    N口座株式譲渡損益: {formatUSD(stockSettlementRealizedPnlUSD)}
                    {stockSettlementTaxResult.realizedGainJPY ? ` / 参考 ${formatJPY(stockSettlementTaxResult.realizedGainJPY, { signed: true })}` : ""}
                  </p>
                ) : (
                  <p className="mt-1">株式譲渡損益: {formatJPY(stockSettlementTaxResult.realizedGainJPY, { signed: true })}</p>
                )}
                <p className="mt-1 text-xs text-emerald-800">
                  成績タブの「{simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" || simulation.accountCode === "N" ? "N口座株式譲渡損益（USD主帳簿）" : "P/DEMO株式譲渡損益（JPY集計）"}」で確認できます。
                </p>
                {onOpenPerformance ? (
                  <button
                    type="button"
                    className="mt-3 rounded-md bg-emerald-700 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-800"
                    onClick={onOpenPerformance}
                  >
                    成績タブで確認
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-950 xl:col-span-4">
                現物株の譲渡を記録するチェックはONですが、譲渡日、譲渡株数、売却単価、取得単価のいずれかが未入力です。必要項目が揃うまで成績反映済みとは表示しません。
              </div>
            )}
          </div>
        ) : (
          <p className="mt-3 rounded-md bg-slate-50 p-3 text-sm leading-6 text-slate-600">
            現物株を売却していない建玉ではOFFのままで問題ありません。OFFの場合、税務区分別の「上場株式等の譲渡所得等」は未集計として表示されます。
          </p>
        )}
      </div>

      {showOptionCloseExecutions ? (
        <div id="option-close-executions" className={`mt-4 rounded-lg border bg-white p-3 ${highlightedAnchorId === "option-close-executions" ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-950">7. 決済実績</h3>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Saxoで買い決済・売り決済が実際に約定した後、注文履歴を見ながら入力します。反対売買判断の見積もり価格は自動では実績扱いしません。
              </p>
            </div>
            {!spreadCloseBatch.applies && firstPendingSaxoHistoryCloseExecution ? (
              <button
                className="rounded-md bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                onClick={() => scrollToEditorAnchor(`option-close-execution-${firstPendingSaxoHistoryCloseExecution.id}`)}
              >
                最初の確認待ちを開く
              </button>
            ) : !spreadCloseBatch.applies && executionLegs.length > 0 && !missingSaxoHistoryCloseCandidate ? (
              <button
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                onClick={() => addOptionCloseExecution(executionLegs.find((leg) => !optionCloseExecutions.some((execution) => execution.legId === leg.id)) ?? executionLegs[0])}
              >
                決済実績を追加
              </button>
            ) : null}
          </div>
          {simulation.status === "closed" && optionCloseExecutions.length === 0 ? (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">
              決済済みですが、決済実績が未入力です。Saxo注文履歴から約定価格と手数料を入力してください。
            </div>
          ) : null}
          {!spreadCloseBatch.applies && missingSaxoHistoryCloseCandidate ? (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm leading-6 text-red-950">
              <div className="font-bold">この履歴候補に対応する決済実績候補が見つかりません。</div>
              <p className="mt-1">履歴候補へ戻って、反映候補を作り直してください。</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md border border-red-300 bg-white px-3 py-2 text-xs font-bold text-red-800 hover:bg-red-100"
                  onClick={onReturnToSaxoHistory}
                >
                  履歴候補へ戻る
                </button>
                <button
                  type="button"
                  className="rounded-md bg-red-700 px-3 py-2 text-xs font-bold text-white hover:bg-red-800"
                  onClick={() => onRecreateSaxoHistoryCandidate?.(focusRequest?.sourceTradeId)}
                >
                  反映候補を作り直す
                </button>
              </div>
            </div>
          ) : null}
          {!spreadCloseBatch.applies && pendingSaxoHistoryCloseExecutions.length > 0 ? (
            <div className="mt-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm leading-6 text-teal-950">
              <div className="font-bold">Saxo履歴から作成された決済実績候補があります。</div>
              <p className="mt-1">内容を確認し、不足項目を補ってから正式保存してください。</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded bg-white px-2 py-1 text-xs font-bold text-teal-800">確認待ち {pendingSaxoHistoryCloseExecutions.length}件</span>
                <button
                  type="button"
                  className="rounded-md border border-teal-300 bg-white px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100"
                  onClick={() => scrollToEditorAnchor(`option-close-execution-${firstPendingSaxoHistoryCloseExecution?.id}`)}
                >
                  最初の確認待ちを開く
                </button>
              </div>
            </div>
          ) : allCloseExecutionsConfirmed ? (
            <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold leading-6 text-emerald-950">
              決済実績は確認済みです。必要に応じて内容を見直せます。
            </div>
          ) : null}
          {simulation.status === "open" && closeCompletion.state === "partial" ? (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">一部決済済み / 残り{closeCompletion.remainingContracts}枚</div>
          ) : null}
          {simulation.status === "open" && hasUnconfirmedCloseDraft && !spreadCloseBatch.applies ? (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">
              決済実績の下書きがあります。Saxo注文履歴を見て入力内容を確認し、「決済実績を確認済みにする」を押してください。
            </div>
          ) : null}
          {spreadCloseBatch.applies ? (
            <section id="spread-close-batch-review" aria-label="2脚戦略の決済確認" className="mt-3 scroll-mt-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 id="spread-close-batch-review-heading" tabIndex={-1} className="text-sm font-bold text-indigo-950 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">2脚の決済内容</h4><p className="mt-1 text-xs leading-5 text-indigo-800">取得候補がない脚も必ず表示します。候補欠落はSaxo上の未決済を意味しません。</p></div><span className="rounded bg-white px-2 py-1 text-xs font-bold text-indigo-800">{(() => { const candidates = [...spreadCloseCandidateByLegId.values()]; const fetchedAt = candidates.map((candidate) => candidate.acquisitionFetchedAt).find(Boolean); const coverages = candidates.map((candidate) => candidate.acquisitionCoverage).filter(Boolean); const complete = coverages.length > 0 && coverages.every((coverage) => coverage?.status === "complete"); const pages = coverages.reduce((maximum, coverage) => Math.max(maximum, coverage?.completedPages ?? 0), 0); return `取得範囲: ${coverages.length === 0 ? "未確認" : complete ? `全ページ取得${pages > 0 ? `（${pages}ページ）` : ""}` : `一部取得${pages > 0 ? `（${pages}ページ）` : ""}`} / 取得時刻 ${fetchedAt ? formatAcquisitionTimestamp(fetchedAt) : "未確認"}`; })()}</span></div>
              <div className="mt-3 grid gap-2">
                {spreadCloseBatch.rows.map((row) => {
                  const optionLabel = row.leg.type === "call" ? "C" : "P";
                  const legLabel = row.leg.side === "buy" ? `${optionLabel}${row.leg.strikeUSD}買い（売り決済）` : `${optionLabel}${row.leg.strikeUSD}売り（買い決済）`;
                  const pending = row.executions.filter((item) => !item.confirmed && !item.voided), evidence = pending[0] ?? row.executions.find((item) => item.confirmed);
                  const unmatchedCandidate = row.state === "not_acquired" ? spreadCloseCandidateByLegId.get(row.leg.id) : undefined;
                  const stateLabel = row.state === "ready" ? "確認可能" : row.state === "already_saved" ? "正式保存済み" : row.state === "accounting_pending" ? "精算情報待ち" : row.state === "conflict" ? "照合競合" : unmatchedCandidate ? "取得済み・未反映" : "未取得・未照合";
                  return <div key={row.leg.id} className="rounded-md border border-indigo-100 bg-white p-3 text-sm" data-leg-id={row.leg.id}><div className="flex flex-wrap items-center justify-between gap-2"><strong>{legLabel}</strong><span className="rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">{stateLabel}</span></div><p className="mt-1 text-xs text-slate-600">{unmatchedCandidate ? "この脚の決済候補は取得・一意照合済みですが、下書きへ未反映です。" : row.reason}</p>{evidence ? <p className="mt-2 text-xs text-slate-700">決済日 {evidence.closeDate || "未確認"} / 数量 {evidence.contracts}枚 / 価格 {evidence.closePriceUSD === undefined ? "未確認" : formatUSD(evidence.closePriceUSD)} / 費用 {evidence.commissionUSD === undefined ? "未確認" : formatUSD(evidence.commissionUSD)} / 出所 {evidence.source === "saxo_history" ? "Saxo履歴" : evidence.source === "saxo_order_activity" ? "Saxo約定証拠" : "保存済み実績"}</p> : null}{unmatchedCandidate ? <button type="button" className="mt-2 rounded border border-indigo-200 px-2 py-1 text-xs font-bold text-indigo-800" onClick={() => onRecreateSaxoHistoryCandidate?.(unmatchedCandidate.id)}>この脚の候補を下書きへ反映</button> : null}</div>;
                })}
              </div>
              {spreadCloseBatch.ready ? <div className="mt-3 grid gap-1 rounded-md border border-indigo-100 bg-white p-3 text-sm md:grid-cols-2"><span>建玉時現金フロー {spreadCloseBatch.entryCashflowUSD === undefined ? "未確認" : formatUSD(spreadCloseBatch.entryCashflowUSD)}</span><span>決済現金フロー {spreadCloseBatch.closeCashflowUSD === undefined ? "未確認" : formatUSD(spreadCloseBatch.closeCashflowUSD)}</span><span>合算実現損益 {spreadCloseBatch.combinedRealizedPnlUSD === undefined ? "未確認" : formatUSD(spreadCloseBatch.combinedRealizedPnlUSD)}</span><span>開始・決済費用合計 {spreadCloseBatch.totalCostsUSD === undefined ? "未確認" : formatUSD(spreadCloseBatch.totalCostsUSD)}</span></div> : <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs font-bold text-amber-950">{spreadCloseBatch.reason}</p>}
              <button type="button" className="mt-3 rounded-md bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300" disabled={!spreadCloseBatch.ready} onClick={confirmBearPutSpreadCloseBatch}>2脚の決済内容を確認して正式保存</button>
              <div className="mt-3 border-t border-indigo-200 pt-3">
                <button type="button" className="rounded-md border border-indigo-300 bg-white px-3 py-2 text-xs font-bold text-indigo-900 hover:bg-indigo-100" aria-expanded={intentionalPartialCloseMode} onClick={() => { setIntentionalPartialCloseMode((current) => !current); setIntentionalPartialExecutionIds([]); }}>意図的な一部決済として脚別に確認</button>
                {intentionalPartialCloseMode ? <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-950"><p className="font-bold">もう一方の脚を意図的に建玉のまま残す場合だけ使用します。証拠不足を回避する操作ではありません。</p><div className="mt-2 space-y-2">{spreadCloseBatch.rows.flatMap((row) => row.executions.filter((execution) => !execution.confirmed && execution.confirmationStatus !== "ignored" && !execution.voided && previewOptionCloseExecutionConfirmation(simulation, execution).valid).map((execution) => { const optionLabel = row.leg.type === "call" ? "C" : "P"; const legLabel = row.leg.side === "buy" ? `${optionLabel}${row.leg.strikeUSD}買い（売り決済）` : `${optionLabel}${row.leg.strikeUSD}売り（買い決済）`; return <label key={execution.id} className="flex items-start gap-2"><input type="checkbox" checked={intentionalPartialExecutionIds.includes(execution.id)} onChange={(event) => setIntentionalPartialExecutionIds((current) => event.target.checked ? [...current, execution.id] : current.filter((id) => id !== execution.id))} /><span>{legLabel}だけを正式保存し、反対脚を残すことを確認しました</span></label>; }))}</div></div> : null}
              </div>
              {spreadCloseBatch.rows.some((row) => row.state === "already_saved") && spreadCloseBatch.pendingExecutionIds.length > 0 ? <p className="mt-2 text-xs text-indigo-800">正式保存済みの脚は変更せず、残りの検証済み実績だけを追加します。</p> : null}
            </section>
          ) : null}
          <div className="mt-3 grid gap-3">
            {optionCloseExecutions.map((execution) => {
              const executionAnchorId = `option-close-execution-${execution.id}`;
              const result = optionCloseResults.find((item) => item.execution.id === execution.id);
              const closeValidation = validateSaxoHistoryCloseExecution(simulation, execution);
              const selectedLeg = entryOptionLegs.find((leg) => leg.id === execution.legId) ?? executionLegs.find((leg) => leg.id === execution.legId);
              const uiInvalidReason = !selectedLeg
                ? "対象脚が現在の建玉から見つかりません。正式保存できません。"
                : selectedLeg.id !== execution.legId || !executionLegs.some((leg) => leg.id === execution.legId)
                  ? "表示対象の脚と保存対象の脚が一致しません。正式保存できません。"
                  : undefined;
              const isInvalidSaxoHistoryCloseDraft = execution.source === "saxo_history" && !execution.confirmed && (!closeValidation.valid || Boolean(uiInvalidReason));
              const confirmationPreview = simulation.strategyType === "bear_put_spread" && !execution.confirmed
                ? previewOptionCloseExecutionConfirmation(simulation, execution)
                : undefined;
              const visibleResult = isInvalidSaxoHistoryCloseDraft
                ? undefined
                : result ?? (confirmationPreview?.valid ? confirmationPreview.result : undefined);
              const confirmationPreviewReason = confirmationPreview && !confirmationPreview.valid ? confirmationPreview.reason : undefined;
              const intentionalPartialAllowed = intentionalPartialCloseMode && intentionalPartialExecutionIds.includes(execution.id);
              const isExpiredExecution = execution.closeKind === "expired";
              const isNCloseExecution = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
              const rawCloseFxRate = execution.fxRateJPY ?? execution.brokerExchangeRateJPY ?? simulation.referenceFxRateJPY ?? simulation.fxRateJPY;
              const closeFxRate = rawCloseFxRate !== undefined && Number.isFinite(rawCloseFxRate) && rawCloseFxRate > 0 ? rawCloseFxRate : undefined;
              const closeUsdPnl = execution.realizedPnlUSD ?? visibleResult?.realizedPnlUSD;
              const closeReferenceJpy = closeFxRate === undefined || closeUsdPnl === undefined ? undefined : closeUsdPnl * closeFxRate;
              const closeDetailCostTotal =
                Math.abs(execution.brokerFeeJPY ?? 0) +
                Math.abs(execution.brokerExchangeFeeJPY ?? 0) +
                Math.abs(execution.brokerExchangeTradeFeeJPY ?? 0) +
                Math.abs(execution.brokerTaxIncludedFeeJPY ?? 0);
              const closeCostMismatch =
                !isNCloseExecution &&
                execution.brokerTransactionCostJPY !== undefined &&
                closeDetailCostTotal > 0 &&
                Math.abs(Math.abs(execution.brokerTransactionCostJPY) - closeDetailCostTotal) > 50;
              const isSaxoHistoryCloseDraft =
                execution.source === "saxo_history" &&
                !execution.confirmed &&
                execution.confirmationStatus !== "ignored" &&
                !isInvalidSaxoHistoryCloseDraft;
              const closeMissingItems = getCloseExecutionMissingItems(execution, isNCloseExecution).filter(
                (item) => !(isBearPutSpread && item === "USD実現損益" && confirmationPreview?.valid),
              );
              const hasPCloseBookedAmount =
                !isNCloseExecution &&
                execution.brokerBookedAmountJPY !== undefined &&
                Number.isFinite(execution.brokerBookedAmountJPY) &&
                (execution.brokerRealizedPnlJPY === undefined || execution.brokerTransactionCostJPY === undefined || execution.brokerExchangeRateJPY === undefined);
              return (
                <div
                  key={execution.id}
                  id={executionAnchorId}
                  className={`rounded-md border bg-slate-50 p-3 ${
                    highlightedAnchorId === executionAnchorId ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold text-slate-950">
                      {selectedLeg ? getOptionLegLabel(selectedLeg) : "対象脚未選択"}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-md px-2 py-1 text-xs font-bold ${execution.confirmed ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                        {execution.confirmed ? "確認済み" : "下書き"}
                      </span>
                      <button
                        className="rounded-md border border-red-200 bg-white px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50"
                        onClick={() => removeOptionCloseExecution(execution.id)}
                      >
                        削除
                      </button>
                    </div>
                  </div>
                  {isExpiredExecution ? (
                    <div className="mt-3 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm font-semibold text-sky-950">
                      満期終了モード: 買戻し約定ではないため、約定価格USDは入力しません。受取プレミアムから建て時手数料を引いた実績として扱います。
                    </div>
                  ) : null}
                  {isInvalidSaxoHistoryCloseDraft ? (
                    <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm leading-6 text-red-950">
                      <div className="font-bold">この決済実績候補は正式保存できません。</div>
                      <p className="mt-1">
                        {uiInvalidReason ?? execution.invalidReason ??
                          closeValidation.reason ??
                          "現在のSaxo履歴と対象建玉に一致しないため、候補を破棄するか正しい候補を選び直してください。"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-800 hover:bg-red-100"
                          onClick={() => removeOptionCloseExecution(execution.id)}
                        >
                          誤った下書きを破棄
                        </button>
                        <button
                          type="button"
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
                          onClick={() => onRecreateSaxoHistoryCandidate?.(execution.sourceTradeId)}
                        >
                          正しい候補を選び直す
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {isSaxoHistoryCloseDraft && !spreadCloseBatch.applies ? (
                    <div className="mt-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm leading-6 text-teal-950">
                      <div className="font-bold">Saxo履歴から作成された確認待ちです。</div>
                      <p className="mt-1">この決済実績候補の内容を確認し、不足項目を補ってから正式保存してください。</p>
                      {closeMissingItems.length > 0 ? (
                        <p className="mt-2 rounded bg-white px-2 py-1 text-xs font-bold text-teal-900">未入力: {closeMissingItems.join(", ")}</p>
                      ) : (
                        <p className="mt-2 rounded bg-white px-2 py-1 text-xs font-bold text-teal-900">未入力項目はありません。内容を確認して正式保存できます。</p>
                      )}
                      {hasPCloseBookedAmount ? (
                        <p className="mt-2 rounded bg-white px-2 py-1 text-xs font-bold text-teal-900">
                          Saxo口座動向の記帳額を取得済みです。費用内訳は未取得ですが、P口座の現金増減としてはこの金額を使えます。
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {isNCloseExecution ? (
                    <div className="mt-3 grid gap-3 xl:grid-cols-4">
                      <Select
                        label="対象脚"
                        value={execution.legId}
                        onChange={(legId) => {
                          const leg = executionLegs.find((item) => item.id === legId);
                          updateOptionCloseExecution(execution.id, {
                            legId,
                            contracts: leg?.quantity ?? execution.contracts,
                          });
                        }}
                        options={executionLegs.map((leg) => [leg.id, getOptionLegLabel(leg)])}
                      />
                      <TextInput
                        label="決済日"
                        value={execution.closeDate}
                        type="date"
                        onChange={(closeDate) => updateOptionCloseExecution(execution.id, { closeDate })}
                      />
                      <NumberInput
                        label="約定数量"
                        value={execution.contracts}
                        suffix="枚"
                        min={0}
                        onChange={(contracts) => updateOptionCloseExecution(execution.id, { contracts })}
                      />
                      {isExpiredExecution ? null : (
                        <NumberInput
                          label="約定価格 USD"
                          value={execution.closePriceUSD ?? Number.NaN}
                          suffix="USD/株"
                          min={0}
                          onChange={(closePriceUSD) => updateOptionCloseExecution(execution.id, { closePriceUSD })}
                        />
                      )}
                      <NumberInput
                        label={isExpiredExecution ? "満期終了時手数料 USD" : "USD手数料"}
                        value={execution.commissionUSD ?? Number.NaN}
                        suffix="USD"
                        min={0}
                        onChange={(commissionUSD) => updateOptionCloseExecution(execution.id, { commissionUSD, commissionSource: "manual", commissionConfirmedAt: undefined })}
                      />
                      <div className="-mt-2 text-xs font-semibold text-slate-600">
                        費用出所: {formatCloseCommissionSource(execution)}
                      </div>
                      <NumberInput
                        label="USD実現損益"
                        value={execution.realizedPnlUSD ?? Number.NaN}
                        suffix="USD"
                        onChange={(realizedPnlUSD) => updateOptionCloseExecution(execution.id, { realizedPnlUSD, realizedPnlSource: "user_override" })}
                      />
                      <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950">
                        {execution.realizedPnlSource === "saxo_derived" && execution.realizedPnlDerivation ? (
                          <>
                            <div className="font-bold">Saxo履歴から自動計算。内容を確認し、必要なら修正できます。</div>
                            <div className="mt-1 text-xs leading-5">
                              建玉 {formatUSD(execution.realizedPnlDerivation.entryPremiumUSD)} - 決済 {formatUSD(execution.realizedPnlDerivation.closePriceUSD * 100 * execution.realizedPnlDerivation.contracts)} - 建玉時手数料 {formatUSD(execution.realizedPnlDerivation.openCommissionUSD)} - 決済時手数料 {formatUSD(execution.realizedPnlDerivation.closeCommissionUSD)}
                            </div>
                          </>
                        ) : execution.realizedPnlSource === "user_override" ? (
                          <div className="font-bold">手入力値を維持しています。</div>
                        ) : isSaxoHistoryCloseDraft ? (
                          <div className="font-bold">Saxo履歴からの自動計算に必要な項目を確認してください。{execution.realizedPnlAutofillMissingFields?.length ? ` 不足: ${execution.realizedPnlAutofillMissingFields.join("、")}` : ""}</div>
                        ) : (
                          <div className="font-bold">実現損益を入力してください。</div>
                        )}
                      </div>
                      <NumberInput
                        label="参考為替"
                        value={closeFxRate ?? Number.NaN}
                        suffix="JPY/USD"
                        min={0}
                        onChange={(fxRateJPY) => updateOptionCloseExecution(execution.id, { fxRateJPY })}
                      />
                      <div className="rounded-md border border-slate-200 bg-white p-3 text-sm">
                        <div className="text-xs font-semibold text-slate-500">参考JPY換算</div>
                        <div className="numeric-input mt-1 font-bold text-slate-950">
                          {closeReferenceJpy === undefined ? "未確認" : formatJPY(closeReferenceJpy, { signed: true })}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-slate-500">
                          {closeReferenceJpy === undefined ? "参考為替は未確認です。USD実績の確認には不要です。" : "N口座の本体損益はUSDです。"}
                        </div>
                      </div>
                      <Select
                        label="入力元"
                        value={execution.source}
                        onChange={(source) => updateOptionCloseExecution(execution.id, { source: source as OptionCloseExecution["source"] })}
                        options={[
                          ["manual", "手入力"],
                          ["broker_statement", "取引報告書"],
                          ["saxo_api_estimate", "Saxo API推定"],
                          ["saxo_history", "Saxo履歴候補"],
                        ]}
                      />
                      <label className="xl:col-span-4">
                        <span className="text-xs font-semibold text-slate-600">メモ</span>
                        <textarea
                          className="mt-1 h-20 w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                          value={execution.memo ?? ""}
                          placeholder="Saxo注文履歴の補足、部分決済、注文ID、ポジションID、決済時刻など"
                          onChange={(event) => updateOptionCloseExecution(execution.id, { memo: event.target.value })}
                        />
                      </label>
                    </div>
                  ) : (
                    <>
                      <div className="mt-3 grid gap-3 xl:grid-cols-3">
                        <TextInput
                          label="決済日 / 取引日"
                          value={execution.closeDate}
                          type="date"
                          onChange={(closeDate) => updateOptionCloseExecution(execution.id, { closeDate })}
                        />
                        {isExpiredExecution ? null : (
                          <NumberInput
                            label="約定価格 USD"
                            value={execution.closePriceUSD ?? Number.NaN}
                            suffix="USD/株"
                            min={0}
                            onChange={(closePriceUSD) => updateOptionCloseExecution(execution.id, { closePriceUSD })}
                          />
                        )}
                        <NumberInput
                          label="Saxo実現損益 JPY"
                          inputId="broker-realized-pnl-jpy"
                          value={execution.brokerRealizedPnlJPY ?? Number.NaN}
                          suffix="JPY"
                          onChange={(brokerRealizedPnlJPY) => updateOptionCloseExecution(execution.id, { brokerRealizedPnlJPY })}
                        />
                      </div>
                      <details className="mt-3 rounded-md border border-slate-200 bg-white p-3 text-sm">
                        <summary className="cursor-pointer font-bold text-slate-700">照合用の詳細を開く</summary>
                        <div className="mt-3 grid gap-3 xl:grid-cols-4">
                          {executionLegs.length > 1 ? (
                            <Select
                              label="対象脚"
                              value={execution.legId}
                              onChange={(legId) => {
                                const leg = executionLegs.find((item) => item.id === legId);
                                updateOptionCloseExecution(execution.id, {
                                  legId,
                                  contracts: leg?.quantity ?? execution.contracts,
                                });
                              }}
                              options={executionLegs.map((leg) => [leg.id, getOptionLegLabel(leg)])}
                            />
                          ) : null}
                          <NumberInput
                            label="数量変更（部分決済時だけ）"
                            value={execution.contracts}
                            suffix="枚"
                            min={0}
                            onChange={(contracts) => updateOptionCloseExecution(execution.id, { contracts })}
                          />
                          <NumberInput
                            label="記帳額 JPY"
                            inputId={`broker-booked-amount-jpy-${execution.id}`}
                            value={execution.brokerBookedAmountJPY ?? Number.NaN}
                            suffix="JPY"
                            onChange={(brokerBookedAmountJPY) => updateOptionCloseExecution(execution.id, { brokerBookedAmountJPY })}
                          />
                          <NumberInput
                            label="取引費用 JPY"
                            value={execution.brokerTransactionCostJPY ?? Number.NaN}
                            suffix="JPY"
                            onChange={(brokerTransactionCostJPY) => updateOptionCloseExecution(execution.id, { brokerTransactionCostJPY })}
                          />
                          <NumberInput
                            label="為替レート"
                            value={execution.brokerExchangeRateJPY ?? simulation.fxRateJPY}
                            suffix="JPY/USD"
                            min={0}
                            onChange={(brokerExchangeRateJPY) => updateOptionCloseExecution(execution.id, { brokerExchangeRateJPY })}
                          />
                          <Select
                            label="入力元"
                            value={execution.source}
                            onChange={(source) => updateOptionCloseExecution(execution.id, { source: source as OptionCloseExecution["source"] })}
                            options={[
                              ["manual", "手入力"],
                              ["broker_statement", "取引報告書"],
                              ["saxo_api_estimate", "Saxo API推定"],
                              ["saxo_history", "Saxo履歴候補"],
                            ]}
                          />
                          <label className="xl:col-span-4">
                            <span className="text-xs font-semibold text-slate-600">メモ</span>
                            <textarea
                              className="mt-1 h-20 w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-inner focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                              value={execution.memo ?? ""}
                              placeholder="注文ID、ポジションID、取引番号、決済時刻、部分決済の補足など"
                              onChange={(event) => updateOptionCloseExecution(execution.id, { memo: event.target.value })}
                            />
                          </label>
                          <details className="xl:col-span-4 rounded-md border border-slate-200 bg-slate-50 p-3">
                            <summary className="cursor-pointer font-bold text-slate-700">費用内訳を個別に記録する</summary>
                            <div className="mt-3 grid gap-3 xl:grid-cols-4">
                              <NumberInput
                                label="プレミアム JPY"
                                value={execution.brokerPremiumJPY ?? Number.NaN}
                                suffix="JPY"
                                onChange={(brokerPremiumJPY) => updateOptionCloseExecution(execution.id, { brokerPremiumJPY })}
                              />
                              <NumberInput
                                label="手数料 JPY"
                                value={execution.brokerFeeJPY ?? Number.NaN}
                                suffix="JPY"
                                onChange={(brokerFeeJPY) => updateOptionCloseExecution(execution.id, { brokerFeeJPY })}
                              />
                              <NumberInput
                                label="為替変換手数料 JPY"
                                value={execution.brokerExchangeFeeJPY ?? Number.NaN}
                                suffix="JPY"
                                onChange={(brokerExchangeFeeJPY) => updateOptionCloseExecution(execution.id, { brokerExchangeFeeJPY })}
                              />
                              <NumberInput
                                label="取引所手数料 JPY"
                                value={execution.brokerExchangeTradeFeeJPY ?? Number.NaN}
                                suffix="JPY"
                                onChange={(brokerExchangeTradeFeeJPY) => updateOptionCloseExecution(execution.id, { brokerExchangeTradeFeeJPY })}
                              />
                              <NumberInput
                                label="手数料・消費税額 JPY"
                                value={execution.brokerTaxIncludedFeeJPY ?? Number.NaN}
                                suffix="JPY"
                                onChange={(brokerTaxIncludedFeeJPY) => updateOptionCloseExecution(execution.id, { brokerTaxIncludedFeeJPY })}
                              />
                            </div>
                          </details>
                        </div>
                      </details>
                    </>
                  )}
                  {closeCostMismatch ? (
                    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-semibold leading-6 text-amber-950">
                      取引費用JPYと手数料内訳JPYの合計が大きくずれています。集計には取引費用JPYを優先します。
                    </div>
                  ) : null}
                  {visibleResult ? (
                    <div className="mt-3 grid gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950 md:grid-cols-3">
                      <div>
                        <div className="text-xs font-semibold">実現損益</div>
                        <div className="numeric-input font-bold">
                          {visibleResult.currency === "USD"
                            ? `${formatUSD(visibleResult.realizedPnlUSD)} / ${Number.isFinite(visibleResult.realizedPnlJPY) ? `参考 ${formatJPY(visibleResult.realizedPnlJPY, { signed: true })}` : "参考JPY 未確認"}`
                            : formatJPY(visibleResult.realizedPnlJPY, { signed: true })}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs font-semibold">実績年率</div>
                        <div className="numeric-input font-bold">{visibleResult.annualReturnPct === undefined || visibleResult.holdingDays === undefined
                          ? `未計算：${visibleResult.annualReturnMissingReason ?? "購入時支払額または保有日数"}`
                          : `${formatPct(visibleResult.annualReturnPct)}（${formatCloseHoldingDays(visibleResult.holdingDays)}日）`}</div>
                      </div>
                      <div>
                        <div className="text-xs font-semibold">計算内訳</div>
                        <div className="text-xs leading-5">
                          {!isNCloseExecution && visibleResult.basis === "saxo_broker_statement" ? (
                            <>
                              Saxo実績ベース / 実現損益 {formatJPY(visibleResult.realizedPnlJPY, { signed: true })}を採用
                              <br />
                              参考: 記帳額 {execution.brokerBookedAmountJPY === undefined ? "-" : formatJPY(execution.brokerBookedAmountJPY, { signed: true })} / 取引費用{" "}
                              {execution.brokerTransactionCostJPY === undefined ? "-" : formatJPY(execution.brokerTransactionCostJPY, { signed: true })} / 為替{" "}
                              {execution.brokerExchangeRateJPY === undefined ? "-" : execution.brokerExchangeRateJPY.toFixed(6)}
                            </>
                          ) : visibleResult.leg.side === "buy" && !isExpiredExecution ? (
                            <>
                              {visibleResult.basis === "saxo_broker_statement" ? "Saxo実績ベース" : "概算"} / 売却代金 {formatUSD(visibleResult.closeCostUSD)} - 購入代金 {formatUSD(visibleResult.entryPremiumUSD)} - 往復手数料 {formatUSD(visibleResult.openCommissionUSD + visibleResult.closeCommissionUSD)}
                            </>
                          ) : (
                            <>
                              {visibleResult.basis === "saxo_broker_statement" ? "Saxo実績ベース" : "概算"} / プレミアム {formatUSD(visibleResult.entryPremiumUSD)} - 買戻し {formatUSD(visibleResult.closeCostUSD)} - 手数料 {formatUSD(visibleResult.openCommissionUSD + visibleResult.closeCommissionUSD)}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                      {confirmationPreviewReason ?? (isNCloseExecution
                        ? "対象脚、約定数量、約定価格USD、USD手数料を確認してください。"
                        : "決済日、約定価格USD、Saxo実現損益JPYを確認してください。")}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-3 text-sm">
                    <span className="text-slate-600">
                      {execution.confirmed
                        ? "この決済実績は確認済みです。"
                        : execution.executionEvidenceStatus === "detected" && execution.accountingStatus === "pending"
                          ? "Saxoの決済約定証拠です。約定日時・対象脚・数量・価格を確認すると、精算情報待ちになります。損益・手数料・記帳額はまだ確定しません。"
                        : isSaxoHistoryCloseDraft
                          ? "Saxo履歴候補から作成された決済実績です。内容を確認してから正式保存してください。"
                          : "Saxo注文履歴で約定日、価格、数量、損益を確認してから確定してください。"}
                    </span>
                    {!spreadCloseBatch.applies || intentionalPartialCloseMode ? <button
                      type="button"
                      className="rounded-md border border-emerald-300 bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-200 disabled:text-slate-500"
                      disabled={(spreadCloseBatch.applies && !intentionalPartialAllowed) || (!(visibleResult || (execution.executionEvidenceStatus === "detected" && execution.accountingStatus === "pending")) || execution.confirmed || isInvalidSaxoHistoryCloseDraft || Boolean(uiInvalidReason) || Boolean(confirmationPreviewReason))}
                      onClick={() => confirmOptionCloseExecution(execution.id)}
                    >
                      {spreadCloseBatch.applies && !execution.confirmed
                        ? "この脚だけを正式保存（意図的な部分決済）"
                        : execution.executionEvidenceStatus === "detected" && execution.accountingStatus === "pending"
                        ? "決済約定を確認"
                        : execution.source === "saxo_history" ? "確認して正式保存" : "決済実績を確認済みにする"}
                    </button> : null}
                  </div>
                </div>
              );
            })}
            {optionCloseExecutions.length === 0 && simulation.status !== "closed" && !missingSaxoHistoryCloseCandidate ? (
              <p className="rounded-md bg-slate-50 p-3 text-sm leading-6 text-slate-600">
                決済前の建玉では未入力で問題ありません。Saxoで実際に決済が約定した後に入力します。
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function getOptionLegLabel(leg: OptionLeg): string {
  const typeLabel = leg.type === "call" ? "C" : "P";
  const sideLabel = leg.side === "buy" ? "買い" : "売り";
  return `${typeLabel}${sideLabel} ${leg.strikeUSD} / ${leg.expiryDate} / ${leg.quantity}枚`;
}

function isLikelyNextStatus(current: SimulationStatus, next: SimulationStatus): boolean {
  if (current === next) return true;
  if (current === "planned") return next === "open";
  if (current === "entry_confirmation") return next === "open";
  if (current === "open") return ["closed", "assigned", "expired"].includes(next);
  return false;
}

function isSaxoApiPositionDraft(simulation: TradeSimulation): boolean {
  const notes = simulation.fixtureMeta?.notes ?? "";
  if (notes.includes("正式保存しました")) return false;
  return (
    simulation.id.startsWith("saxo-position-draft-") ||
    simulation.name.includes("API取込下書き") ||
    notes.includes("Saxo API read-onlyの現在建玉候補から作成した下書き")
  );
}

function getSaxoDraftMissingItems(simulation: TradeSimulation): string[] {
  const items: string[] = [];
  const firstLeg = simulation.optionLegs[0];
  if (!simulation.ticker) items.push("銘柄");
  if (!simulation.accountCode) items.push("口座");
  if (!firstLeg?.side) items.push("売買方向");
  if (!firstLeg?.quantity) items.push("数量");
  if (!firstLeg?.strikeUSD) items.push("権利行使価格");
  if (!firstLeg?.expiryDate && !simulation.expiryDate) items.push("満期");
  if (!firstLeg?.premiumUSD) items.push("建て価格");
  if (!simulation.denominatorMode) items.push("主分母");
  if (simulation.nisaExpectedAnnualReturnPct === undefined) items.push("NISA等比較年率");
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT") {
    for (const execution of simulation.optionEntryExecutions ?? []) {
      for (const item of getEntryExecutionMissingItems(execution, false)) items.push(`3-A ${item}`);
    }
  }
  return items;
}

function recoverEntryOptionLegsFromSaxoDraft(
  simulation: TradeSimulation,
  executions: OptionEntryExecution[],
  candidates: SaxoHistoryDiscoveryItem[],
): OptionLeg[] {
  if (simulation.optionLegs.length > 0 || executions.length === 0) return [];
  const recovered = executions
    .map((execution) => recoverEntryOptionLegFromSaxoDraft(simulation, execution, candidates))
    .filter((leg): leg is OptionLeg => Boolean(leg));
  const seen = new Set<string>();
  return recovered.filter((leg) => {
    if (seen.has(leg.id)) return false;
    seen.add(leg.id);
    return true;
  });
}

function recoverEntryOptionLegFromSaxoDraft(
  simulation: TradeSimulation,
  execution: OptionEntryExecution,
  candidates: SaxoHistoryDiscoveryItem[],
): OptionLeg | undefined {
  const explicitCandidate = candidates.find((candidate) => (execution.historyCandidateIds ?? []).includes(candidate.id));
  const contract =
    parseSaxoOptionContract(simulation.fixtureMeta?.saxoInstrumentCode ?? "") ??
    parseSaxoOptionContract(explicitCandidate?.instrumentCode ?? "") ??
    parseSaxoOptionContract(explicitCandidate?.symbol ?? "");
  const type =
    contract?.optionType ??
    (explicitCandidate?.optionType === "call" || explicitCandidate?.optionType === "put" ? explicitCandidate.optionType : undefined) ??
    inferOptionTypeFromStrategy(simulation.strategyType);
  const side =
    inferOptionSideFromStrategy(simulation.strategyType) ??
    (explicitCandidate?.buySell === "buy" ? "buy" : explicitCandidate?.buySell === "sell" ? "sell" : undefined);
  const strikeUSD = contract?.strike ?? explicitCandidate?.strike;
  const expiryDate = contract?.expiry ?? explicitCandidate?.expiry ?? simulation.expiryDate;
  if (!type || !side || strikeUSD === undefined || !Number.isFinite(strikeUSD) || !expiryDate) return undefined;
  return {
    id: execution.legId || `recovered-entry-leg-${execution.id}`,
    type,
    side,
    strikeUSD,
    premiumUSD: execution.fillPriceUSD > 0 ? execution.fillPriceUSD : 0,
    quantity: execution.contracts > 0 ? execution.contracts : 1,
    expiryDate: normalizeEntryDate(expiryDate),
    isCovered: type === "call" && side === "sell",
    putIntent: type === "put" && side === "sell" ? "accept_assignment" : undefined,
    assignmentPolicy: "unknown",
    brokerSymbol: simulation.fixtureMeta?.saxoInstrumentCode ?? explicitCandidate?.instrumentCode ?? explicitCandidate?.symbol,
  };
}

function inferOptionTypeFromStrategy(strategyType: StrategyType): OptionLeg["type"] | undefined {
  if (strategyType === "long_call" || strategyType === "covered_call") return "call";
  if (strategyType === "long_put" || strategyType === "short_put") return "put";
  return undefined;
}

function inferOptionSideFromStrategy(strategyType: StrategyType): OptionLeg["side"] | undefined {
  if (strategyType === "long_call" || strategyType === "long_put") return "buy";
  if (strategyType === "covered_call" || strategyType === "short_put") return "sell";
  return undefined;
}

function getStatusWorkflowNotice(previousStatus: SimulationStatus, nextStatus: SimulationStatus): { message: string; actionLabel: string; anchorId: string } | null {
  if (previousStatus === nextStatus) return null;
  if (previousStatus === "planned" && nextStatus === "open") {
    return {
      message: "建玉中に変更しました。次にSaxoの取引履歴を見ながら約定情報を確認してください。",
      actionLabel: "約定確認へ進む",
      anchorId: "option-entry-executions",
    };
  }
  if (previousStatus === "open" && nextStatus === "closed") {
    return {
      message: "決済済みに変更しました。次にSaxoの注文履歴から決済実績を入力してください。",
      actionLabel: "決済実績へ進む",
      anchorId: "option-close-executions",
    };
  }
  if (previousStatus === "open" && nextStatus === "assigned") {
    return {
      message: "権利行使済みに変更しました。必要な株式取得または譲渡の記録を入力してください。",
      actionLabel: "実績記録へ進む",
      anchorId: "stock-acquisition-record",
    };
  }
  if (previousStatus === "open" && nextStatus === "expired") {
    return {
      message: "満期終了に変更しました。買戻しなしでプレミアムが確定した履歴を確認してください。",
      actionLabel: "満期終了履歴へ進む",
      anchorId: "option-close-executions",
    };
  }
  return null;
}

function findSaxoEntryCandidatesForExecution(
  simulation: TradeSimulation,
  execution: OptionEntryExecution,
  candidates: SaxoHistoryDiscoveryItem[],
): SaxoHistoryDiscoveryItem[] {
  const leg = simulation.optionLegs.find((item) => item.id === execution.legId) ?? recoverEntryOptionLegFromSaxoDraft(simulation, execution, candidates);
  if (!leg) return [];
  const scored = candidates
    .filter((candidate) => candidate.kind !== "closed_position" && candidate.openClose !== "close")
    .filter((candidate) => isSaxoHistoryMatchingOptionLeg(simulation, leg, candidate, "entry"))
    .map((candidate) => ({ candidate, score: scoreSaxoEntryCandidate(simulation, leg, execution, candidate) }))
    .filter((item) => item.score >= 5)
    .sort((a, b) => b.score - a.score);
  const bestScore = scored[0]?.score;
  if (bestScore === undefined) return [];
  return scored
    .filter((item) => item.score >= Math.max(5, bestScore - 2))
    .slice(0, 5)
    .map((item) => item.candidate);
}

function scoreSaxoEntryCandidate(
  simulation: TradeSimulation,
  leg: OptionLeg,
  execution: OptionEntryExecution,
  candidate: SaxoHistoryDiscoveryItem,
): number {
  let score = 0;
  if (normalizeEntrySymbol(candidate.symbol ?? "") && normalizeEntrySymbol(candidate.symbol ?? "") === normalizeEntrySymbol(simulation.ticker)) score += 4;
  if (candidate.optionType && candidate.optionType !== "unknown" && candidate.optionType === leg.type) score += 3;
  if (candidate.strike !== undefined && Math.abs(candidate.strike - leg.strikeUSD) < 0.001) score += 3;
  if (candidate.expiry && normalizeEntryDate(candidate.expiry) === normalizeEntryDate(leg.expiryDate)) score += 3;
  if (candidate.quantity !== undefined && Math.abs(Math.abs(candidate.quantity) - execution.contracts) < 0.0001) score += 2;
  if (candidate.price !== undefined && Math.abs(candidate.price - execution.fillPriceUSD) < 0.01) score += 2;
  if (candidate.tradeDate && execution.tradeDate && normalizeEntryDate(candidate.tradeDate) === normalizeEntryDate(execution.tradeDate)) score += 1;
  if (candidate.instrumentCode && leg.brokerSymbol && candidate.instrumentCode === leg.brokerSymbol) score += 4;
  if ((execution.historyCandidateIds ?? []).includes(candidate.id)) score += 3;
  return score;
}

function normalizeEntrySymbol(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9.]/g, "");
}

function normalizeEntryDate(value: string): string {
  return value.replace(/\//g, "-").slice(0, 10);
}

function formatEntryExecutionSource(execution: OptionEntryExecution): string {
  if (execution.saxoSourceType === "current_position") return "Saxo現在建玉";
  if (execution.saxoSourceType === "history") return "Saxo取引履歴";
  if (execution.source === "broker_statement") return "取引報告書";
  if (execution.source === "saxo_api_estimate") return "Saxo API候補";
  return "手入力";
}

function formatEntryCommissionSource(execution: OptionEntryExecution): string {
  if (execution.commissionSource === "saxo_actual") return "Saxo実費";
  if (execution.commissionSource === "saxo_derived_same_currency_booked_difference") return "Saxo同一通貨の記帳差額（導出）";
  if (execution.commissionSource === "manual") return "手入力";
  if (execution.commissionSource === "saxo_ticket_confirmed_standard") return "Saxoチケット確認済み開始標準（2026-08-14）";
  if (execution.commissionSource === "standard_default") return "標準取引費用";
  return "未設定";
}

function formatCloseCommissionSource(execution: OptionCloseExecution): string {
  if (execution.commissionSource === "saxo_actual") return "Saxo実費";
  if (execution.commissionSource === "manual") return "手入力";
  if (execution.commissionSource === "user_confirmed_standard") return "ユーザー確認済み標準";
  if (execution.commissionSource === "saxo_ticket_confirmed_standard") return "Saxoチケット確認済み決済標準（2026-08-14）";
  return "未取得";
}

function formatEntryHistoryCompletion(execution: OptionEntryExecution): string {
  if (execution.historyCompletionStatus === "history_not_fetched") return "履歴未取得";
  if (execution.historyCompletionStatus === "history_fetch_failed") return "履歴取得に失敗";
  if (execution.historyCompletionStatus === "history_no_usable_match") return "履歴一致なし";
  if (execution.historyCompletionStatus === "history_match_missing_fields") return "履歴項目不足";
  if (execution.historyCompletionStatus === "history_match_complete") return "開始時実値を補完済み";
  if (execution.historyCompletionStatus === "source_conflict") return "出所の値が競合";
  if (execution.historyCompletionStatus === "auto_filled_partial") return "開始時実値を部分補完済み";
  if (execution.historyCompletionStatus === "auto_filled_complete") return "自動補完済み";
  if (execution.historyCompletionStatus === "matched") return "補完済み";
  if (execution.historyCompletionStatus === "multiple") return "要選択";
  if (execution.historyCompletionStatus === "manual") return "要手入力";
  if (execution.saxoSourceType === "current_position") return "未照合";
  return "要手入力";
}

function FieldSource({ source }: { source?: "position" | "trade_history" | "manual" }) {
  const label = source === "position" ? "出所: Saxo現在建玉" : source === "trade_history" ? "出所: Saxo取引履歴" : source === "manual" ? "出所: 手入力" : "出所: 未確定";
  return <p className="-mt-2 text-xs text-slate-500">{label}</p>;
}

function buildManualOpeningFieldPatch(
  execution: OptionEntryExecution,
  field: OptionEntryOpeningFieldKey,
  patch: Partial<OptionEntryExecution>,
): Partial<OptionEntryExecution> {
  const nextValue = patch[field];
  const nextFieldSources = { ...(execution.openingFieldSources ?? {}) };
  const nextFieldEvidence = { ...(execution.openingFieldEvidence ?? {}) };
  if (nextValue === undefined || (typeof nextValue === "number" && !Number.isFinite(nextValue))) {
    delete nextFieldSources[field];
    delete nextFieldEvidence[field];
    return {
      ...patch,
      openingFieldSources: Object.keys(nextFieldSources).length > 0 ? nextFieldSources : undefined,
      openingFieldEvidence: Object.keys(nextFieldEvidence).length > 0 ? nextFieldEvidence : undefined,
    };
  }
  return {
    ...patch,
    openingFieldSources: {
      ...nextFieldSources,
      [field]: "manual",
    },
    openingFieldEvidence: {
      ...nextFieldEvidence,
      [field]: {
        source: "manual",
        sourceField: "manual",
        capturedAt: new Date().toISOString(),
        completeness: "direct",
      },
    },
  };
}

function formatOptionalEntryTransactionCostJPY(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? "未取得" : formatJPY(value);
}

function getEntryExecutionMissingItems(execution: OptionEntryExecution, isN: boolean): string[] {
  const items: string[] = [];
  if (!execution.tradeDate) items.push("取引日");
  if (!Number.isFinite(execution.fillPriceUSD) || execution.fillPriceUSD <= 0) items.push("約定価格USD");
  if (!Number.isFinite(execution.contracts) || execution.contracts <= 0) items.push("数量");
  if (isN) {
    const grossPremiumUSD = execution.fillPriceUSD * 100 * execution.contracts;
    if (!Number.isFinite(grossPremiumUSD) || grossPremiumUSD <= 0) items.push("プレミアムUSD");
    if (execution.commissionUSD === undefined || !Number.isFinite(execution.commissionUSD)) items.push("取引費用USD");
    return items;
  }
  if (execution.brokerBookedAmountJPY === undefined || !Number.isFinite(execution.brokerBookedAmountJPY)) items.push("記帳額JPY");
  if (execution.brokerPremiumJPY === undefined || !Number.isFinite(execution.brokerPremiumJPY)) items.push("プレミアムJPY");
  if (execution.brokerTransactionCostJPY === undefined || !Number.isFinite(execution.brokerTransactionCostJPY)) items.push("開始現金費用JPY");
  if (execution.brokerExchangeRateJPY === undefined || !Number.isFinite(execution.brokerExchangeRateJPY)) items.push("為替レート");
  return items;
}

function getCloseExecutionMissingItems(execution: OptionCloseExecution, isN: boolean): string[] {
  const items: string[] = [];
  if (!execution.closeDate) items.push("決済日");
  if (!Number.isFinite(execution.contracts) || execution.contracts <= 0) items.push("約定数量");
  if ((execution.closeKind ?? "buyback") === "buyback" && (execution.closePriceUSD === undefined || !Number.isFinite(execution.closePriceUSD))) items.push("約定価格USD");
  if (isN) {
    if (execution.commissionUSD === undefined || !Number.isFinite(execution.commissionUSD)) items.push("USD手数料");
    if (execution.realizedPnlUSD === undefined || !Number.isFinite(execution.realizedPnlUSD)) items.push("USD実現損益");
    return items;
  }
  const hasBookedAmount = execution.brokerBookedAmountJPY !== undefined && Number.isFinite(execution.brokerBookedAmountJPY);
  const hasRealizedPnl = execution.brokerRealizedPnlJPY !== undefined && Number.isFinite(execution.brokerRealizedPnlJPY);
  if (!hasBookedAmount) items.push("記帳額JPY");
  if (!hasBookedAmount && !hasRealizedPnl) items.push("Saxo実現損益JPY");
  return items;
}

function getEntryDiagnosticCandidates(
  execution: OptionEntryExecution,
  entryCandidates: SaxoHistoryDiscoveryItem[],
  allCandidates: SaxoHistoryDiscoveryItem[],
): SaxoHistoryDiscoveryItem[] {
  const idSet = new Set(execution.historyCandidateIds ?? []);
  const selected = allCandidates.filter((candidate) => idSet.has(candidate.id));
  const merged = [...selected, ...entryCandidates];
  const seen = new Set<string>();
  return merged.filter((candidate) => {
    if (seen.has(candidate.id)) return false;
    seen.add(candidate.id);
    return Boolean(candidate.rawFieldNames?.length || candidate.fieldDiagnostics?.length);
  });
}

function formatSaxoEntryCandidateLabel(candidate: SaxoHistoryDiscoveryItem): string {
  const parts = [
    candidate.tradeDate ? `取引日 ${normalizeEntryDate(candidate.tradeDate)}` : "取引日 未取得",
    candidate.symbol ? `銘柄 ${candidate.symbol}` : undefined,
    candidate.optionType && candidate.optionType !== "unknown" ? candidate.optionType.toUpperCase() : undefined,
    candidate.strike !== undefined ? `権利行使 ${candidate.strike}` : undefined,
    candidate.expiry ? `満期 ${normalizeEntryDate(candidate.expiry)}` : undefined,
    candidate.quantity !== undefined ? `数量 ${Math.abs(candidate.quantity)}` : undefined,
    candidate.price !== undefined ? `価格 ${candidate.price}` : undefined,
    candidate.bookedAmount !== undefined ? `記帳額 ${formatJPY(candidate.bookedAmount, { signed: true })}` : undefined,
    candidate.premiumAmount !== undefined ? `プレミアム ${formatJPY(candidate.premiumAmount, { signed: true })}` : undefined,
    candidate.transactionCost !== undefined ? `取引費用 ${formatJPY(candidate.transactionCost, { signed: true })}` : undefined,
  ].filter(Boolean);
  return parts.join(" / ");
}

function TextInput({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-medium text-slate-700">
      <span>{label}</span>
      <input
        className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-600"
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium text-slate-700">
      <span>{label}</span>
      <select
        className="w-full min-w-0 max-w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-teal-600"
        value={value}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}
      >
        {options.map(([optionValue, labelText]) => (
          <option key={optionValue} value={optionValue}>
            {labelText}
          </option>
        ))}
      </select>
    </label>
  );
}
