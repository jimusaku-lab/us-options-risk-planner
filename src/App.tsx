import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { hasVerifiedSaxoTransferEvidence } from "@/domain/saxoStockTransferEvidence";
import { isValidCalendarDate } from "@/domain/syntheticPositionDates";
import { BarChart3, ChevronUp, Database, Download, FileJson, HelpCircle, JapaneseYen, ListChecks, Plus, TrendingUp, Upload } from "lucide-react";
import { calculatePendingAccountCashEffects, createAccountCashAdjustment } from "@/domain/accountCashEffects";
import type { PendingAccountCashEffect } from "@/domain/accountCashEffects";
import { calculateCoveredCallAssignmentPreview } from "@/domain/coveredCallAssignment";
import { calculateDashboardPremiumDisplay } from "@/domain/dashboardDisplay";
import { calculateCurrentPositionEstimate } from "@/domain/currentPositionEstimate";
import { resolveEffectiveCoveredCallSimulation } from "@/domain/coveredCallCoverage";
import { calculateHistoryPerformance } from "@/domain/historyPerformance";
import {
  createOptionCloseExecutionDraft,
  deriveSaxoHistoryRealizedPnlAutofill,
  resolveSaxoHistoryCloseDraftCommission,
  repairLegacySaxoHistoryRealizedPnl,
  sanitizeSaxoHistoryCloseExecutions,
} from "@/domain/optionCloseExecutions";
import {
  DEFAULT_N_OPTION_STANDARD_COMMISSION_USD,
  applySaxoActualEntryCommission,
  createOptionEntryExecutionDraft,
  getNOptionStandardCommissionUSD,
} from "@/domain/optionEntryExecutions";
import { getStockSettlementHistoryKeys, normalizeStockSettlement } from "@/domain/stockSettlementState";
import { getWorkflowTargetAnchorId, getWorkflowTasks } from "@/domain/workflowTasks";
import { isPendingSaxoStockAcquisition } from "@/domain/saxoAssignmentState";
import { calculatePayoffSeries } from "@/domain/payoff";
import { generateChecklist, generateRiskWarnings } from "@/domain/riskRules";
import { calculateScenarioResults } from "@/domain/scenarios";
import { calculateNisaComparison, calculateStockSettlementTaxResult, taxProfiles } from "@/domain/tax";
import { calculateTaxBucketSummary } from "@/domain/taxBucketSummary";
import { createSimulationFromCandidate } from "@/domain/candidateConversion";
import { calculateYearlyPerformanceSummary } from "@/domain/yearlyPerformance";
import { getStatusLabel } from "@/domain/strategyLabels";
import { calculateStockHoldingEvaluation, type StockHoldingEvaluation } from "@/domain/stockHoldingEvaluation";
import { getShortCallLegs } from "@/domain/calculations";
import { shouldRecoverSaxoSyntheticForwardEntryConfirmation } from "@/domain/compositeOptionPosition";
import { CandidatePanel } from "@/components/candidates/CandidatePanel";
import { AccountOverview } from "@/components/dashboard/AccountOverview";
import { resolveAccountMarginUsageWarning } from "@/domain/accountMarginWarning";
import { Dashboard } from "@/components/dashboard/Dashboard";
import { YearlyPerformanceSummaryCard } from "@/components/dashboard/YearlyPerformanceSummaryCard";
import { DataPanel } from "@/components/data/DataPanel";
import { FirstRunNotice } from "@/components/help/FirstRunNotice";
import { UserGuide } from "@/components/help/UserGuide";
import { SaxoReadOnlyPanel } from "@/features/saxo/SaxoReadOnlyPanel";
import {
  describeBestSaxoHistoryOptionLegMismatch,
  createEffectiveSaxoHistoryCandidates,
  findEntryHistoryMatches,
  resolveEntryHistoryEvidence,
  mapOpeningExecutionHistoryStatusToEntryCompletionStatus,
  mergeOpeningExecutionIntoEntryExecution,
  resolveOpeningExecution,
  findSaxoSyntheticForwardSimulationForPair,
  findSaxoAssignmentStockAcquisitionItem,
  resolveSaxoSyntheticForwardFillEvidence,
  hasReviewedSyntheticAccountingEvidence,
  getSaxoHistoryCandidateKeys,
  getSaxoHistoryCandidateTarget,
  getSaxoHistoryCandidateTargetForSimulations,
  getSaxoHistoryStableKey,
  isSaxoHistoryMatchingCloseExecution,
  isSaxoHistoryMatchingEntryExecution,
  isSaxoHistoryMatchingStockAcquisition,
  resolveSaxoHistoryUnderlyingSymbol,
  resolveSaxoHistoryOptionLegMatch,
  resolveOrderActivityCloseMatch,
  resolveSaxoPositionSymbol,
  resolveSaxoPositionSymbolResolution,
  resolveSaxoCompositeCorrectionCandidate,
  type OpeningHistoryFetchState,
  type SaxoSyntheticForwardPair,
  type SaxoApiOrderSnapshot,
  type SaxoApiPositionSnapshot,
  type SaxoHistoryDiscoveryItem,
} from "@/features/saxo/saxoAccountSync";
import {
  applySaxoStockSettlementToSimulation,
  buildSaxoStockSettlementDraft,
  normalizeSaxoStockSettlementTicker,
  resolveSaxoStockSettlementTargetSimulation,
} from "@/features/saxo/saxoStockSettlement";
import { AnnualReturnFormula } from "@/components/results/AnnualReturnFormula";
import { CloseDecisionCard } from "@/components/results/CloseDecisionCard";
import { DenominatorChart, PayoffChart } from "@/components/results/Charts";
import { DenominatorTable } from "@/components/results/DenominatorTable";
import { RiskPanel } from "@/components/results/RiskPanel";
import { ScenarioCards } from "@/components/results/ScenarioCards";
import { SummaryCards } from "@/components/results/SummaryCards";
import { SpreadPerformancePreview } from "@/components/results/SpreadPerformancePreview";
import { calculateBearPutSpreadEstimate } from "@/domain/bearPutSpread";
import { calculateVerticalSpreadEstimate, isVerticalSpreadType } from "@/domain/verticalSpread";
import { StockHoldingEvaluationCard } from "@/components/results/StockHoldingEvaluationCard";
import { TaxComparisonCard } from "@/components/results/TaxComparisonCard";
import { BackToTopButton } from "@/components/ui/BackToTopButton";
import { SimulationEditor } from "@/components/wizard/SimulationEditor";
import { WheelPanel } from "@/components/wheel/WheelPanel";
import { exportSimulationsCsv, exportWorkspaceJson, parseWorkspaceJson } from "@/lib/export";
import { fetchStooqQuote, fetchUsdJpyRate, normalizeTicker, type FxQuote } from "@/lib/marketData";
import { applyCurrentPricePreview, createCurrentOptionPricePreviewRow, createCurrentStockPricePreviewRow, getCurrentOptionPriceTargets, getCurrentStockPriceTargets, type CurrentOptionPricePreviewRow, type CurrentStockPricePreviewRow } from "@/domain/bulkOptionPrice";
import { summarizePriceAdoption } from "@/domain/priceAdoptionProjection";
import { fetchSaxoOptionPremiumCandidatesPreview, fetchSaxoStatus, fetchSaxoPositionsSnapshot } from "@/features/saxo/saxoApiClient";
import { attachPositionValuations } from "@/domain/saxoValuation";
import { formatLocalDate } from "@/lib/date";
import { formatJPY, formatNumber, formatPct, formatUSD } from "@/lib/format";
import { consumeSaxoOauthReturnMarker, resolveInitialSaxoPanelOpen, shouldScheduleSaxoOauthReturnFocus, type SaxoOauthReturnFocusState } from "@/lib/saxoOauthReturn";
import { useCandidatesStore } from "@/store/useCandidatesStore";
import { DEFAULT_BROKER_COMMISSION_USD, DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT, useOptionsStore } from "@/store/useOptionsStore";
import type { CandidateSymbol } from "@/types/candidates";
import type { ChecklistItem, OptionCloseExecution, OptionEntryExecution, OptionLeg, PayoffPoint, RiskWarning, StockTransferEvent, TradeSimulation, WorkflowTask } from "@/types/domain";
import type { YearlyPerformanceIssue } from "@/domain/yearlyPerformance";
import { findSyntheticOpeningConflicts } from "@/features/saxo/syntheticDuplicateGuard";

function parseTickerFromSaxoSymbol(value: string | undefined): string {
  const text = value?.trim() ?? "";
  if (!text) return "";
  const leadingTicker = text.match(/^([A-Z][A-Z0-9.]{0,9})(?:[/:\s_-]|$)/i)?.[1] ?? "";
  const ticker = normalizeTicker(leadingTicker);
  return ticker && !["PUT", "CALL", "STOCKOPTION", "OPTION"].includes(ticker) ? ticker : "";
}

function formatTokyoDate(utc: string): string {
  const date = new Date(utc);
  // An invalid broker timestamp is not evidence for today's trade date.
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function recoverSimulationTicker(simulation: TradeSimulation, stockTransfers: StockTransferEvent[]): string {
  const direct = normalizeTicker(simulation.ticker);
  if (direct) return direct;
  const fromSaxoInstrument = parseTickerFromSaxoSymbol(simulation.fixtureMeta?.saxoInstrumentCode);
  if (fromSaxoInstrument) return fromSaxoInstrument;
  for (const leg of simulation.optionLegs) {
    const fromBrokerSymbol = parseTickerFromSaxoSymbol(leg.brokerSymbol);
    if (fromBrokerSymbol) return fromBrokerSymbol;
  }
  const fromTransfer = stockTransfers.find((transfer) => transfer.sourceSimulationId === simulation.id)?.ticker;
  if (fromTransfer) return normalizeTicker(fromTransfer);
  return "";
}

function getOpeningEntryMissingItems(entry: OptionEntryExecution, isNAccount: boolean): string[] {
  if (isNAccount) {
    const items: string[] = [];
    if (!entry.tradeDate) items.push("取引日");
    if (!Number.isFinite(entry.fillPriceUSD) || entry.fillPriceUSD <= 0) items.push("約定価格USD");
    if (!Number.isFinite(entry.contracts) || entry.contracts <= 0) items.push("数量");
    if (entry.commissionUSD === undefined || !Number.isFinite(entry.commissionUSD)) items.push("取引費用USD");
    return items;
  }
  const items: string[] = [];
  if (!entry.tradeDate) items.push("取引日");
  if (!Number.isFinite(entry.fillPriceUSD) || entry.fillPriceUSD <= 0) items.push("約定価格USD");
  if (!Number.isFinite(entry.contracts) || entry.contracts <= 0) items.push("数量");
  if (entry.brokerBookedAmountJPY === undefined || !Number.isFinite(entry.brokerBookedAmountJPY)) items.push("記帳額JPY");
  if (entry.brokerPremiumJPY === undefined || !Number.isFinite(entry.brokerPremiumJPY)) items.push("プレミアムJPY");
  if (entry.brokerTransactionCostJPY === undefined || !Number.isFinite(entry.brokerTransactionCostJPY)) items.push("開始現金費用JPY");
  if (entry.brokerExchangeRateJPY === undefined || !Number.isFinite(entry.brokerExchangeRateJPY)) items.push("為替レート");
  return items;
}

function toOpeningFieldEvidence(evidence: {
  source: "position" | "trade_history" | "manual";
  sourceField: string;
  capturedAt: string;
  completeness: "direct" | "component_aggregate" | "partial" | "cross_validated_component_aggregate";
  components?: Record<string, number>;
} | undefined) {
  if (!evidence) return undefined;
  return {
    source: evidence.source,
    sourceField: evidence.sourceField,
    capturedAt: evidence.capturedAt,
    completeness: evidence.completeness,
    ...(evidence.components ? { components: evidence.components } : {}),
  };
}

function buildOpeningEntryMemo(execution: OptionEntryExecution, isNAccount: boolean): string {
  const missingItems = getOpeningEntryMissingItems(execution, isNAccount);
  switch (execution.historyCompletionStatus) {
    case "history_match_complete":
      return "入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 補完済み。正式保存前にSaxo履歴と照合してください。";
    case "history_match_missing_fields":
      return missingItems.length > 0
        ? `入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 要手入力。不足項目: ${missingItems.join("、")}`
        : "入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 要確認。";
    case "source_conflict":
      return "入力元: Saxo現在建玉 + Saxo取引履歴 / 履歴補完: 出所間の値が競合しています。正式保存前にSaxo画面で確認してください。";
    case "history_fetch_failed":
      return "入力元: Saxo現在建玉 / 履歴補完: 取得失敗。同じ画面で再取得するか、不足項目だけ手入力してください。";
    case "history_no_usable_match":
      return "入力元: Saxo現在建玉 / 履歴補完: 一致履歴なし。不足項目だけ手入力してください。";
    case "history_not_fetched":
      return "入力元: Saxo現在建玉 / 履歴補完: 未取得。Saxoに再接続して同じ画面で再取得してください。";
    default:
      return "入力元: Saxo現在建玉 / 履歴補完: 要確認。不足項目だけ手入力してください。";
  }
}

function getOpeningEntryStatusMessage(execution: OptionEntryExecution, isNAccount: boolean): string {
  const missingItems = getOpeningEntryMissingItems(execution, isNAccount);
  switch (execution.historyCompletionStatus) {
    case "history_match_complete":
      return "Saxo現在建玉から下書きを作成し、Saxo取引履歴1件で建玉開始確認を補完しました。正式保存前に確認してください。";
    case "history_match_missing_fields":
      return missingItems.length > 0
        ? `Saxo現在建玉から下書きを作成し、Saxo取引履歴1件から一部補完しました。不足項目: ${missingItems.join("、")}。`
        : "Saxo現在建玉から下書きを作成しました。Saxo取引履歴の補完結果を確認してください。";
    case "source_conflict":
      return "Saxoの開始時実値の出所が競合しているため、下書きは正式保存できません。Saxo画面で確認してください。";
    case "history_fetch_failed":
      return "Saxo現在建玉から下書きを作成しました。履歴取得に失敗したため、同じ画面で再取得するか、不足項目だけ手入力してください。";
    case "history_no_usable_match":
      return "Saxo現在建玉から下書きを作成しました。一致する取引履歴がないため、不足項目だけ手入力してください。";
    case "history_not_fetched":
      return "Saxo現在建玉から下書きを作成しました。履歴取得前のため、同じ画面で再取得してください。";
    default:
      return "Saxo現在建玉から下書きを作成しました。内容を確認してください。";
  }
}

function isSameOptionSide(position: SaxoApiPositionSnapshot, leg: OptionLeg): boolean {
  const expectedSide = position.side === "long" ? "buy" : position.side === "short" ? "sell" : undefined;
  return Boolean(expectedSide && leg.side === expectedSide);
}

function findOpeningPositionForEntryExecution(
  simulation: TradeSimulation,
  execution: OptionEntryExecution,
  positions: SaxoApiPositionSnapshot[],
): SaxoApiPositionSnapshot | undefined {
  const leg = simulation.optionLegs.find((candidate) => candidate.id === execution.legId);
  if (!leg) return undefined;
  const exactPositionId = simulation.fixtureMeta?.saxoPositionId;
  const exactAccountKey = simulation.fixtureMeta?.saxoAccountKey;
  const exact = positions.find((position) =>
    position.kind === "option" &&
    (position.positionId ?? position.id) === exactPositionId &&
    (
      position.accountAssignment === simulation.accountCode ||
      (position.accountAssignment === "unassigned" && Boolean(exactAccountKey) && position.accountKey === exactAccountKey)
    ),
  );
  if (exact) return exact;
  const matches = positions.filter((position) =>
    position.kind === "option" &&
    (
      position.accountAssignment === simulation.accountCode ||
      (position.accountAssignment === "unassigned" && Boolean(exactAccountKey) && position.accountKey === exactAccountKey)
    ) &&
    position.optionType === leg.type &&
    isSameOptionSide(position, leg) &&
    position.expiry === leg.expiryDate &&
    position.strike !== undefined &&
    Math.abs(position.strike - leg.strikeUSD) <= 0.001 &&
    position.quantity !== undefined &&
    Math.abs(Math.abs(position.quantity) - execution.contracts) <= 0.0001,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export default function App() {
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isDataOpen, setIsDataOpen] = useState(false);
  const [isCandidatesOpen, setIsCandidatesOpen] = useState(false);
  const [hasAcceptedNotice, setHasAcceptedNotice] = useState(() =>
    typeof window === "undefined" ? true : window.localStorage.getItem("us-options-first-run-notice-accepted") === "true",
  );
  const [quoteStatus, setQuoteStatus] = useState("");
  const [closeDecisionFocusRequest, setCloseDecisionFocusRequest] = useState<{ anchorId: string; requestId: number } | null>(null);
  const [editorFocusRequest, setEditorFocusRequest] = useState<{ anchorId: string; requestId: number; saxoHistoryIssue?: "missing-close-candidate"; sourceTradeId?: string; exitOrderReview?: boolean } | null>(null);
  const [performanceYear, setPerformanceYear] = useState(() => Number(formatLocalDate().slice(0, 4)));
  const [activeView, setActiveView] = useState<"positions" | "performance">("positions");
  const [dashboardHistoryOpen, setDashboardHistoryOpen] = useState(false);
  // This is view-only state: do not persist it to the workspace or exported JSON.
  const [positionFocusSimulationId, setPositionFocusSimulationId] = useState<string | null>(null);
  const [journalFocusSimulationId, setJournalFocusSimulationId] = useState<string | null>(null);
  const [coveredCallReferenceOpen, setCoveredCallReferenceOpen] = useState(false);
  const [closeDecisionSectionOpen, setCloseDecisionSectionOpen] = useState(false);
  const [saxoOrderCandidates, setSaxoOrderCandidates] = useState<SaxoApiOrderSnapshot[]>([]);
  const [saxoPositionCandidates, setSaxoPositionCandidates] = useState<SaxoApiPositionSnapshot[]>([]);
  const [holdingObservation, setHoldingObservation] = useState<{ positions: SaxoApiPositionSnapshot[]; coverage: "complete" | "partial" | "unknown"; connected: boolean; phase: string; revision: number }>({ positions: [], coverage: "unknown", connected: false, phase: "checking", revision: 0 });
  const holdingObservationRef = useRef(holdingObservation);
  const updateHoldingObservation = useCallback((next: Omit<typeof holdingObservation, "revision">) => {
    const revised = { ...next, revision: holdingObservationRef.current.revision + 1 };
    holdingObservationRef.current = revised; setHoldingObservation(revised);
  }, []);
  const [holdingEntryRequest, setHoldingEntryRequest] = useState(0);
  const [saxoHistoryCandidates, setSaxoHistoryCandidates] = useState<SaxoHistoryDiscoveryItem[]>([]);
  const [saxoHasPendingReflection, setSaxoHasPendingReflection] = useState(true);
  // OAuth returns to the application with a one-shot UI marker.  The marker is
  // deliberately only used to restore the read-only panel; it must never cause
  // an import, candidate adoption, or any persisted state change.
  const [oauthReturnPending] = useState(() =>
    typeof window !== "undefined" && resolveInitialSaxoPanelOpen(window.location.search),
  );
  const [isSaxoDetailOpen, setIsSaxoDetailOpen] = useState(() => oauthReturnPending);
  const [keepSaxoHistoryView, setKeepSaxoHistoryView] = useState(false);
  const [wheelFocusRequest, setWheelFocusRequest] = useState<{ ticker?: string; stockIdentity?: string; cycleId?: string; requestId: number } | null>(null);
  const [sameDayUsdJpyQuote, setSameDayUsdJpyQuote] = useState<FxQuote | null>(null);
  const [saxoHistoryFetchState, setSaxoHistoryFetchState] = useState<OpeningHistoryFetchState>("not_fetched");
  const [bulkOptionPricePreview, setBulkOptionPricePreview] = useState<CurrentOptionPricePreviewRow[] | null>(null);
  const [bulkStockPricePreview, setBulkStockPricePreview] = useState<CurrentStockPricePreviewRow[] | null>(null);
  const [bulkPricePreviewWorkspace, setBulkPricePreviewWorkspace] = useState<string | null>(null);
  const bulkPriceRequestIdRef = useRef(0);
  const fxRefreshRequestRef = useRef(0);
  const stockRefreshRequestRef = useRef(0);
  const [bulkOptionPriceMessage, setBulkOptionPriceMessage] = useState("");
  const [bulkOptionPriceLoading, setBulkOptionPriceLoading] = useState(false);
  const [bulkOptionPriceCapability, setBulkOptionPriceCapability] = useState<"available" | "unavailable" | "checking">("checking");
  const [bulkOptionPriceProgress, setBulkOptionPriceProgress] = useState({ total: 0, completed: 0 });
  const [bulkOptionPriceReferenceConfirmed, setBulkOptionPriceReferenceConfirmed] = useState(false);
  const [bulkOptionPriceOpenRequest, setBulkOptionPriceOpenRequest] = useState(0);
  const [bulkOptionPriceScope, setBulkOptionPriceScope] = useState<string>();
  const [bulkOptionPriceAdoption, setBulkOptionPriceAdoption] = useState<{ simulationIds: string[]; referenceConfirmed: boolean }>();
  const candidatePanelRef = useRef<HTMLDivElement | null>(null);
  const saxoApiDetailsRef = useRef<HTMLDivElement | null>(null);
  const saxoBulkFetchButtonRef = useRef<HTMLButtonElement | null>(null);
  const oauthReturnFocusStateRef = useRef<SaxoOauthReturnFocusState>("idle");
  const {
    activeWorkspace,
    accountInputs,
    simulations,
    wheelCycles,
    wheelEvents,
    stockTransfers,
    selectedSimulationId,
    switchWorkspace,
    updateAccountState,
    applyAccountCashAdjustment,
    createSimulationFromTemplate,
    selectSimulation,
    deleteSimulation,
    upsertSimulation,
    applySimulationBatch,
    replaceWorkspaceData,
    createWheelCycleFromSimulation,
    registerCurrentStockWheel,
    createStockTransferFromSimulation,
    createCoveredCallDraftFromWheelCycle,
    linkCoveredCallToWheelCycle,
    settings,
  } = useOptionsStore();
  const standardNOptionCommissionUSD = settings.defaultNOptionCommissionUSD ?? DEFAULT_N_OPTION_STANDARD_COMMISSION_USD;
  const {
    candidates,
    importWarnings,
    lastImportSummary,
    importCandidateSymbols,
    clearCandidates,
    markCandidateWatchOnly,
    updateCandidateJournal,
    updateCandidatePositionDraftReview,
  } = useCandidatesStore();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!shouldScheduleSaxoOauthReturnFocus(oauthReturnPending, oauthReturnFocusStateRef.current)) return;
    // These state updates deliberately precede the DOM operation.  An OAuth
    // return must reveal the positions view and the panel before moving focus.
    oauthReturnFocusStateRef.current = "scheduled";
    setActiveView("positions");
    setIsSaxoDetailOpen(true);

    let frame = 0;
    let attempts = 0;
    const focusReturnTarget = () => {
      const anchor = saxoApiDetailsRef.current;
      const bulkFetchButton = saxoBulkFetchButtonRef.current;
      if ((!anchor || !bulkFetchButton) && attempts++ < 8) {
        frame = window.requestAnimationFrame(focusReturnTarget);
        return;
      }
      if (!anchor || !bulkFetchButton) {
        // Do not mark it consumed if the operation surface was not rendered.
        // This avoids a delayed or unsafe auto-navigation after a re-render.
        oauthReturnFocusStateRef.current = "idle";
        return;
      }
      anchor.scrollIntoView({ block: "start" });
      bulkFetchButton.focus({ preventScroll: true });
      oauthReturnFocusStateRef.current = "consumed";
    window.history.replaceState({}, "", consumeSaxoOauthReturnMarker(window.location));
    };
    frame = window.requestAnimationFrame(focusReturnTarget);
    return () => {
      window.cancelAnimationFrame(frame);
      // React StrictMode intentionally mounts effects twice in development.
      // Only reset a not-yet-run schedule; a completed return remains consumed.
      if (oauthReturnFocusStateRef.current === "scheduled") oauthReturnFocusStateRef.current = "idle";
    };
  }, [oauthReturnPending]);
  const selected = simulations.find((simulation) => simulation.id === selectedSimulationId) ?? simulations[0];
  useEffect(() => () => {
    fxRefreshRequestRef.current++;
    stockRefreshRequestRef.current++;
  }, [activeWorkspace]);
  useEffect(() => {
    bulkPriceRequestIdRef.current += 1;
    setBulkOptionPriceOpenRequest(0);
    setBulkOptionPriceLoading(false);
  }, [activeWorkspace]);
  useEffect(() => {
    if (activeWorkspace !== "live") {
      setSameDayUsdJpyQuote(null);
      return;
    }
    let cancelled = false;
    const requestId = fxRefreshRequestRef.current;
    fetchUsdJpyRate()
      .then((quote) => {
        if (!cancelled && requestId === fxRefreshRequestRef.current) setSameDayUsdJpyQuote(quote);
      })
      .catch(() => {
        if (!cancelled && requestId === fxRefreshRequestRef.current) setSameDayUsdJpyQuote(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspace]);
  useEffect(() => {
    let cancelled = false;
    fetchSaxoStatus().then((status) => {
      if (!cancelled) setBulkOptionPriceCapability(status.connected && status.capabilities?.bulkOptionPremiumPreview ? "available" : "unavailable");
    }).catch(() => { if (!cancelled) setBulkOptionPriceCapability("unavailable"); });
    return () => { cancelled = true; };
  }, [activeWorkspace]);
  useEffect(() => {
    if (journalFocusSimulationId && !simulations.some((simulation) => simulation.id === journalFocusSimulationId)) {
      setJournalFocusSimulationId(null);
    }
  }, [journalFocusSimulationId, simulations]);
  useEffect(() => {
    if (saxoHistoryCandidates.length === 0) return;
    simulations.forEach((simulation) => {
      const repaired = repairLegacySaxoHistoryRealizedPnl(simulation, createEffectiveSaxoHistoryCandidates(saxoHistoryCandidates));
      if (repaired !== simulation) upsertSimulation(repaired);
    });
  }, [saxoHistoryCandidates, simulations, upsertSimulation]);
  const selectedStockSettlementReflected = Boolean(selected && isStockSettlementComplete(selected));
  useEffect(() => {
    simulations.forEach((simulation) => {
      if (normalizeTicker(simulation.ticker)) return;
      const ticker = recoverSimulationTicker(simulation, stockTransfers);
      if (!ticker) return;
      upsertSimulation({ ...simulation, ticker, underlyingName: simulation.underlyingName?.trim() || ticker });
    });
  }, [simulations, stockTransfers, upsertSimulation]);
  useEffect(() => {
    if (!selectedStockSettlementReflected) return;
    setQuoteStatus((current) =>
      current.includes("株式譲渡") && current.includes("6-B") && current.includes("確認")
        ? "株式譲渡記録は成績に反映済みです。成績タブでN口座株式譲渡損益を確認できます。"
        : current,
    );
  }, [selectedStockSettlementReflected, selected?.id, selected?.stockSettlement]);
  useEffect(() => {
    simulations.forEach((simulation) => {
      const executions = simulation.optionEntryExecutions ?? [];
      if (executions.length === 0) return;
      let changed = false;
      const nextExecutions = executions.map((execution) => {
        const isNAccount = simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT";
        const isConfirmedButIncomplete = execution.confirmed && getOpeningEntryMissingItems(execution, isNAccount).length > 0;
        if (execution.saxoSourceType !== "current_position" || (execution.confirmed && !isConfirmedButIncomplete)) return execution;
        const position = findOpeningPositionForEntryExecution(simulation, execution, saxoPositionCandidates);
        if (!position) return execution;
        const normalizedPosition = position.accountAssignment === simulation.accountCode
          ? position
          : { ...position, accountAssignment: simulation.accountCode };
        const historyMatches = findEntryHistoryMatches(normalizedPosition, saxoHistoryCandidates);
        const resolution = resolveOpeningExecution(normalizedPosition, historyMatches, saxoHistoryFetchState);
        const merged = mergeOpeningExecutionIntoEntryExecution(execution, resolution);
        const nextExecution = {
          ...merged,
          memo: buildOpeningEntryMemo(merged, simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT"),
          historyCandidateIds: historyMatches.map((match) => match.item.id),
        };
        if (JSON.stringify(nextExecution) !== JSON.stringify(execution)) changed = true;
        return nextExecution;
      });
      const supersededCandidateIds = new Set<string>();
      const confirmedCandidateIds = new Map<string, string[]>();
      for (const execution of nextExecutions) {
        if (execution.confirmed || execution.source !== "saxo_api_estimate" || execution.historyCompletionStatus === "source_conflict") continue;
        const hasManualField = Object.values(execution.openingFieldSources ?? {}).some((source) => source === "manual");
        if (hasManualField) continue;
        const leg = simulation.optionLegs.find((candidate) => candidate.id === execution.legId);
        if (!leg) continue;
        const confirmed = nextExecutions.find((candidate) =>
          candidate.confirmed && candidate.legId === execution.legId &&
          !Object.values(candidate.openingFieldSources ?? {}).some((source) => source === "manual") &&
          saxoHistoryCandidates.some((item) =>
            isSaxoHistoryMatchingEntryExecution(simulation, leg, candidate, item) &&
            isSaxoHistoryMatchingEntryExecution(simulation, leg, execution, item),
          ),
        );
        if (!confirmed) continue;
        const candidateIds = Array.from(new Set([...(confirmed.historyCandidateIds ?? []), ...(execution.historyCandidateIds ?? [])]));
        confirmedCandidateIds.set(confirmed.id, candidateIds);
        supersededCandidateIds.add(execution.id);
        changed = true;
      }
      const reconciledExecutions = nextExecutions
        .filter((execution) => !supersededCandidateIds.has(execution.id))
        .map((execution) => {
          const candidateIds = confirmedCandidateIds.get(execution.id);
          return candidateIds ? { ...execution, historyCandidateIds: candidateIds } : execution;
        });
      if (changed) {
        upsertSimulation({ ...simulation, optionEntryExecutions: reconciledExecutions });
      }
    });
  }, [saxoHistoryCandidates, saxoHistoryFetchState, saxoPositionCandidates, simulations, upsertSimulation]);
  const selectedStockTransfer = selected ? getStockTransferForSimulation(selected, stockTransfers) : undefined;
  const selectedStockTransferRecorded = Boolean(selectedStockTransfer);
  const selectedLinkedWheelCycle = selected
    ? wheelCycles.find((cycle) => cycle.currentPhase !== "cycle_closed" && cycle.linkedSimulationIds.includes(selected.id))
    : undefined;
  const selectedWheelAlreadyAdvanced = Boolean(
    selectedLinkedWheelCycle &&
      ["n_stock_holding", "n_covered_call", "n_called_away"].includes(selectedLinkedWheelCycle.currentPhase),
  );
  const canCreateStockTransferFromSelected = Boolean(
    selected &&
      selected.accountEnvironment === "PROD_P_JPY_SETTLEMENT" &&
      selected.status === "assigned" &&
      !isPendingSaxoStockAcquisition(selected) &&
      !selectedStockTransferRecorded &&
      !selectedWheelAlreadyAdvanced,
  );
  const pendingCashEffects = calculatePendingAccountCashEffects(simulations, accountInputs);
  const yearlyPerformanceSummary = calculateYearlyPerformanceSummary(simulations, performanceYear);
  const canUseExternalQuotes = true;
  const externalQuoteModeLabel = "株価更新では銘柄ティッカー、為替更新ではUSD/JPY取得リクエストだけを外部サービスへ送信します。";
  const refreshAllQuotes = async () => {
    const requestState = useOptionsStore.getState();
    const requestId = ++stockRefreshRequestRef.current;
    const originals = new Map(requestState.simulations.map(s=>[s.id,s]));
    const isCurrent = () => requestId === stockRefreshRequestRef.current && requestState.activeWorkspace === useOptionsStore.getState().activeWorkspace;
    const tickers = Array.from(new Set(requestState.simulations.map((simulation) => normalizeTicker(simulation.ticker)).filter(Boolean)));
    if (tickers.length === 0) {
      setQuoteStatus("先に建玉の銘柄を入力してください。");
      return;
    }
    setQuoteStatus(`株価を一括取得中... ${tickers.length}銘柄`);
    try {
      const results = await Promise.allSettled(tickers.map(async (ticker) => [ticker, await fetchStooqQuote(ticker)] as const));
      if (!isCurrent()) return;
      const quoteByTicker = new Map(
        results
          .filter((result): result is PromiseFulfilledResult<readonly [string, Awaited<ReturnType<typeof fetchStooqQuote>>]> => result.status === "fulfilled")
          .map((result) => result.value),
      );
      const failures = results
        .map((result, index) => ({ result, ticker: tickers[index] }))
        .filter((item): item is { result: PromiseRejectedResult; ticker: string } => item.result.status === "rejected")
        .map(({ result, ticker }) => `${ticker}: ${result.reason instanceof Error ? result.reason.message : "取得理由不明"}`);

      if (quoteByTicker.size === 0) {
        setQuoteStatus(`株価取得に失敗しました。既存の株価は変更していません。失敗: ${failures.join(" / ")}`);
        return;
      }

      const latest = useOptionsStore.getState().simulations;
      const next = latest.map((simulation) => {
        const original = originals.get(simulation.id);
        const ticker = normalizeTicker(simulation.ticker);
        const quote = quoteByTicker.get(ticker);
        if (!original || normalizeTicker(original.ticker) !== ticker || simulation.currentPriceUSD !== original.currentPriceUSD || !quote || normalizeTicker(quote.symbol) !== ticker || !Number.isFinite(quote.price) || quote.price <= 0) return simulation;
        return simulation.currentPriceUSD === quote.price ? simulation : { ...simulation, currentPriceUSD:quote.price };
      });
      const updated=next.filter((s,i)=>s!==latest[i]).length;
      if (updated) applySimulationBatch(next);
      const latestQuote = quoteByTicker.values().next().value;
      setQuoteStatus(
        failures.length > 0
          ? `株価を${updated}建玉に反映しました。取得失敗: ${failures.join(" / ")}`
          : `株価を${updated}建玉に反映しました。${latestQuote?.date ?? ""} ${latestQuote?.time ?? ""}`,
      );
    } catch (error) {
      if (!isCurrent()) return;
      setQuoteStatus(error instanceof Error ? `${error.message} 既存の株価は変更していません。` : "株価を取得できませんでした。既存の株価は変更していません。");
    }
  };
  const refreshAllFx = async () => {
    const requestState=useOptionsStore.getState();
    const requestId=++fxRefreshRequestRef.current;
    const originals=new Map(requestState.simulations.map(s=>[s.id,s]));
    const isCurrent=()=>requestId===fxRefreshRequestRef.current && requestState.activeWorkspace===useOptionsStore.getState().activeWorkspace;
    if (requestState.simulations.length === 0) {
      setQuoteStatus("先に建玉を登録してください。");
      return;
    }
    setQuoteStatus("USD/JPYを一括更新中...");
    try {
      const quote = await fetchUsdJpyRate();
      if (!isCurrent()) return;
      setSameDayUsdJpyQuote(quote);
      const latest=useOptionsStore.getState().simulations;
      const next=latest.map((simulation) => {
        const original=originals.get(simulation.id);
        const originalFx = original && Number.isFinite(original.fxRateJPY) ? original.fxRateJPY : undefined;
        const currentFx = Number.isFinite(simulation.fxRateJPY) ? simulation.fxRateJPY : undefined;
        if (!original || currentFx !== originalFx || currentFx === quote.rate) return simulation;
        return { ...simulation, fxRateJPY:quote.rate };
      });
      const updated=next.filter((s,i)=>s!==latest[i]).length;
      if(updated) applySimulationBatch(next);
      setQuoteStatus(
        `USD/JPY ${quote.rate.toLocaleString("en-US", {
          maximumFractionDigits: 3,
        })} を${updated}建玉に反映しました。${quote.date ?? ""} ${quote.time ?? ""}`,
      );
    } catch (error) {
      if (!isCurrent()) return;
      setQuoteStatus(
        error instanceof Error
          ? `${error.message} 既存の為替レートは変更していません。`
          : "為替を取得できませんでした。既存の為替レートは変更していません。",
      );
    }
  };
  const bulkOptionPriceAvailable = bulkOptionPriceCapability === "available";
  const previewBulkOptionPrices = async (simulationId?: string): Promise<string> => {
    const keepPrevious = bulkPricePreviewWorkspace === activeWorkspace && !bulkOptionPriceAdoption && (bulkOptionPricePreview !== null || bulkStockPricePreview !== null);
    setBulkOptionPriceScope(simulationId);
    if (!keepPrevious) setBulkOptionPriceAdoption(undefined);
    setBulkOptionPriceOpenRequest(value => value + 1);
    setBulkOptionPriceReferenceConfirmed(false);
    if (!keepPrevious) { setBulkOptionPricePreview(null); setBulkStockPricePreview(null); }
    const currentSimulations = useOptionsStore.getState().simulations.filter(simulation => !simulationId || simulation.id === simulationId);
    const targets = getCurrentOptionPriceTargets(currentSimulations);
    const correctionSimulationIds = new Set(currentSimulations
      .filter((simulation) => Boolean(resolveSaxoCompositeCorrectionCandidate(simulation, saxoPositionCandidates)))
      .map((simulation) => simulation.id));
    const stockTargets = getCurrentStockPriceTargets(currentSimulations)
      .filter((target) => !target.simulationIds.some((id) => correctionSimulationIds.has(id)));
    const requestId = ++bulkPriceRequestIdRef.current;
    const requestWorkspace = activeWorkspace;
    setBulkPricePreviewWorkspace(requestWorkspace);
    if (targets.length === 0 && stockTargets.length === 0) {
      if (!keepPrevious) { setBulkOptionPricePreview([]); setBulkStockPricePreview([]); }
      const message = correctionSimulationIds.size > 0
        ? "原資産銘柄の訂正確認が必要な建玉は、確認後に現在株価を取得します。既存価格は変更していません。"
        : "価格取得対象の建玉中の残存脚・株式はありません。";
      setBulkOptionPriceMessage(message);
      return message;
    }
    setBulkOptionPriceProgress({ total: targets.length + stockTargets.length, completed: 0 });
    setBulkOptionPriceMessage("株価とオプション候補価格をread-onlyで取得中...");
    setBulkOptionPriceLoading(true);
    try {
      // Recheck the runtime contract after reconnect, not just at application startup.
      const status = await fetchSaxoStatus();
      if (requestId !== bulkPriceRequestIdRef.current || requestWorkspace !== useOptionsStore.getState().activeWorkspace) return "価格取得はキャンセルされました。";
      const capable = status.connected && status.capabilities?.bulkOptionPremiumPreview === true;
      setBulkOptionPriceCapability(capable ? "available" : "unavailable");
      if (!capable) {
        const message = !status.connected ? "Saxoは未接続です。再接続後に価格取得を再確認してください。保存価格は変更していません。"
          : "SaxoローカルAPIは一括価格取得に未対応です。口座・履歴の取得とは別に、ローカルAPIの更新を確認してください。";
        if (!keepPrevious) { setBulkOptionPricePreview(targets.map(target => ({ target, status: "unavailable", reason: message }))); setBulkStockPricePreview([]); }
        setBulkOptionPriceMessage(keepPrevious ? `${message} 前回の価格候補を保持しています。` : message);
        return message;
      }
      const valuationBatchId = `valuation:${requestId}:${new Date().toISOString()}`;
      const [optionSettled, stockResults, positionsSettled] = await Promise.all([
        targets.length > 0
          ? Promise.allSettled([fetchSaxoOptionPremiumCandidatesPreview(targets.map((target) => ({
            targetId: target.targetId, symbol: target.ticker, expiry: target.expiry, strike: target.strike, optionType: target.optionType,
            accountKey: target.accountKey, uic: target.uic, assetType: "StockOption", positionId: target.positionId, instrumentCode: target.instrumentCode,
          })))])
          : Promise.resolve([]),
        Promise.allSettled(stockTargets.map(async (target) => ({ target, quote: await fetchStooqQuote(target.ticker) }))),
        targets.length ? Promise.allSettled([fetchSaxoPositionsSnapshot()]) : Promise.resolve([]),
      ]);
      if (requestId !== bulkPriceRequestIdRef.current || requestWorkspace !== useOptionsStore.getState().activeWorkspace) return "価格取得はキャンセルされました。";
      const optionResult = optionSettled[0];
      const resultByTarget = new Map(optionResult?.status === "fulfilled" ? optionResult.value.results.map((result) => [result.targetId, result]) : []);
      const quoteRows = targets.map((target) => {
        const result = resultByTarget.get(target.targetId);
        const optionError = optionResult?.status === "rejected" ? optionResult.reason instanceof Error ? optionResult.reason.message : "Saxo候補価格を取得できませんでした" : undefined;
        return result?.candidate ? createCurrentOptionPricePreviewRow(target, result.candidate) : { target, status: "unavailable" as const, reason: result?.error ?? optionError ?? "対象応答がありません" };
      });
      const positionResult = positionsSettled[0];
      const rows = positionResult?.status === "fulfilled" && positionResult.value.coverage?.status !== "partial"
        ? attachPositionValuations(currentSimulations,quoteRows,positionResult.value.positions,positionResult.value.environment,valuationBatchId)
        : quoteRows.map(row=>({...row,valuationReason:"Saxo評価の取得失敗・全件照合未完了"}));
      const verifiedUnderlyingBySimulation = new Map<string, string>();
      if (positionResult?.status === "fulfilled" && positionResult.value.coverage?.status !== "partial") {
        for (const simulation of currentSimulations) {
          const symbols = simulation.optionLegs.map((leg) => positionResult.value.positions.find((position) =>
            position.kind === "option" && position.uic === leg.saxoUic && position.optionType === leg.type &&
            position.side === (leg.side === "buy" ? "long" : "short") && position.strike !== undefined &&
            Math.abs(position.strike - leg.strikeUSD) < 0.001 && position.expiry === leg.expiryDate,
          )?.underlyingSymbol?.trim().toUpperCase()).filter((symbol): symbol is string => Boolean(symbol));
          const unique = [...new Set(symbols)];
          if (unique.length === 1) verifiedUnderlyingBySimulation.set(simulation.id, unique[0]);
        }
      }
      const stockRows = stockResults.map((result, index) => {
        const row = result.status === "fulfilled"
          ? createCurrentStockPricePreviewRow(result.value.target, result.value.quote)
          : createCurrentStockPricePreviewRow(stockTargets[index], undefined, result.reason instanceof Error ? result.reason.message : "取得理由不明");
        const verifiedSymbols = row.simulationIds.map((id) => verifiedUnderlyingBySimulation.get(id)).filter(Boolean);
        const uniqueVerified = [...new Set(verifiedSymbols)];
        return uniqueVerified.length === 1 && uniqueVerified[0] !== row.ticker
          ? { ...row, status: "unavailable" as const, reason: `Saxo確認済み原資産 ${uniqueVerified[0]} と保存銘柄 ${row.ticker} が一致しないため、訂正確認後に取得します。` }
          : row;
      });
      if (keepPrevious && !rows.some(row => row.status === "ready" || row.status === "confirmable_reference") && !stockRows.some(row => row.status === "ready")) {
        const message = "反映可能な新しい価格を取得できませんでした。前回の価格候補を保持しています。";
        setBulkOptionPriceMessage(message);
        return message;
      }
      setBulkOptionPriceAdoption(undefined);
      setBulkOptionPricePreview(rows);
      setBulkStockPricePreview(stockRows);
      setBulkOptionPriceProgress({ total: targets.length + stockTargets.length, completed: rows.length + stockRows.length });
      const message = `株価${stockRows.filter((row) => row.status === "ready").length}銘柄・オプション${rows.filter((row) => row.status !== "unavailable").length}脚を取得。価格は未反映です。内容確認後に成功分だけ一括反映できます。`;
      setBulkOptionPriceMessage(message);
      return message;
    } catch (error) {
      if (requestId !== bulkPriceRequestIdRef.current || requestWorkspace !== useOptionsStore.getState().activeWorkspace) return "価格取得はキャンセルされました。";
      const message = error instanceof Error ? error.message : "Saxo候補価格を取得できませんでした。";
      const displayMessage = /not_found|実装していません|404/i.test(message) ? "SaxoローカルAPIが旧版です。ローカルAPIを更新して再起動してください。個別取得は利用できます。" : `${message} 既存価格は変更していません。`;
      if (!keepPrevious) { setBulkOptionPricePreview(targets.map(target => ({ target, status: "unavailable", reason: displayMessage }))); setBulkStockPricePreview([]); }
      setBulkOptionPriceMessage(keepPrevious ? `${displayMessage} 前回の価格候補を保持しています。` : displayMessage);
      return displayMessage;
    } finally {
      if (requestId === bulkPriceRequestIdRef.current) setBulkOptionPriceLoading(false);
    }
  };
  const applyBulkOptionPrices = (simulationId?: string) => {
    if (!bulkOptionPricePreview || !bulkStockPricePreview || bulkPricePreviewWorkspace !== activeWorkspace) {
      setBulkOptionPriceMessage("取得後にワークスペースが変わりました。再取得してください。");
      return;
    }
    const latest = useOptionsStore.getState().simulations;
    const rows = bulkOptionPricePreview.filter(row => !simulationId || row.target.simulationId === simulationId);
    const stocks = bulkStockPricePreview.filter(row => !simulationId || row.simulationIds.includes(simulationId)).map(row => simulationId ? { ...row, simulationIds: [simulationId] } : row);
    const next = applyCurrentPricePreview(latest, rows, stocks, { includeConfirmedReferences: bulkOptionPriceReferenceConfirmed, currentFx:sameDayUsdJpyQuote });
    const changed = next.filter((simulation, index) => simulation !== latest[index]).length;
    if (changed === 0) {
      setBulkOptionPriceMessage("反映できる候補はありません。Mid/Lastのみや片脚欠損は個別に確認してください。");
      return;
    }
    applySimulationBatch(next);
    setBulkOptionPriceAdoption({ simulationIds: [...new Set(rows.map(row => row.target.simulationId))], referenceConfirmed: bulkOptionPriceReferenceConfirmed });
    setBulkOptionPriceReferenceConfirmed(false);
    setBulkOptionPriceMessage(summarizePriceAdoption(latest, next, useOptionsStore.getState().simulations, sameDayUsdJpyQuote).message);
  };
  const closeBulkOptionPriceDialog = () => {
    bulkPriceRequestIdRef.current += 1;
    setBulkOptionPriceOpenRequest(0);
    setBulkOptionPriceReferenceConfirmed(false);
    setBulkOptionPriceLoading(false);
  };

  const downloadCsv = () => {
    const blob = new Blob([exportSimulationsCsv(simulations)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `us-options-${activeWorkspace}-positions.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const downloadJson = () => {
    const accountStatesForExport =
      activeWorkspace === "demo"
        ? [{ ...accountInputs.P, accountEnvironment: "DEMO_JPY_BASE" as const, accountCode: "P" as const, currency: "JPY" as const }]
        : Object.values(accountInputs);
    const blob = new Blob(
      [
        exportWorkspaceJson({
          workspace: activeWorkspace,
          simulations: useOptionsStore.getState().simulationsByWorkspace[activeWorkspace],
          strategyLedger: useOptionsStore.getState().strategyLedgersByWorkspace[activeWorkspace],
          accountStates: accountStatesForExport,
          wheelCycles,
          wheelEvents,
          stockTransfers,
          exportedAt: new Date().toISOString(),
        }),
      ],
      { type: "application/json;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `us-options-${activeWorkspace}-positions.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const importJson = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseWorkspaceJson(text);
      replaceWorkspaceData(imported);
      setQuoteStatus(`${imported.simulations.length}件の建玉をJSONから復元しました。`);
      setIsEditorOpen(false);
    } catch (error) {
      setQuoteStatus(error instanceof Error ? error.message : "JSONを読み込めませんでした。");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };
  const createAndOpenEditor = () => {
    setJournalFocusSimulationId(null);
    createSimulationFromTemplate();
    setIsEditorOpen(true);
  };
  const openWheelManagement = (ticker?: string) => {
    setActiveView("positions");
    setIsEditorOpen(false);
    setJournalFocusSimulationId(null);
    setWheelFocusRequest({ ticker: ticker ? normalizeTicker(ticker) : undefined, requestId: Date.now() + Math.random() });
  };
  const openStockObservation = (identity: string) => {
    setActiveView("positions");
    setIsEditorOpen(false);
    setJournalFocusSimulationId(null);
    setPositionFocusSimulationId(null);
    setWheelFocusRequest({ stockIdentity: identity, requestId: Date.now() + Math.random() });
  };
  const openRegisteredWheelCycle = (cycleId: string) => {
    setActiveView("positions"); setIsEditorOpen(false); setJournalFocusSimulationId(null); setPositionFocusSimulationId(null);
    setWheelFocusRequest({cycleId, requestId: Date.now() + Math.random()});
  };
  const registerObservedStock = (reviewed: SaxoApiPositionSnapshot, revision: number) => {
    const current = holdingObservationRef.current;
    if (current.revision !== revision) return {ok:false, reason:"取得結果が更新されました。現在保有をもう一度確認してください。"};
    const matches = current.positions.filter(p => p.environment === reviewed.environment && p.accountKey === reviewed.accountKey && p.uic === reviewed.uic && p.positionId === reviewed.positionId);
    if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(reviewed)) return {ok:false, reason:"現在建玉が更新されました。もう一度確認してください。"};
    const result = registerCurrentStockWheel(matches[0], current.positions, current.coverage, current.connected);
    if (result.ok && result.cycleId) setWheelFocusRequest({cycleId:result.cycleId, requestId:Date.now()+Math.random()});
    return result;
  };
  const openHoldingEntry = () => {
    setActiveView("positions"); setIsEditorOpen(false); setJournalFocusSimulationId(null); setPositionFocusSimulationId(null);
    setIsSaxoDetailOpen(true); setHoldingEntryRequest(value => value + 1);
  };
  const createCoveredCallFromWheelCycle = (cycleId: string) => {
    const simulationId = createCoveredCallDraftFromWheelCycle(cycleId);
    if (!simulationId) {
      setQuoteStatus("Nカバードコール下書きを作成できませんでした。N株式保有が100株以上あるか確認してください。");
      return;
    }
    selectSimulation(simulationId);
    setIsEditorOpen(true);
    setJournalFocusSimulationId(null);
    setEditorFocusRequest({ anchorId: "simulation-editor", requestId: Date.now() + Math.random() });
    setQuoteStatus("Nカバードコール下書きを開きました。SaxoのC売り注文チケットを見ながら、満期日、権利行使価格、プレミアム、手数料を入力してください。");
  };
  const createCandidateSimulation = (candidate: CandidateSymbol, strategyType: "covered_call" | "short_put" | "long_call") => {
    const simulation = createSimulationFromCandidate({
      candidate,
      workspace: activeWorkspace,
      settings,
      strategyType,
      fxRateJPY: selected?.fxRateJPY,
    });
    upsertSimulation(simulation);
    setIsEditorOpen(true);
    const strategyLabel = strategyType === "covered_call" ? "カバードコール" : strategyType === "long_call" ? "コール買い" : "P売り";
    setQuoteStatus(`${candidate.symbol} の${strategyLabel}建玉案を作成しました。`);
  };
  const toggleCandidatesPanel = () => {
    if (isCandidatesOpen) {
      setIsCandidatesOpen(false);
      return;
    }
    setActiveView("positions");
    setIsCandidatesOpen(true);
    window.setTimeout(() => {
      candidatePanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };
  const confirmSaxoCompositeCorrection = (candidate: import("@/features/saxo/saxoAccountSync").SaxoCompositeCorrectionCandidate) => {
    const current = useOptionsStore.getState().simulations.find((simulation) => simulation.id === candidate.simulationId);
    if (!current) return;
    const freshCandidate = resolveSaxoCompositeCorrectionCandidate(current, saxoPositionCandidates);
    if (!freshCandidate || freshCandidate.ticker !== candidate.ticker || freshCandidate.positionIds.join("|") !== candidate.positionIds.join("|")) {
      setQuoteStatus("Saxo建玉の照合結果が更新されたため、古い訂正候補は保存しません。再取得してから確認してください。");
      return;
    }
    const currentLegIds = current.optionLegs.map((leg) => leg.id).sort().join("|");
    const candidateLegIds = [...candidate.legIds].sort().join("|");
    if (current.ticker !== candidate.fromTicker || current.strategyType !== candidate.fromStrategyType || currentLegIds !== candidateLegIds) {
      setQuoteStatus("この分類候補は古くなっています。現在の建玉を再取得してから確認してください。保存は行っていません。");
      return;
    }
    upsertSimulation({ ...current, ticker: candidate.ticker, strategyType: candidate.strategyType, underlyingName: candidate.ticker, currentPriceUSD: Number.NaN });
    setQuoteStatus(`${candidate.ticker} の複合建玉分類を確認済みとして保存しました。約定・台帳・現金は変更していません。`);
  };
  const createSimulationFromSaxoPosition = (
    position: SaxoApiPositionSnapshot,
    historyItems: SaxoHistoryDiscoveryItem[] = saxoHistoryCandidates,
    historyFetchState: OpeningHistoryFetchState = saxoHistoryFetchState,
  ) => {
    if (position.accountAssignment !== "P" && position.accountAssignment !== "N") {
      setQuoteStatus("P/N未割当のSaxo建玉は建玉入力へ反映できません。先にP口座 / N口座 / 使わないを確認してください。");
      return;
    }
    if (position.kind !== "option" || (position.optionType !== "put" && position.optionType !== "call")) {
      setQuoteStatus("現在は米国株オプション建玉だけを建玉入力へ反映できます。株式や種別不明の建玉は手入力で確認してください。");
      return;
    }
    if (resolveSaxoPositionSymbolResolution(position, simulations).sourceConflict) {
      setQuoteStatus("Saxoの銘柄取得元が競合しているため、自動下書きは作成しません。Saxo画面で銘柄を確認してください。");
      return;
    }
    const today = formatLocalDate(new Date());
    const expiryDate = position.expiry ?? today;
    const historyMatches = findEntryHistoryMatches(position, historyItems);
    const opening = resolveOpeningExecution(position, historyMatches, historyFetchState);
    const entryDate = opening.executionTimeUtc?.value ? formatTokyoDate(opening.executionTimeUtc.value) : "";
    const dte = entryDate ? Math.max(0, Math.ceil((Date.parse(expiryDate) - Date.parse(entryDate)) / 86400000)) : 0;
    const accountCode = position.accountAssignment;
    const isNAccount = accountCode === "N";
    const legId = `saxo-${position.id}-leg`;
    const quantity = position.quantity !== undefined ? Math.max(1, Math.abs(position.quantity)) : 1;
    const bestHistory = resolveEntryHistoryEvidence(historyMatches).item;
    const historyTicker = bestHistory
      ? resolveSaxoHistoryUnderlyingSymbol(bestHistory) ?? normalizeTicker(bestHistory.symbol ?? bestHistory.instrumentCode ?? "")
      : "";
    const ticker = resolveSaxoPositionSymbol(position, simulations) ?? historyTicker;
    const fillPriceUSD = bestHistory?.price ?? position.premiumOpenPrice ?? position.currentOptionPrice ?? 0;
    const contracts = bestHistory?.quantity !== undefined ? Math.max(1, Math.abs(bestHistory.quantity)) : quantity;
    const entryTradeDate = bestHistory?.tradeDate ?? entryDate;
    const draftExecution: OptionEntryExecution = {
      id: `saxo-entry-${position.id}-${Date.now()}`,
      legId,
      tradeDate: entryTradeDate,
      contracts,
      fillPriceUSD,
      settlementCurrency: isNAccount ? "USD" : "JPY",
      brokerBookedAmountJPY: !isNAccount ? opening.openingBookedAmountJpy?.value : undefined,
      brokerPremiumJPY: !isNAccount ? opening.openingPremiumJpy?.value : undefined,
      brokerTransactionCostJPY: !isNAccount ? opening.openingTransactionCostJpy?.value : undefined,
      brokerCurrencyConversionCostJPY: undefined,
      brokerTotalTransactionCostJPY: undefined,
      brokerFeeJPY: !isNAccount ? opening.openingTransactionCostJpy?.components?.Commission ?? bestHistory?.feeAmount : undefined,
      brokerExchangeFeeJPY: !isNAccount ? opening.openingTransactionCostJpy?.components?.ExchangeFee ?? bestHistory?.exchangeFee : undefined,
      brokerOtherTransactionCostJPY: !isNAccount
        ? (opening.openingTransactionCostJpy?.components?.AdditionalTransactionCosts ?? 0) +
          (opening.openingTransactionCostJpy?.components?.ExternalCharges ?? 0) +
          (opening.openingTransactionCostJpy?.components?.PerformanceFee ?? 0)
        : undefined,
      brokerExchangeRateJPY: !isNAccount ? opening.openingFxRate?.value : undefined,
      openingFieldSources: !isNAccount ? {
        tradeDate: opening.executionTimeUtc?.source,
        brokerBookedAmountJPY: opening.openingBookedAmountJpy?.source,
        brokerPremiumJPY: opening.openingPremiumJpy?.source,
        brokerTransactionCostJPY: opening.openingTransactionCostJpy?.source,
        brokerExchangeRateJPY: opening.openingFxRate?.source,
      } : undefined,
      openingFieldEvidence: !isNAccount ? {
        tradeDate: toOpeningFieldEvidence(opening.executionTimeUtc),
        brokerBookedAmountJPY: toOpeningFieldEvidence(opening.openingBookedAmountJpy),
        brokerPremiumJPY: toOpeningFieldEvidence(opening.openingPremiumJpy),
        brokerTransactionCostJPY: toOpeningFieldEvidence(opening.openingTransactionCostJpy),
        brokerExchangeRateJPY: toOpeningFieldEvidence(opening.openingFxRate),
      } : undefined,
      brokerTaxIncludedFeeJPY: !isNAccount ? opening.openingTransactionCostJpy?.components?.StampDuty ?? bestHistory?.taxIncludedFee : undefined,
      commissionUSD: isNAccount
        ? bestHistory?.transactionCost !== undefined
          ? Math.abs(bestHistory.transactionCost)
          : getNOptionStandardCommissionUSD(contracts, standardNOptionCommissionUSD)
        : undefined,
      commissionSource: isNAccount ? (bestHistory?.transactionCost !== undefined ? (bestHistory.transactionCostSource === "derived_same_currency_booked_difference" ? "saxo_derived_same_currency_booked_difference" : "saxo_actual") : "saxo_ticket_confirmed_standard") : undefined,
      referenceFxRateJPY: isNAccount ? undefined : bestHistory?.exchangeRate ?? selected?.referenceFxRateJPY ?? selected?.fxRateJPY,
      inputMode: isNAccount ? "USD_EXECUTION_CALC" : "P_JPY_BROKER_STATEMENT",
      source: "saxo_api_estimate",
      saxoSourceType: "current_position",
      historyCompletionStatus: mapOpeningExecutionHistoryStatusToEntryCompletionStatus(opening.historyStatus),
      historyCandidateIds: historyMatches.map((match) => match.item.id),
      sourceTradeDate: bestHistory?.tradeDate,
      executionTimeUtc: opening.executionTimeUtc?.source === "position" ? opening.executionTimeUtc.value : undefined,
      canonicalTradeDate: opening.executionTimeUtc?.source === "position" ? formatTokyoDate(opening.executionTimeUtc.value) : undefined,
      saxoPositionId: position.positionId ?? position.id,
      saxoOrderId: bestHistory?.orderId,
      saxoTicketId: bestHistory?.ticketId,
      saxoUic: position.uic,
      confirmed: false,
    };
    const finalizedDraftExecution = { ...draftExecution, memo: buildOpeningEntryMemo(draftExecution, isNAccount) };
    const simulation: TradeSimulation = {
      id: `saxo-position-draft-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      status: "open",
      name: `${ticker || "Saxo建玉候補"} / API取込下書き`,
      ticker,
      underlyingName: position.underlyingName ?? "",
      strategyType: position.side === "long"
        ? position.optionType === "put"
          ? "long_put"
          : "long_call"
        : position.optionType === "put"
          ? "short_put"
          : "covered_call",
      currentPriceUSD: position.currentPrice ?? position.currentStockPrice ?? 0,
      fxRateJPY: selected?.fxRateJPY ?? 0,
      accountCode,
      accountEnvironment: isNAccount ? "PROD_N_USD_SETTLEMENT" : activeWorkspace === "demo" ? "DEMO_JPY_BASE" : "PROD_P_JPY_SETTLEMENT",
      entryDate,
      expiryDate,
      dte,
      accountCurrency: isNAccount ? "USD" : "JPY",
      referenceFxRateJPY: isNAccount ? undefined : selected?.referenceFxRateJPY ?? selected?.fxRateJPY ?? 0,
      stockPosition: {
        shares: 0,
        averageCostUSD: position.averageOpenPrice ?? 0,
        denominatorPriceMode: "current_price",
      },
      optionLegs: [
        {
          id: legId,
          type: position.optionType,
          side: position.side === "long" ? "buy" : "sell",
          strikeUSD: position.strike ?? 0,
          premiumUSD: position.premiumOpenPrice ?? position.currentOptionPrice ?? 0,
          quantity,
          contractSize: position.contractSize,
          expiryDate,
          isCovered: position.optionType === "call",
          putIntent: position.optionType === "put" ? "accept_assignment" : undefined,
          assignmentPolicy: "unknown",
          marketPriceUSD: position.currentOptionPrice,
          brokerSymbol: position.instrumentCode ?? bestHistory?.instrumentCode ?? bestHistory?.symbol,
        },
      ],
      optionEntryExecutions: [
        finalizedDraftExecution,
      ],
      optionCloseExecutions: [],
      brokerMarginJPY: 0,
      brokerMarginUSD: 0,
      marginBufferMultiplier: settings.defaultMarginBufferMultiplier,
      marginUsagePercent: 0,
      availableCashJPY: 0,
      denominatorMode: position.optionType === "put" ? "cash_secured" : "stock_plus_margin",
      taxProfileId: "japan_derivative_separate_tax_user_confirm",
      nisaExpectedAnnualReturnPct: settings.defaultNisaExpectedAnnualReturnPct,
      brokerCommissionUSD: DEFAULT_BROKER_COMMISSION_USD,
      beginnerMode: settings.beginnerMode,
      fixtureMeta: {
        source: activeWorkspace === "demo" ? "demo" : "live",
        isRealMoney: activeWorkspace !== "demo",
        broker: "SaxoBank",
        purpose: "development-fixture",
        createdAt: entryDate,
        notes: "Saxo API read-onlyの現在建玉候補から作成した下書きです。API取得値だけで正式確認済み扱いにはしません。",
        saxoAccountKey: position.accountKey,
        saxoPositionId: position.positionId ?? position.id,
        saxoInstrumentCode: position.instrumentCode ?? bestHistory?.instrumentCode ?? bestHistory?.symbol,
        saxoUic: position.uic,
      },
    };
    upsertSimulation(simulation);
    selectSimulation(simulation.id);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: "option-entry-executions", requestId: Date.now() });
    window.setTimeout(() => {
      document.getElementById("option-entry-executions")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
    setQuoteStatus(
      getOpeningEntryStatusMessage(finalizedDraftExecution, isNAccount),
    );
  };

  const createSyntheticForwardFromSaxoPositions = (pair: SaxoSyntheticForwardPair, historyItems: SaxoHistoryDiscoveryItem[] = saxoHistoryCandidates, openEditor = true, forceEntryConfirmation = false, reviewedMode?: "position_only" | "fills") => {
    const fillEvidence = resolveSaxoSyntheticForwardFillEvidence(pair, historyItems);
    if (reviewedMode === "position_only" || reviewedMode === "fills") {
      const existing = findSaxoSyntheticForwardSimulationForPair(pair, useOptionsStore.getState().simulations, fillEvidence.parentHistory?.orderId);
      const recoverableDraft = existing?.saxoSyntheticImport?.accountingStatus === "unmatched" || Boolean(existing && ["planned", "entry_confirmation"].includes(existing.status) && existing.fixtureMeta?.broker === "SaxoBank");
      const canUpdate = reviewedMode === "fills" && recoverableDraft && existing && pair.callPosition.uic !== undefined && pair.putPosition.uic !== undefined &&
        !existing.entryDate && !existing.optionEntryExecutions?.length && !existing.optionCloseExecutions?.length && existing.optionLegs.length === 2 && existing.optionLegs.every(leg => leg.premiumUSD === undefined || leg.premiumUSD === null) &&
        existing.optionLegs.some(leg => leg.type === "call" && leg.side === "buy" && leg.saxoAccountKey === pair.accountKey && leg.saxoPositionId === (pair.callPosition.positionId ?? pair.callPosition.id) && leg.saxoUic === pair.callPosition.uic && leg.strikeUSD === pair.strike && leg.expiryDate === pair.expiry && leg.quantity === pair.quantity) &&
        existing.optionLegs.some(leg => leg.type === "put" && leg.side === "sell" && leg.saxoAccountKey === pair.accountKey && leg.saxoPositionId === (pair.putPosition.positionId ?? pair.putPosition.id) && leg.saxoUic === pair.putPosition.uic && leg.strikeUSD === pair.strike && leg.expiryDate === pair.expiry && leg.quantity === pair.quantity);
      const conflicts = findSyntheticOpeningConflicts(pair, [...fillEvidence.callHistories, ...fillEvidence.putHistories], useOptionsStore.getState().simulations, canUpdate ? existing?.id : undefined);
      if (conflicts.length) {
        if (conflicts.length === 1) selectSimulation(conflicts[0]);
        setQuoteStatus(conflicts.length === 1 ? "同じ脚の正式記録または照合が必要な既存記録があります。元の記録を確認してください。新規作成はしていません。" : "同じ脚に該当する既存記録が複数あります。元の記録を確認してください。新規作成はしていません。");
        return;
      }
      if (existing && !canUpdate) { selectSimulation(existing.id); setQuoteStatus("同じ二脚の記録があるため新規作成・上書きをしませんでした。"); return; }
      const asOf = [pair.callPosition.fetchedAt, pair.putPosition.fetchedAt].filter(Boolean).sort().at(-1) ?? "";
      if (!Number.isFinite(Date.parse(asOf)) || !pair.accountKey || !pair.ticker || !Number.isInteger(pair.quantity) || pair.quantity <= 0 || !Number.isFinite(pair.strike) || pair.strike <= 0 || !isValidCalendarDate(pair.expiry) || pair.callPosition.accountKey !== pair.accountKey || pair.putPosition.accountKey !== pair.accountKey || !pair.callPosition.underlyingIdentity || pair.callPosition.underlyingIdentity !== pair.putPosition.underlyingIdentity) {
        setQuoteStatus("二脚の口座・原資産・数量・満期・取得時刻を一意に確認できないため、保存していません。"); return;
      }
      const allFills = [...fillEvidence.callHistories, ...fillEvidence.putHistories];
      const directFills = reviewedMode === "fills" && hasReviewedSyntheticAccountingEvidence(pair, fillEvidence);
      if (reviewedMode === "fills" && !directFills) { setQuoteStatus("両脚の開始約定・通貨・費用の出所または契約倍率を確認できないため保存しませんでした。"); return; }
      const id = existing?.id ?? `saxo-synthetic-${pair.callPosition.positionId ?? pair.callPosition.id}-${pair.putPosition.positionId ?? pair.putPosition.id}`;
      const callId = existing?.optionLegs.find(leg => leg.type === "call" && leg.side === "buy")?.id ?? `${id}-call`;
      const putId = existing?.optionLegs.find(leg => leg.type === "put" && leg.side === "sell")?.id ?? `${id}-put`;
      const average = (items: SaxoHistoryDiscoveryItem[]) => items.reduce((sum, item) => sum + item.price! * Math.abs(item.quantity!), 0) / items.reduce((sum, item) => sum + Math.abs(item.quantity!), 0);
      const entryDate = directFills ? allFills.map(item => item.tradeDate!).sort()[0] : "";
      const simulation = {
        id, status: "open", name: `${pair.ticker} Synthetic Forward / ${directFills ? "開始実績確認済み" : "開始実績未照合"}`, ticker: pair.ticker,
        underlyingName: pair.callPosition.underlyingName ?? pair.putPosition.underlyingName ?? "", strategyType: "synthetic_forward",
        currentPriceUSD: [pair.callPosition.currentStockPrice, pair.putPosition.currentStockPrice].find(value => value !== undefined && Number.isFinite(value) && value > 0),
        fxRateJPY: undefined, accountCode: pair.accountCode, accountEnvironment: pair.accountCode === "N" ? "PROD_N_USD_SETTLEMENT" : activeWorkspace === "demo" ? "DEMO_JPY_BASE" : "PROD_P_JPY_SETTLEMENT",
        entryDate, expiryDate: pair.expiry, dte: directFills ? Math.ceil((Date.parse(`${pair.expiry}T00:00:00Z`) - Date.parse(`${entryDate}T00:00:00Z`)) / 86400000) : undefined, accountCurrency: pair.accountCode === "N" ? "USD" : "JPY", stockPosition: null,
        optionLegs: [
          { id: callId, type: "call", side: "buy", strikeUSD: pair.strike, premiumUSD: directFills ? average(fillEvidence.callHistories) : undefined, quantity: pair.quantity, contractSize: pair.callPosition.contractSize, contractSizeSourceField: pair.callPosition.contractSizeSourceField, expiryDate: pair.expiry, assignmentPolicy: "unknown", brokerSymbol: pair.callPosition.instrumentCode, saxoAccountKey: pair.accountKey, saxoPositionId: pair.callPosition.positionId ?? pair.callPosition.id, saxoUic: pair.callPosition.uic },
          { id: putId, type: "put", side: "sell", strikeUSD: pair.strike, premiumUSD: directFills ? average(fillEvidence.putHistories) : undefined, quantity: pair.quantity, contractSize: pair.putPosition.contractSize, contractSizeSourceField: pair.putPosition.contractSizeSourceField, expiryDate: pair.expiry, assignmentPolicy: "unknown", brokerSymbol: pair.putPosition.instrumentCode, saxoAccountKey: pair.accountKey, saxoPositionId: pair.putPosition.positionId ?? pair.putPosition.id, saxoUic: pair.putPosition.uic },
        ],
        optionEntryExecutions: directFills ? [...fillEvidence.callHistories.map(item => ({ item, legId: callId, position: pair.callPosition })), ...fillEvidence.putHistories.map(item => ({ item, legId: putId, position: pair.putPosition }))].map(({ item, legId, position }) => ({ id: `saxo-entry-${item.brokerHistoryId ?? item.tradeId ?? item.id}`, legId, tradeDate: item.tradeDate!, contracts: Math.abs(item.quantity!), fillPriceUSD: item.price!, settlementCurrency: pair.accountCode === "N" ? "USD" : "JPY", commissionUSD: pair.accountCode === "N" ? Math.abs(item.transactionCost!) : undefined, commissionSource: pair.accountCode === "N" ? item.transactionCostSource === "direct" ? "saxo_actual" : "saxo_derived_same_currency_booked_difference" : undefined, brokerBookedAmountJPY: pair.accountCode === "P" ? item.bookedAmountAccountCurrency : undefined, brokerPremiumJPY: pair.accountCode === "P" ? item.premiumAmount : undefined, brokerTransactionCostJPY: pair.accountCode === "P" ? Math.abs(item.transactionCost!) : undefined, inputMode: pair.accountCode === "N" ? "USD_EXECUTION_CALC" : "P_JPY_BROKER_STATEMENT", source: "saxo_api_estimate", saxoSourceType: "history", historyCompletionStatus: "matched", historyCandidateIds: item.relatedCandidateKeys?.length ? item.relatedCandidateKeys : [item.id], saxoPositionId: position.positionId ?? position.id, saxoUic: position.uic, confirmed: true })) : [], optionCloseExecutions: [], brokerMarginJPY: undefined, referenceFxRateJPY: undefined,
        marginBufferMultiplier: settings.defaultMarginBufferMultiplier, denominatorMode: "cash_secured", taxProfileId: "japan_derivative_separate_tax_user_confirm", nisaExpectedAnnualReturnPct: settings.defaultNisaExpectedAnnualReturnPct, beginnerMode: settings.beginnerMode,
        saxoSyntheticImport: { source: "Saxo.PositionView", positionAsOf: asOf, accountingStatus: directFills ? "matched" : "unmatched", reason: directFills ? undefined : "現在保有のみ保存。開始約定は未照合です。" },
        fixtureMeta: { source: activeWorkspace === "demo" ? "demo" : "live", isRealMoney: activeWorkspace !== "demo", broker: "SaxoBank", purpose: "development-fixture", createdAt: asOf, notes: directFills ? "利用者が確認した脚別開始実績を保存しました。" : "現在保有を保存。開始実績は未照合です。", saxoAccountKey: pair.accountKey },
      } as unknown as TradeSimulation;
      const reviewed = existing && canUpdate ? { ...existing, status: "open" as const, name: existing.name === `${pair.ticker} Synthetic Forward / 開始実績未照合` ? simulation.name : existing.name, fixtureMeta: existing.fixtureMeta?.notes === "現在保有を保存。開始実績は未照合です。" ? { ...existing.fixtureMeta, notes: "利用者が確認した脚別開始実績を保存しました。" } : existing.fixtureMeta, entryDate: simulation.entryDate, dte: simulation.dte, optionLegs: simulation.optionLegs.map(leg => ({ ...existing.optionLegs.find(old => old.id === leg.id)!, premiumUSD: leg.premiumUSD })), optionEntryExecutions: simulation.optionEntryExecutions, saxoSyntheticImport: simulation.saxoSyntheticImport } : simulation;
      if (directFills && (!selected || selected.saxoSyntheticImport?.accountingStatus === "unmatched")) setKeepSaxoHistoryView(true);
      const result = existing && canUpdate ? useOptionsStore.getState().commitSaxoSyntheticReview(activeWorkspace, existing, reviewed) : useOptionsStore.getState().commitSaxoSyntheticPosition(activeWorkspace, reviewed);
      if (!result.ok) { setQuoteStatus(result.reason ?? "現在保有を保存できませんでした。"); return; }
      setIsEditorOpen(false);
      setQuoteStatus(directFills ? "両脚の約定と費用の出所を確認して記録しました。" : "現在保有を開始実績未照合として記録しました。日付・価格・費用を推定せず、損益には含めません。");
      return;
    }
    setQuoteStatus("取得した二脚を確認し、保存方法を選択してください。未確認の開始値は保存しません。");
  };

  const linkSaxoPositionToExistingSimulation = (
    position: SaxoApiPositionSnapshot,
    target: TradeSimulation,
    historyItems: SaxoHistoryDiscoveryItem[] = saxoHistoryCandidates,
    historyFetchState: OpeningHistoryFetchState = saxoHistoryFetchState,
  ): boolean => {
    if (position.kind !== "option" || (position.optionType !== "put" && position.optionType !== "call")) {
      setQuoteStatus("Saxoの米国株オプション建玉だけを既存建玉へ紐づけできます。");
      return false;
    }
    const saxoSide = position.side === "long" ? "buy" : position.side === "short" ? "sell" : undefined;
    if (!saxoSide) {
      setQuoteStatus("Saxo建玉の売買方向を判定できないため、既存建玉へ紐づけできません。");
      return false;
    }
    const normalizedPositionAccountCode = position.accountAssignment === "P" || position.accountAssignment === "N"
      ? position.accountAssignment
      : target.accountCode;
    const normalizedPosition = position.accountAssignment === normalizedPositionAccountCode
      ? position
      : { ...position, accountAssignment: normalizedPositionAccountCode };
    const targetLeg =
      target.optionLegs.find((leg) => leg.type === normalizedPosition.optionType && leg.side === saxoSide) ??
      target.optionLegs.find((leg) => leg.type === normalizedPosition.optionType) ??
      target.optionLegs[0];
    if (!targetLeg) {
      setQuoteStatus("紐づけ先のオプション脚が見つかりません。建玉入力のオプション脚を確認してください。");
      return false;
    }

    const historyMatches = findEntryHistoryMatches(normalizedPosition, historyItems);
    const opening = resolveOpeningExecution(normalizedPosition, historyMatches, historyFetchState);
    const bestHistory = resolveEntryHistoryEvidence(historyMatches).item;
    const existingEntry = (target.optionEntryExecutions ?? []).find((execution) => execution.legId === targetLeg.id);
    const actualExpiry = normalizedPosition.expiry ?? targetLeg.expiryDate ?? target.expiryDate;
    const actualStrike = normalizedPosition.strike ?? targetLeg.strikeUSD;
    const actualPremium = bestHistory?.price ?? normalizedPosition.premiumOpenPrice ?? normalizedPosition.currentOptionPrice ?? targetLeg.premiumUSD;
    const actualQuantity =
      bestHistory?.quantity !== undefined
        ? Math.max(1, Math.abs(bestHistory.quantity))
        : normalizedPosition.quantity !== undefined
          ? Math.max(1, Math.abs(normalizedPosition.quantity))
          : targetLeg.quantity;
    // ExecutionTimeOpen is not a trade-date substitute.  A new entry stays
    // unconfirmed until a matching history trade date or manual ticket date
    // exists.
    const actualTradeDate = bestHistory?.tradeDate ?? existingEntry?.tradeDate ?? "";
    const accountCode = normalizedPositionAccountCode;
    const isNAccount = accountCode === "N";
    const optionType = normalizedPosition.optionType === "put" || normalizedPosition.optionType === "call"
      ? normalizedPosition.optionType
      : targetLeg.type;
    const hasManualTradeDate = existingEntry?.openingFieldSources?.tradeDate === "manual";
    const hasTradeDateConflict = Boolean(
      hasManualTradeDate && bestHistory?.tradeDate && existingEntry?.tradeDate && bestHistory.tradeDate !== existingEntry.tradeDate,
    );
    const diffs = describeSaxoPositionLinkDiffs(normalizedPosition, target, targetLeg, actualPremium, actualQuantity);
    const historyTicker = bestHistory
      ? resolveSaxoHistoryUnderlyingSymbol(bestHistory) ?? normalizeTicker(bestHistory.symbol ?? bestHistory.instrumentCode ?? "")
      : "";
    const resolvedTicker = resolveSaxoPositionSymbol(normalizedPosition, simulations) || historyTicker || target.ticker;
    const updatedLeg: OptionLeg = {
      ...targetLeg,
      type: optionType,
      side: saxoSide,
      strikeUSD: actualStrike,
      premiumUSD: actualPremium,
      quantity: actualQuantity,
      expiryDate: actualExpiry,
      isCovered: optionType === "call" ? true : targetLeg.isCovered,
      marketPriceUSD: normalizedPosition.currentOptionPrice ?? targetLeg.marketPriceUSD,
      brokerSymbol: normalizedPosition.instrumentCode ?? bestHistory?.instrumentCode ?? bestHistory?.symbol ?? targetLeg.brokerSymbol,
    };
    const mergedEntryExecutionBase: OptionEntryExecution = {
      ...existingEntry,
      id: `saxo-entry-${normalizedPosition.id}-${Date.now()}`,
      legId: targetLeg.id,
      tradeDate: hasManualTradeDate ? existingEntry!.tradeDate : actualTradeDate,
      contracts: actualQuantity,
      fillPriceUSD: actualPremium,
      settlementCurrency: isNAccount ? "USD" : "JPY",
      brokerBookedAmountJPY: !isNAccount ? existingEntry?.brokerBookedAmountJPY : undefined,
      brokerPremiumJPY: !isNAccount ? existingEntry?.brokerPremiumJPY : undefined,
      brokerTransactionCostJPY: !isNAccount ? existingEntry?.brokerTransactionCostJPY : undefined,
      brokerCurrencyConversionCostJPY: !isNAccount ? existingEntry?.brokerCurrencyConversionCostJPY : undefined,
      brokerTotalTransactionCostJPY: !isNAccount ? existingEntry?.brokerTotalTransactionCostJPY : undefined,
      brokerFeeJPY: !isNAccount ? bestHistory?.feeAmount : undefined,
      brokerExchangeFeeJPY: !isNAccount ? bestHistory?.exchangeFee : undefined,
      brokerOtherTransactionCostJPY: !isNAccount ? existingEntry?.brokerOtherTransactionCostJPY : undefined,
      brokerExchangeRateJPY: !isNAccount ? existingEntry?.brokerExchangeRateJPY : undefined,
      brokerTaxIncludedFeeJPY: !isNAccount ? bestHistory?.taxIncludedFee : undefined,
      commissionUSD: isNAccount
        ? bestHistory?.transactionCost !== undefined
          ? Math.abs(bestHistory.transactionCost)
          : getNOptionStandardCommissionUSD(actualQuantity, standardNOptionCommissionUSD)
        : undefined,
      commissionSource: isNAccount ? (bestHistory?.transactionCost !== undefined ? (bestHistory.transactionCostSource === "derived_same_currency_booked_difference" ? "saxo_derived_same_currency_booked_difference" : "saxo_actual") : "saxo_ticket_confirmed_standard") : undefined,
      referenceFxRateJPY: bestHistory?.exchangeRate ?? target.referenceFxRateJPY ?? target.fxRateJPY ?? selected?.referenceFxRateJPY ?? selected?.fxRateJPY,
      inputMode: isNAccount ? "USD_EXECUTION_CALC" : "P_JPY_BROKER_STATEMENT",
      source: "saxo_api_estimate",
      saxoSourceType: "current_position",
      historyCompletionStatus: hasTradeDateConflict
        ? "source_conflict"
        : existingEntry?.confirmed
        ? (existingEntry.historyCompletionStatus ?? "matched")
        : mapOpeningExecutionHistoryStatusToEntryCompletionStatus(opening.historyStatus),
      openingFieldSources: existingEntry?.openingFieldSources,
      openingFieldEvidence: existingEntry?.openingFieldEvidence,
      historyCandidateIds: historyMatches.map((match) => match.item.id),
      sourceTradeDate: bestHistory?.tradeDate,
      executionTimeUtc: opening.executionTimeUtc?.source === "position" ? opening.executionTimeUtc.value : existingEntry?.executionTimeUtc,
      canonicalTradeDate: opening.executionTimeUtc?.source === "position" ? formatTokyoDate(opening.executionTimeUtc.value) : existingEntry?.canonicalTradeDate,
      saxoPositionId: normalizedPosition.positionId ?? normalizedPosition.id,
      saxoOrderId: bestHistory?.orderId ?? existingEntry?.saxoOrderId,
      saxoTicketId: bestHistory?.ticketId ?? existingEntry?.saxoTicketId,
      saxoUic: normalizedPosition.uic ?? existingEntry?.saxoUic,
      confirmed: existingEntry?.confirmed ?? false,
    };
    const entryExecution = existingEntry?.confirmed || isNAccount
      ? {
          ...mergedEntryExecutionBase,
          memo:
            diffs.length > 0
              ? `入力元: Saxo現在建玉。注文前入力との差分: ${diffs.join("、")}。正式保存時はSaxo実約定値を優先します。`
              : "入力元: Saxo現在建玉。正式保存時はSaxo実約定値を優先します。",
        }
      : {
          ...mergeOpeningExecutionIntoEntryExecution(mergedEntryExecutionBase, opening),
          memo: buildOpeningEntryMemo(mergeOpeningExecutionIntoEntryExecution(mergedEntryExecutionBase, opening), false),
        };
    const nextEntryExecutions = existingEntry?.confirmed ? (target.optionEntryExecutions ?? []) : [...(target.optionEntryExecutions ?? []).filter((execution) => execution.legId !== targetLeg.id), entryExecution];
    const dte = Math.max(0, Math.ceil((Date.parse(actualExpiry) - Date.parse(actualTradeDate)) / 86400000));
    const nextSimulation: TradeSimulation = {
      ...target,
      status: "open",
      strategyType: normalizedPosition.side === "long"
        ? optionType === "put"
          ? "long_put"
          : "long_call"
        : optionType === "put"
          ? "short_put"
          : "covered_call",
      ticker: resolvedTicker,
      underlyingName: target.underlyingName || normalizedPosition.underlyingName || resolvedTicker,
      accountCode,
      accountEnvironment: isNAccount ? "PROD_N_USD_SETTLEMENT" : accountCode === "P" ? "PROD_P_JPY_SETTLEMENT" : target.accountEnvironment,
      accountCurrency: isNAccount ? "USD" : "JPY",
      entryDate: actualTradeDate,
      expiryDate: actualExpiry,
      dte,
      optionLegs: target.optionLegs.map((leg) => (leg.id === targetLeg.id ? updatedLeg : leg)),
      optionEntryExecutions: nextEntryExecutions,
      referenceFxRateJPY: bestHistory?.exchangeRate ?? target.referenceFxRateJPY ?? target.fxRateJPY,
      fixtureMeta: {
        ...(target.fixtureMeta ?? {
          source: activeWorkspace === "demo" ? "demo" : "live",
          isRealMoney: activeWorkspace !== "demo",
          broker: "SaxoBank",
          purpose: "development-fixture",
          createdAt: actualTradeDate,
          notes: "",
        }),
        notes: "Saxo API read-onlyの約定済み現在建玉と注文前建玉を紐づけました。正式確認前に3-Aで内容確認が必要です。",
        saxoAccountKey: normalizedPosition.accountKey,
        saxoPositionId: normalizedPosition.positionId ?? normalizedPosition.id,
        saxoInstrumentCode: normalizedPosition.instrumentCode ?? bestHistory?.instrumentCode ?? bestHistory?.symbol,
        saxoUic: normalizedPosition.uic,
      },
    };
    upsertSimulation(nextSimulation);
    selectSimulation(nextSimulation.id);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: "option-entry-executions", requestId: Date.now() + Math.random() });
    window.setTimeout(() => {
      document.getElementById("option-entry-executions")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
    setQuoteStatus(
      diffs.length > 0
        ? `Saxo実約定値で注文前建玉を更新しました。差分: ${diffs.join("、")}。3-Aで確認して正式保存してください。`
        : "Saxo実約定値で注文前建玉を更新しました。3-Aで確認して正式保存してください。",
    );
    return true;
  };

  const getSaxoStockTransferShares = (position: SaxoApiPositionSnapshot) => {
    const value = position.shareQuantity ?? position.quantity;
    return value !== undefined && Number.isFinite(value) ? Math.abs(value) : 0;
  };
  const getSaxoStockTransferAveragePrice = (position: SaxoApiPositionSnapshot) => {
    const value = position.averageOpenPrice ?? position.currentStockPrice ?? position.currentPrice;
    return value !== undefined && Number.isFinite(value) ? value : undefined;
  };
  const normalizeStockTransferTicker = (value?: string) => {
    if (!value) return "";
    const normalized = value.trim().toUpperCase();
    const saxoOptionMatch = normalized.match(/^([A-Z.]+)\//);
    if (saxoOptionMatch?.[1]) return saxoOptionMatch[1];
    return normalizeTicker(normalized);
  };
  const findSaxoNStockPosition = (ticker: string, shares?: number, averageCostUSD?: number) => {
    const normalizedTicker = normalizeStockTransferTicker(ticker);
    const stockPositions = saxoPositionCandidates.filter((position) => position.kind === "stock" && position.accountAssignment === "N");
    const scored = stockPositions
      .map((position) => {
        let score = 0;
        const positionTicker = normalizeStockTransferTicker(position.symbol ?? position.underlyingName ?? position.instrumentCode);
        if (normalizedTicker && positionTicker && normalizedTicker === positionTicker) score += 4;
        const positionShares = getSaxoStockTransferShares(position);
        if (shares !== undefined && positionShares > 0 && Math.abs(positionShares - shares) <= 0.0001) score += 3;
        const positionAverage = getSaxoStockTransferAveragePrice(position);
        if (averageCostUSD !== undefined && positionAverage !== undefined && Math.abs(positionAverage - averageCostUSD) <= 0.05) score += 2;
        if (!positionTicker && shares !== undefined && positionShares > 0 && Math.abs(positionShares - shares) <= 0.0001) score += 1;
        return { position, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored[0]?.position;
  };
  const createNStockEvaluation = (params: {
    ticker: string;
    shares: number;
    averageCostUSD: number;
    appCurrentPriceUSD?: number;
    fxRateJPY?: number;
    saxoPosition?: SaxoApiPositionSnapshot;
  }) =>
    calculateStockHoldingEvaluation({
      ticker: params.ticker,
      shares: params.shares,
      averageCostUSD: params.averageCostUSD,
      appCurrentPriceUSD: params.appCurrentPriceUSD,
      fxRateJPY: params.fxRateJPY,
      saxoPosition: params.saxoPosition
        ? {
            currentPrice: params.saxoPosition.currentPrice,
            currentStockPrice: params.saxoPosition.currentStockPrice,
            marketValue: params.saxoPosition.marketValue,
            unrealizedPnl: params.saxoPosition.unrealizedPnl,
            fetchedAt: params.saxoPosition.fetchedAt,
          }
        : undefined,
    });
  const findPnStockTransferSourceSimulation = (position: SaxoApiPositionSnapshot, sourceSimulationId?: string) => {
    const latestState = useOptionsStore.getState();
    const latestSimulations = latestState.simulations;
    if (sourceSimulationId) {
      const byId = latestSimulations.find((simulation) => simulation.id === sourceSimulationId);
      if (byId) return byId;
    }
    const shares = getSaxoStockTransferShares(position);
    const averagePrice = getSaxoStockTransferAveragePrice(position);
    const positionTicker = normalizeStockTransferTicker(position.symbol ?? position.underlyingName ?? position.instrumentCode);
    const matches = latestSimulations.filter((simulation) => {
      const acquisition = simulation.stockAcquisition;
      if (simulation.status !== "assigned") return false;
      if (simulation.accountEnvironment !== "PROD_P_JPY_SETTLEMENT") return false;
      if (!acquisition?.enabled) return false;
      if (acquisition.accountEnvironment !== "PROD_P_JPY_SETTLEMENT") return false;
      if (!Number.isFinite(acquisition.shares) || Math.abs(acquisition.shares - shares) > 0.0001) return false;
      if (averagePrice !== undefined && Math.abs(acquisition.priceUSD - averagePrice) > 0.05) return false;
      const simulationTicker = normalizeStockTransferTicker(simulation.ticker);
      if (positionTicker && simulationTicker && positionTicker !== simulationTicker) return false;
      return true;
    });
    return matches.length === 1 ? matches[0] : undefined;
  };
  const createStockTransferFromSaxoPosition = (position: SaxoApiPositionSnapshot, sourceSimulationId?: string): boolean => {
    if (position.kind !== "stock" || position.accountAssignment !== "N") {
      setQuoteStatus("このSaxo建玉はN口座現物株ではないため、P→N株式移管として記録できません。");
      return false;
    }
    if (!hasVerifiedSaxoTransferEvidence()) {
      setQuoteStatus("P口座からN口座への移管を裏付ける入出庫明細等が未確認です。現物保有は変更せず、根拠を確認してください。");
      return false;
    }
    const sourceSimulation = findPnStockTransferSourceSimulation(position, sourceSimulationId);
    if (!sourceSimulation?.stockAcquisition?.enabled) {
      setQuoteStatus("対応するP口座の権利行使済み建玉が見つかりません。6-A現物株取得を確認してから移管記録を作成してください。");
      return false;
    }
    const shares = getSaxoStockTransferShares(position);
    const averagePrice = getSaxoStockTransferAveragePrice(position) ?? sourceSimulation.stockAcquisition.priceUSD;
    const existingTransfer = useOptionsStore
      .getState()
      .stockTransfers.some((transfer) =>
        transfer.sourceSimulationId === sourceSimulation.id &&
        transfer.toAccountCode === "N" &&
        Math.abs(transfer.shares - shares) <= 0.0001,
      );
    selectSimulation(sourceSimulation.id);
    setActiveView("positions");
    if (existingTransfer) {
      setIsEditorOpen(false);
      setQuoteStatus("このP→N株式移管はすでに記録済みです。N口座ホイールで株式保有を確認してください。");
      return false;
    }
    const sourceForTransfer: TradeSimulation = {
      ...sourceSimulation,
      stockPosition: {
        shares,
        averageCostUSD: averagePrice,
        denominatorPriceMode: sourceSimulation.stockPosition?.denominatorPriceMode ?? "average_cost",
        customDenominatorPriceUSD: sourceSimulation.stockPosition?.customDenominatorPriceUSD,
        canSellAtStrike: sourceSimulation.stockPosition?.canSellAtStrike,
      },
    };
    upsertSimulation(sourceForTransfer);
    createStockTransferFromSimulation(sourceForTransfer);
    setIsEditorOpen(false);
    openWheelManagement(sourceForTransfer.ticker);
    setQuoteStatus("P→N株式移管を記録しました。次は「N口座ホイールを確認」で、N株式保有になっていることを確認してください。確認後、JSONバックアップを保存してください。");
    return true;
  };
  const selectAndOpenEditor = (id: string) => {
    const targetSimulation = simulations.find((simulation) => simulation.id === id);
    setJournalFocusSimulationId(null);
    selectSimulation(id);
    setIsEditorOpen(true);
    // A historical annual-return issue is resolved by reviewing the already
    // saved 3-A evidence, not by creating a new position or returning the
    // simulation to an unconfirmed state.  The previous edit action only
    // changed selection, leaving the editor below the viewport.
    if (targetSimulation && ["closed", "assigned", "expired"].includes(targetSimulation.status)) {
      setPositionFocusSimulationId(null);
      setEditorFocusRequest({ anchorId: "option-entry-executions", requestId: Date.now() + Math.random() });
    }
  };
  const openSimulationEditorAt = (id: string, anchorId = "simulation-editor", options?: { journalFocus?: boolean }) => {
    const targetSimulation = simulations.find((simulation) => simulation.id === id);
    if (targetSimulation && anchorId === "option-entry-executions" && (targetSimulation.optionEntryExecutions ?? []).length === 0) {
      const entryDrafts = targetSimulation.optionLegs
        .map((leg) => createOptionEntryExecutionDraft({ simulation: targetSimulation, leg, standardCommissionUSD: standardNOptionCommissionUSD }));
      if (entryDrafts.length > 0) {
        upsertSimulation({
          ...targetSimulation,
          optionEntryExecutions: entryDrafts,
        });
      }
    }
    selectSimulation(id);
    setIsEditorOpen(true);
    setJournalFocusSimulationId(options?.journalFocus ? id : null);
    setEditorFocusRequest({ anchorId, requestId: Date.now() + Math.random() });
  };
  const openSyntheticForwardDashboard = (id: string) => {
    setActiveView("positions");
    setJournalFocusSimulationId(null);
    selectSimulation(id);
    setIsEditorOpen(false);
    window.setTimeout(() => document.getElementById("position-dashboard")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const openEntryRationaleJournal = (id: string) => {
    setActiveView("positions");
    openSimulationEditorAt(id, "entry-rationale-journal", { journalFocus: true });
  };
  type SaxoHistoryDraftResult = {
    simulationId?: string;
    closeExecutionId?: string;
    errorMessage?: string;
    diagnostics?: string;
    warningMessage?: string;
  };
  const findSaxoHistoryTargetSimulation = (item: SaxoHistoryDiscoveryItem, historyTarget: ReturnType<typeof getSaxoHistoryCandidateTarget>) => {
    if (historyTarget === "unknown") return undefined;
    if (historyTarget === "stock_settlement") return undefined;
    const latestState = useOptionsStore.getState();
    // A merged OA+report candidate retains OA as its display primary, but its
    // explicit report close must use the ordinary contract matcher instead of
    // the PositionId-only OA path.
    if (item.kind === "order_activity" && !item.hasExplicitCloseEvidence && historyTarget === "close") {
      return resolveOrderActivityCloseMatch(item, latestState.simulations);
    }
    return resolveSaxoHistoryOptionLegMatch(
      latestState.simulations,
      item,
      historyTarget,
      latestState.selectedSimulationId,
      { allowCloseAccountMismatch: historyTarget === "close" },
    );
  };

  const findSaxoStockSettlementTargetSimulation = (item: SaxoHistoryDiscoveryItem): { simulation?: TradeSimulation; errorMessage?: string } => {
    const latestState = useOptionsStore.getState();
    return resolveSaxoStockSettlementTargetSimulation({
      item,
      simulations: latestState.simulations,
      stockTransfers: latestState.stockTransfers,
      wheelCycles: latestState.wheelCycles,
      selectedSimulationId: latestState.selectedSimulationId,
    });
  };

  const applySaxoStockSettlementDraftToSelectedSimulation = (item: SaxoHistoryDiscoveryItem): SaxoHistoryDraftResult => {
    const targetResult = findSaxoStockSettlementTargetSimulation(item);
    if (!targetResult.simulation) {
      const errorMessage = targetResult.errorMessage ?? "この株式売却履歴に対応する建玉が見つかりません。銘柄、N/P口座、株数を確認してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    const target = targetResult.simulation;
    const latestState = useOptionsStore.getState();
    const draft = buildSaxoStockSettlementDraft({
      item,
      target,
      stockTransfers: latestState.stockTransfers,
      fallbackDate: formatLocalDate(),
    });
    if (!draft.settlement) {
      const errorMessage = draft.errorMessage ?? "株式譲渡候補を作成できませんでした。株数、売却単価、または取得単価が未取得です。Saxo履歴とP→N移管記録を確認してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    upsertSimulation(applySaxoStockSettlementToSimulation(target, draft.settlement));
    setQuoteStatus("Saxo履歴から株式譲渡候補を作成しました。6-B. 株式譲渡記録で売却単価、取得単価、手数料を確認してください。");
    setActiveView("positions");
    selectSimulation(target.id);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: "stock-settlement-record", requestId: Date.now() + Math.random(), sourceTradeId: item.id });
    return { simulationId: target.id };
  };

  const applySaxoAssignmentDraftToSelectedSimulation = (
    item: SaxoHistoryDiscoveryItem,
    stockItem?: SaxoHistoryDiscoveryItem,
  ): SaxoHistoryDraftResult => {
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const stockKeys = stockItem ? getSaxoHistoryCandidateKeys(stockItem) : [];
    const primaryHistoryKey = getSaxoHistoryStableKey(item);
    const resolvedTarget = findSaxoHistoryTargetSimulation(item, "assignment");
    if (!resolvedTarget) {
      const mismatch = describeBestSaxoHistoryOptionLegMismatch(useOptionsStore.getState().simulations, item, "assignment");
      const errorMessage = "この権利行使履歴に厳密一致するP売り建玉が見つかりません。P/N口座、銘柄、Put/Call、権利行使価格、満期、数量を確認してください。";
      setQuoteStatus(`${errorMessage}${mismatch ? ` ${mismatch}` : ""}`);
      return { errorMessage, diagnostics: mismatch };
    }
    if (!stockItem) {
      const errorMessage = "権利行使に対応する現物株100株の買付履歴が見つかりません。Saxo履歴を再取得するか、6-Aへ手入力してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    const uniqueStockItem = findSaxoAssignmentStockAcquisitionItem(item, saxoHistoryCandidates);
    if (!uniqueStockItem || uniqueStockItem.id !== stockItem.id) {
      const errorMessage = "口座・銘柄・契約倍率・株数・単価・日付が一致する現物株履歴を一意に確認できません。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    const target = resolvedTarget.simulation;
    const existingAcquisition = target.stockAcquisition;
    const alreadyLinked =
      existingAcquisition?.enabled &&
      (historyKeys.includes(existingAcquisition.sourceCandidateId ?? "") ||
        historyKeys.includes(existingAcquisition.sourceTradeId ?? "") ||
        stockKeys.includes(existingAcquisition.sourceStockCandidateId ?? ""));
    const shares = stockItem.quantity === undefined ? undefined : Math.abs(stockItem.quantity);
    const priceUSD = stockItem.price;
    const acquisitionDate = stockItem.tradeDate;
    const accountEnvironment: TradeSimulation["accountEnvironment"] =
      target.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "PROD_N_USD_SETTLEMENT" : "PROD_P_JPY_SETTLEMENT";
    if (shares === undefined || !Number.isFinite(shares) || shares <= 0 || priceUSD === undefined || !Number.isFinite(priceUSD) || priceUSD <= 0 || !acquisitionDate) {
      const errorMessage = "権利行使候補を作成できませんでした。現物株履歴の株数・取得単価・取得日を確認してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    if (existingAcquisition?.enabled && existingAcquisition.confirmationStatus === "confirmed") {
      const errorMessage = "確認済みの株式取得記録があるため、候補で上書きしません。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    if (existingAcquisition?.enabled && (existingAcquisition.source !== "saxo_history" || !alreadyLinked)) {
      const errorMessage = "既存の株式取得記録と照合できないため、候補で上書きしません。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    const nextStockAcquisition = {
      enabled: true,
      acquisitionDate,
      shares,
      priceUSD,
      accountEnvironment,
      commissionUSD: existingAcquisition?.commissionUSD,
      commissionJPY: existingAcquisition?.commissionJPY,
      source: "saxo_history" as const,
      sourceCandidateId: primaryHistoryKey,
      sourceTradeId: item.id,
      sourceStockCandidateId: stockKeys[0] ?? stockItem.id,
      confirmationStatus: existingAcquisition?.confirmationStatus === "confirmed" ? "confirmed" as const : "pending" as const,
      memo: [
        "入力元: Saxo履歴候補（P売り権利行使）。通常の買戻し決済としては保存していません。",
        item.sourceIdMasked ? `オプション消滅履歴ID: ${item.sourceIdMasked}。` : "",
        stockItem.sourceIdMasked ? `現物株取得履歴ID: ${stockItem.sourceIdMasked}。` : "",
        "P口座取得株はP→N株式移管を記録するまでN口座ホイールには混ぜません。",
      ].filter(Boolean).join(""),
    };
    const nextSimulation: TradeSimulation = {
      ...target,
      stockAcquisition: alreadyLinked ? existingAcquisition : nextStockAcquisition,
    };
    if (!alreadyLinked) {
      const result = useOptionsStore.getState().commitSaxoAcquisition(activeWorkspace, target, nextSimulation);
      if (!result.ok) {
        const errorMessage = result.reason ?? "候補の保存に失敗しました。";
        setQuoteStatus(errorMessage);
        return { errorMessage };
      }
    }
    setQuoteStatus("Saxo履歴から権利行使候補を作成しました。6-A. 現物株の取得記録で株数と取得単価を確認してください。");
    setActiveView("positions");
    selectSimulation(target.id);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: "stock-acquisition-record", requestId: Date.now() + Math.random(), sourceTradeId: item.id });
    return { simulationId: target.id };
  };

  const applySaxoHistoryDraftToSelectedSimulation = (item: SaxoHistoryDiscoveryItem): SaxoHistoryDraftResult => {
    const historyTarget = getSaxoHistoryCandidateTargetForSimulations(item, useOptionsStore.getState().simulations);
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const primaryHistoryKey = getSaxoHistoryStableKey(item);
    if (historyTarget === "unknown") {
      const errorMessage = "この履歴候補は建玉開始か決済かを判定できません。売買区分と新規/決済区分をSaxo画面で確認し、必要な場合は手入力してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    if (historyTarget === "stock_settlement") {
      return applySaxoStockSettlementDraftToSelectedSimulation(item);
    }
    const resolvedTarget = findSaxoHistoryTargetSimulation(item, historyTarget);
    if (!resolvedTarget) {
      const mismatch = describeBestSaxoHistoryOptionLegMismatch(useOptionsStore.getState().simulations, item, historyTarget);
      const errorMessage = "この履歴候補に厳密一致する建玉が見つかりません。P/N口座、銘柄、Put/Call、権利行使価格、満期、数量を確認してください。";
      setQuoteStatus(`${errorMessage}${mismatch ? ` ${mismatch}` : ""}`);
      return { errorMessage, diagnostics: mismatch };
    }
    const target = resolvedTarget.simulation;
    const shortLeg = resolvedTarget.leg;
    if (!shortLeg) {
      const errorMessage = "履歴候補を反映できるオプション脚がありません。対象建玉を確認してください。";
      setQuoteStatus(errorMessage);
      return { errorMessage };
    }
    if (historyTarget === "assignment") {
      const stockItem = findSaxoAssignmentStockAcquisitionItem(item, saxoHistoryCandidates);
      return applySaxoAssignmentDraftToSelectedSimulation(item, stockItem);
    }
    if (historyTarget === "close") {
      const isOrderActivityOnly = item.kind === "order_activity" && item.accountingState === "pending";
      const existingExecution = (target.optionCloseExecutions ?? []).find(
        (execution) =>
          historyKeys.includes(execution.sourceCandidateId ?? "") ||
          historyKeys.includes(execution.sourceTradeId ?? "") ||
          isSaxoHistoryMatchingCloseExecution(target, shortLeg, execution, item),
      );
      if (!existingExecution) {
        const isN = target.accountEnvironment === "PROD_N_USD_SETTLEMENT";
        const draft = createOptionCloseExecutionDraft({
          simulation: target,
          leg: shortLeg,
          closePriceUSD: item.price,
          closeKind: "buyback",
        });
        const resolvedCommission = resolveSaxoHistoryCloseDraftCommission({ accountEnvironment: target.accountEnvironment, accountingPending: isOrderActivityOnly, transactionCost: item.transactionCost, draft });
        const baseExecution: OptionCloseExecution = {
          ...draft,
          closeDate: item.tradeDate ?? draft.closeDate,
          contracts: item.quantity !== undefined ? Math.max(1, Math.abs(item.quantity)) : draft.contracts,
          closePriceUSD: item.price ?? draft.closePriceUSD,
          settlementCurrency: target.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY",
          brokerBookedAmountJPY: !isOrderActivityOnly && !isN && item.accountCurrency === "JPY" ? item.bookedAmountAccountCurrency : undefined,
          brokerRealizedPnlJPY: !isOrderActivityOnly && !isN && item.accountCode === "P" && item.accountCurrency === "JPY" ? item.profitLossAccountCurrency : undefined,
          brokerTransactionCostJPY: !isOrderActivityOnly && !isN ? item.transactionCost : undefined,
          brokerPremiumJPY: !isOrderActivityOnly && !isN ? item.premiumAmount : undefined,
          brokerFeeJPY: !isOrderActivityOnly && !isN ? item.feeAmount : undefined,
          brokerExchangeFeeJPY: !isOrderActivityOnly && !isN ? item.exchangeFee : undefined,
          brokerExchangeRateJPY: !isOrderActivityOnly && !isN ? item.exchangeRate : undefined,
          brokerTaxIncludedFeeJPY: !isOrderActivityOnly && !isN ? item.taxIncludedFee : undefined,
          ...resolvedCommission,
          fxRateJPY: isOrderActivityOnly ? undefined : (item.exchangeRate ?? draft.fxRateJPY),
          source: isOrderActivityOnly ? "saxo_order_activity" as const : "saxo_history" as const,
          sourceCandidateId: primaryHistoryKey,
          sourceTradeId: item.id,
          targetPositionId: target.id,
          confirmationStatus: "pending" as const,
          ...(isOrderActivityOnly ? { executionEvidenceStatus: "detected" as const, accountingStatus: "pending" as const, activityIdentity: item.sourceIdMasked, activityTime: item.activityTime } : {}),
          memo: [
            `入力元: Saxo履歴候補。${item.sourceIdMasked ? `履歴ID: ${item.sourceIdMasked}。` : ""}正式保存前にSaxo履歴と照合してください。`,
            resolvedTarget.accountConfirmationWarning,
          ].filter(Boolean).join(""),
          confirmed: false,
        };
        const autofill = isN ? deriveSaxoHistoryRealizedPnlAutofill(target, baseExecution) : undefined;
        const nextExecution: OptionCloseExecution = {
          ...baseExecution,
          realizedPnlUSD: autofill?.available ? autofill.realizedPnlUSD : undefined,
          realizedPnlSource: autofill?.available ? "saxo_derived" : undefined,
          realizedPnlDerivation: autofill?.available ? autofill.derivation : undefined,
          realizedPnlAutofillMissingFields: autofill && !autofill.available ? autofill.missingFields : undefined,
        };
        upsertSimulation({
          ...target,
          optionCloseExecutions: [
            ...(target.optionCloseExecutions ?? []),
            nextExecution,
          ],
        });
        const successMessage = `履歴候補から作成された決済実績があります。7. 決済実績で内容を確認してください。${resolvedTarget.accountConfirmationWarning ? ` ${resolvedTarget.accountConfirmationWarning}` : ""}`;
        setQuoteStatus(successMessage);
        return { simulationId: target.id, closeExecutionId: nextExecution.id, warningMessage: resolvedTarget.accountConfirmationWarning };
      }
      if (!isOrderActivityOnly && existingExecution.executionEvidenceStatus && existingExecution.accountingStatus !== "arrived") {
        const isN = target.accountEnvironment === "PROD_N_USD_SETTLEMENT";
        // Report arrival completes the same draft's accounting fields, but it
        // never turns the activity confirmation into a formal close.
        const resolvedCommission = resolveSaxoHistoryCloseDraftCommission({ accountEnvironment: target.accountEnvironment, accountingPending: false, transactionCost: item.transactionCost, draft: existingExecution });
        const completedExecutionBase: OptionCloseExecution = {
          ...existingExecution,
          source: "saxo_history",
          sourceCandidateId: primaryHistoryKey,
          sourceTradeId: item.id,
          closeDate: item.tradeDate ?? existingExecution.closeDate,
          closePriceUSD: item.price ?? existingExecution.closePriceUSD,
          ...resolvedCommission,
          brokerBookedAmountJPY: !isN && item.accountCurrency === "JPY" ? item.bookedAmountAccountCurrency : existingExecution.brokerBookedAmountJPY,
          brokerRealizedPnlJPY: !isN && item.accountCode === "P" && item.accountCurrency === "JPY" ? item.profitLossAccountCurrency : existingExecution.brokerRealizedPnlJPY,
          brokerTransactionCostJPY: !isN ? item.transactionCost : existingExecution.brokerTransactionCostJPY,
          brokerPremiumJPY: !isN ? item.premiumAmount : existingExecution.brokerPremiumJPY,
          brokerFeeJPY: !isN ? item.feeAmount : existingExecution.brokerFeeJPY,
          brokerExchangeFeeJPY: !isN ? item.exchangeFee : existingExecution.brokerExchangeFeeJPY,
          brokerExchangeRateJPY: !isN ? item.exchangeRate : existingExecution.brokerExchangeRateJPY,
          brokerTaxIncludedFeeJPY: !isN ? item.taxIncludedFee : existingExecution.brokerTaxIncludedFeeJPY,
          fxRateJPY: item.exchangeRate ?? existingExecution.fxRateJPY,
          executionEvidenceStatus: "accounting_arrived",
          accountingStatus: "arrived",
          confirmed: false,
          confirmationStatus: "pending",
        };
        // Report accounting may replace the provisional close standard. Re-run
        // only Saxo-derived P/L; a user-entered override remains authoritative.
        const completedAutofill = isN && existingExecution.realizedPnlSource !== "user_override"
          ? deriveSaxoHistoryRealizedPnlAutofill(target, completedExecutionBase)
          : undefined;
        const completedExecution: OptionCloseExecution = {
          ...completedExecutionBase,
          realizedPnlUSD: completedAutofill?.available ? completedAutofill.realizedPnlUSD : existingExecution.realizedPnlUSD,
          realizedPnlSource: completedAutofill?.available ? "saxo_derived" : existingExecution.realizedPnlSource,
          realizedPnlDerivation: completedAutofill?.available ? completedAutofill.derivation : existingExecution.realizedPnlDerivation,
          realizedPnlAutofillMissingFields: completedAutofill && !completedAutofill.available
            ? completedAutofill.missingFields
            : existingExecution.realizedPnlAutofillMissingFields,
        };
        upsertSimulation({
          ...target,
          optionCloseExecutions: (target.optionCloseExecutions ?? []).map((execution) => execution.id === completedExecution.id ? completedExecution : execution),
        });
      }
      const successMessage = `履歴候補から作成された決済実績があります。7. 決済実績で内容を確認してください。${resolvedTarget.accountConfirmationWarning ? ` ${resolvedTarget.accountConfirmationWarning}` : ""}`;
      setQuoteStatus(successMessage);
      return { simulationId: target.id, closeExecutionId: existingExecution.id, warningMessage: resolvedTarget.accountConfirmationWarning };
    }
    const existingEntry = (target.optionEntryExecutions ?? []).some(
      (execution) =>
        (execution.historyCandidateIds ?? []).some((candidateId) => historyKeys.includes(candidateId)) ||
        isSaxoHistoryMatchingEntryExecution(target, shortLeg, execution, item),
    );
    if (!existingEntry) {
      const isN = target.accountEnvironment === "PROD_N_USD_SETTLEMENT";
      const draft = createOptionEntryExecutionDraft({ simulation: target, leg: shortLeg, standardCommissionUSD: standardNOptionCommissionUSD });
      const entryWithSaxoCommission = isN ? applySaxoActualEntryCommission(draft, item.transactionCost) : draft;
      upsertSimulation({
        ...target,
        optionEntryExecutions: [
          ...(target.optionEntryExecutions ?? []),
          {
            ...entryWithSaxoCommission,
            tradeDate: item.tradeDate ?? draft.tradeDate,
            contracts: item.quantity !== undefined ? Math.max(1, Math.abs(item.quantity)) : draft.contracts,
            fillPriceUSD: item.price ?? draft.fillPriceUSD,
            brokerBookedAmountJPY: !isN && item.accountCurrency === "JPY" ? item.bookedAmountAccountCurrency ?? item.bookedAmount : undefined,
            brokerPremiumJPY: !isN ? item.premiumAmount : undefined,
            brokerTransactionCostJPY: undefined,
            brokerTotalTransactionCostJPY: !isN ? item.transactionCost : undefined,
            brokerFeeJPY: !isN ? item.feeAmount : undefined,
            brokerExchangeFeeJPY: !isN ? item.exchangeFee : undefined,
            brokerExchangeRateJPY: !isN ? item.exchangeRate : undefined,
            brokerTaxIncludedFeeJPY: !isN ? item.taxIncludedFee : undefined,
            commissionUSD: entryWithSaxoCommission.commissionUSD,
            commissionSource: entryWithSaxoCommission.commissionSource,
            referenceFxRateJPY: item.exchangeRate ?? draft.referenceFxRateJPY,
            source: "saxo_api_estimate",
            saxoSourceType: "history",
            historyCandidateIds: historyKeys,
            historyCompletionStatus: "manual",
            memo: `入力元: Saxo取引履歴 / 履歴補完: 要確認。${item.sourceIdMasked ? `履歴ID: ${item.sourceIdMasked}。` : ""}正式保存前にSaxo履歴と照合してください。`,
            confirmed: false,
          },
        ],
      });
    }
    setQuoteStatus("履歴候補から作成された建玉開始確認があります。3-Aで内容を確認してください。");
    return { simulationId: target.id };
  };
  const openSelectedSimulationHistoryTarget = (anchorId: "option-entry-executions" | "option-close-executions" | "spread-close-batch-review" | "stock-acquisition-record" | "stock-settlement-record", sourceTradeId?: string) => {
    const latestState = useOptionsStore.getState();
    const latestSimulations = latestState.simulations;
    const latestSelected =
      latestSimulations.find((simulation) => simulation.id === latestState.selectedSimulationId) ??
      latestSimulations.find((simulation) => simulation.id === selected?.id);
    const sourceCandidate = sourceTradeId ? saxoHistoryCandidates.find((candidate) => candidate.id === sourceTradeId) : undefined;
    const sourceKeys = sourceCandidate ? getSaxoHistoryCandidateKeys(sourceCandidate) : sourceTradeId ? [sourceTradeId] : [];
    const closeTarget = (anchorId === "option-close-executions" || anchorId === "spread-close-batch-review") && sourceTradeId
      ? latestSimulations
          .map((simulation) => ({
            simulation,
            execution: (simulation.optionCloseExecutions ?? []).find(
              (execution) =>
                sourceKeys.includes(execution.sourceCandidateId ?? "") ||
                sourceKeys.includes(execution.sourceTradeId ?? "") ||
                Boolean(sourceCandidate && simulation.optionLegs.some((leg) => isSaxoHistoryMatchingCloseExecution(simulation, leg, execution, sourceCandidate))),
            ),
          }))
          .find((item) => item.execution)
      : undefined;
    const entryTarget = anchorId === "option-entry-executions" && sourceTradeId
      ? latestSimulations
          .map((simulation) => ({
            simulation,
            execution: (simulation.optionEntryExecutions ?? []).find(
              (execution) =>
                (execution.historyCandidateIds ?? []).some((candidateId) => sourceKeys.includes(candidateId)) ||
                Boolean(sourceCandidate && simulation.optionLegs.some((leg) => isSaxoHistoryMatchingEntryExecution(simulation, leg, execution, sourceCandidate))),
            ),
          }))
          .find((item) => item.execution)
      : undefined;
    const stockTarget = anchorId === "stock-acquisition-record" && sourceTradeId
      ? latestSimulations.find((simulation) => {
          const acquisition = simulation.stockAcquisition;
          if (!acquisition?.enabled) return false;
          return (
            sourceKeys.includes(acquisition.sourceCandidateId ?? "") ||
            sourceKeys.includes(acquisition.sourceTradeId ?? "") ||
            sourceKeys.includes(acquisition.sourceStockCandidateId ?? "") ||
            Boolean(sourceCandidate && isSaxoHistoryMatchingStockAcquisition(simulation, acquisition, sourceCandidate))
          );
        })
      : undefined;
    const stockSettlementTarget = anchorId === "stock-settlement-record" && sourceTradeId
      ? latestSimulations.find((simulation) => {
          const settlement = normalizeStockSettlement(simulation.stockSettlement);
          if (!settlement?.enabled) return false;
          const settlementHistoryKeys = getStockSettlementHistoryKeys(settlement);
          return settlementHistoryKeys.length > 0 && sourceKeys.some((key) => key && settlementHistoryKeys.includes(key));
        })
      : undefined;
    const target = closeTarget?.simulation ?? entryTarget?.simulation ?? stockTarget ?? stockSettlementTarget ?? latestSelected ?? latestSimulations[0];
    if (!target) {
      setQuoteStatus("建玉入力へ移動できません。先に建玉を作成または選択してください。");
      return;
    }
    setActiveView("positions");
    selectSimulation(target.id);
    setIsEditorOpen(true);
    if (anchorId === "spread-close-batch-review") {
      setEditorFocusRequest({ anchorId: "spread-close-batch-review", requestId: Date.now() + Math.random(), sourceTradeId });
    } else if (anchorId === "option-close-executions" && sourceTradeId) {
      const matchedExecution = closeTarget?.execution ?? (target.optionCloseExecutions ?? []).find(
        (execution) =>
          sourceKeys.includes(execution.sourceCandidateId ?? "") ||
          sourceKeys.includes(execution.sourceTradeId ?? "") ||
          Boolean(sourceCandidate && target.optionLegs.some((leg) => isSaxoHistoryMatchingCloseExecution(target, leg, execution, sourceCandidate))),
      );
      setEditorFocusRequest({
        anchorId: matchedExecution ? `option-close-execution-${matchedExecution.id}` : "option-close-executions",
        requestId: Date.now() + Math.random(),
        saxoHistoryIssue: matchedExecution ? undefined : "missing-close-candidate",
        sourceTradeId,
      });
    } else if (anchorId === "option-entry-executions" && sourceTradeId) {
      setEditorFocusRequest({
        anchorId: "option-entry-executions",
        requestId: Date.now() + Math.random(),
        sourceTradeId,
      });
    } else if (anchorId === "stock-acquisition-record" && sourceTradeId) {
      setEditorFocusRequest({
        anchorId: "stock-acquisition-record",
        requestId: Date.now() + Math.random(),
        sourceTradeId,
      });
    } else if (anchorId === "stock-settlement-record" && sourceTradeId) {
      setEditorFocusRequest({
        anchorId: "stock-settlement-record",
        requestId: Date.now() + Math.random(),
        sourceTradeId,
      });
    } else {
      setEditorFocusRequest({ anchorId, requestId: Date.now() + Math.random() });
    }
    setQuoteStatus(
      anchorId === "stock-acquisition-record"
        ? "履歴候補から作成された権利行使・現物株取得候補があります。6-Aで内容を確認してください。"
      : anchorId === "stock-settlement-record"
        ? "履歴候補から作成された株式譲渡候補があります。6-Bで内容を確認してください。"
      : anchorId === "option-entry-executions"
        ? "履歴候補から作成された建玉開始確認があります。3-Aで内容を確認してください。"
      : "履歴候補から作成された決済実績があります。7. 決済実績で内容を確認してください。",
    );
  };
  const openConfirmedCloseExecution = (simulationId: string, executionId: string) => {
    const target = useOptionsStore.getState().simulations.find((simulation) => simulation.id === simulationId);
    if (!target || !(target.optionCloseExecutions ?? []).some((execution) => execution.id === executionId && execution.confirmed)) {
      setQuoteStatus("決済実績を開けません。履歴を再取得して確認してください。");
      return;
    }
    setActiveView("positions");
    selectSimulation(simulationId);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: `option-close-execution-${executionId}`, requestId: Date.now() + Math.random() });
  };
  const returnToSaxoHistoryCandidates = () => {
    setIsEditorOpen(false);
    setQuoteStatus("Saxo APIパネルの履歴候補へ戻り、反映候補を作り直してください。");
  };
  const recreateSaxoHistoryCandidate = (sourceTradeId?: string) => {
    const item = sourceTradeId ? saxoHistoryCandidates.find((candidate) => candidate.id === sourceTradeId) : undefined;
    if (!item) {
      setQuoteStatus("対応するSaxo履歴候補が見つかりません。Saxo APIパネルで履歴候補を再取得してください。");
      setIsEditorOpen(false);
      return;
    }
    const historyTarget = getSaxoHistoryCandidateTargetForSimulations(item, useOptionsStore.getState().simulations);
    const created = applySaxoHistoryDraftToSelectedSimulation(item);
    const targetId = created.simulationId ?? selected?.id ?? simulations[0]?.id;
    if (!targetId) return;
    setActiveView("positions");
    selectSimulation(targetId);
    setIsEditorOpen(true);
    setEditorFocusRequest({
      anchorId:
        historyTarget === "stock_settlement"
          ? "stock-settlement-record"
          : created.closeExecutionId
            ? `option-close-execution-${created.closeExecutionId}`
            : "option-close-executions",
      requestId: Date.now() + Math.random(),
      saxoHistoryIssue: historyTarget === "stock_settlement" || created.closeExecutionId ? undefined : "missing-close-candidate",
      sourceTradeId: item.id,
    });
  };
  const selectOnly = (id: string) => {
    setJournalFocusSimulationId(null);
    selectSimulation(id);
    setIsEditorOpen(false);
  };
  const goToWarningAction = (simulationId: string, warning: RiskWarning) => {
    setJournalFocusSimulationId(null);
    if (!warning.actionAnchorId) {
      setQuoteStatus("警告の操作を開けませんでした。対象建玉を確認してください。");
      return;
    }
    const targetSimulation = simulations.find((simulation) => simulation.id === simulationId);
    if (!targetSimulation) {
      setQuoteStatus("警告の対象建玉を開けませんでした。対象建玉を確認してください。");
      return;
    }
    selectSimulation(simulationId);
    if (warning.actionAnchorId === "wheel-management") {
      linkCoveredCallToWheelCycle(simulationId, warning.actionWheelCycleId);
      const target = simulations.find((simulation) => simulation.id === simulationId);
      openWheelManagement(target?.ticker);
      setQuoteStatus("N口座保有株に紐づけました。ホイール管理でNカバードコール中として確認してください。");
      return;
    }
    if (["option-entry-executions", "option-close-executions", "stock-acquisition-record", "stock-settlement-record"].includes(warning.actionAnchorId)) {
      setIsEditorOpen(true);
      setEditorFocusRequest({ anchorId: warning.actionAnchorId, requestId: Date.now() + Math.random() });
      return;
    }
    if (warning.actionAnchorId.startsWith("exit-rule-")) {
      const targetLegId = warning.actionLegId ?? warning.actionAnchorId.slice("exit-rule-".length);
      if (!targetSimulation.optionLegs.some((leg) => leg.id === targetLegId)) {
        setQuoteStatus("出口ルールを開けませんでした。対象のP売り脚を確認してください。");
        return;
      }
      setActiveView("positions");
      setIsEditorOpen(true);
      setEditorFocusRequest({ anchorId: warning.actionAnchorId, requestId: Date.now() + Math.random() });
      return;
    }
    if (!warning.actionAnchorId.startsWith("close-decision-")) {
      setQuoteStatus("警告の操作先を開けませんでした。対象建玉を確認してください。");
      return;
    }
    setActiveView("positions");
    setIsEditorOpen(false);
    setPositionFocusSimulationId(simulationId);
    setCloseDecisionSectionOpen(true);
    setCoveredCallReferenceOpen(true);
    setCloseDecisionFocusRequest({ anchorId: warning.actionAnchorId || "close-decision", requestId: Date.now() + Math.random() });
  };
  const goToWorkflowTask = (simulationId: string, task: WorkflowTask) => {
    setJournalFocusSimulationId(null);
    selectSimulation(simulationId);
    const anchorId = getWorkflowTargetAnchorId(task);
    if (task.targetAnchor === "close-decision") {
      setActiveView("positions");
      setIsEditorOpen(false);
      setPositionFocusSimulationId(simulationId);
      setCloseDecisionSectionOpen(true);
      setCoveredCallReferenceOpen(true);
      setCloseDecisionFocusRequest({ anchorId: task.focusField ?? anchorId, requestId: Date.now() + Math.random() });
      return;
    }
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId, requestId: Date.now() + Math.random() });
  };
  const goToCurrentEstimateInput = (simulationId: string, legId?: string, field?: string) => {
    setJournalFocusSimulationId(null);
    selectSimulation(simulationId);
    setActiveView("positions");
    setIsEditorOpen(false);
    setPositionFocusSimulationId(simulationId);
    setCloseDecisionSectionOpen(true);
    setCoveredCallReferenceOpen(true);
    if (isVerticalSpreadType(simulations.find(item => item.id === simulationId)?.strategyType)) {
      window.setTimeout(() => { const preview = document.getElementById(`spread-close-preview-${simulationId}`); preview?.scrollIntoView({ behavior: "smooth", block: "start" }); preview?.focus(); }, 60);
      return;
    }
    const inputKind = field === "exit_price" ? "price" : "fee";
    setCloseDecisionFocusRequest({ anchorId: legId ? `current-estimate-${inputKind}-${legId}` : "current-estimate-completion", requestId: Date.now() + Math.random() });
  };
  const openSaxoExitOrderRule = (simulationId: string, legId: string) => {
    // This opens an app-side review card only.  It deliberately does not
    // submit, amend, or otherwise operate on the Saxo order.
    setJournalFocusSimulationId(null);
    selectSimulation(simulationId);
    setActiveView("positions");
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: `exit-order-review-${legId}`, requestId: Date.now() + Math.random(), exitOrderReview: true });
  };
  const goToPendingCashEffectSource = (effect: PendingAccountCashEffect) => {
    setJournalFocusSimulationId(null);
    selectSimulation(effect.sourceSimulationId);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: `option-close-execution-${effect.sourceExecutionId}`, requestId: Date.now() });
  };
  const goToYearlyPerformanceIssue = (issue: YearlyPerformanceIssue) => {
    setActiveView("positions");
    setJournalFocusSimulationId(null);
    selectSimulation(issue.simulationId);
    setIsEditorOpen(true);
    setEditorFocusRequest({ anchorId: issue.targetAnchor, requestId: Date.now() });
  };
  const acceptFirstRunNotice = () => {
    window.localStorage.setItem("us-options-first-run-notice-accepted", "true");
    setHasAcceptedNotice(true);
  };
  const stockEvaluationsByWheelId = Object.fromEntries(
    wheelCycles
      .filter((cycle) => ["n_stock_holding", "n_covered_call"].includes(cycle.currentPhase) && cycle.currentShares > 0)
      .map((cycle) => {
        const relatedSimulation =
          simulations.find((simulation) => cycle.linkedSimulationIds.includes(simulation.id)) ??
          simulations.find((simulation) => normalizeTicker(simulation.ticker) === normalizeTicker(cycle.ticker));
        const saxoPosition = findSaxoNStockPosition(cycle.ticker, cycle.currentShares, cycle.averageCostUSD);
        return [
          cycle.id,
          createNStockEvaluation({
            ticker: cycle.ticker,
            shares: cycle.currentShares,
            averageCostUSD: cycle.averageCostUSD,
            appCurrentPriceUSD: relatedSimulation?.currentPriceUSD,
            fxRateJPY: cycle.referenceFxRateJPY ?? relatedSimulation?.referenceFxRateJPY ?? relatedSimulation?.fxRateJPY,
            saxoPosition,
          }),
        ];
      })
      .filter((entry): entry is [string, StockHoldingEvaluation] => Boolean(entry[1])),
  );
  const hasUnappliedCurrentPricePreview = bulkPricePreviewWorkspace === activeWorkspace && !bulkOptionPriceAdoption && (
    (bulkOptionPricePreview ?? []).some((row) => row.status === "ready" || row.status === "confirmable_reference") ||
    (bulkStockPricePreview ?? []).some((row) => row.status === "ready")
  );
  const saxoReadOnlyPanelProps = {
    isDetailOpen: isSaxoDetailOpen,
    strategyLedger: useOptionsStore.getState().strategyLedgersByWorkspace[activeWorkspace],
    onCommitSpread: async (prepared: import("@/domain/strategyLedger").PreparedStrategyImport, requestRevision: number) => {
      if (prepared.candidate.historicalClose && !selected) setKeepSaxoHistoryView(true);
      const result = await useOptionsStore.getState().commitSpreadImport(prepared, requestRevision);
      if (result.strategyId) {
        try {
          if (prepared.candidate.historicalClose) {
            setActiveView("positions"); setJournalFocusSimulationId(null); setPositionFocusSimulationId(null); setDashboardHistoryOpen(false); setIsEditorOpen(false);
            setQuoteStatus("決済済みスプレッドを保存しました。終了履歴から確認できます。");
            window.setTimeout(() => document.getElementById("position-dashboard")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
          } else { openSyntheticForwardDashboard(result.strategyId); setPositionFocusSimulationId(result.strategyId); }
        } catch { return { ...result, displayError: "保存は完了しましたが、画面切替に失敗しました。建玉一覧から確認してください。" }; }
      }
      return result;
    },
    workspace: activeWorkspace,
    accountInputs,
    simulations,
    onApplyAccountState: updateAccountState,
    onOrdersChange: setSaxoOrderCandidates,
    onPositionsChange: setSaxoPositionCandidates,
    onHoldingObservationChange: updateHoldingObservation,
    holdingEntryRequest,
    onHistoryCandidatesChange: setSaxoHistoryCandidates,
    onHistoryFetchStateChange: setSaxoHistoryFetchState,
    onCreateHistoryDraft: applySaxoHistoryDraftToSelectedSimulation,
    onCreateAssignmentDraft: applySaxoAssignmentDraftToSelectedSimulation,
    onCreatePositionDraft: createSimulationFromSaxoPosition,
    onConfirmCompositeCorrection: confirmSaxoCompositeCorrection,
    onCreateSyntheticForwardDraft: (pair: SaxoSyntheticForwardPair, historyItems?: SaxoHistoryDiscoveryItem[], options?: { forceEntryConfirmation?: boolean; mode?: "position_only" | "fills" }) => createSyntheticForwardFromSaxoPositions(pair, historyItems, true, options?.forceEntryConfirmation, options?.mode),
    onLinkPositionToExisting: linkSaxoPositionToExistingSimulation,
    onCreateStockTransferFromPosition: createStockTransferFromSaxoPosition,
    stockTransfers,
    onOpenLinkedSimulation: openSimulationEditorAt,
    onOpenSyntheticForwardDashboard: openSyntheticForwardDashboard,
    onOpenHistoryTarget: openSelectedSimulationHistoryTarget,
    onShowEndedHistory: () => {
      setActiveView("positions");
      setDashboardHistoryOpen(true);
      window.setTimeout(() => document.getElementById("position-dashboard")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    },
    onOpenWheelManagement: openWheelManagement,
    onOpenStockObservation: openStockObservation,
    onOpenExitOrderRule: openSaxoExitOrderRule,
    onDownloadJson: downloadJson,
    onPendingStateChange: setSaxoHasPendingReflection,
    hasUnappliedCurrentPricePreview,
    onPreviewCurrentPrices: () => { setActiveView("positions"); return previewBulkOptionPrices(); },
    hasCurrentPricePreview: bulkPricePreviewWorkspace === activeWorkspace && !bulkOptionPriceAdoption && ((bulkOptionPricePreview?.length ?? 0) > 0 || (bulkStockPricePreview?.length ?? 0) > 0),
    currentPriceLoading: bulkOptionPriceLoading,
    onShowExistingCurrentPricePreview: () => {
      if (bulkPricePreviewWorkspace !== useOptionsStore.getState().activeWorkspace || bulkOptionPriceAdoption) return;
      setActiveView("positions");
      setBulkOptionPriceOpenRequest(value => value + 1);
    },
    oauthReconnectReturn: oauthReturnPending,
    bulkFetchButtonRef: saxoBulkFetchButtonRef,
  };
  const saxoPanelSubtitle = saxoHasPendingReflection
    ? "API接続・取得・反映待ちは必要時だけ確認します。"
    : hasUnappliedCurrentPricePreview
      ? "取得済みの価格候補が未反映です。内容を確認してから適用できます。"
    : "反映待ち候補がないため、接続・同期は必要時だけ開きます。";
  const pendingSaxoStockSettlementItems = saxoHistoryCandidates.filter(
    (item) => getSaxoHistoryCandidateTarget(item) === "stock_settlement",
  );
  const yearlyPerformanceSummaryForView =
    pendingSaxoStockSettlementItems.length > 0 && yearlyPerformanceSummary.nStockSettlementCount === 0
      ? (() => {
          const item = pendingSaxoStockSettlementItems[0];
          const target = findSaxoStockSettlementTargetSimulation(item).simulation ?? selected ?? simulations[0];
          const ticker = normalizeSaxoStockSettlementTicker(resolveSaxoHistoryUnderlyingSymbol(item) ?? item.symbol ?? target?.ticker ?? "NVDA") || "NVDA";
          const issue: YearlyPerformanceIssue = {
            id: `saxo-stock-sale-unreflected-${item.id}`,
            simulationId: target?.id ?? selected?.id ?? simulations[0]?.id ?? "",
            ticker,
            label: "N口座株式売却未反映",
            detail: "Saxo履歴に現物株売却がありますが、株式譲渡記録が未作成です。6-B 株式譲渡記録へ進んでください。",
            severity: "warning",
            targetAnchor: "stock-settlement-record",
          };
          return {
            ...yearlyPerformanceSummary,
            unconfirmedCount: yearlyPerformanceSummary.unconfirmedCount + 1,
            transactionUnconfirmedCount: yearlyPerformanceSummary.transactionUnconfirmedCount + 1,
            issues: [...yearlyPerformanceSummary.issues, issue],
          };
        })()
      : yearlyPerformanceSummary;

  if (!selected || selected.saxoSyntheticImport?.accountingStatus === "unmatched" || (keepSaxoHistoryView && !isEditorOpen && !positionFocusSimulationId)) {
    return (
      <main className="min-h-screen bg-slate-100 text-slate-950">
        {!hasAcceptedNotice ? <FirstRunNotice onAccept={acceptFirstRunNotice} /> : null}
        <AppHeader
          activeWorkspace={activeWorkspace}
          switchWorkspace={switchWorkspace}
          createSimulationFromTemplate={createAndOpenEditor}
          onCsv={downloadCsv}
          onJson={downloadJson}
          onImportJson={() => importInputRef.current?.click()}
          onToggleGuide={() => setIsGuideOpen((current) => !current)}
          onToggleData={() => setIsDataOpen((current) => !current)}
          onToggleCandidates={toggleCandidatesPanel}
          isCandidatesOpen={isCandidatesOpen}
          activeView={activeView}
          onViewChange={setActiveView}
          onRefreshQuote={refreshAllQuotes}
          onRefreshFx={refreshAllFx}
          externalQuoteModeLabel={externalQuoteModeLabel}
          quoteStatus={quoteStatus}
        />
        <input ref={importInputRef} className="hidden" type="file" accept="application/json,.json" onChange={(event) => void importJson(event.target.files?.[0] ?? null)} />
        <div
          id={activeView === "performance" ? "performance-view-top" : "positions-view-top"}
          tabIndex={-1}
          className="mx-auto grid max-w-[1440px] grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5 focus:outline-none"
        >
          {isGuideOpen ? <UserGuide onClose={() => setIsGuideOpen(false)} /> : null}
          {isDataOpen ? <DataPanel externalQuoteModeLabel={externalQuoteModeLabel} onClose={() => setIsDataOpen(false)} /> : null}
          {selected?.saxoSyntheticImport?.accountingStatus === "unmatched" ? <section className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><strong>{selected.ticker} Synthetic Forward: 保存済み・開始実績未照合</strong><p>現在保有のみを保存しました。開始日・約定価格・費用・証拠金を推定せず、損益・年率・成績集計には含めていません。保有確認時点: {selected.saxoSyntheticImport.positionAsOf}</p></section> : null}
          {activeView === "performance" ? (
            <PerformanceView
              summary={yearlyPerformanceSummaryForView}
              selectedYear={performanceYear}
              onYearChange={setPerformanceYear}
              onIssueAction={goToYearlyPerformanceIssue}
              workspace={activeWorkspace}
            />
          ) : (
            <>
              <Dashboard
                simulations={simulations}
                holdingObservation={holdingObservation}
                onOpenStockObservation={openStockObservation}
                onOpenWheelCycle={openRegisteredWheelCycle}
                onOpenHoldingConnection={openHoldingEntry}
                stockTransfers={stockTransfers}
                wheelCycles={wheelCycles}
                selectedId=""
                onSelect={selectOnly}
                onEdit={selectAndOpenEditor}
                onDelete={deleteSimulation}
                workspace={activeWorkspace}
                accountInputs={accountInputs}
                historyOpen={dashboardHistoryOpen}
                onHistoryOpenChange={setDashboardHistoryOpen}
                onWarningAction={goToWarningAction}
                onWorkflowTaskAction={goToWorkflowTask}
                onHistoryLegAction={openConfirmedCloseExecution}
                onHistoryEntryAction={(id) => openSimulationEditorAt(id, "option-entry-executions")}
                onJournalAction={openEntryRationaleJournal}
                onCurrentEstimateAction={goToCurrentEstimateInput}
                currentEstimateFxQuote={sameDayUsdJpyQuote}
                onRefreshFx={refreshAllFx}
                bulkOptionPricePreview={bulkOptionPricePreview}
                bulkOptionPricePreviewWorkspace={bulkPricePreviewWorkspace}
                bulkOptionPriceOpenRequest={bulkPricePreviewWorkspace === activeWorkspace ? bulkOptionPriceOpenRequest : 0}
                bulkOptionPriceScope={bulkOptionPriceScope}
                bulkOptionPriceAdoption={bulkOptionPriceAdoption}
                bulkStockPricePreview={bulkStockPricePreview}
                bulkOptionPriceMessage={bulkOptionPriceMessage}
                bulkOptionPriceLoading={bulkOptionPriceLoading}
                bulkOptionPriceProgress={bulkOptionPriceProgress}
                bulkOptionPriceReferenceConfirmed={bulkOptionPriceReferenceConfirmed}
                onBulkOptionPriceReferenceConfirmedChange={setBulkOptionPriceReferenceConfirmed}
                onBulkOptionPriceDialogClose={closeBulkOptionPriceDialog}
                bulkOptionPriceAvailable={bulkOptionPriceAvailable}
                onFetchBulkOptionPrices={previewBulkOptionPrices}
                onApplyBulkOptionPrices={applyBulkOptionPrices}
                journalFocusSimulationId={journalFocusSimulationId}
                onClearJournalFocus={() => setJournalFocusSimulationId(null)}
                positionFocusSimulationId={positionFocusSimulationId}
                onPositionFocus={(id) => {
                  selectOnly(id);
                  setJournalFocusSimulationId(null);
                  setPositionFocusSimulationId(id);
                }}
                onClearPositionFocus={() => setPositionFocusSimulationId(null)}
                saxoOrders={saxoOrderCandidates}
                onSaxoExitOrderAction={openSaxoExitOrderRule}
              />
              {isCandidatesOpen ? (
                <div ref={candidatePanelRef}>
                  <CandidatePanel
                    candidates={candidates}
                    importWarnings={importWarnings}
                    importSummary={lastImportSummary}
                    simulations={simulations}
                    onImport={importCandidateSymbols}
                    onClear={clearCandidates}
                    onClose={() => setIsCandidatesOpen(false)}
                    onWatchOnly={markCandidateWatchOnly}
                    onCreateSimulation={createCandidateSimulation}
                    onJournalChange={updateCandidateJournal}
                    onDraftReviewChecklistChange={updateCandidatePositionDraftReview}
                  />
                </div>
              ) : null}
              {!selected ? <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-lg font-bold text-slate-950">
                  {activeWorkspace === "demo" ? "デモ口座の建玉がありません" : "リアル口座の建玉がありません"}
                </h2>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
                  デモ口座とリアル口座は別々に保存されます。リアル口座側にはデモサンプルを自動投入しないため、実口座画面を見ながら建玉を新規登録してください。
                </p>
                <button
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white"
                  onClick={createAndOpenEditor}
                >
                  <Plus size={16} />
                  新規建玉
                </button>
              </section> : null}
              <div id="saxo-api-details" ref={saxoApiDetailsRef} tabIndex={-1} className="scroll-mt-4 focus:outline-none">
                <CollapsibleSection
                  title="Saxo API詳細"
                  subtitle={saxoPanelSubtitle}
                  collapsed
                  open={isSaxoDetailOpen}
                  onOpenChange={setIsSaxoDetailOpen}
                >
                  <SaxoReadOnlyPanel
                    {...saxoReadOnlyPanelProps}
                    onRequestClose={() => { setIsSaxoDetailOpen(false); setKeepSaxoHistoryView(false); }}
                  />
                </CollapsibleSection>
              </div>
              <CollapsibleSection
                title="口座全体の余力・証拠金詳細"
                collapsed={![accountInputs.P, ...(activeWorkspace === "live" ? [accountInputs.N] : [])]
                  .some((account) => resolveAccountMarginUsageWarning(account) !== undefined)}
              >
                <AccountOverview
                  workspace={activeWorkspace}
                  accountInputs={accountInputs}
                  referenceFxQuote={sameDayUsdJpyQuote}
                  pendingCashEffects={pendingCashEffects}
                  onApplyCashEffect={(effect) => applyAccountCashAdjustment(createAccountCashAdjustment(effect))}
                  onResolveCashEffect={goToPendingCashEffectSource}
                  onChange={updateAccountState}
                />
              </CollapsibleSection>
              {activeWorkspace === "live" ? (
                <WheelPanel
                  observation={holdingObservation}
                  onRegisterCurrentStock={registerObservedStock}
                  onOpenWheelCycle={openRegisteredWheelCycle}
                  onReviewAcquisition={id => { const item = simulations.find(simulation => simulation.id === id); const task = item && getWorkflowTasks(item)[0]; if (task) goToWorkflowTask(id, task); }}
                  cycles={wheelCycles}
                  events={wheelEvents}
                  stockTransfers={stockTransfers}
                  simulations={simulations}
                  stockEvaluationsByCycleId={stockEvaluationsByWheelId}
                  focusRequest={wheelFocusRequest}
                  onCreateCoveredCallFromCycle={(cycle) => createCoveredCallFromWheelCycle(cycle.id)}
                />
              ) : (
                <DemoWheelNotice />
              )}
            </>
          )}
        </div>
        <BackToTopButton targetId={activeView === "performance" ? "performance-view-top" : "positions-view-top"} />
      </main>
    );
  }

  const selectedSanitized = sanitizeSaxoHistoryCloseExecutions(selected);
  const selectedWithAccountBase = {
    ...selectedSanitized,
    availableCashJPY:
      selectedSanitized.accountEnvironment === "PROD_N_USD_SETTLEMENT"
        ? accountInputs.N.cashBalance * (selectedSanitized.referenceFxRateJPY ?? selectedSanitized.fxRateJPY)
        : accountInputs.P.cashBalance,
    marginUsagePercent:
      selectedSanitized.accountEnvironment === "PROD_N_USD_SETTLEMENT"
        ? accountInputs.N.marginUsagePercent
        : accountInputs.P.marginUsagePercent,
  };
  const { simulation: selectedWithAccount, coverage: selectedCoveredCallCoverage } = resolveEffectiveCoveredCallSimulation(selectedWithAccountBase, { wheelCycles, stockTransfers });
  const historyPerformance = calculateHistoryPerformance(selectedWithAccount);
  const historyResultMode = historyPerformance.historyResultMode;
  const showSelectedHistoryDetails = historyResultMode && dashboardHistoryOpen;
  const assignedShortPutLeg = historyPerformance.assignedShortPutLeg;
  const assignedPutStockHoldingMode = historyPerformance.assignedPutStockHoldingMode;
  const selectedStockHoldingEvaluation =
    assignedPutStockHoldingMode && selectedStockTransfer
      ? createNStockEvaluation({
          ticker: selectedWithAccount.ticker,
          shares: selectedStockTransfer.shares,
          averageCostUSD: selectedStockTransfer.costBasisUSD,
          appCurrentPriceUSD: selectedWithAccount.currentPriceUSD,
          fxRateJPY: selectedWithAccount.referenceFxRateJPY ?? selectedWithAccount.fxRateJPY,
          saxoPosition: findSaxoNStockPosition(selectedWithAccount.ticker, selectedStockTransfer.shares, selectedStockTransfer.costBasisUSD),
        })
      : undefined;
  const assignedDenominatorFx = historyPerformance.assignedPutDenominatorFx ?? 0;
  const assignedDenominatorShares = historyPerformance.assignedPutDenominatorShares ?? 0;
  const assignedPutDenominatorJPY = historyPerformance.assignedPutDenominatorJPY;
  const assignedPutDenominatorFormula =
    assignedPutDenominatorJPY !== undefined && assignedShortPutLeg
      ? `計算式: ${formatNumber(assignedShortPutLeg.strikeUSD)} USD × ${assignedDenominatorShares}株 × ${formatNumber(assignedDenominatorFx)} = ${formatJPY(assignedPutDenominatorJPY)}`
      : undefined;
  const taxSimulation = historyPerformance.taxSimulation;
  const primary = historyPerformance.primaryGrossDenominator;
  const taxResult = historyPerformance.taxResult;
  const taxProfile = taxProfiles[selected.taxProfileId];
  const stockSettlementTax = calculateStockSettlementTaxResult(selectedWithAccount);
  const taxBucketSummary = calculateTaxBucketSummary(simulations);
  const denominators = historyPerformance.denominators;
  const primaryWithNet = historyPerformance.primaryDenominator;
  const denominatorPremiumDisplay = calculateDashboardPremiumDisplay(selectedWithAccount);
  const currentPositionEstimate = calculateCurrentPositionEstimate(selectedWithAccount, new Date(), sameDayUsdJpyQuote);
  const isSyntheticAnnualRateNotApplicable = denominatorPremiumDisplay.annualReturnApplicability === "not_applicable_synthetic";
  const denominatorsForDisplay =
    currentPositionEstimate.kind === "available"
      ? denominators.map((row) => ({ ...row, annualReturnPct: currentPositionEstimate.annualizedReturnPct }))
      : isSyntheticAnnualRateNotApplicable
      ? denominators.map((row) => ({ ...row, annualReturnApplicability: "not_applicable_synthetic" as const }))
      : !historyResultMode && denominatorPremiumDisplay.annualReturnPct !== undefined
      ? denominators.map((row) =>
          row.isPrimary ||
          (row.currency === "USD" &&
            row.amountUSD !== undefined &&
            primaryWithNet.amountUSD !== undefined &&
            Math.abs(row.amountUSD - primaryWithNet.amountUSD) < 0.01)
            ? { ...row, annualReturnPct: denominatorPremiumDisplay.annualReturnPct ?? row.annualReturnPct }
            : row,
        )
      : denominators;
  const nisaComparison = calculateNisaComparison({
    netProfitJPY: taxResult.netProfitJPY,
    denominatorJPY: primary.amountJPY,
    days: taxSimulation.dte,
    expectedAnnualReturnPct: selected.nisaExpectedAnnualReturnPct ?? DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT,
    taxRatePct: taxProfile.taxRatePct,
  });
  const warnings = generateRiskWarnings(selectedWithAccount, {
    stockTransferRecorded: selectedStockTransferRecorded,
    coveredCallCoverage: selectedCoveredCallCoverage,
  });
  const countableWarnings = warnings.filter((warning) => warning.severity !== "info");
  const hasActionableWarnings = countableWarnings.length > 0;
  const checklist = generateChecklist(selectedWithAccount).map((item) => ({
    ...item,
    passed: selected.preOrderChecklist?.[item.id] ?? false,
  }));
  const checklistComplete = checklist.length > 0 && checklist.every((item) => item.passed);
  const hasOnlyInfoWarnings = warnings.length > 0 && !hasActionableWarnings;
  const tradeJudgmentQuiet = selected.status === "open" && !hasActionableWarnings && checklistComplete;
  const isUnsettledForTax = !historyResultMode && (selected.status === "planned" || selected.status === "open");
  const updateChecklist = (id: string, checked: boolean) => {
    upsertSimulation({
      ...selected,
      preOrderChecklist: {
        ...(selected.preOrderChecklist ?? {}),
        [id]: checked,
      },
    });
  };
  const scenarios = calculateScenarioResults(selectedWithAccount);
  const payoff = calculatePayoffSeries(selectedWithAccount);
  const coveredCallAssignmentPreview = calculateCoveredCallAssignmentPreview(
    selectedWithAccount,
    taxResult,
    primaryWithNet,
  );
  const orderPrepCoveredCallMode = selected.status === "planned" && selected.strategyType === "covered_call";
  const openCoveredCallShortCalls = getShortCallLegs(selectedWithAccount);
  const openCoveredCallManagementMode =
    selectedWithAccount.strategyType === "covered_call" &&
    selectedWithAccount.status === "open" &&
    openCoveredCallShortCalls.length > 0 &&
    selectedCoveredCallCoverage.requiredShares > 0 &&
    selectedCoveredCallCoverage.coveredShares >= selectedCoveredCallCoverage.requiredShares &&
    selectedCoveredCallCoverage.missingShares === 0;
  const isLongOptionDetailMode =
    (selectedWithAccount.strategyType === "long_call" || selectedWithAccount.strategyType === "long_put") &&
    selectedWithAccount.optionLegs.some((leg) => leg.side === "buy" && (leg.type === "call" || leg.type === "put"));
  const isShortPutDetailMode =
    selectedWithAccount.strategyType === "short_put" &&
    selectedWithAccount.optionLegs.some((leg) => leg.type === "put" && leg.side === "sell");
  const compactCoveredCallMode = orderPrepCoveredCallMode || openCoveredCallManagementMode;
  const hasAccountMarginUsageWarning = [accountInputs.P, ...(activeWorkspace === "live" ? [accountInputs.N] : [])]
    .some((account) => resolveAccountMarginUsageWarning(account) !== undefined);
  const collapseAccountOverview = !hasAccountMarginUsageWarning &&
    (compactCoveredCallMode || (selected.status === "open" && pendingCashEffects.length === 0));

  return (
    <main className="min-h-screen bg-slate-100 text-slate-950">
      {!hasAcceptedNotice ? <FirstRunNotice onAccept={acceptFirstRunNotice} /> : null}
      <AppHeader
        activeWorkspace={activeWorkspace}
        switchWorkspace={switchWorkspace}
        createSimulationFromTemplate={createAndOpenEditor}
        onCsv={downloadCsv}
        onJson={downloadJson}
        onImportJson={() => importInputRef.current?.click()}
        onToggleGuide={() => setIsGuideOpen((current) => !current)}
        onToggleData={() => setIsDataOpen((current) => !current)}
        onToggleCandidates={toggleCandidatesPanel}
        isCandidatesOpen={isCandidatesOpen}
        activeView={activeView}
        onViewChange={setActiveView}
        onRefreshQuote={refreshAllQuotes}
        onRefreshFx={refreshAllFx}
        externalQuoteModeLabel={externalQuoteModeLabel}
        quoteStatus={quoteStatus}
      />
      <input ref={importInputRef} className="hidden" type="file" accept="application/json,.json" onChange={(event) => void importJson(event.target.files?.[0] ?? null)} />
      <div
        id={activeView === "performance" ? "performance-view-top" : "positions-view-top"}
        tabIndex={-1}
        className="mx-auto grid max-w-[1440px] grid-cols-[minmax(0,1fr)] gap-5 px-4 py-5 focus:outline-none"
      >
        {isGuideOpen ? <UserGuide onClose={() => setIsGuideOpen(false)} /> : null}
        {isDataOpen ? <DataPanel externalQuoteModeLabel={externalQuoteModeLabel} onClose={() => setIsDataOpen(false)} /> : null}
        {activeView === "performance" ? (
          <PerformanceView
            summary={yearlyPerformanceSummaryForView}
            selectedYear={performanceYear}
            onYearChange={setPerformanceYear}
            onIssueAction={goToYearlyPerformanceIssue}
            workspace={activeWorkspace}
          />
        ) : (
          <>
              <Dashboard
                simulations={simulations}
                holdingObservation={holdingObservation}
                onOpenStockObservation={openStockObservation}
                onOpenWheelCycle={openRegisteredWheelCycle}
                onOpenHoldingConnection={openHoldingEntry}
                stockTransfers={stockTransfers}
                wheelCycles={wheelCycles}
                selectedId={selected.id}
              onSelect={selectOnly}
              onEdit={selectAndOpenEditor}
              onDelete={deleteSimulation}
              workspace={activeWorkspace}
              accountInputs={accountInputs}
              historyOpen={dashboardHistoryOpen}
              onHistoryOpenChange={setDashboardHistoryOpen}
              onWarningAction={goToWarningAction}
              onWorkflowTaskAction={goToWorkflowTask}
              onHistoryLegAction={openConfirmedCloseExecution}
              onHistoryEntryAction={(id) => openSimulationEditorAt(id, "option-entry-executions")}
              onJournalAction={openEntryRationaleJournal}
              onCurrentEstimateAction={goToCurrentEstimateInput}
              currentEstimateFxQuote={sameDayUsdJpyQuote}
              onRefreshFx={refreshAllFx}
              bulkOptionPricePreview={bulkOptionPricePreview}
              bulkOptionPricePreviewWorkspace={bulkPricePreviewWorkspace}
              bulkOptionPriceOpenRequest={bulkPricePreviewWorkspace === activeWorkspace ? bulkOptionPriceOpenRequest : 0}
                bulkOptionPriceScope={bulkOptionPriceScope}
                bulkOptionPriceAdoption={bulkOptionPriceAdoption}
              bulkStockPricePreview={bulkStockPricePreview}
              bulkOptionPriceMessage={bulkOptionPriceMessage}
              bulkOptionPriceLoading={bulkOptionPriceLoading}
              bulkOptionPriceProgress={bulkOptionPriceProgress}
              bulkOptionPriceReferenceConfirmed={bulkOptionPriceReferenceConfirmed}
              onBulkOptionPriceReferenceConfirmedChange={setBulkOptionPriceReferenceConfirmed}
              onBulkOptionPriceDialogClose={closeBulkOptionPriceDialog}
              bulkOptionPriceAvailable={bulkOptionPriceAvailable}
              onFetchBulkOptionPrices={previewBulkOptionPrices}
              onApplyBulkOptionPrices={applyBulkOptionPrices}
              journalFocusSimulationId={journalFocusSimulationId}
              onClearJournalFocus={() => setJournalFocusSimulationId(null)}
              positionFocusSimulationId={positionFocusSimulationId}
              onPositionFocus={(id) => {
                selectOnly(id);
                setJournalFocusSimulationId(null);
                setPositionFocusSimulationId(id);
              }}
              onClearPositionFocus={() => setPositionFocusSimulationId(null)}
              saxoOrders={saxoOrderCandidates}
              onSaxoExitOrderAction={openSaxoExitOrderRule}
            />
            {positionFocusSimulationId && orderPrepCoveredCallMode ? (
              <CoveredCallOrderPrepPanel
                simulation={selectedWithAccount}
                checklist={checklist}
                onChecklistChange={updateChecklist}
                onOpenOrderEditor={() => {
                  setIsEditorOpen(true);
                  setEditorFocusRequest({ anchorId: "option-entry-executions", requestId: Date.now() });
                }}
                payoff={payoff}
              />
            ) : null}
            {positionFocusSimulationId && openCoveredCallManagementMode ? (
              <CoveredCallOpenManagementPanel
                simulation={selectedWithAccount}
                coverage={selectedCoveredCallCoverage}
                onOpenCloseDecision={() => {
                  setCloseDecisionSectionOpen(true);
                  setCoveredCallReferenceOpen(true);
                  const shortCall = openCoveredCallShortCalls[0];
                  setCloseDecisionFocusRequest({
                    anchorId: shortCall ? `close-decision-call-${shortCall.id}` : "close-decision",
                    requestId: Date.now() + Math.random(),
                  });
                  window.setTimeout(() => {
                    document.getElementById("covered-call-reference-info")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }, 50);
                }}
                onOpenNStock={() => openWheelManagement(selectedWithAccount.ticker)}
                onDownloadJson={downloadJson}
              />
            ) : null}
            {!positionFocusSimulationId && isCandidatesOpen ? (
              <div ref={candidatePanelRef}>
                <CandidatePanel
                  candidates={candidates}
                  importWarnings={importWarnings}
                  importSummary={lastImportSummary}
                  simulations={simulations}
                  onImport={importCandidateSymbols}
                  onClear={clearCandidates}
                  onClose={() => setIsCandidatesOpen(false)}
                  onWatchOnly={markCandidateWatchOnly}
                  onCreateSimulation={createCandidateSimulation}
                  onJournalChange={updateCandidateJournal}
                  onDraftReviewChecklistChange={updateCandidatePositionDraftReview}
                />
              </div>
            ) : null}
            {isEditorOpen ? (
              <SimulationEditor
                simulation={selected}
                workspace={activeWorkspace}
                standardNOptionCommissionUSD={standardNOptionCommissionUSD}
                canUseExternalQuotes={canUseExternalQuotes}
                externalQuoteModeLabel={externalQuoteModeLabel}
                onChange={upsertSimulation}
                onConfirmSaxoAcquisition={(expected, next) => useOptionsStore.getState().commitSaxoAcquisition(activeWorkspace, expected, next)}
                onConfirmOwnerAcquisition={(expected, next) => useOptionsStore.getState().commitSaxoAcquisition(activeWorkspace, expected, next, "owner_confirmed")}
                saxoHistoryCandidates={saxoHistoryCandidates}
                saxoOrders={saxoOrderCandidates}
                onDiscardDraft={(id) => {
                  deleteSimulation(id);
                  setIsEditorOpen(false);
                  setJournalFocusSimulationId(null);
                  setQuoteStatus("API取込下書きを破棄しました。正式建玉や口座残高は変更していません。");
                }}
                focusRequest={editorFocusRequest}
                onCloseEditor={() => {
                  setIsEditorOpen(false);
                  setJournalFocusSimulationId(null);
                }}
                onOpenDashboard={() => openSyntheticForwardDashboard(selected.id)}
                stockTransfer={selectedStockTransfer}
                onStockAcquisitionCompleteClose={() => {
                  setIsEditorOpen(false);
                  setJournalFocusSimulationId(null);
                  if (selectedStockTransfer) {
                    const matches = wheelCycles.filter(cycle => cycle.ticker.toUpperCase() === selected.ticker.toUpperCase() &&
                      cycle.currentAccountCode === "N" && cycle.currentPhase === "n_stock_holding" &&
                      cycle.openingStockBalance?.source === "saxo_current_position" && cycle.currentShares === selectedStockTransfer.shares);
                    if (matches.length === 1) openRegisteredWheelCycle(matches[0].id);
                    else openWheelManagement(selected.ticker);
                    setQuoteStatus("P→N株式移管は記録済みです。現在はN口座で株式保有中です。N口座ホイールを確認し、JSONバックアップを保存してください。");
                  }
                }}
                onOpenPerformance={() => {
                  setActiveView("performance");
                  setIsEditorOpen(false);
                  setJournalFocusSimulationId(null);
                }}
                onReturnToSaxoHistory={returnToSaxoHistoryCandidates}
                onRecreateSaxoHistoryCandidate={recreateSaxoHistoryCandidate}
                onCloseDecisionAction={(anchorId) => {
                  setIsEditorOpen(false);
                  setJournalFocusSimulationId(null);
                  setPositionFocusSimulationId(selected.id);
                  setCloseDecisionSectionOpen(true);
                  setCoveredCallReferenceOpen(true);
                  setCloseDecisionFocusRequest({ anchorId, requestId: Date.now() });
                }}
              />
            ) : null}
            {!positionFocusSimulationId ? <div id="saxo-api-details" ref={saxoApiDetailsRef} tabIndex={-1} className="scroll-mt-4 focus:outline-none">
              <CollapsibleSection
                title="Saxo API詳細"
                subtitle={saxoPanelSubtitle}
                collapsed
                open={isSaxoDetailOpen}
                onOpenChange={setIsSaxoDetailOpen}
              >
                <SaxoReadOnlyPanel
                  {...saxoReadOnlyPanelProps}
                  onRequestClose={() => setIsSaxoDetailOpen(false)}
                />
              </CollapsibleSection>
            </div> : null}
            {!positionFocusSimulationId ? <CollapsibleSection
              title={collapseAccountOverview ? "口座全体の余力・証拠金詳細" : undefined}
              subtitle={
                collapseAccountOverview
                  ? pendingCashEffects.length > 0
                    ? "未反映現金増減を含め、必要時だけ口座全体を確認します。"
                    : "未反映現金増減がないため、必要時だけ口座全体を確認します。"
                  : undefined
              }
              collapsed={collapseAccountOverview}
            >
              <AccountOverview
                workspace={activeWorkspace}
                accountInputs={accountInputs}
                referenceFxRateJPY={selected.referenceFxRateJPY ?? selected.fxRateJPY}
                referenceFxQuote={sameDayUsdJpyQuote}
                pendingCashEffects={pendingCashEffects}
                onApplyCashEffect={(effect) => applyAccountCashAdjustment(createAccountCashAdjustment(effect))}
                onResolveCashEffect={goToPendingCashEffectSource}
                onChange={updateAccountState}
              />
            </CollapsibleSection> : null}
            {showSelectedHistoryDetails ? (
              <HistoryStatusCard
                simulation={selectedWithAccount}
                stockHoldingMode={assignedPutStockHoldingMode}
                assignedPutLeg={assignedShortPutLeg}
                denominatorFormula={assignedPutDenominatorFormula}
                stockTransfer={selectedStockTransfer}
                stockEvaluation={selectedStockHoldingEvaluation}
              />
            ) : null}
            {(showSelectedHistoryDetails || positionFocusSimulationId) && isVerticalSpreadType(selected.strategyType) ? (
              <SpreadPerformancePreview simulation={selected} anchor editable={!showSelectedHistoryDetails} onChange={upsertSimulation} onUngroup={selected.strategyGroupId ? () => { const result = useOptionsStore.getState().ungroupSpread(selected.id); setQuoteStatus(result.reason ?? "組み合わせを解除しました。2本の約定は単独建玉に残しています。"); if (!result.reason) setPositionFocusSimulationId(null); } : undefined} onDraft={(leg) => {
                upsertSimulation({ ...selected, optionCloseExecutions: [...(selected.optionCloseExecutions ?? []), createOptionCloseExecutionDraft({ simulation: selected, leg, closePriceUSD: leg.closePlan?.closePriceUSD ?? leg.closeCostUSD ?? 0 })] });
                setIsEditorOpen(true);
                setEditorFocusRequest({ anchorId: "option-close-executions", requestId: Date.now() });
              }} />
            ) : null}
            {(showSelectedHistoryDetails || positionFocusSimulationId) && !isVerticalSpreadType(selected.strategyType) ? (
              <CollapsibleSection
                title={
                  orderPrepCoveredCallMode
                    ? "予定値サマリー詳細"
                    : openCoveredCallManagementMode
                      ? "建玉中カバードコールの主要指標"
                      : undefined
                }
                subtitle={
                  orderPrepCoveredCallMode
                    ? "上部の注文判断カードと同じ予定値を、従来形式で確認します。"
                    : openCoveredCallManagementMode
                      ? "受取プレミアム、使用分母、プレミアム年率、権利行使時想定を確認します。"
                      : undefined
                }
                collapsed={orderPrepCoveredCallMode}
              >
                <SummaryCards
                  simulation={taxSimulation}
                  primaryDenominator={primaryWithNet}
                  taxResult={taxResult}
                  blockingCount={countableWarnings.filter((warning) => warning.blocking).length}
                  coveredCallAssignmentPreview={historyResultMode ? null : coveredCallAssignmentPreview}
                  primaryWarning={countableWarnings.find((warning) => warning.blocking) ?? countableWarnings[0]}
                  onWarningAction={(warning) => goToWarningAction(selected.id, warning)}
                  historyMode={showSelectedHistoryDetails}
                  stockHoldingMode={assignedPutStockHoldingMode}
                  denominatorFormula={assignedPutDenominatorFormula}
                  stockTransfer={selectedStockTransfer}
                  hidePutAssignmentCard={openCoveredCallManagementMode || orderPrepCoveredCallMode}
                  statusCardTitle={openCoveredCallManagementMode ? "カバー状態" : undefined}
                  okStatusValue={openCoveredCallManagementMode ? "カバー済み" : undefined}
                  okStatusNote={
                    openCoveredCallManagementMode
                      ? `N口座${selectedCoveredCallCoverage.coveredShares}株を参照しています。必要株数 ${selectedCoveredCallCoverage.requiredShares}株。`
                      : undefined
                  }
                  accountInputs={accountInputs}
                  currentEstimate={currentPositionEstimate}
                  onOpenConfirmedCloseExecution={(executionId) => openConfirmedCloseExecution(selected.id, executionId)}
                  historyAnnualReturnMissingReason={historyPerformance.historicalAnnualReturnMissingReason}
                  historyHoldingPeriodReturnPct={historyPerformance.holdingPeriodReturnPct}
                  historyHoldingDays={historyPerformance.realizedOptionDays}
                  historyRealizedProfitUSD={historyPerformance.realizedOptionProfitUSD}
                />
              </CollapsibleSection>
            ) : null}
            {(showSelectedHistoryDetails || positionFocusSimulationId) && !isVerticalSpreadType(selected.strategyType) ? (showSelectedHistoryDetails ? (
              <DenominatorTable
                denominators={denominators}
                collapsible
                defaultOpen={false}
                title="分母の参考比較"
                subtitle="終了済み履歴では参考表示です。主な確認は実績分母を見ます。"
              />
            ) : !historyResultMode && orderPrepCoveredCallMode ? (
              <>
                <CollapsibleSection title="注文前チェックリスト詳細" subtitle="上部のチェックリストと同じ内容です。リスク警告を含めて確認する場合に開きます。" collapsed>
                  <RiskPanel warnings={warnings} checklist={checklist} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                </CollapsibleSection>
                <DenominatorTable
                  denominators={denominators}
                  collapsible
                  defaultOpen={false}
                  title="分母比較"
                  subtitle="注文前カバードコールでは、主表示は取得原価ベースです。必要時だけ比較します。"
                />
                <CollapsibleSection title="年率換算の計算根拠" subtitle="プレミアム年率や分母の計算式を確認します。" collapsed>
                  <AnnualReturnFormula
                    simulation={selectedWithAccount}
                    primaryDenominator={primaryWithNet}
                    taxResult={taxResult}
                    currentEstimateFxQuote={sameDayUsdJpyQuote}
                  />
                </CollapsibleSection>
                <CollapsibleSection title="税務・NISA等の参考情報" subtitle="注文前の予定値です。実績成績にはまだ含めません。" collapsed>
                  <TaxComparisonCard
                    taxResult={taxResult}
                    nisaComparison={nisaComparison}
                    stockSettlementTax={stockSettlementTax}
                    taxBucketSummary={taxBucketSummary}
                  />
                </CollapsibleSection>
                <CollapsibleSection title="上昇/レンジ/下落シナリオ" subtitle="必要時だけシナリオ別の満期想定を確認します。" collapsed>
                  <ScenarioCards scenarios={scenarios} />
                </CollapsibleSection>
                <CollapsibleSection
                  title="反対売買判断"
                  subtitle="注文前では主表示にしません。建玉後や変更判断時に使います。"
                  collapsed
                  open={closeDecisionSectionOpen}
                  onOpenChange={setCloseDecisionSectionOpen}
                >
                  <CloseDecisionCard
                    simulation={selected}
                    saxoOrderCandidates={saxoOrderCandidates}
                    accountInputs={accountInputs}
                    currentEstimateFxQuote={sameDayUsdJpyQuote}
                    onChange={upsertSimulation}
                    focusRequest={closeDecisionFocusRequest}
                    onExecutionDraft={() => {
                      setIsEditorOpen(true);
                      setEditorFocusRequest({ anchorId: "option-close-executions", requestId: Date.now() });
                    }}
                  />
                </CollapsibleSection>
                <CollapsibleSection title="分母チャート" subtitle="必要時だけ分母別の大きさを確認します。" collapsed>
                  <DenominatorChart denominators={denominators} />
                </CollapsibleSection>
              </>
            ) : !historyResultMode && openCoveredCallManagementMode ? (
              <>
                <PayoffChart simulation={selectedWithAccount} points={payoff} />
                <CollapsibleSection
                  title="参考情報"
                  subtitle="税務、シナリオ、分母比較、反対売買判断などは必要時だけ確認します。"
                  collapsed
                  open={coveredCallReferenceOpen}
                  onOpenChange={setCoveredCallReferenceOpen}
                >
                  <div id="covered-call-reference-info" className="grid gap-4">
                    <CloseDecisionCard
                      simulation={selected}
                      saxoOrderCandidates={saxoOrderCandidates}
                      accountInputs={accountInputs}
                      currentEstimateFxQuote={sameDayUsdJpyQuote}
                      onChange={upsertSimulation}
                      focusRequest={closeDecisionFocusRequest}
                      onExecutionDraft={() => {
                        setIsEditorOpen(true);
                        setEditorFocusRequest({ anchorId: "option-close-executions", requestId: Date.now() });
                      }}
                    />
                    <RiskPanel warnings={warnings} checklist={[]} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                    <DenominatorTable
                      denominators={denominatorsForDisplay}
                      collapsible
                      defaultOpen={false}
                      title="分母比較"
                      subtitle="建玉中カバードコールでは、主表示はN口座保有株の取得原価ベースです。必要時だけ比較します。"
                    />
                    <AnnualReturnFormula
                      simulation={selectedWithAccount}
                      primaryDenominator={primaryWithNet}
                      taxResult={taxResult}
                      currentEstimateFxQuote={sameDayUsdJpyQuote}
                    />
                    <TaxComparisonCard
                      taxResult={taxResult}
                      nisaComparison={nisaComparison}
                      stockSettlementTax={stockSettlementTax}
                      taxBucketSummary={taxBucketSummary}
                    />
                    <ScenarioCards scenarios={scenarios} />
                    <DenominatorChart denominators={denominatorsForDisplay} />
                  </div>
                </CollapsibleSection>
              </>
            ) : !historyResultMode ? (
              isLongOptionDetailMode ? (
              <>
                <section className="grid gap-4">
                  <div className="px-1">
                    <h2 className="text-lg font-bold text-slate-950">時間価値・反対売買判断</h2>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                      買いオプションは満期保有ではなく、現在オプション価格、時間価値減衰、本質価値進捗、利確/損切りラインを主に確認します。
                    </p>
                  </div>
                  <CloseDecisionCard
                    simulation={selected}
                    saxoOrderCandidates={saxoOrderCandidates}
                    accountInputs={accountInputs}
                    currentEstimateFxQuote={sameDayUsdJpyQuote}
                    onChange={upsertSimulation}
                    focusRequest={closeDecisionFocusRequest}
                    defaultOpen
                    onExecutionDraft={() => {
                      setIsEditorOpen(true);
                      setEditorFocusRequest({ anchorId: "option-close-executions", requestId: Date.now() });
                    }}
                  />
                  {hasActionableWarnings || !checklistComplete ? (
                    <RiskPanel warnings={warnings} checklist={checklist} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                  ) : (
                    <CollapsibleSection
                      title="リスク警告・注文前チェックリスト詳細"
                      subtitle="警告なし、全チェック済みのため折り畳んでいます。"
                      collapsed
                    >
                      <RiskPanel warnings={warnings} checklist={checklist} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                    </CollapsibleSection>
                  )}
                </section>
                <CollapsibleSection
                  title="満期保有した場合の参考図"
                  subtitle="買いオプションの主判断ではありません。満期まで保有・権利行使した場合だけ参考として確認します。"
                  collapsed
                >
                  <PayoffChart simulation={selectedWithAccount} points={payoff} title="満期保有した場合の参考図" />
                </CollapsibleSection>
                <CollapsibleSection title="分母比較・年率換算の参考" subtitle="建玉時支払額や分母の根拠を必要時だけ確認します。" collapsed>
                  <section className="grid gap-4 xl:grid-cols-2">
                    <DenominatorChart denominators={denominatorsForDisplay} />
                    <DenominatorTable denominators={denominatorsForDisplay} />
                  </section>
                  <div className="mt-4">
                    <AnnualReturnFormula
                      simulation={selectedWithAccount}
                      primaryDenominator={primaryWithNet}
                      taxResult={taxResult}
                      currentEstimateFxQuote={sameDayUsdJpyQuote}
                    />
                  </div>
                </CollapsibleSection>
                <CollapsibleSection title="税務・ケース別参考" subtitle="税務区分、NISA等との比較、満期ケース別の参考値を必要時だけ確認します。" collapsed>
                  <TaxComparisonCard
                    taxResult={taxResult}
                    nisaComparison={nisaComparison}
                    stockSettlementTax={stockSettlementTax}
                    taxBucketSummary={taxBucketSummary}
                    isUnsettled={isUnsettledForTax}
                  />
                  <div className="mt-4">
                    <ScenarioCards scenarios={scenarios} compactUnsettled={isUnsettledForTax} />
                  </div>
                </CollapsibleSection>
              </>
              ) : (
              <>
                <section className="grid gap-4">
                  {isShortPutDetailMode && tradeJudgmentQuiet ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-950">
                      <span className="font-bold">取引判断: 問題なし</span>
                      <span className="text-xs font-semibold">
                        {hasOnlyInfoWarnings ? `情報メモ ${warnings.length}件 / ` : ""}注文前NGなし / チェックリスト確認済み。詳細は必要時だけ開きます。
                      </span>
                    </div>
                  ) : (
                    <div className="px-1">
                      <h2 className="text-lg font-bold text-slate-950">
                        取引判断: {tradeJudgmentQuiet ? "問題なし" : "要確認"}
                      </h2>
                      <p className="mt-1 text-sm leading-6 text-slate-600">
                        {tradeJudgmentQuiet
                          ? "次に確認: 必要時だけ反対売買判断を開きます。"
                          : "反対売買判断、リスク警告、注文前チェックリストを確認します。"}
                      </p>
                      {hasOnlyInfoWarnings ? (
                        <p className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm leading-6 text-sky-950">
                          情報メモ {warnings.length}件。警告や注文前NGはありません。
                        </p>
                      ) : null}
                      {tradeJudgmentQuiet ? (
                        <p className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm leading-6 text-emerald-950">
                          注文前チェックリストは全項目確認済みです。
                        </p>
                      ) : null}
                    </div>
                  )}
                  <CollapsibleSection
                    title="反対売買判断"
                    subtitle="途中決済を検討する時だけ開きます。"
                    collapsed={!hasActionableWarnings}
                    open={closeDecisionSectionOpen}
                    onOpenChange={setCloseDecisionSectionOpen}
                  >
                    <CloseDecisionCard
                      simulation={selected}
                      saxoOrderCandidates={saxoOrderCandidates}
                      accountInputs={accountInputs}
                      currentEstimateFxQuote={sameDayUsdJpyQuote}
                      onChange={upsertSimulation}
                      focusRequest={closeDecisionFocusRequest}
                      onExecutionDraft={() => {
                        setIsEditorOpen(true);
                        setEditorFocusRequest({ anchorId: "option-close-executions", requestId: Date.now() });
                      }}
                    />
                  </CollapsibleSection>
                  {hasActionableWarnings || !checklistComplete ? (
                    <RiskPanel warnings={warnings} checklist={checklist} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                  ) : (
                    <CollapsibleSection
                      title="リスク警告・注文前チェックリスト詳細"
                      subtitle="警告なし、全チェック済みのため折り畳んでいます。"
                      collapsed
                    >
                      <RiskPanel warnings={warnings} checklist={checklist} onChecklistChange={updateChecklist} onWarningAction={(warning) => goToWarningAction(selected.id, warning)} />
                    </CollapsibleSection>
                  )}
                </section>
                {isShortPutDetailMode ? (
                  <>
                    <CollapsibleSection
                      title="損益図・分母比較・年率根拠"
                      subtitle="プット売りでは主カードを優先し、詳細は必要時だけ確認します。"
                      collapsed
                    >
                      <section className="grid gap-4 xl:grid-cols-2">
                        <PayoffChart simulation={selectedWithAccount} points={payoff} />
                        <DenominatorChart denominators={denominatorsForDisplay} />
                      </section>
                      <div className="mt-4">
                        <DenominatorTable denominators={denominatorsForDisplay} />
                      </div>
                      <div className="mt-4">
                        <AnnualReturnFormula
                          simulation={selectedWithAccount}
                          primaryDenominator={primaryWithNet}
                          taxResult={taxResult}
                          currentEstimateFxQuote={sameDayUsdJpyQuote}
                        />
                      </div>
                    </CollapsibleSection>
                    <CollapsibleSection
                      title="税務・ケース別参考"
                      subtitle="税務区分、NISA等との比較、株価ケース別の参考値は必要時だけ確認します。"
                      collapsed
                    >
                      <TaxComparisonCard
                        taxResult={taxResult}
                        nisaComparison={nisaComparison}
                        stockSettlementTax={stockSettlementTax}
                        taxBucketSummary={taxBucketSummary}
                        isUnsettled={isUnsettledForTax}
                      />
                      <div className="mt-4">
                        <ScenarioCards scenarios={scenarios} compactUnsettled={isUnsettledForTax} />
                      </div>
                    </CollapsibleSection>
                  </>
                ) : (
                  <>
                    <section className="grid min-w-0 grid-cols-1 gap-4">
                      <div className="px-1">
                        <h2 className="text-lg font-bold text-slate-950">損益・分母</h2>
                        <p className="mt-1 text-sm leading-6 text-slate-600">
                          満期時の損益図、分母の大きさ、分母比較、年率換算の根拠をまとめて確認します。
                        </p>
                      </div>
                      <section className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
                        <PayoffChart simulation={selectedWithAccount} points={payoff} />
                        <DenominatorChart denominators={denominatorsForDisplay} />
                      </section>
                      <DenominatorTable denominators={denominatorsForDisplay} />
                      <AnnualReturnFormula
                        simulation={selectedWithAccount}
                        primaryDenominator={primaryWithNet}
                        taxResult={taxResult}
                        currentEstimateFxQuote={sameDayUsdJpyQuote}
                      />
                    </section>
                    <section className="grid gap-4">
                      <div className="px-1">
                        <h2 className="text-lg font-bold text-slate-950">税務・ケース別参考</h2>
                        <p className="mt-1 text-sm leading-6 text-slate-600">
                          税務区分、NISA等との比較、株価ケース別の参考値をまとめて確認します。
                        </p>
                      </div>
                      <TaxComparisonCard
                        taxResult={taxResult}
                        nisaComparison={nisaComparison}
                        stockSettlementTax={stockSettlementTax}
                        taxBucketSummary={taxBucketSummary}
                        isUnsettled={isUnsettledForTax}
                      />
                      <ScenarioCards scenarios={scenarios} compactUnsettled={isUnsettledForTax} />
                    </section>
                  </>
                )}
              </>
              )
            ) : null) : null}
            {!positionFocusSimulationId && activeWorkspace === "live" ? (
              <CollapsibleSection
                title={compactCoveredCallMode ? "ホイール管理詳細" : undefined}
                subtitle={compactCoveredCallMode ? "主判断後、ホイール状態を確認する場合に開きます。" : undefined}
                collapsed={compactCoveredCallMode && !wheelFocusRequest?.stockIdentity && !wheelFocusRequest?.cycleId}
              >
                <WheelPanel
                  observation={holdingObservation}
                  onRegisterCurrentStock={registerObservedStock}
                  onOpenWheelCycle={openRegisteredWheelCycle}
                  onReviewAcquisition={id => { const item = simulations.find(simulation => simulation.id === id); const task = item && getWorkflowTasks(item)[0]; if (task) goToWorkflowTask(id, task); }}
                  cycles={wheelCycles}
                  events={wheelEvents}
                  stockTransfers={stockTransfers}
                  simulations={simulations}
                  stockEvaluationsByCycleId={stockEvaluationsByWheelId}
                  focusRequest={wheelFocusRequest}
                  onCreateFromSelected={
                    isPendingSaxoStockAcquisition(selected) || ((selected.accountEnvironment === "PROD_N_USD_SETTLEMENT" || selected.accountCode === "N") &&
                    (selected.strategyType === "short_put" || selected.strategyType === "synthetic_forward") &&
                    selected.optionLegs.some((leg) => leg.type === "put" && leg.side === "sell"))
                      ? undefined
                      : () => createWheelCycleFromSimulation(selected)
                  }
                  selectedTransferRecorded={selectedStockTransferRecorded}
                  selectedPendingAcquisition={isPendingSaxoStockAcquisition(selected)}
                  onCreateTransferFromSelected={canCreateStockTransferFromSelected ? () => createStockTransferFromSimulation(selected) : undefined}
                  onCreateCoveredCallFromCycle={(cycle) => createCoveredCallFromWheelCycle(cycle.id)}
                />
              </CollapsibleSection>
            ) : !positionFocusSimulationId ? (
              <DemoWheelNotice />
            ) : null}
          </>
        )}
      </div>
      <BackToTopButton targetId={activeView === "performance" ? "performance-view-top" : "positions-view-top"} />
    </main>
  );
}

function CollapsibleSection({
  title,
  subtitle,
  collapsed,
  open,
  onOpenChange,
  children,
}: {
  title?: string;
  subtitle?: string;
  collapsed?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  if (!collapsed || !title) return <>{children}</>;
  const detailsProps = open === undefined ? {} : { open };
  return (
    <details
      {...detailsProps}
      className="rounded-lg border border-slate-200 bg-white shadow-sm"
      onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-900">
        {title}
        {subtitle ? <span className="ml-2 font-normal text-slate-500">{subtitle}</span> : null}
      </summary>
      <div className="border-t border-slate-200 p-3">
        {children}
      </div>
    </details>
  );
}

function CoveredCallOrderPrepPanel({
  simulation,
  checklist,
  onChecklistChange,
  onOpenOrderEditor,
  payoff,
}: {
  simulation: TradeSimulation;
  checklist: ChecklistItem[];
  onChecklistChange: (id: string, checked: boolean) => void;
  onOpenOrderEditor: () => void;
  payoff: PayoffPoint[];
}) {
  const premiumDisplay = calculateDashboardPremiumDisplay(simulation);
  const callLeg = simulation.optionLegs.find((leg) => leg.type === "call" && leg.side === "sell");
  const assignment = premiumDisplay.coveredCallAssignmentEstimate;
  const shares = simulation.stockPosition?.shares ?? 0;
  const averageCost = simulation.stockPosition?.averageCostUSD ?? 0;
  const coveredShares = callLeg ? Math.max(1, callLeg.quantity * 100) : Math.max(1, shares);
  const premiumPerShare = premiumDisplay.premiumUSD / coveredShares;
  const coveredCallBreakeven = averageCost > 0 ? averageCost - premiumPerShare : undefined;
  const nextAction = callLeg
    ? "注文内容を確認し、チェックリストを完了してからSaxoで発注します。約定後にまとめて取得し、建玉開始候補として確認します。"
    : "C売り脚の満期日、権利行使価格、プレミアムを入力してください。";

  return (
    <section className="grid gap-3">
      <div className="rounded-lg border border-teal-200 bg-teal-50 p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-teal-700">注文前モード</div>
            <h2 className="mt-1 text-lg font-bold text-slate-950">
              N口座で{simulation.ticker} {shares}株を保有中。{callLeg ? `C${formatNumber(callLeg.strikeUSD)}カバードコール注文前です。` : "カバードコール注文前です。"}
            </h2>
            <p className="mt-2 text-sm leading-6 text-teal-950">
              注文前の予定値です。実績成績や税務集計には、約定確認・決済・株式譲渡を記録するまで混ぜません。
            </p>
          </div>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-teal-800 ring-1 ring-teal-200">Read-only / 手入力確認</span>
        </div>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950">注文判断カード</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">
              今見るべき予定プレミアム、年率、権利行使時想定、損益分岐点をまとめています。
            </p>
          </div>
          <button
            type="button"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800"
            onClick={onOpenOrderEditor}
          >
            注文内容を確認
          </button>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <DecisionMetric label="予定プレミアム" value={formatUSD(premiumDisplay.premiumUSD)} note={premiumDisplay.effectiveFxRateJPY ? `参考 ${formatJPY(premiumDisplay.premiumJPY)}` : "参考JPY未計算"} />
          <DecisionMetric label="手数料後プレミアム" value={formatUSD(premiumDisplay.netAfterFeesUSD ?? premiumDisplay.premiumUSD)} note={`DTE ${premiumDisplay.dte}日`} />
          <DecisionMetric
            label="プレミアム年率"
            value={premiumDisplay.annualReturnPct !== undefined ? `予定 ${formatPct(premiumDisplay.annualReturnPct)}` : "未計算"}
            note={premiumDisplay.netAnnualReturnPct !== undefined ? `手数料後 ${formatPct(premiumDisplay.netAnnualReturnPct)}` : "分母または満期日を確認"}
          />
          <DecisionMetric label="権利行使価格" value={callLeg ? formatUSD(callLeg.strikeUSD) : "未入力"} note={`保有取得単価 ${formatUSD(averageCost)}`} />
          <DecisionMetric label="損益分岐点" value={coveredCallBreakeven !== undefined ? formatUSD(coveredCallBreakeven) : "未入力"} note="取得単価から1株あたり予定プレミアムを控除した下側目安" />
          <DecisionMetric label="株式売却益" value={assignment ? formatUSD(assignment.stockSaleGainUSD) : "未計算"} note="権利行使された場合の株式部分" />
          <DecisionMetric label="プレミアム込み想定益" value={assignment ? formatUSD(assignment.totalWithPremiumUSD) : "未計算"} note={assignment ? `手数料後 ${formatUSD(assignment.totalAfterFeesUSD)}` : "C売り条件を入力"} />
          <DecisionMetric
            label="権利行使時想定年率"
            value={assignment?.annualReturnPct !== undefined ? formatPct(assignment.annualReturnPct) : "未計算"}
            note={assignment?.netAnnualReturnPct !== undefined ? `手数料後 ${formatPct(assignment.netAnnualReturnPct)}` : "実績には含めません"}
          />
        </div>
        <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-950">
          <span className="font-bold">次にやること: </span>{nextAction}
        </div>
      </section>

      <PayoffChart simulation={simulation} points={payoff} />

      <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950">注文前チェックリスト</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">注文内容を確認する直前に、未確認項目だけチェックします。</p>
          </div>
          <button
            type="button"
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50"
            onClick={onOpenOrderEditor}
          >
            注文内容を確認
          </button>
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          {checklist.map((item) => (
            <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-md border border-slate-200 p-3 text-sm">
              <input
                className="mt-0.5 h-5 w-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                type="checkbox"
                checked={item.passed}
                onChange={(event) => onChecklistChange(item.id, event.target.checked)}
              />
              <div>
                <div className="font-semibold text-slate-900">{item.label}</div>
                {!item.passed ? <div className="mt-1 text-slate-500">未確認です。注文前に確認してからチェックします。</div> : null}
              </div>
            </label>
          ))}
        </div>
      </section>
    </section>
  );
}

function CoveredCallOpenManagementPanel({
  simulation,
  coverage,
  onOpenCloseDecision,
  onOpenNStock,
  onDownloadJson,
}: {
  simulation: TradeSimulation;
  coverage: ReturnType<typeof resolveEffectiveCoveredCallSimulation>["coverage"];
  onOpenCloseDecision: () => void;
  onOpenNStock: () => void;
  onDownloadJson: () => void;
}) {
  const premiumDisplay = calculateDashboardPremiumDisplay(simulation);
  const callLeg = getShortCallLegs(simulation)[0];
  const assignment = premiumDisplay.coveredCallAssignmentEstimate;
  const strike = callLeg?.strikeUSD ?? 0;
  const currentPrice = simulation.currentPriceUSD;
  const nearStrike = strike > 0 && currentPrice > 0 && currentPrice >= strike * 0.97;
  const aboveStrike = strike > 0 && currentPrice >= strike;
  const nextAction = aboveStrike
    ? "株価が権利行使価格以上です。権利行使される可能性があります。株を渡してよいか確認し、残したい場合は反対売買判断へ進みます。"
    : nearStrike
      ? "株価が権利行使価格付近です。満期前まで監視し、株を残したくなったら反対売買判断へ進みます。"
      : "満期前まで監視します。株を残したくなったら反対売買判断へ進みます。";

  return (
    <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">建玉中カバードコール管理モード</div>
          <h2 className="mt-1 text-lg font-bold text-slate-950">
            N口座で{simulation.ticker} {coverage.coveredShares}株保有、{callLeg ? `C${formatNumber(callLeg.strikeUSD)}を${callLeg.quantity}枚売り中` : "C売り建玉中"}です。
          </h2>
          <p className="mt-2 text-sm leading-6 text-emerald-950">
            カバー済み: N口座{coverage.coveredShares}株を参照しています。必要株数 {coverage.requiredShares}株。
          </p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">建玉中 / カバー済み</span>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <DecisionMetric
          label="受取プレミアム"
          value={formatUSD(premiumDisplay.premiumUSD)}
          note={premiumDisplay.effectiveFxRateJPY ? `参考 ${formatJPY(premiumDisplay.premiumJPY)}` : "N口座USD主計算。参考JPY未計算。"}
        />
        <DecisionMetric
          label="満期日 / 残日数"
          value={callLeg ? callLeg.expiryDate : simulation.expiryDate}
          note={`${premiumDisplay.dte}日換算。満期前に株価と意向を確認します。`}
        />
        <DecisionMetric
          label="権利行使価格"
          value={callLeg ? formatUSD(callLeg.strikeUSD) : "未入力"}
          note={simulation.currentPriceUSD > 0 ? `現在株価 ${formatUSD(simulation.currentPriceUSD)}` : "現在株価未取得"}
        />
        <DecisionMetric
          label="プレミアム年率"
          value={premiumDisplay.annualReturnPct !== undefined ? formatPct(premiumDisplay.annualReturnPct) : "未計算"}
          note={premiumDisplay.netAnnualReturnPct !== undefined ? `手数料後 ${formatPct(premiumDisplay.netAnnualReturnPct)}` : "N口座保有株の取得原価ベース"}
        />
        <DecisionMetric label="使用分母" value={assignment ? formatUSD(assignment.costBasisDenominatorUSD) : "未計算"} note="N口座保有株の取得原価ベースです。" />
        <DecisionMetric label="権利行使時想定益" value={assignment ? formatUSD(assignment.totalWithPremiumUSD) : "未計算"} note={assignment ? `手数料後 ${formatUSD(assignment.totalAfterFeesUSD)}` : "C売り条件を確認"} />
        <DecisionMetric
          label="権利行使時想定年率"
          value={assignment?.annualReturnPct !== undefined ? formatPct(assignment.annualReturnPct) : "未計算"}
          note={assignment?.netAnnualReturnPct !== undefined ? `手数料後 ${formatPct(assignment.netAnnualReturnPct)}。実績には含めません。` : "実績には含めません。"}
        />
        <DecisionMetric label="カバー状態" value="カバー済み" note={`N口座${coverage.coveredShares}株 / 必要${coverage.requiredShares}株。`} />
      </div>
      <div className="mt-4 rounded-md border border-amber-200 bg-white px-3 py-2 text-sm leading-6 text-amber-950">
        <span className="font-bold">次にやること: </span>{nextAction}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="rounded-md bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800" onClick={onOpenCloseDecision}>
          反対売買判断へ
        </button>
        <button type="button" className="rounded-md border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100" onClick={onOpenNStock}>
          N口座保有株を確認
        </button>
        <button type="button" className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50" onClick={onDownloadJson}>
          JSONバックアップ
        </button>
      </div>
    </section>
  );
}

function DecisionMetric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="numeric-input mt-1 text-xl font-bold text-slate-950">{value}</div>
      <p className="mt-1 text-xs leading-5 text-slate-600">{note}</p>
    </div>
  );
}

function HistoryStatusCard({
  simulation,
  stockHoldingMode,
  assignedPutLeg,
  denominatorFormula,
  stockTransfer,
  stockEvaluation,
}: {
  simulation: TradeSimulation;
  stockHoldingMode: boolean;
  assignedPutLeg?: TradeSimulation["optionLegs"][number];
  denominatorFormula?: string;
  stockTransfer?: StockTransferEvent;
  stockEvaluation?: StockHoldingEvaluation;
}) {
  const acquisition = simulation.stockAcquisition;
  const ticker = simulation.ticker || simulation.underlyingName || "対象銘柄";
  const isTransferredToN = Boolean(stockTransfer);
  const accountLabel =
    acquisition?.accountEnvironment === "PROD_N_USD_SETTLEMENT"
      ? "N口座 / USD"
      : acquisition?.accountEnvironment === "DEMO_JPY_BASE"
        ? "DEMO / JPY"
        : "P口座 / JPY";
  const currentHoldingLabel = isTransferredToN ? "N口座 / USD" : accountLabel;
  const sourceText =
    stockHoldingMode && acquisition && assignedPutLeg
      ? `${acquisition.acquisitionDate} ${ticker} ${formatNumber(assignedPutLeg.strikeUSD)}P 権利行使`
      : `${getStatusLabel(simulation.status)}の実績履歴`;

  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-amber-700">現在の状態</p>
          <h2 className="mt-1 text-lg font-bold text-slate-950">
            {stockHoldingMode && acquisition
              ? `オプション建玉はありません。${currentHoldingLabel}で${ticker} ${stockTransfer?.shares ?? acquisition.shares}株を保有しています。`
              : `${getStatusLabel(simulation.status)}の履歴実績を確認しています。`}
          </h2>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-amber-800 ring-1 ring-amber-200">
          履歴実績モード
        </span>
      </div>
      <div className="mt-3 grid gap-3 text-sm text-slate-700 md:grid-cols-3">
        <div>
          <div className="font-bold text-slate-900">取得元</div>
          <p className="mt-1">{sourceText}</p>
        </div>
        <div>
          <div className="font-bold text-slate-900">次にやること</div>
          <p className="mt-1">
            {stockHoldingMode
              ? isTransferredToN
                ? "JSONバックアップを保存してください。カバードコールを始める場合はC売り候補を確認します。"
                : "JSONバックアップを保存。P→N移管した場合のみ移管記録へ進みます。"
              : "実績入力を確認し、必要ならJSONバックアップを保存します。"}
          </p>
        </div>
        <div>
          <div className="font-bold text-slate-900">実績分母</div>
          <p className="mt-1">
            {denominatorFormula ?? "現物株の現在時価は、終了済みオプションの実績年率には混ぜません。"}
          </p>
        </div>
      </div>
      {stockHoldingMode && acquisition ? (
        <div className="mt-3 rounded-md bg-white px-3 py-2 text-sm text-slate-700 ring-1 ring-amber-100">
          <div>取得履歴: {acquisition.acquisitionDate} {accountLabel}で{acquisition.shares}株 @ {formatUSD(acquisition.priceUSD)}を取得</div>
          {stockTransfer ? (
            <>
              <div>移管履歴: {stockTransfer.transferDate} P口座からN口座へ{stockTransfer.shares}株を移管</div>
              <div>現在保有: N口座 / USD / {stockTransfer.shares}株 / 平均取得単価 {formatUSD(stockTransfer.costBasisUSD)}</div>
            </>
          ) : null}
        </div>
      ) : null}
      {stockHoldingMode && stockEvaluation ? (
        <div className="mt-3">
          <StockHoldingEvaluationCard evaluation={stockEvaluation} />
        </div>
      ) : null}
    </section>
  );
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

function isStockSettlementComplete(simulation: TradeSimulation): boolean {
  const settlement = simulation.stockSettlement;
  return Boolean(
    settlement?.enabled &&
      settlement.settlementDate &&
      Number.isFinite(settlement.shares) &&
      settlement.shares > 0 &&
      Number.isFinite(settlement.sellPriceUSD) &&
      settlement.sellPriceUSD > 0 &&
      Number.isFinite(settlement.costBasisUSD) &&
      settlement.costBasisUSD > 0,
  );
}

function describeSaxoPositionLinkDiffs(
  position: SaxoApiPositionSnapshot,
  simulation: TradeSimulation,
  leg: OptionLeg,
  resolvedPremium: number,
  resolvedQuantity: number,
): string[] {
  const diffs: string[] = [];
  if (position.strike !== undefined && Number.isFinite(position.strike) && Math.abs(leg.strikeUSD - position.strike) > 0.001) {
    diffs.push(`${leg.type.toUpperCase()}${formatNumber(leg.strikeUSD)}→${(position.optionType ?? leg.type).toUpperCase()}${formatNumber(position.strike)}`);
  }
  const appExpiry = (leg.expiryDate || simulation.expiryDate || "").slice(0, 10);
  const saxoExpiry = position.expiry?.slice(0, 10);
  if (appExpiry && saxoExpiry && appExpiry !== saxoExpiry) {
    diffs.push(`満期 ${appExpiry}→${saxoExpiry}`);
  }
  if (Number.isFinite(resolvedPremium) && Math.abs(leg.premiumUSD - resolvedPremium) > 0.005) {
    diffs.push(`${formatUSD(leg.premiumUSD)}→${formatUSD(resolvedPremium)}`);
  }
  if (Number.isFinite(resolvedQuantity) && Math.abs(leg.quantity - resolvedQuantity) > 0.0001) {
    diffs.push(`${formatNumber(leg.quantity)}枚→${formatNumber(resolvedQuantity)}枚`);
  }
  return diffs;
}

function DemoWheelNotice() {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-lg font-bold text-slate-950">DEMO / JPYベース検証</h2>
      <p className="mt-1 text-sm leading-6 text-slate-600">
        DEMOはJPYベースの検証用です。本番USD決済口座の残高管理、JPY→USD資金振替、移管後のUSDホイール台帳を検証済みデータとして扱いません。
      </p>
    </section>
  );
}

function PerformanceView({
  summary,
  selectedYear,
  onYearChange,
  onIssueAction,
  workspace,
}: {
  summary: ReturnType<typeof calculateYearlyPerformanceSummary>;
  selectedYear: number;
  onYearChange: (year: number) => void;
  onIssueAction: (issue: YearlyPerformanceIssue) => void;
  workspace: "demo" | "live";
}) {
  return (
    <section className="grid gap-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <BarChart3 className="text-teal-700" size={20} />
          <h2 className="text-lg font-bold text-slate-950">成績</h2>
        </div>
        <p className="mt-1 text-sm leading-6 text-slate-600">
          確認済みの決済実績と入力済みの株式譲渡記録だけを、対象年ごとに集計します。注文前・建玉中・反対売買判断の見積もりは含めません。
        </p>
      </div>
      <YearlyPerformanceSummaryCard
        summary={summary}
        selectedYear={selectedYear}
        onYearChange={onYearChange}
        onIssueAction={onIssueAction}
        workspace={workspace}
        detailsMode="always"
      />
    </section>
  );
}

function formatSaxoHistoryMismatchMessage(
  simulation: TradeSimulation,
  item: SaxoHistoryDiscoveryItem,
  target: "entry" | "close",
): string {
  const selectedLeg = simulation.optionLegs[0];
  const selectedLabel = selectedLeg
    ? `${normalizeTicker(simulation.ticker) || simulation.ticker || "銘柄未入力"} ${selectedLeg.type.toUpperCase()} ${selectedLeg.strikeUSD} ${selectedLeg.expiryDate}`
    : `${normalizeTicker(simulation.ticker) || simulation.ticker || "銘柄未入力"} / 脚未入力`;
  const historyLabel = [
    item.symbol ?? "銘柄未取得",
    item.optionType && item.optionType !== "unknown" ? item.optionType.toUpperCase() : "Put/Call未取得",
    item.strike === undefined ? "権利行使価格未取得" : item.strike,
    item.expiry ?? "満期未取得",
    item.buySell === "buy" ? "買" : item.buySell === "sell" ? "売" : "売買未取得",
    item.openClose === "open" ? "建玉" : item.openClose === "close" ? "決済" : "新規/決済未取得",
  ].join(" ");
  const destination = target === "close" ? "決済実績" : "建玉開始確認";
  return `この履歴は ${historyLabel} の履歴で、選択中の ${selectedLabel} とは銘柄、Put/Call、権利行使価格、満期、数量、口座区分のいずれかが一致しません。${selectedLabel} の${destination}には使えません。`;
}

function AppHeader({
  activeWorkspace,
  switchWorkspace,
  createSimulationFromTemplate,
  onCsv,
  onJson,
  onImportJson,
  onToggleGuide,
  onToggleData,
  onToggleCandidates,
  isCandidatesOpen,
  activeView,
  onViewChange,
  onRefreshQuote,
  onRefreshFx,
  externalQuoteModeLabel,
  quoteStatus,
}: {
  activeWorkspace: "demo" | "live";
  switchWorkspace: (workspace: "demo" | "live") => void;
  createSimulationFromTemplate: () => void;
  onCsv: () => void;
  onJson: () => void;
  onImportJson: () => void;
  onToggleGuide: () => void;
  onToggleData: () => void;
  onToggleCandidates: () => void;
  isCandidatesOpen: boolean;
  activeView: "positions" | "performance";
  onViewChange: (view: "positions" | "performance") => void;
  onRefreshQuote?: () => void;
  onRefreshFx?: () => void;
  externalQuoteModeLabel: string;
  quoteStatus: string;
}) {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="text-xl font-bold tracking-normal">米国株オプション建玉管理・リスク確認</h1>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2 whitespace-nowrap">
          <div className="flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
            <button
              className={`rounded px-3 py-1.5 text-sm font-bold ${
                activeWorkspace === "demo" ? "bg-sky-600 text-white" : "text-slate-700"
              }`}
              onClick={() => switchWorkspace("demo")}
            >
              DEMO
            </button>
            <button
              className={`rounded px-3 py-1.5 text-sm font-bold ${
                activeWorkspace === "live" ? "bg-red-600 text-white" : "text-slate-700"
              }`}
              onClick={() => switchWorkspace("live")}
            >
              REAL
            </button>
          </div>
          <button
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-semibold text-slate-900"
            onClick={() => {
              onViewChange("positions");
              createSimulationFromTemplate();
            }}
          >
            <Plus size={16} />
            新規建玉
          </button>
          <button
            className={`inline-flex h-9 items-center gap-1 rounded-md border px-2 text-sm font-semibold ${
              activeView === "performance"
                ? "border-teal-300 bg-teal-50 text-teal-900"
                : "border-slate-300 bg-white text-slate-900"
            }`}
            onClick={() => onViewChange(activeView === "performance" ? "positions" : "performance")}
            title={activeView === "performance" ? "建玉管理へ戻る" : "成績画面を表示"}
          >
            <BarChart3 size={16} />
            成績
          </button>
          <button
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-900"
            onClick={onToggleGuide}
            title="このアプリの使い方とデータ保存方針を表示"
            aria-label="使い方"
          >
            <HelpCircle size={16} />
          </button>
          <button
            className={`inline-flex h-9 items-center gap-1 rounded-md border px-2 text-sm font-semibold ${
              isCandidatesOpen ? "border-teal-300 bg-teal-50 text-teal-900" : "border-slate-300 bg-white text-slate-900"
            }`}
            onClick={onToggleCandidates}
            title={isCandidatesOpen ? "スクリーニング候補を閉じる" : "スクリーニング候補を表示"}
          >
            <ListChecks size={16} />
            候補
          </button>
          <button
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-900"
            onClick={onToggleData}
            title="データ管理: この端末に保存された入力データの説明と削除"
            aria-label="データ管理"
          >
            <Database size={16} />
          </button>
          <button
            className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900 disabled:opacity-40"
            onClick={onRefreshQuote}
            disabled={!onRefreshQuote}
            title="登録済み建玉の全銘柄について、現在株価を公開クオートから一括取得"
          >
            <TrendingUp size={16} />
            株価
          </button>
          <button
            className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900 disabled:opacity-40"
            onClick={onRefreshFx}
            disabled={!onRefreshFx}
            title="USD/JPY為替レートを取得し、登録済み建玉すべてに一括反映"
          >
            <JapaneseYen size={16} />
            為替
          </button>
          <button
            className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900"
            onClick={onCsv}
          >
            <Download size={16} />
            CSV
          </button>
          <button
            className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900"
            onClick={onJson}
            title="このワークスペースの建玉をJSONでバックアップ"
          >
            <FileJson size={16} />
            JSON
          </button>
          <button
            className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900"
            onClick={onImportJson}
            title="JSONバックアップからこのワークスペースへ復元"
          >
            <Upload size={16} />
            復元
          </button>
        </div>
      </div>
      <div className={activeWorkspace === "demo" ? "bg-sky-50 text-sky-900" : "bg-red-50 text-red-900"}>
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm font-semibold">
          <span>
            {activeWorkspace === "demo"
              ? "DEMO口座ワークスペース: 開発・練習用です。実取引データとは分けて保存します。"
              : "REAL口座ワークスペース: 実資金を前提にした管理用です。DEMOとは別保存です。"}
          </span>
          <span className="font-normal">{quoteStatus || externalQuoteModeLabel}</span>
        </div>
      </div>
    </header>
  );
}
