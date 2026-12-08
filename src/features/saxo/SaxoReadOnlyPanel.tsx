import { forwardRef, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { getStrategyLabel } from "@/domain/strategyLabels";
import { isPendingSaxoStockAcquisition } from "@/domain/saxoAssignmentState";
import { stockObservationIdentity } from "@/domain/holdingsProjection";
import { reconcileClosedSpreadCandidates } from "./closedSpreadImport";
import { isManagedTwoLegStrategy } from "@/domain/verticalSpread";
import { SpreadStrategyCandidates } from "./SpreadStrategyCandidates";
import { SaxoCallbackUriSetup } from "./saxoCallbackUri";
import { getPotentialSpreadPositionIds, getSpreadImportIssueGroups, reconcileStrategyCandidates, type SpreadImportIssue } from "./spreadStrategyImport";
import { emptyStrategyLedger, type PreparedStrategyImport, type StrategyCandidate, type StrategyCoverage, type StrategyLedger } from "@/domain/strategyLedger";
import { Ban, Cable, CheckCircle2, Clipboard, Download, Eye, FilePlus2, Link2, LogOut, RefreshCw, Save, ShieldCheck } from "lucide-react";
import {
  disableSaxoPersistence,
  enableSaxoPersistence,
  fetchSaxoAccounts,
  fetchSaxoAccountsSnapshot,
  fetchSaxoConfigStatus,
  fetchSaxoHistoryDiscovery,
  fetchSaxoOrdersSnapshot,
  fetchSaxoPositionsSnapshot,
  fetchSaxoStatus,
  logoutSaxo,
  saveSaxoLocalConfig,
  startSaxoAuth,
} from "@/features/saxo/saxoApiClient";
import {
  createSaxoSetupGuidance,
  createAccountPatchFromSaxoSnapshot,
  createSaxoAccountDiffRows,
  getSaxoAccountReflectionBlockReason,
  applyPositionAccountMappings,
  applyOrderAccountMappings,
  classifySaxoOrderRole,
  createSaxoPositionDraftSummary,
  createEffectiveSaxoHistoryCandidates,
  findEntryHistoryMatches,
  getSaxoExitOrderReviews,
  findSaxoSyntheticForwardSimulationForPair,
  resolveSaxoSyntheticForwardFillEvidence,
  hasReviewedSyntheticAccountingEvidence,
  findSaxoSyntheticForwardPairing,
  findSaxoAssignmentStockAcquisitionItem,
  getSaxoHistoryCandidateKeys,
  isSaxoHistoryEphemeralInstanceKey,
  getConfirmedMappingForAccount,
  getSaxoHistoryCandidateTarget,
  isSaxoHistoryAutoCreatableClose,
  getSaxoHistoryCandidateTargetForSimulations,
  getSaxoHistoryStableKey,
  hasAppliedSaxoSnapshot,
  isSaxoHistoryMatchingCloseExecution,
  isSaxoHistoryMatchingEntryExecution,
  isSaxoHistoryMatchingOptionLeg,
  isSaxoHistoryMatchingStockAcquisition,
  maskSaxoIdentifier,
  reconcileSaxoPositions,
  resolveSaxoHistoryOptionLegMatch,
  resolveSaxoHistoryUnderlyingSymbol,
  resolveSaxoPositionSymbol,
  resolveSaxoPositionSymbolResolution,
  resolveSaxoCompositeCorrectionCandidate,
  type OpeningHistoryFetchState,
  type SaxoAccountMapping,
  type SaxoApiAccount,
  type SaxoApiAccountSnapshot,
  type SaxoApiOrderSnapshot,
  type SaxoApiPositionSnapshot,
  type SaxoApiStatus,
  type SaxoCompositeCorrectionCandidate,
  type SaxoConfigStatus,
  type SaxoSetupGuidance,
  type SaxoMappedCode,
  type SaxoHistoryDiscoveryEndpoint,
  type SaxoHistoryDiscoveryItem,
  type SaxoPositionReconciliationRow,
  type SaxoSyntheticForwardPair,
  type SaxoSyntheticForwardHold,
  type SaxoExitOrderReview,
} from "@/features/saxo/saxoAccountSync";
import type { AccountInputs, WorkspaceMode } from "@/store/useOptionsStore";
import { summarizeSaxoHistoryCompletion } from "@/features/saxo/saxoHistoryCompletion";
import { isSyntheticForwardEntrySaved } from "@/domain/compositeOptionPosition";
import { needsOptionEntryConfirmation } from "@/domain/optionEntryExecutions";
import {
  describeStockSettlementPendingReason,
  getStockSettlementHistoryKeys,
  getStockSettlementMissingFields,
  isConfirmedStockSettlement,
  normalizeStockSettlement,
} from "@/domain/stockSettlementState";
import type { AccountState, OptionLeg, SaxoAccountCode, StockTransferEvent, TradeSimulation } from "@/types/domain";
import { formatJPY, formatNumber, formatPct, formatUSD } from "@/lib/format";

const SAXO_MAPPING_STORAGE_KEY = "us-options-saxo-account-mappings-v1";
const SAXO_REFLECTED_HISTORY_KEY = "us-options-saxo-reflected-history-candidates-v1";
const SAXO_IGNORED_HISTORY_KEY = "us-options-saxo-ignored-history-candidates-v1";
const SAXO_DRAFTED_POSITION_KEY = "us-options-saxo-drafted-position-candidates-v1";
const SAXO_LINKED_POSITION_KEY = "us-options-saxo-linked-position-candidates-v1";
const SAXO_LINKED_POSITION_TARGET_KEY = "us-options-saxo-linked-position-targets-v1";
const SAXO_LOCAL_API_START_COMMAND = "node scripts/start-saxo-readonly-local.mjs --public";
const SAXO_LOCAL_API_ONLY_COMMAND = SAXO_LOCAL_API_START_COMMAND;

type SaxoPanelConnectionState = NonNullable<SaxoApiStatus["connectionState"]> | "disconnected" | "local_api_down";
type LinkedSimulationResolution =
  | { status: "linked"; simulation: TradeSimulation; simulationId: string; repaired?: boolean }
  | { status: "draft"; simulation?: TradeSimulation; simulationId?: string; reason: string }
  | { status: "broken"; reason: string; simulationId?: string }
  | { status: "unlinked" };

/** Keeps user-resolvable stale drafts and broken links visible without re-listing formal matches. */
export function isActionRequiredRegularPositionRow(
  row: SaxoPositionReconciliationRow,
  linked: LinkedSimulationResolution,
  symbolConflict: boolean,
): boolean {
  if (!row.position || linked.status === "linked") return false;
  if (linked.status === "draft" || linked.status === "broken") return true;
  return row.status === "app_missing" || row.status === "unknown" || row.status === "quantity_diff" || row.status === "price_diff" || symbolConflict;
}

type HistoryReflectionState =
  | { status: "none" }
  | { status: "candidate"; simulationId: string; recordId: string; target: "entry" | "close" | "assignment" | "stock_settlement"; assignmentCompleted?: boolean; assignmentTransferred?: boolean }
  | { status: "official"; simulationId: string; recordId: string; target: "entry" | "close" | "assignment" | "stock_settlement"; assignmentCompleted?: boolean; assignmentTransferred?: boolean }
  | { status: "ignored" }
  | { status: "broken"; target: "entry" | "close" | "assignment" | "stock_settlement" | "unknown"; reason: string };

type HistoryCandidateTarget = ReturnType<typeof getSaxoHistoryCandidateTarget>;

function isUserCreatableHistoryItem({
  item,
  target,
  state,
  simulations,
  historyItems,
}: {
  item: SaxoHistoryDiscoveryItem;
  target: HistoryCandidateTarget;
  state: HistoryReflectionState;
  simulations: TradeSimulation[];
  historyItems: SaxoHistoryDiscoveryItem[];
}): boolean {
  if (state.status !== "none" || target === "unknown" || item.duplicateResolution) return false;
  if (target === "close" && !isSaxoHistoryAutoCreatableClose(item)) return false;
  if (target === "stock_settlement") return true;
  if (target === "assignment") {
    return Boolean(
      findSaxoAssignmentStockAcquisitionItem(item, historyItems) &&
        resolveSaxoHistoryOptionLegMatch(simulations, item, target),
    );
  }
  return Boolean(
    resolveSaxoHistoryOptionLegMatch(simulations, item, target, undefined, {
      allowCloseAccountMismatch: target === "close",
    }),
  );
}

export function SaxoReadOnlyPanel({
  workspace,
  accountInputs,
  simulations,
  onApplyAccountState,
  onOrdersChange,
  onPositionsChange,
  onHoldingObservationChange,
  holdingEntryRequest = 0,
  onHistoryCandidatesChange,
  onHistoryFetchStateChange,
  onCreateHistoryDraft,
  onCreateAssignmentDraft,
  onCreatePositionDraft,
  onConfirmCompositeCorrection,
  strategyLedger,
  onCommitSpread,
  onCreateSyntheticForwardDraft,
  onLinkPositionToExisting,
  onCreateStockTransferFromPosition,
  stockTransfers = [],
  onOpenLinkedSimulation,
  onOpenSyntheticForwardDashboard,
  onOpenHistoryTarget,
  onShowEndedHistory,
  onOpenWheelManagement,
  onOpenStockObservation,
  onOpenExitOrderRule,
  onDownloadJson,
  onPendingStateChange,
  hasUnappliedCurrentPricePreview = false,
  oauthReconnectReturn = false,
  isDetailOpen = true,
  onRequestClose,
  bulkFetchButtonRef,
  onPreviewCurrentPrices,
  onShowExistingCurrentPricePreview,
  hasCurrentPricePreview = false,
  currentPriceLoading = false,
}: {
  workspace: WorkspaceMode;
  accountInputs: AccountInputs;
  simulations: TradeSimulation[];
  onApplyAccountState: (accountCode: SaxoAccountCode, patch: Partial<AccountState>) => void;
  onOrdersChange?: (orders: SaxoApiOrderSnapshot[]) => void;
  onPositionsChange?: (positions: SaxoApiPositionSnapshot[]) => void;
  onHoldingObservationChange?: (observation: { positions: SaxoApiPositionSnapshot[]; coverage: "complete" | "partial" | "unknown"; connected: boolean; phase:string }) => void;
  holdingEntryRequest?: number;
  onOpenStockObservation?: (identity: string) => void;
  onHistoryCandidatesChange?: (items: SaxoHistoryDiscoveryItem[]) => void;
  onHistoryFetchStateChange?: (state: OpeningHistoryFetchState) => void;
  onCreateHistoryDraft?: (item: SaxoHistoryDiscoveryItem) => { simulationId?: string; closeExecutionId?: string; errorMessage?: string; diagnostics?: string; warningMessage?: string } | void;
  onCreateAssignmentDraft?: (item: SaxoHistoryDiscoveryItem, stockItem?: SaxoHistoryDiscoveryItem) => { simulationId?: string; errorMessage?: string; diagnostics?: string; warningMessage?: string } | void;
  onCreatePositionDraft?: (position: SaxoApiPositionSnapshot, historyItems?: SaxoHistoryDiscoveryItem[], historyFetchState?: OpeningHistoryFetchState) => void;
  onConfirmCompositeCorrection?: (candidate: SaxoCompositeCorrectionCandidate) => void;
  strategyLedger?: StrategyLedger;
  onCommitSpread?: (prepared: PreparedStrategyImport, requestRevision: number) => Promise<{ strategyId?: string; reasons?: string[]; displayError?: string }>;
  onCreateSyntheticForwardDraft?: (pair: SaxoSyntheticForwardPair, historyItems?: SaxoHistoryDiscoveryItem[], options?: { forceEntryConfirmation?: boolean; mode?: "position_only" | "fills" }) => void;
  onLinkPositionToExisting?: (position: SaxoApiPositionSnapshot, simulation: TradeSimulation, historyItems?: SaxoHistoryDiscoveryItem[], historyFetchState?: OpeningHistoryFetchState) => boolean | void;
  onCreateStockTransferFromPosition?: (position: SaxoApiPositionSnapshot, sourceSimulationId?: string) => boolean | void;
  stockTransfers?: StockTransferEvent[];
  onOpenLinkedSimulation?: (simulationId: string, anchorId?: string) => void;
  onOpenSyntheticForwardDashboard?: (simulationId: string) => void;
  onOpenHistoryTarget?: (anchorId: "option-entry-executions" | "option-close-executions" | "spread-close-batch-review" | "stock-acquisition-record" | "stock-settlement-record", sourceTradeId?: string) => void;
  /** Opens the dashboard's persisted, read-only ended-history view. */
  onShowEndedHistory?: () => void;
  onOpenWheelManagement?: (ticker?: string) => void;
  /** Opens the exact app-side exit-rule card. This never changes a Saxo order. */
  onOpenExitOrderRule?: (simulationId: string, legId: string) => void;
  onDownloadJson?: () => void;
  onPendingStateChange?: (hasPending: boolean) => void;
  /** A separate, unapplied current-price preview is not an account/history action count. */
  hasUnappliedCurrentPricePreview?: boolean;
  /** One-shot OAuth UI return marker owned and consumed by the outer panel. */
  oauthReconnectReturn?: boolean;
  /** Outer disclosure owns visibility; refresh only read-only connection metadata on open. */
  isDetailOpen?: boolean;
  onRequestClose?: () => void;
  bulkFetchButtonRef?: RefObject<HTMLButtonElement | null>;
  onPreviewCurrentPrices?: () => Promise<string>;
  onShowExistingCurrentPricePreview?: () => void;
  hasCurrentPricePreview?: boolean;
  currentPriceLoading?: boolean;
}) {
  const [showConnectionDetails, setShowConnectionDetails] = useState(false);
  const [currentPricePreviewMessage, setCurrentPricePreviewMessage] = useState("");
  const [showOtherAccounts, setShowOtherAccounts] = useState(false);
  const [showPnSettings, setShowPnSettings] = useState(false);
  const [showIndividualFetch, setShowIndividualFetch] = useState(false);
  const [positionFetchPhase, setPositionFetchPhase] = useState<"not_fetched" | "fetching" | "failed" | "ready">("not_fetched");
  const [status, setStatus] = useState<SaxoApiStatus | null>(null);
  const [configStatus, setConfigStatus] = useState<SaxoConfigStatus | null>(null);
  const [accounts, setAccounts] = useState<SaxoApiAccount[]>([]);
  const [snapshots, setSnapshots] = useState<SaxoApiAccountSnapshot[]>([]);
  const [snapshotsRetrieved, setSnapshotsRetrieved] = useState(false);
  const [positions, setPositions] = useState<SaxoApiPositionSnapshot[]>([]);
  const [positionsFetchedAt, setPositionsFetchedAt] = useState("");
  const [positionCoverage, setPositionCoverage] = useState<"complete" | "partial" | "unknown">("unknown");
  const [orders, setOrders] = useState<SaxoApiOrderSnapshot[]>([]);
  const [ordersFetchedAt, setOrdersFetchedAt] = useState("");
  const [orderCoverage, setOrderCoverage] = useState<"complete" | "partial" | "unknown">("unknown");
  const [historyEndpoints, setHistoryEndpoints] = useState<SaxoHistoryDiscoveryEndpoint[]>([]);
  const [historyFetchedAt, setHistoryFetchedAt] = useState("");
  const [historyFetchOutcome, setHistoryFetchOutcome] = useState<"pending" | "ready" | "failed">("pending");
  const spreadRequest = useRef(0);
  const [spreadRequestRevision, setSpreadRequestRevision] = useState(0);
  const [spreadCoverage, setSpreadCoverage] = useState<StrategyCoverage[]>([]);
  const [expandedPositionId, setExpandedPositionId] = useState("");
  const [highlightedPositionId, setHighlightedPositionId] = useState("");
  const [expandedOrderId, setExpandedOrderId] = useState("");
  const [ignoredPositionIds, setIgnoredPositionIds] = useState<string[]>([]);
  const [draftPosition, setDraftPosition] = useState<SaxoApiPositionSnapshot | null>(null);
  const [historyDraft, setHistoryDraft] = useState<SaxoHistoryDiscoveryItem | null>(null);
  const [reflectedHistoryIds, setReflectedHistoryIds] = useState<string[]>(loadReflectedHistoryIds);
  const [ignoredHistoryIds, setIgnoredHistoryIds] = useState<string[]>(loadIgnoredHistoryIds);
  const [draftedPositionIds, setDraftedPositionIds] = useState<string[]>(loadDraftedPositionIds);
  const [linkedPositionIds, setLinkedPositionIds] = useState<string[]>(loadLinkedPositionIds);
  const [linkedPositionTargets, setLinkedPositionTargets] = useState<Record<string, string>>(loadLinkedPositionTargets);
  const [positionActionErrors, setPositionActionErrors] = useState<Record<string, string>>({});
  const [positionActionNotices, setPositionActionNotices] = useState<Record<string, string>>({});
  const [historyActionMessages, setHistoryActionMessages] = useState<Record<string, { tone: "success" | "error" | "info"; message: string }>>({});
  const [mappings, setMappings] = useState<SaxoAccountMapping[]>(loadMappings);
  const [message, setMessage] = useState("");
  const [apiErrorMessage, setApiErrorMessage] = useState("");
  const [localApiDown, setLocalApiDown] = useState(false);
  const [setupClientId, setSetupClientId] = useState("");
  const [setupEnvironment, setSetupEnvironment] = useState<"sim" | "live">("sim");
  const [isLoading, setIsLoading] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const mappedHistoryFetchState: OpeningHistoryFetchState = historyFetchOutcome === "ready"
    ? "fetched"
    : historyFetchOutcome === "failed"
      ? "fetch_failed"
      : "not_fetched";
  const mappingWorkspace = workspace === "demo" ? "demo" : "real";
  const [viewedStockIdentities, setViewedStockIdentities] = useState<string[]>([]);
  const pendingSummaryRef = useRef<HTMLDivElement | null>(null);
  const pendingSummaryScrollTimer = useRef<number | undefined>(undefined);
  const mappingRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<HTMLDivElement | null>(null);
  const snapshotCardRefs = useRef<Partial<Record<SaxoAccountCode, HTMLDivElement | null>>>({});
  const positionsRef = useRef<HTMLDivElement | null>(null);
  const ordersRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const [highlightedSnapshotAccount, setHighlightedSnapshotAccount] = useState<SaxoAccountCode | null>(null);

  useEffect(() => {
    if (isDetailOpen) void refreshStatus();
  }, [isDetailOpen]);

  useEffect(() => {
    if (!oauthReconnectReturn) return;
    setShowConnectionDetails(false);
    void (async () => {
      await refreshStatus();
      setMessage("Saxo認証が完了しました。接続状態を更新しました。次はまとめて取得へ進んでください。");
    })();
  }, [oauthReconnectReturn]);

  useEffect(() => {
    saveMappings(mappings);
  }, [mappings]);

  useEffect(() => {
    saveReflectedHistoryIds(reflectedHistoryIds);
  }, [reflectedHistoryIds]);

  useEffect(() => {
    saveIgnoredHistoryIds(ignoredHistoryIds);
  }, [ignoredHistoryIds]);

  useEffect(() => {
    saveDraftedPositionIds(draftedPositionIds);
  }, [draftedPositionIds]);

  useEffect(() => {
    saveLinkedPositionIds(linkedPositionIds);
  }, [linkedPositionIds]);

  useEffect(() => {
    saveLinkedPositionTargets(linkedPositionTargets);
  }, [linkedPositionTargets]);

  const mappedSnapshots = useMemo(() => {
    const accountCodes: SaxoAccountCode[] = workspace === "demo" ? ["P"] : ["P", "N"];
    return accountCodes.map((accountCode) => {
      const mapping = getConfirmedMappingForAccount(
        mappings.filter((item) => item.workspace === mappingWorkspace),
        accountCode,
      );
      const snapshot = mapping ? snapshots.find((item) => item.accountKey === mapping.accountKey) : undefined;
      return { accountCode, mapping, snapshot };
    });
  }, [mappingWorkspace, mappings, snapshots]);

  const workspaceMappings = useMemo(
    () => mappings.filter((item) => item.workspace === mappingWorkspace),
    [mappingWorkspace, mappings],
  );

  const accountDisplayGroups = useMemo(() => {
    const withMapping = accounts.map((account) => ({
      account,
      mappedCode: mappings.find((mapping) => mapping.workspace === mappingWorkspace && mapping.accountKey === account.accountKey)?.mappedCode ?? "unmapped",
    }));
    const primary = withMapping.filter(({ account, mappedCode }) => shouldShowAccountByDefault(account, mappedCode));
    const secondary = withMapping.filter(({ account, mappedCode }) => !shouldShowAccountByDefault(account, mappedCode));
    return { primary, secondary };
  }, [accounts, mappingWorkspace, mappings]);

  const mappedPositions = useMemo(() => {
    const mapped = applyPositionAccountMappings(positions, workspaceMappings);
    return mapped.map((position) =>
      ignoredPositionIds.includes(position.id) ? { ...position, accountAssignment: "ignored" as const, accountCode: undefined } : position,
    );
  }, [ignoredPositionIds, positions, workspaceMappings]);
  const compositeCorrectionCandidates = useMemo(
    () => simulations
      .map((simulation) => resolveSaxoCompositeCorrectionCandidate(simulation, mappedPositions))
      .filter((candidate): candidate is SaxoCompositeCorrectionCandidate => Boolean(candidate)),
    [mappedPositions, simulations],
  );

  const mappedOrders = useMemo(
    () => applyOrderAccountMappings(orders, workspaceMappings),
    [orders, workspaceMappings],
  );

  useEffect(() => {
    onOrdersChange?.(mappedOrders);
  }, [mappedOrders, onOrdersChange]);

  useEffect(() => {
    onPositionsChange?.(mappedPositions);
  }, [mappedPositions, onPositionsChange]);
  useEffect(() => {
    const connected = Boolean(status?.connected && !localApiDown && positionsFetchedAt && positionCoverage !== "unknown");
    const phase = localApiDown || (status && !status.connected) ? "disconnected" : !status ? "checking" : positionFetchPhase === "ready" ? positionCoverage : positionFetchPhase;
    onHoldingObservationChange?.({ positions: mappedPositions, coverage: connected ? positionCoverage : "unknown", connected: connected && positionFetchPhase === "ready", phase });
  }, [mappedPositions, positionsFetchedAt, positionCoverage, status?.connected, localApiDown, onHoldingObservationChange, positionFetchPhase]);
  useEffect(() => {
    if (!holdingEntryRequest) return;
    if (status?.connected && !localApiDown) setShowIndividualFetch(true);
    const timer = window.setTimeout(() => {
      const target = document.getElementById(status?.connected && !localApiDown ? "saxo-fetch-positions" : "saxo-connection-entry") ?? document.getElementById("saxo-api-details");
      target?.scrollIntoView({ block: "center" }); target?.focus({ preventScroll: true });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [holdingEntryRequest, status?.connected, localApiDown]);

  const positionRows = useMemo(
    () => reconcileSaxoPositions(simulations, mappedPositions),
    [mappedPositions, simulations],
  );
  const syntheticForwardPairing = useMemo(() => findSaxoSyntheticForwardPairing(mappedPositions), [mappedPositions]);
  const effectiveHistoryItems = useMemo(
    () => createEffectiveSaxoHistoryCandidates(historyEndpoints.flatMap((endpoint) => endpoint.items ?? [])),
    [historyEndpoints],
  );
  const spreadSnapshot = useMemo(() => ({
    environment: status?.environment ?? "unknown", requestRevision: spreadRequestRevision,
    positions: mappedPositions, history: historyEndpoints.flatMap(endpoint => endpoint.items ?? []),
    orders: orders.flatMap(order => order.orderId && order.multiLegOrderId && order.multiLegOrderIdSourceField ? [{ accountKey: order.accountKey, orderId: order.orderId, parentOrderId: order.multiLegOrderId, sourceField: order.multiLegOrderIdSourceField }] : []),
    coverage: isLoading ? [] : spreadCoverage,
  }), [status?.environment, spreadRequestRevision, mappedPositions, historyEndpoints, orders, spreadCoverage, isLoading]);
  const spreadCandidates = useMemo(() => [
    ...reconcileStrategyCandidates(spreadSnapshot, strategyLedger ?? emptyStrategyLedger(), simulations),
    ...reconcileClosedSpreadCandidates({ environment: spreadSnapshot.environment, revision: spreadRequestRevision, endpoints: historyEndpoints, coverage: spreadSnapshot.coverage, simulations, ledger: strategyLedger ?? emptyStrategyLedger() }),
  ], [spreadSnapshot, spreadRequestRevision, historyEndpoints, strategyLedger, simulations]);
  const spreadIssues = useMemo(() => isLoading ? [] : getSpreadImportIssueGroups(spreadSnapshot, strategyLedger, simulations), [spreadSnapshot, isLoading, strategyLedger, simulations]);
  const spreadPositionIds = useMemo(() => getPotentialSpreadPositionIds(spreadSnapshot), [spreadSnapshot]);
  const effectiveHistoryEndpoints = useMemo(
    () => createEffectiveHistoryEndpoints(historyEndpoints, effectiveHistoryItems),
    [effectiveHistoryItems, historyEndpoints],
  );
  const historyReflectionStates = useMemo(
    () => createHistoryReflectionStates(effectiveHistoryEndpoints, simulations, reflectedHistoryIds, ignoredHistoryIds, stockTransfers),
    [effectiveHistoryEndpoints, ignoredHistoryIds, simulations, reflectedHistoryIds, stockTransfers],
  );
  useEffect(() => {
    onHistoryCandidatesChange?.(effectiveHistoryItems);
  }, [effectiveHistoryItems, onHistoryCandidatesChange]);
  useEffect(() => {
    onHistoryFetchStateChange?.(mappedHistoryFetchState);
  }, [mappedHistoryFetchState, onHistoryFetchStateChange]);
  const resolveHistoryTarget = (item: SaxoHistoryDiscoveryItem) => getSaxoHistoryCandidateTargetForSimulations(item, simulations);

  useEffect(() => {
    const repairs: Record<string, string> = {};
    for (const row of positionRows) {
      if (!row.position?.id || row.position.kind !== "option") continue;
      const formalMatch = findStableSavedSimulationForSaxoPosition(row.position, simulations);
      if (!formalMatch) continue;
      if (linkedPositionTargets[row.position.id] !== formalMatch.simulation.id) {
        repairs[row.position.id] = formalMatch.simulation.id;
      }
    }
    const repairIds = Object.keys(repairs);
    if (repairIds.length === 0) return;
    setLinkedPositionTargets((current) => ({ ...current, ...repairs }));
    setLinkedPositionIds((current) => Array.from(new Set([...current, ...repairIds])));
    setDraftedPositionIds((current) => current.filter((id) => !repairIds.includes(id)));
  }, [linkedPositionTargets, positionRows, simulations]);

  useEffect(() => {
    if (!draftPosition) return;
    // The transient preview must never shadow an already formal, stable match.
    if (findStableSavedSimulationForSaxoPosition(draftPosition, simulations)) {
      setDraftPosition(null);
    }
  }, [draftPosition, simulations]);

  function resolveLinkedSimulation(row: SaxoPositionReconciliationRow): LinkedSimulationResolution {
    const positionId = row.position?.id;
    if (!positionId) {
      return { status: "unlinked" };
    }
    const hasLinkedId = linkedPositionIds.includes(positionId);
    const storedSimulationId = linkedPositionTargets[positionId];
    if (storedSimulationId) {
      const simulation = simulations.find((item) => item.id === storedSimulationId);
      if (simulation) {
        return isSaxoPositionDraftOrPendingSave(simulation)
          ? {
              status: "draft",
              simulation,
              simulationId: simulation.id,
              reason: "このC売りは下書き反映済みですが、正式保存済みの建玉としてはまだ確認されていません。",
            }
          : { status: "linked", simulation, simulationId: simulation.id };
      }
    }

    const formalMatch = row.position ? findStableSavedSimulationForSaxoPosition(row.position, simulations) : undefined;
    if (formalMatch) {
      return { status: "linked", simulation: formalMatch.simulation, simulationId: formalMatch.simulation.id, repaired: true };
    }

    const draftMatch = row.position ? findStableDraftSimulationForSaxoPosition(row.position, simulations) : undefined;
    if (draftMatch) {
      return {
        status: "draft",
        simulation: draftMatch.simulation,
        simulationId: draftMatch.simulation.id,
        reason: "このC売りは下書き反映済みですが、正式保存済みの建玉としては見つかりません。3-Aの下書きを開いて、内容を確認して正式保存してください。",
      };
    }

    if (draftedPositionIds.includes(positionId)) {
      return {
        status: "draft",
        reason: "このC売りは下書き反映済みですが、下書き本体が現在の建玉一覧に見つかりません。下書き状態を解除して作り直せます。",
      };
    }

    if (!hasLinkedId && !storedSimulationId) {
      return { status: "unlinked" };
    }
    if (!storedSimulationId) {
      return {
        status: "broken",
        reason: "linkedPositionIdsにはありますが、紐づけ先の建玉IDが保存されていません。",
      };
    }
    return {
      status: "broken",
      simulationId: storedSimulationId,
      reason: "保存済みの紐づけ先建玉が見つかりません。",
    };
  }

  const reflectionSummary = useMemo(
    () => createReflectionSummary({
      mappedSnapshots,
      accountInputs,
      positionRows,
      simulations,
      stockTransfers,
      orders: mappedOrders,
      historyEndpoints: effectiveHistoryEndpoints,
      historyReflectionStates,
      spreadCandidates,
      spreadIssues,
      spreadPositionIds,
      holdingConnected: Boolean(status?.connected && !localApiDown && positionsFetchedAt && positionCoverage !== "unknown"),
      viewedStockIdentities,
      fetchState: snapshotsRetrieved && positionCoverage === "complete" && orderCoverage === "complete" && historyFetchOutcome === "ready" && historyEndpoints.length > 0 && historyEndpoints.every(endpoint => endpoint.coverage?.status === "complete") ? "complete" : snapshotsRetrieved || positionsFetchedAt || ordersFetchedAt || historyFetchOutcome !== "pending" ? "partial" : "not_fetched",
    }),
    [accountInputs, effectiveHistoryEndpoints, historyEndpoints, historyReflectionStates, mappedOrders, mappedSnapshots, positionRows, simulations, spreadCandidates, spreadIssues, spreadPositionIds, stockTransfers, status?.connected, localApiDown, positionsFetchedAt, ordersFetchedAt, positionCoverage, orderCoverage, snapshotsRetrieved, historyFetchOutcome, viewedStockIdentities],
  );

  useEffect(() => {
    onPendingStateChange?.(reflectionSummary.hasPending);
  }, [onPendingStateChange, reflectionSummary.hasPending]);

  function createHistoryDraft(item: SaxoHistoryDiscoveryItem, openAfterCreate = false): boolean {
    const target = resolveHistoryTarget(item);
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const primaryHistoryKey = getSaxoHistoryStableKey(item);
    const setRowMessage = (tone: "success" | "error" | "info", message: string) => {
      setHistoryActionMessages((current) => ({ ...current, [primaryHistoryKey]: { tone, message } }));
    };
    if (target === "unknown") {
      const message = "この履歴候補は建玉開始か決済かを判定できません。Saxo画面で売買区分と新規/決済区分を確認してください。自動反映候補は作成しません。";
      setMessage(message);
      setRowMessage("error", message);
      return false;
    }

    const reflectionState = historyReflectionStates[item.id] ?? { status: "none" as const };
    if (reflectionState.status === "ignored") {
      const message = "この履歴候補は今回は無視済みです。再作成する場合は先に無視を取り消してください。";
      setMessage(message);
      setRowMessage("info", message);
      return false;
    }
    if (reflectionState.status === "candidate" || reflectionState.status === "official") {
      const message =
        reflectionState.status === "official"
          ? "この履歴候補はすでに正式保存済みです。重複候補は作成しません。"
          : "この履歴候補はすでに入力補助へ反映済みです。同じ候補の二重反映はできません。";
      setMessage(message);
      setRowMessage("info", message);
      if (openAfterCreate) {
        onOpenHistoryTarget?.(getHistoryCandidateAnchorId(item, target), item.id);
      }
      return true;
    }

    const historyItems = effectiveHistoryItems;
    const assignmentStockItem = target === "assignment" ? findSaxoAssignmentStockAcquisitionItem(item, historyItems) : undefined;
    const created = target === "assignment" ? onCreateAssignmentDraft?.(item, assignmentStockItem) : onCreateHistoryDraft?.(item);
    if (!created?.simulationId) {
      const targetLabel = target === "assignment" ? "権利行使候補" : target === "close" ? "決済実績候補" : target === "stock_settlement" ? "株式譲渡候補" : "建玉開始候補";
      const baseMessage = created?.errorMessage ?? `${targetLabel}を作成できませんでした。P/N口座、銘柄、Put/Call、権利行使価格、満期、数量が対象建玉と一致するか確認してください。`;
      const message = created?.diagnostics ? `${baseMessage} ${created.diagnostics}` : baseMessage;
      setMessage(message);
      setRowMessage("error", message);
      return false;
    }

    setHistoryDraft(item);
    setIgnoredHistoryIds((current) => current.filter((id) => !historyKeys.includes(id)));
    setReflectedHistoryIds((current) => {
      const withoutCurrent = current.filter((id) => !historyKeys.includes(id));
      return [...withoutCurrent, ...historyKeys];
    });
    const successMessage =
      target === "assignment"
        ? "権利行使候補を作成しました。6-A. 現物株の取得記録で株数と取得単価を確認してください。通常の買戻し決済としては保存していません。"
        : target === "close"
          ? "決済実績への反映候補を作成しました。正式な決済実績保存や現金残高反映はまだ行っていません。"
          : "建玉開始の約定確認への反映候補を作成しました。正式な建玉保存はまだ行っていません。";
    const message = created.warningMessage ? `${successMessage} ${created.warningMessage}` : successMessage;
    setMessage(message);
    setRowMessage("success", message);

    if (openAfterCreate) {
      onOpenHistoryTarget?.(getHistoryCandidateAnchorId(item, target), item.id);
    }
    return true;
  }

  function createHistoryDrafts(items: SaxoHistoryDiscoveryItem[]) {
    const historyItems = effectiveHistoryItems;
    const creatableItems = items.filter((item) => {
      const target = resolveHistoryTarget(item);
      const state = historyReflectionStates[item.id] ?? { status: "none" as const };
      return isUserCreatableHistoryItem({ item, target, state, simulations, historyItems });
    });
    if (creatableItems.length === 0) {
      setMessage("不足している反映候補はありません。監査用の復旧候補がある場合は、履歴候補の各行から必要なものだけ再作成してください。");
      return;
    }
    let entryCount = 0;
    let closeCount = 0;
    let assignmentCount = 0;
    let stockSettlementCount = 0;
    let failedCount = 0;
    for (const item of creatableItems) {
      const target = resolveHistoryTarget(item);
      const ok = createHistoryDraft(item, false);
      if (ok && target === "entry") entryCount += 1;
      if (ok && target === "close") closeCount += 1;
      if (ok && target === "assignment") assignmentCount += 1;
      if (ok && target === "stock_settlement") stockSettlementCount += 1;
      if (!ok) failedCount += 1;
    }
    setMessage(
      failedCount > 0
        ? `反映候補を作成しました。3-A確認待ち ${entryCount}件 / 7確認待ち ${closeCount}件 / 6-A権利行使 ${assignmentCount}件 / 6-B株式譲渡 ${stockSettlementCount}件 / 作成失敗 ${failedCount}件。失敗した行は不足理由を確認してください。`
        : `反映候補を作成しました。3-A確認待ち ${entryCount}件 / 7確認待ち ${closeCount}件 / 6-A権利行使 ${assignmentCount}件 / 6-B株式譲渡 ${stockSettlementCount}件。`,
    );
  }

  function openHistorySummaryAction(input: HistorySummaryAction | SaxoHistoryDiscoveryItem) {
    const action = "item" in input ? input : undefined;
    if (!action?.spreadCloseBatch) {
      createHistoryDraft(action?.item ?? (input as SaxoHistoryDiscoveryItem), true);
      return;
    }
    let openItem = action.item;
    for (const batchAction of action.spreadCloseBatch.actions) {
      if (batchAction.mode !== "create") continue;
      if (createHistoryDraft(batchAction.item, false)) openItem = batchAction.item;
    }
    onOpenHistoryTarget?.("spread-close-batch-review", openItem.id);
  }

  function ignoreHistoryCandidate(item: SaxoHistoryDiscoveryItem) {
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const primaryHistoryKey = getSaxoHistoryStableKey(item);
    setIgnoredHistoryIds((current) => {
      const withoutCurrent = current.filter((id) => !historyKeys.includes(id));
      return [...withoutCurrent, ...historyKeys];
    });
    setReflectedHistoryIds((current) => current.filter((id) => !historyKeys.includes(id)));
    const message = "この履歴候補は今回は無視しました。正式保存や現金残高反映は行いません。";
    setMessage(message);
    setHistoryActionMessages((current) => ({ ...current, [primaryHistoryKey]: { tone: "info", message } }));
  }

  function unignoreHistoryCandidate(item: SaxoHistoryDiscoveryItem) {
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const primaryHistoryKey = getSaxoHistoryStableKey(item);
    setIgnoredHistoryIds((current) => current.filter((id) => !historyKeys.includes(id)));
    const message = "この履歴候補の無視を取り消しました。必要に応じて反映候補を作成してください。";
    setMessage(message);
    setHistoryActionMessages((current) => ({ ...current, [primaryHistoryKey]: { tone: "info", message } }));
  }

  async function refreshStatus() {
    try {
      const nextStatus = await fetchSaxoStatus();
      setStatus(nextStatus);
      setLocalApiDown(false);
      setApiErrorMessage("");
      try {
        const nextConfigStatus = await fetchSaxoConfigStatus();
        setConfigStatus(nextConfigStatus);
        setSetupEnvironment(nextConfigStatus.environment);
      } catch (error) {
        setConfigStatus(null);
        setApiErrorMessage(error instanceof Error ? error.message : "SaxoローカルAPI設定を確認できませんでした。");
      }
      setMessage(nextStatus.message ?? nextStatus.connectionError ?? "");
    } catch (error) {
      setStatus(null);
      setConfigStatus(null);
      setLocalApiDown(true);
      const nextMessage = error instanceof Error ? error.message : "SaxoローカルAPIへ接続できません。";
      setApiErrorMessage(nextMessage);
      setMessage(nextMessage);
    }
  }

  async function refreshLocalApiStartupStatus() {
    setIsLoading(true);
    setMessage("SaxoローカルAPIの起動状態を確認しています...");
    try {
      const nextStatus = await fetchSaxoStatus();
      setStatus(nextStatus);
      setLocalApiDown(false);
      setApiErrorMessage("");
      try {
        const nextConfigStatus = await fetchSaxoConfigStatus();
        setConfigStatus(nextConfigStatus);
        setSetupEnvironment(nextConfigStatus.environment);
      } catch (error) {
        setConfigStatus(null);
        setApiErrorMessage(error instanceof Error ? error.message : "SaxoローカルAPI設定を確認できませんでした。");
      }
      setMessage(
        nextStatus.connected
          ? "接続済みです。まとめて取得へ進めます。"
          : "ローカルAPIは起動しました。次はSaxo接続を押してください。",
      );
    } catch (error) {
      setStatus(null);
      setConfigStatus(null);
      setLocalApiDown(true);
      const nextMessage = error instanceof Error ? error.message : "SaxoローカルAPIへ接続できません。";
      setApiErrorMessage(nextMessage);
      setMessage("SaxoローカルAPIへ接続できません。helperの起動状態とブラウザーloopback許可を確認してください。");
    } finally {
      setIsLoading(false);
    }
  }

  async function beginSaxoAuth() {
    if (localApiDown || !status) {
      setMessage("Saxo接続の前に、ローカルAPIを起動してください。");
      return;
    }
    setIsLoading(true);
    try {
      const nextStatus = await fetchSaxoStatus();
      setStatus(nextStatus);
      setLocalApiDown(false);
      if (!nextStatus.oauthConfigured) {
        setMessage("LIVE AppKey（Client ID）が未設定です。設定・診断内の接続セットアップで、Saxo Developer PortalのLIVE AppKeyを保存してください。");
        return;
      }
      if (nextStatus.environmentConfigured === false) {
        setMessage("SAXO_ENVIRONMENT が未設定です。実検証では SAXO_ENVIRONMENT=sim を明示して起動してください。");
        return;
      }
      startSaxoAuth();
    } catch (error) {
      setStatus(null);
      setLocalApiDown(true);
      setMessage(
        error instanceof Error
          ? error.message
          : "SaxoローカルAPIへ接続できません。helperの起動状態、ブラウザーloopback許可、ローカル通信・権限を確認してください。",
      );
    } finally {
      setIsLoading(false);
    }
  }

  async function saveLocalConfig() {
    setIsSavingConfig(true);
    try {
      const nextConfigStatus = await saveSaxoLocalConfig({ clientId: setupClientId, environment: setupEnvironment });
      setConfigStatus(nextConfigStatus);
      setSetupClientId("");
      await refreshStatus();
      setMessage(nextConfigStatus.message ?? "ローカル設定を保存しました。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ローカル設定を保存できませんでした。");
    } finally {
      setIsSavingConfig(false);
    }
  }

  async function copyPortalRegistrationUri(portalRegistrationUri: string) {
    try {
      await navigator.clipboard.writeText(portalRegistrationUri);
      setMessage("Saxo Developer Portal登録用（ポートなし）Redirect URIをコピーしました。");
    } catch {
      setMessage(`Portal登録用（ポートなし）Redirect URI: ${portalRegistrationUri}`);
    }
  }

  async function copyLocalApiStartCommand() {
    try {
      await navigator.clipboard.writeText(SAXO_LOCAL_API_START_COMMAND);
      setMessage("起動コマンドをコピーしました。helperフォルダーのターミナルで実行してください。");
    } catch {
      setMessage("起動コマンドをコピーできませんでした。画面上のコマンドを手動でコピーしてください。");
    }
  }

  async function loadAccounts() {
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    if (connectionState !== "connected") {
      setMessage("Saxoに未接続のため、口座一覧を取得できません。先に「Saxo接続」を押して認証を完了してください。");
      setShowConnectionDetails(false);
      return;
    }
    setIsLoading(true);
    setMessage("口座一覧を取得中...");
    try {
      const response = await fetchSaxoAccounts();
      setAccounts(response.accounts);
      setShowPnSettings(true);
      setMessage(`${response.accounts.length}件のSaxo口座を取得しました。P口座 / N口座を割り当ててください。`);
      await refreshStatus();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Saxo口座一覧を取得できませんでした。";
      setMessage(isSaxoNotConnectedError(errorMessage)
        ? "Saxo接続が切れています。再接続してから口座一覧を取得してください。"
        : errorMessage);
      await refreshStatus();
    } finally {
      setIsLoading(false);
    }
  }

  async function loadSnapshots() {
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    setSnapshotsRetrieved(false);
    setIsLoading(true);
    try {
      const response = await fetchSaxoAccountsSnapshot();
      setSnapshots(response.accounts);
      setSnapshotsRetrieved(true);
      setMessage("口座残高・証拠金を取得しました。反映前に差分を確認してください。");
      await refreshStatus();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "口座残高・証拠金を取得できませんでした。");
      await refreshStatus();
    } finally {
      setIsLoading(false);
    }
  }

  async function loadPositions() {
    spreadRequest.current += 1; setSpreadRequestRevision(spreadRequest.current); setSpreadCoverage([]);
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    setPositionCoverage("unknown");
    setIsLoading(true);
    setPositionFetchPhase("fetching");
    try {
      const response = await fetchSaxoPositionsSnapshot();
      setPositions(response.positions.map((position) => ({ ...position, environment: response.environment })));
      setPositionsFetchedAt(response.fetchedAt);
      setPositionCoverage(response.coverage?.status ?? "partial");
      setPositionFetchPhase("ready");
      setMessage(`${response.positions.length}件の現在建玉を取得しました。P/N割当済み口座だけを照合対象にしています。`);
      await refreshStatus();
    } catch (error) {
      setPositionFetchPhase("failed");
      await refreshStatus();
      setMessage(error instanceof Error ? error.message : "現在建玉を取得できませんでした。");
    } finally {
      setIsLoading(false);
    }
  }

  async function loadOrders() {
    spreadRequest.current += 1; setSpreadRequestRevision(spreadRequest.current); setSpreadCoverage([]);
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    setOrderCoverage("unknown");
    setIsLoading(true);
    try {
      const response = await fetchSaxoOrdersSnapshot();
      setOrders(response.orders.map((order) => ({ ...order, environment: response.environment })));
      setOrdersFetchedAt(response.fetchedAt);
      setOrderCoverage(response.coverage?.status ?? "partial");
      setMessage(`${response.orders.length}件の未約定注文を取得しました。約定するまでは建玉・決済実績・成績へ正式反映しません。`);
      await refreshStatus();
    } catch (error) {
      await refreshStatus();
      setMessage(error instanceof Error ? error.message : "未約定注文を取得できませんでした。");
    } finally {
      setIsLoading(false);
    }
  }

  async function loadHistoryDiscovery() {
    spreadRequest.current += 1; setSpreadRequestRevision(spreadRequest.current); setSpreadCoverage([]);
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    setIsLoading(true);
    try {
      const response = await fetchSaxoHistoryDiscovery();
      const mappedEndpoints = enrichHistoryEndpointsWithAccountMappings(response.endpoints.map((endpoint) => ({
        ...endpoint,
        items: endpoint.items?.map((item) => ({ ...item, acquisitionFetchedAt: response.fetchedAt, acquisitionCoverage: endpoint.coverage })),
      })), mappings);
      setHistoryEndpoints(mappedEndpoints);
      setHistoryFetchedAt(response.fetchedAt);
      setHistoryFetchOutcome("ready");
      setMessage("決済履歴・約定履歴の候補endpointを確認しました。取得値は下書き候補扱いです。");
      await refreshStatus();
    } catch (error) {
      setHistoryFetchOutcome("failed");
      await refreshStatus();
      setMessage(error instanceof Error ? error.message : "履歴系endpointを確認できませんでした。");
    } finally {
      setIsLoading(false);
    }
  }

  async function loadAllReadOnlyData() {
    if (localApiDown) {
      setMessage("ローカルhelperに接続できません。起動状態、このサイトのloopback通信許可を確認してください。");
      return;
    }
    setSnapshotsRetrieved(false);
    setPositionCoverage("unknown");
    setOrderCoverage("unknown");
    setIsLoading(true);
    setPositionFetchPhase("fetching");
    setCurrentPricePreviewMessage("");
    const requestRevision = ++spreadRequest.current;
    setSpreadRequestRevision(requestRevision);
    setSpreadCoverage([]);
    const coverage: StrategyCoverage[] = [];
    setHistoryFetchOutcome("pending");
    const failures: string[] = [];
    try {
      try {
        await refreshStatus();
      } catch (error) {
        failures.push(`接続確認: ${error instanceof Error ? error.message : "失敗"}`);
      }
      try {
        const snapshotResponse = await fetchSaxoAccountsSnapshot();
        setSnapshots(snapshotResponse.accounts);
        setSnapshotsRetrieved(true);
      } catch (error) {
        failures.push(`残高・証拠金: ${error instanceof Error ? error.message : "失敗"}`);
      }
      try {
        const positionsResponse = await fetchSaxoPositionsSnapshot();
        if (spreadRequest.current !== requestRevision) return;
        coverage.push({ source: "positions", asOf: positionsResponse.fetchedAt, completedPages: positionsResponse.coverage?.completedPages ?? 0, status: positionsResponse.coverage?.status ?? "partial" });
        setPositions(positionsResponse.positions.map((position) => ({ ...position, environment: positionsResponse.environment })));
        setPositionsFetchedAt(positionsResponse.fetchedAt);
        setPositionCoverage(positionsResponse.coverage?.status ?? "partial");
        setPositionFetchPhase("ready");
      } catch (error) {
        setPositionFetchPhase("failed");
        failures.push(`建玉: ${error instanceof Error ? error.message : "失敗"}`);
      }
      try {
        const ordersResponse = await fetchSaxoOrdersSnapshot();
        if (spreadRequest.current !== requestRevision) return;
        coverage.push({ source: "orders", asOf: ordersResponse.fetchedAt, completedPages: ordersResponse.coverage?.completedPages ?? 0, status: ordersResponse.coverage?.status ?? "partial" });
        setOrders(ordersResponse.orders.map((order) => ({ ...order, environment: ordersResponse.environment })));
        setOrdersFetchedAt(ordersResponse.fetchedAt);
        setOrderCoverage(ordersResponse.coverage?.status ?? "partial");
      } catch (error) {
        failures.push(`注文: ${error instanceof Error ? error.message : "失敗"}`);
      }
      try {
        const historyResponse = await fetchSaxoHistoryDiscovery();
        if (spreadRequest.current !== requestRevision) return;
        const tradesSources = historyResponse.endpoints.filter(endpoint => /trades/i.test(endpoint.endpoint));
        coverage.push(...tradesSources.map(endpoint => ({ source: endpoint.endpoint, asOf: historyResponse.fetchedAt, requestedFrom: historyResponse.fromDate, requestedTo: historyResponse.toDate, completedPages: endpoint.coverage?.completedPages ?? 0, status: endpoint.coverage?.status ?? "partial" as const })));
        const mappedEndpoints = enrichHistoryEndpointsWithAccountMappings(historyResponse.endpoints.map((endpoint) => ({
          ...endpoint,
          items: endpoint.items?.map((item) => ({ ...item, acquisitionFetchedAt: historyResponse.fetchedAt, acquisitionCoverage: endpoint.coverage })),
        })), mappings);
        setHistoryEndpoints(mappedEndpoints);
        setHistoryFetchedAt(historyResponse.fetchedAt);
        setHistoryFetchOutcome("ready");
      } catch (error) {
        setHistoryFetchOutcome("failed");
        failures.push(`履歴候補: ${error instanceof Error ? error.message : "失敗"}`);
      }
      await refreshStatus();
      if (spreadRequest.current !== requestRevision) return;
      if (coverage.length < 3 || coverage.some(source => source.status !== "complete")) failures.push("スプレッド照合に必要な取得ページが未完了です。まとめて取得を再実行してください");
      setSpreadCoverage(coverage.length >= 3 && failures.length === 0 ? coverage : []);
      setMessage(
        failures.length > 0
          ? `まとめて取得は一部失敗しました。${failures.join(" / ")}。成功した取得値は保持しています。`
          : "まとめて取得が完了しました。反映待ちサマリーを確認してください。",
      );
      pendingSummaryScrollTimer.current = window.setTimeout(() => (document.querySelector('[aria-label="スプレッドの組み合わせ確認"]') ?? pendingSummaryRef.current)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } finally {
      setIsLoading(false);
    }
  }

  function scrollToSection(section: "mapping" | "snapshot" | "positions" | "orders" | "history" | "pending") {
    const target =
      section === "mapping"
        ? mappingRef.current
        : section === "snapshot"
          ? snapshotRef.current
          : section === "positions"
            ? positionsRef.current
            : section === "orders"
              ? ordersRef.current
              : section === "history"
        ? historyRef.current
        : pendingSummaryRef.current;
    if (section === "mapping") setShowPnSettings(true);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function scrollToAccountSnapshot(accountCode: SaxoAccountCode) {
    setHighlightedSnapshotAccount(accountCode);
    window.setTimeout(() => {
      const target = snapshotCardRefs.current[accountCode];
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      target?.focus({ preventScroll: true });
    }, 0);
  }

  function goToEditorAnchor(anchorId: "option-entry-executions" | "option-close-executions" | "stock-acquisition-record" | "stock-settlement-record", sourceTradeId?: string) {
    if (onOpenHistoryTarget) {
      onOpenHistoryTarget(anchorId, sourceTradeId);
      setMessage(
        anchorId === "option-entry-executions"
          ? "建玉開始確認へ移動しました。反映候補の内容を確認してください。"
          : anchorId === "stock-acquisition-record"
            ? "6-A. 現物株の取得記録へ移動しました。P売り権利行使による株式取得を確認してください。"
          : anchorId === "stock-settlement-record"
            ? "6-B. 株式譲渡記録へ移動しました。N口座現物株売却を確認してください。"
            : "決済実績へ移動しました。反映候補の内容を確認してください。",
      );
      return;
    }
    const target = typeof document !== "undefined" ? document.getElementById(anchorId) : null;
    if (target) {
      window.setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      setMessage(anchorId === "option-entry-executions" ? "建玉開始確認へ移動しました。反映候補の内容を確認してください。" : "決済実績へ移動しました。反映候補の内容を確認してください。");
      return;
    }
    setMessage(
      anchorId === "option-entry-executions"
        ? "建玉入力カードを開いてから、3-A. 建玉開始の約定確認で反映候補を確認してください。"
        : anchorId === "stock-acquisition-record"
          ? "建玉入力カードを開いてから、6-A. 現物株の取得記録で権利行使候補を確認してください。"
        : anchorId === "stock-settlement-record"
          ? "建玉入力カードを開いてから、6-B. 株式譲渡記録でN口座現物株売却を確認してください。"
          : "建玉入力カードを開いてから、7. 決済実績で反映候補を確認してください。",
    );
  }

  function showPositionCandidatesFromSummary() {
    const targetRow = positionRows.find(
      (row) =>
        row.position &&
        (row.status === "app_missing" ||
          row.status === "matched" ||
          row.status === "quantity_diff" ||
          row.status === "price_diff" ||
          row.status === "unknown"),
    );
    if (targetRow?.position) {
      setExpandedPositionId(targetRow.position.id);
      setHighlightedPositionId(targetRow.position.id);
      setMessage("建玉候補を表示しました。候補カードの詳細と主要操作を確認してから、下書き反映または既存建玉への紐づけを選んでください。");
      window.setTimeout(() => setHighlightedPositionId(""), 4500);
    }
    scrollToSection("positions");
  }

  async function disconnect() {
    try {
      const nextStatus = await logoutSaxo();
      setStatus(nextStatus);
      setMessage(nextStatus.message ?? "Saxo接続を解除しました。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Saxo接続解除に失敗しました。");
    }
  }

  async function enablePersistence() {
    setIsLoading(true);
    try {
      const nextStatus = await enableSaxoPersistence();
      setStatus(nextStatus);
      setMessage(nextStatus.message ?? "接続保持をこの端末に保存しました");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "接続保持を有効化できませんでした。");
      await refreshStatus();
    } finally {
      setIsLoading(false);
    }
  }

  async function disablePersistence() {
    setIsLoading(true);
    try {
      const nextStatus = await disableSaxoPersistence();
      setStatus(nextStatus);
      setMessage(nextStatus.message ?? "接続保持を解除しました。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "接続保持を解除できませんでした。");
      await refreshStatus();
    } finally {
      setIsLoading(false);
    }
  }

  function updateMapping(account: SaxoApiAccount, mappedCode: SaxoMappedCode) {
    setMappings((current) => {
      const withoutCurrentAccount = current.filter((item) => !(item.workspace === mappingWorkspace && item.accountKey === account.accountKey));
      const withoutDuplicateCode =
        mappedCode === "P" || mappedCode === "N"
          ? withoutCurrentAccount.filter((item) => !(item.workspace === mappingWorkspace && item.mappedCode === mappedCode))
          : withoutCurrentAccount;
      return [
        ...withoutDuplicateCode,
        {
          workspace: mappingWorkspace,
          accountKey: account.accountKey,
          accountId: account.accountId,
          displayName: account.displayName,
          currency: account.currency ?? "JPY",
          mappedCode,
          environment: account.environment,
          isTrialAccount: account.isTrialAccount,
          confirmedByUser: mappedCode === "P" || mappedCode === "N" || mappedCode === "ignore",
          confirmedAt: new Date().toISOString(),
        },
      ];
    });
  }

  function applySnapshot(accountCode: SaxoAccountCode, snapshot: SaxoApiAccountSnapshot) {
    const currentAccount = accountInputs[accountCode];
    const patch = createAccountPatchFromSaxoSnapshot(snapshot);
    const appliedFields = Object.entries(snapshot.values)
      .filter(([, value]) => value !== undefined && Number.isFinite(value))
      .map(([field]) => field);
    onApplyAccountState(accountCode, {
      ...patch,
      saxoSyncHistory: [
        ...(currentAccount.saxoSyncHistory ?? []),
        {
          id: `saxo-sync-${snapshot.accountKey}-${Date.now()}`,
          source: "saxo_api",
          accountKey: snapshot.accountKey,
          accountId: snapshot.accountId,
          displayName: snapshot.displayName,
          fetchedAt: snapshot.fetchedAt,
          appliedAt: new Date().toISOString(),
          appliedFields,
        },
      ],
    });
    setMessage(`${accountCode}口座へSaxo取得値を反映しました。`);
  }

  const connectionState: SaxoPanelConnectionState = localApiDown ? "local_api_down" : (status?.connectionState ?? (status?.connected ? "connected" : "disconnected"));
  const statusLabel =
    connectionState === "local_api_down"
        ? "ローカルhelperに接続できません。起動状態とこのサイトのloopback許可を確認"
      : connectionState === "connected"
      ? `Saxo接続中 ${status?.environment.toUpperCase() ?? "SIM"} / 発注機能なし`
      : connectionState === "reconnect_required"
        ? `Saxo再接続が必要 ${status?.environment.toUpperCase() ?? "SIM"} / 発注機能なし`
        : "Saxo未接続 / 発注機能なし";
  const isLive = connectionState === "connected" && status?.environment === "live";
  const setupGuidance = createSaxoSetupGuidance(status, apiErrorMessage);
  const hasSetupProblem = Boolean(
    !status?.clientIdConfigured ||
      status.environmentConfigured === false ||
      status?.redirectUri !== status?.expectedRedirectUri ||
      !configStatus?.clientIdConfigured ||
      configStatus?.environmentConfigured === false,
  );
  const showSetupSection = Boolean(status && connectionState !== "connected" && hasSetupProblem);

  return (
    <section className={`rounded-lg border bg-white shadow-sm ${isLive ? "border-red-300" : "border-slate-200"}`}>
      <div className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Cable size={18} className={connectionState === "connected" ? "text-emerald-700" : connectionState === "reconnect_required" ? "text-amber-700" : "text-slate-500"} />
          <span className="font-bold text-slate-950">Saxo API Read-only版</span>
          <span
            className={`rounded px-2 py-0.5 text-xs font-bold ${
              connectionState === "local_api_down"
                ? "bg-red-100 text-red-800"
                : connectionState === "connected"
                ? isLive
                  ? "bg-red-100 text-red-800"
                  : "bg-emerald-100 text-emerald-800"
                : connectionState === "reconnect_required"
                  ? "bg-amber-100 text-amber-800"
                  : "bg-slate-100 text-slate-700"
            }`}
          >
            {statusLabel}
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
            <ShieldCheck size={13} />
            Read-only
          </span>
          {connectionState === "local_api_down" ? (
            <span
              role="button"
              tabIndex={0}
              className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-900"
              onClick={(event) => {
                event.stopPropagation();
                // The outer Saxo API detail section owns opening. This badge is
                // status-only and intentionally no longer introduces a second
                // collapse state.
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              起動手順
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-sm font-semibold text-slate-600">
          <span>接続・同期</span>
          {onRequestClose ? <SaxoPanelCloseButton onRequestClose={onRequestClose} placement="header" /> : null}
        </span>
      </div>

        <div className="border-t border-slate-200 p-4">
          <div className="grid gap-3">
            <SaxoDailySummary
              statusLabel={statusLabel}
              connectionState={connectionState}
              environment={formatSaxoEnvironmentStatus(status)}
              status={status}
              isLoading={isLoading}
              pMapping={mappedSnapshots.find((item) => item.accountCode === "P")?.mapping}
              nMapping={mappedSnapshots.find((item) => item.accountCode === "N")?.mapping}
              workspace={workspace}
              lastSyncedAt={status?.lastSyncedAt}
              onOpenDiagnostics={() => setShowConnectionDetails((value) => !value)}
              onEnablePersistence={enablePersistence}
            />
            {localApiDown ? (
              <div id="saxo-connection-entry" tabIndex={-1}><LocalApiDownCard
                isLoading={isLoading}
                onRefreshStatus={refreshLocalApiStartupStatus}
                onCopyCommand={copyLocalApiStartCommand}
                onOpenDiagnostics={() => setShowConnectionDetails(true)}
              /></div>
            ) : connectionState !== "connected" ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-amber-900">
                    SaxoローカルAPIは起動しています。Saxo公式ログインでLIVE接続してください。
                  </p>
                  <button id="saxo-connection-entry" className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-40" onClick={beginSaxoAuth} disabled={isLoading}>
                    <Cable size={15} />
                    {connectionState === "reconnect_required" ? "Saxo再接続" : "Saxo接続"}
                  </button>
                </div>
              </div>
            ) : null}
            {showConnectionDetails ? (
              <SaxoDiagnostics
                status={status}
                configStatus={configStatus}
                setupGuidance={setupGuidance}
                showSetupSection={showSetupSection}
                setupClientId={setupClientId}
                setupEnvironment={setupEnvironment}
                isSavingConfig={isSavingConfig}
                isLoading={isLoading}
                connectionState={connectionState}
                onClientIdChange={setSetupClientId}
                onEnvironmentChange={setSetupEnvironment}
                onCopyPortalRegistrationUri={copyPortalRegistrationUri}
                onSaveConfig={saveLocalConfig}
                onRefreshStatus={refreshStatus}
                onEnablePersistence={enablePersistence}
                onDisablePersistence={disablePersistence}
                onDisconnect={disconnect}
              />
            ) : null}
            {!showConnectionDetails && showSetupSection ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
                接続設定の確認が必要です。詳細は「設定・診断を開く」内で確認してください。
              </div>
            ) : null}
            <SaxoMainActions
              isLoading={isLoading}
              localApiDown={localApiDown}
              onLoadAll={loadAllReadOnlyData}
              onShowPending={() => scrollToSection("pending")}
              onShowMapping={() => scrollToSection("mapping")}
              showIndividualFetch={showIndividualFetch}
              onToggleIndividualFetch={() => setShowIndividualFetch((value) => !value)}
              onLoadSnapshots={loadSnapshots}
              onLoadPositions={loadPositions}
              onLoadOrders={loadOrders}
              onLoadHistory={loadHistoryDiscovery}
              bulkFetchButtonRef={bulkFetchButtonRef}
            />
            <section aria-label="取得後の操作" className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-semibold">① 建玉・決済を確認して反映</p>
              <p className="text-xs text-slate-600">下の反映待ちから確認します。保留して次へ進むこともできます。</p>
              <button type="button" className="mt-2 rounded bg-slate-900 px-3 py-2 font-bold text-white" onClick={() => scrollToSection("pending")}>建玉・決済の確認へ</button>
              <p className="mt-2 font-semibold">② 現在の価格を取得・確認</p>
              <p className="text-xs text-slate-600">保存後の最新建玉を含めて再取得します。価格は確認するまで反映されません。</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {onPreviewCurrentPrices ? <button type="button" className="rounded border border-slate-300 bg-white px-3 py-2 font-semibold disabled:opacity-40" disabled={isLoading || currentPriceLoading} onClick={async () => {
                  try { setCurrentPricePreviewMessage(await onPreviewCurrentPrices()); }
                  catch { setCurrentPricePreviewMessage("取得できませんでした。口座・履歴の取得結果は保持しています。"); }
                }}>{currentPriceLoading ? "現在の価格を取得中" : "現在の価格を取得・確認"}</button> : null}
                {hasCurrentPricePreview && onShowExistingCurrentPricePreview ? <button type="button" className="rounded border border-slate-300 bg-white px-3 py-2 font-semibold disabled:opacity-40" disabled={currentPriceLoading} onClick={onShowExistingCurrentPricePreview}>取得済み価格候補を確認</button> : null}
              </div>
            </section>
            {currentPricePreviewMessage ? <p className="text-xs text-slate-600" role="status">価格候補: {currentPricePreviewMessage}</p> : null}
            {onCommitSpread && spreadCandidates.length ? <div id="saxo-spread-candidates">
              <SpreadStrategyCandidates candidates={spreadCandidates} ledger={strategyLedger ?? emptyStrategyLedger()} simulations={simulations} onCommit={onCommitSpread} />
            </div> : null}
            {onCommitSpread && spreadIssues.length ? <section id={spreadCandidates.length ? undefined : "saxo-spread-candidates"} aria-label="スプレッドにまとめなかった明細" className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">
              <h3 className="font-bold">新規スプレッド追加の判定待ち</h3>
              <p className="mt-1 text-xs">{spreadIssues.some(issue => issue.code === "opening_identity") ? "開始約定の識別情報が不足または一致しないため、新規追加は行いません。" : "約定・商品情報の取得または照合が未完了のため、新規追加は行いません。"}現在保有の表示と保存済み建玉の閲覧・管理は利用できます。新規追加を行う場合に下の不足情報を確認してください。元の明細は残しています。既存記録も保持します。</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">{spreadIssues.map(issue => <li key={`${issue.code}:${issue.label}`}>{issue.label}: {issue.reason}</li>)}</ul>
            </section> : null}
            {onConfirmCompositeCorrection && compositeCorrectionCandidates.length ? <section className="rounded border border-amber-300 bg-amber-50 p-3 text-sm" aria-label="既存複合建玉の確認候補">
              <h3 className="font-bold text-amber-950">既存複合建玉の確認候補</h3>
              <p className="mt-1 text-xs text-amber-900">Saxoの確認済み脚を照合した訂正候補です。自動保存せず、確認した分類だけを変更します。約定・台帳・現金は変更しません。</p>
              {compositeCorrectionCandidates.map((candidate) => <div key={candidate.simulationId} className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded border border-amber-200 bg-white px-3 py-2">
                <div>
                  <p className="font-semibold">{candidate.fromTicker} / {candidate.fromStrategyType} → {candidate.ticker} / {candidate.strategyType}</p>
                  <p className="text-xs text-slate-600">{candidate.reason}</p>
                </div>
                <button type="button" className="rounded bg-amber-700 px-3 py-2 text-xs font-semibold text-white" onClick={() => onConfirmCompositeCorrection(candidate)}>この訂正候補を確認して保存</button>
              </div>)}
            </section> : null}
            <ReflectionPendingSummary
              ref={pendingSummaryRef}
              summary={reflectionSummary}
              hasUnappliedCurrentPricePreview={hasUnappliedCurrentPricePreview}
              onShowMapping={() => scrollToSection("mapping")}
              onShowSnapshot={() => scrollToSection("snapshot")}
              onShowPositions={showPositionCandidatesFromSummary}
              onShowOrders={() => scrollToSection("orders")}
              onShowHistory={() => scrollToSection("history")}
              onOpenHistoryAction={openHistorySummaryAction}
              onOpenOrderAction={(action) => onOpenExitOrderRule?.(action.simulationId, action.legId)}
              onPrimaryAction={(action) => {
                if (action.kind === "account") {
                  if (action.target === "mapping") scrollToSection("mapping");
                  else scrollToAccountSnapshot(action.accountCode);
                  return;
                }
                if (action.kind === "position") {
                  showPositionCandidatesFromSummary();
                  return;
                }
                if (action.kind === "stock_observation") {
                  if (pendingSummaryScrollTimer.current !== undefined) window.clearTimeout(pendingSummaryScrollTimer.current);
                  setViewedStockIdentities(current => current.includes(action.identity) ? current : [...current, action.identity]);
                  onOpenStockObservation?.(action.identity);
                  return;
                }
                if (action.kind === "fetch") {
                  void loadAllReadOnlyData();
                  return;
                }
                if (action.kind === "spread") {
                  document.getElementById("saxo-spread-candidates")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  return;
                }
                if (action.kind === "order") {
                  onOpenExitOrderRule?.(action.action.simulationId, action.action.legId);
                  return;
                }
                if (action.action.mode === "review") {
                  scrollToSection("history");
                  return;
                }
                openHistorySummaryAction(action.action);
              }}
            />
            {message ? <p className="rounded-md bg-slate-50 px-3 py-2 text-sm leading-6 text-slate-700">{message}</p> : null}
              <div className="rounded-md border border-slate-200 p-3">
                <div ref={mappingRef} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-950">Saxo口座の割り当て</h3>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Saxoから取得した口座を、このアプリのP口座・N口座に対応づけます。割当済みのP/N口座だけを要約表示します。
                    </p>
                  </div>
                  <button
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800 disabled:opacity-40"
                    onClick={() => setShowPnSettings((value) => !value)}
                  >
                    <Eye size={15} />
                    {showPnSettings ? "Saxo口座の割り当てを閉じる" : "Saxo口座の割り当て"}
                  </button>
                </div>
                <PnMappingSummary
                  pMapping={mappedSnapshots.find((item) => item.accountCode === "P")?.mapping}
                  nMapping={mappedSnapshots.find((item) => item.accountCode === "N")?.mapping}
                  otherCount={accountDisplayGroups.secondary.length}
                  workspace={workspace}
                />
                {showPnSettings ? (
                  <div className="mt-3 grid gap-2">
                    {connectionState !== "connected" ? (
                      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">
                        <p className="font-semibold">
                          Saxoに未接続のため、口座一覧を取得できません。
                        </p>
                        <p className="mt-1">
                          先に「Saxo接続」を押して認証を完了してください。
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900 disabled:opacity-40"
                            onClick={refreshStatus}
                            disabled={isLoading}
                          >
                            接続状態を更新
                          </button>
                          {connectionState !== "local_api_down" ? (
                            <button
                              type="button"
                              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
                              onClick={beginSaxoAuth}
                              disabled={isLoading}
                            >
                              Saxo接続へ
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    <div className="flex justify-end">
                      <button
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800 disabled:opacity-40"
                        onClick={loadAccounts}
                      disabled={isLoading || localApiDown || connectionState !== "connected"}
                      >
                        <RefreshCw size={15} />
                        {isLoading ? "口座一覧を取得中..." : "口座一覧を取得"}
                      </button>
                    </div>
                    {accounts.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        {connectionState === "connected" ? "口座一覧を取得してください。" : "Saxo接続後に口座一覧を取得してください。"}
                      </p>
                    ) : (
                      <>
                      {accountDisplayGroups.primary.length === 0 ? (
                        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-800">
                          P/N候補が標準表示にありません。必要ならその他の口座を開いて割当を確認してください。
                        </p>
                      ) : (
                        accountDisplayGroups.primary.map(({ account, mappedCode }) => (
                          <AccountMappingRow
                            key={account.accountKey}
                            account={account}
                            value={mappedCode}
                            allowNAccount={workspace !== "demo"}
                            onChange={(nextMappedCode) => updateMapping(account, nextMappedCode)}
                          />
                        ))
                      )}
                      {accountDisplayGroups.secondary.length > 0 ? (
                        <div className="rounded-md border border-slate-200 bg-slate-50 p-2">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 text-sm font-bold text-slate-700"
                            onClick={() => setShowOtherAccounts((value) => !value)}
                          >
                            <Eye size={14} />
                            {showOtherAccounts ? "その他の口座を隠す" : `その他の口座を表示（${accountDisplayGroups.secondary.length}件）`}
                          </button>
                          {showOtherAccounts ? (
                            <div className="mt-2 grid gap-2">
                              {accountDisplayGroups.secondary.map(({ account, mappedCode }) => (
                                <AccountMappingRow
                                  key={account.accountKey}
                                  account={account}
                                  value={mappedCode}
                                  allowNAccount={workspace !== "demo"}
                                  muted
                                  onChange={(nextMappedCode) => updateMapping(account, nextMappedCode)}
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}
                  </div>
                ) : null}
              </div>

              <div className="rounded-md border border-slate-200 p-3">
                <div ref={snapshotRef} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-950">口座残高・証拠金 差分プレビュー</h3>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Saxo取得値は即時上書きしません。P口座とN口座は別々に確認し、未取得項目は0扱いしません。
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid gap-3">
                  {mappedSnapshots.map(({ accountCode, mapping, snapshot }) => (
                    <SnapshotPreview
                      key={accountCode}
                      accountCode={accountCode}
                      workspace={workspace}
                      account={accountInputs[accountCode]}
                      mapping={mapping}
                      snapshot={snapshot}
                      onApply={applySnapshot}
                      highlighted={highlightedSnapshotAccount === accountCode}
                      cardRef={(node) => { snapshotCardRefs.current[accountCode] = node; }}
                    />
                  ))}
                </div>
              </div>

              <div ref={positionsRef} />
              <PositionsPreview
                rows={positionsFetchedAt ? positionRows : []}
                positions={mappedPositions}
                holdingConnected={Boolean(status?.connected && !localApiDown && positionsFetchedAt && positionCoverage !== "unknown")}
                syntheticForwardPairs={syntheticForwardPairing.pairs}
                syntheticForwardHolds={syntheticForwardPairing.holds}
                fetchedAt={positionsFetchedAt}
                isLoading={isLoading}
                expandedPositionId={expandedPositionId}
                highlightedPositionId={highlightedPositionId}
                draftPosition={draftPosition}
                draftedPositionIds={draftedPositionIds}
                simulations={simulations}
                stockTransfers={stockTransfers}
                historyItems={effectiveHistoryItems}
                historyReady={historyFetchOutcome !== "pending"}
                spreadPositionIds={spreadPositionIds}
                spreadCandidateCount={spreadCandidates.length}
                spreadIssueCount={spreadIssues.length}
                resolveLinkedSimulation={resolveLinkedSimulation}
                positionActionErrors={positionActionErrors}
                positionActionNotices={positionActionNotices}
                onLoad={loadPositions}
                onToggleDetails={(id) => setExpandedPositionId((current) => (current === id ? "" : id))}
                onIgnore={(position) => {
                  setIgnoredPositionIds((current) => (current.includes(position.id) ? current : [...current, position.id]));
                  setPositionActionErrors((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setPositionActionNotices((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setMessage("このSaxo建玉を今回は無視にしました。正式建玉や口座残高は変更していません。");
                }}
                onLink={(row) => {
                  if (row.position) {
                    setExpandedPositionId(row.position.id);
                    setPositionActionErrors((current) => {
                      const next = { ...current };
                      delete next[row.position!.id];
                      return next;
                    });
                    if (!row.simulation) {
                      setPositionActionErrors((current) => ({
                        ...current,
                        [row.position!.id]: "紐づけ候補の既存建玉がありません。新規下書きとして作成して3-Aへ進むか、今回は無視してください。",
                      }));
                    }
                    window.setTimeout(() => positionsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                  }
                  setMessage(
                    row.simulation
                      ? "既存建玉候補を表示しました。差分を確認して、既存建玉に反映するか判断してください。自動保存はしていません。"
                      : "紐づける既存建玉がありません。必要なら建玉入力へ下書き反映で確認してください。",
                  );
                }}
                onLinkExisting={(row) => {
                  if (!row.position || !row.simulation) {
                    setMessage("既存建玉に紐づける候補がありません。新規下書きとして扱うか、今回は無視してください。");
                    return;
                  }
                  const linkedByApp = onLinkPositionToExisting?.(
                    row.position,
                    row.simulation,
                    effectiveHistoryItems,
                    mappedHistoryFetchState,
                  );
                  setLinkedPositionIds((current) => (current.includes(row.position!.id) ? current : [...current, row.position!.id]));
                  setLinkedPositionTargets((current) => ({ ...current, [row.position!.id]: row.simulation!.id }));
                  setPositionActionErrors((current) => {
                    const next = { ...current };
                    delete next[row.position!.id];
                    return next;
                  });
                  setMessage(
                    linkedByApp
                      ? `${row.simulation.name} にSaxo実約定値を反映し、3-A約定確認へ移動しました。正式保存前に内容を確認してください。`
                      : `${row.simulation.name} にSaxo建玉候補を紐づけ済みにしました。既存建玉の手入力項目は自動上書きしていません。`,
                  );
                }}
                onRepairLink={(row) => {
                  if (!row.position) return;
                  if (!row.simulation) {
                    setExpandedPositionId(row.position.id);
                    setPositionActionErrors((current) => ({
                      ...current,
                      [row.position!.id]: "紐づけ候補の既存建玉がありません。新規下書きとして作成して3-Aへ進むか、今回は無視してください。",
                    }));
                    setMessage("紐づけ先の候補が見つかりません。既存建玉候補を確認してください。");
                    window.setTimeout(() => positionsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                    return;
                  }
                  setLinkedPositionIds((current) => (current.includes(row.position!.id) ? current : [...current, row.position!.id]));
                  setLinkedPositionTargets((current) => ({ ...current, [row.position!.id]: row.simulation!.id }));
                  setPositionActionErrors((current) => {
                    const next = { ...current };
                    delete next[row.position!.id];
                    return next;
                  });
                  setMessage(`${row.simulation.name} へ紐づけを修復しました。3-A約定確認へ進めます。`);
                }}
                onOpenLinked={(row, anchorId) => {
                  const resolved = resolveLinkedSimulation(row);
                  if ((resolved.status !== "linked" && resolved.status !== "draft") || !resolved.simulation) {
                    if (row.position) {
                      setPositionActionErrors((current) => ({
                        ...current,
                        [row.position!.id]: "紐づけ先が見つかりません。既存建玉を選び直してください。",
                      }));
                      setExpandedPositionId(row.position.id);
                    }
                    setMessage("紐づけ済みの既存建玉が見つかりません。候補行で既存建玉を選び直してください。");
                    return;
                  }
                  setPositionActionErrors((current) => {
                    if (!row.position) return current;
                    const next = { ...current };
                    delete next[row.position.id];
                    return next;
                  });
                  onOpenLinkedSimulation?.(resolved.simulation.id, anchorId);
                  if (anchorId === "option-entry-executions") {
                    const needsEntryConfirmation = resolved.status === "draft" || needsOptionEntryConfirmation(resolved.simulation);
                    setMessage(
                      resolved.status === "draft"
                        ? "下書きを開きました。3-Aで内容を確認し、正式保存してください。"
                        : needsEntryConfirmation
                        ? "このSaxo建玉は既存建玉と一致しています。約定確認を完了してください。"
                        : "このSaxo建玉は既存建玉と一致しており、建玉開始の約定確認も完了しています。確認済みの3-Aを開きました。",
                    );
                  } else {
                    setMessage("紐づけ済み建玉を開きました。既存建玉の入力画面で内容を確認してください。");
                  }
                }}
                onCreateDraft={(position) => {
                  if (draftedPositionIds.includes(position.id)) {
                    setMessage("このSaxo建玉候補はすでに下書き反映済みです。二重反映はできません。");
                    return;
                  }
                  if (linkedPositionIds.includes(position.id)) {
                    setMessage("このSaxo建玉候補は既存建玉へ紐づけ済みです。新規下書きを作る前に既存建玉側の差分を確認してください。");
                    return;
                  }
                  setDraftPosition(position);
                  setDraftedPositionIds((current) => (current.includes(position.id) ? current : [...current, position.id]));
                  const draftMessage = getPositionDraftCreatedMessage(position, simulations);
                  setPositionActionNotices((current) => ({
                    ...current,
                    [position.id]: draftMessage,
                  }));
                  onCreatePositionDraft?.(position, effectiveHistoryItems, mappedHistoryFetchState);
                  setMessage(
                    onCreatePositionDraft
                      ? draftMessage
                      : "Saxo建玉から取込下書きを作成しました。正式な建玉保存はまだ行っていません。",
                  );
                }}
                onCreateSyntheticForwardDraft={(pair, options) => {
                  const historyItems = effectiveHistoryItems;
                  const parentOrderId = resolveSaxoSyntheticForwardFillEvidence(pair, historyItems).parentHistory?.orderId;
                  const integrated = findSaxoSyntheticForwardSimulationForPair(pair, simulations, parentOrderId);
                  const recoveryRequired = (draftedPositionIds.includes(pair.callPosition.id) || draftedPositionIds.includes(pair.putPosition.id)) && !integrated;
                  onCreateSyntheticForwardDraft?.(pair, historyItems, { forceEntryConfirmation: recoveryRequired, mode: options?.mode });
                }}
                onCreateDraftFromBroken={(position) => {
                  const missingItems = getMissingPositionDraftRequirements(position);
                  if (missingItems.length > 0) {
                    const message = `新規下書きを作成できませんでした。必須項目が不足しています。${missingItems.join("、")}を確認してください。`;
                    setPositionActionErrors((current) => ({ ...current, [position.id]: message }));
                    setMessage(message);
                    return;
                  }
                  if (draftedPositionIds.includes(position.id)) {
                    const message = "このSaxo建玉候補はすでに下書き反映済みです。建玉入力の3-Aで約定確認を確認してください。";
                    setPositionActionNotices((current) => ({ ...current, [position.id]: message }));
                    setPositionActionErrors((current) => {
                      const next = { ...current };
                      delete next[position.id];
                      return next;
                    });
                    setMessage(message);
                    return;
                  }
                  setLinkedPositionIds((current) => current.filter((id) => id !== position.id));
                  setLinkedPositionTargets((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setPositionActionErrors((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setDraftPosition(position);
                  setDraftedPositionIds((current) => (current.includes(position.id) ? current : [...current, position.id]));
                  const draftMessage = getPositionDraftCreatedMessage(position, simulations);
                  setPositionActionNotices((current) => ({
                    ...current,
                    [position.id]: draftMessage,
                  }));
                  onCreatePositionDraft?.(position, effectiveHistoryItems, mappedHistoryFetchState);
                  setMessage(`壊れた紐づけを解除しました。${draftMessage}`);
                }}
                onRecreateDraftFromStaleFlag={(position) => {
                  const missingItems = getMissingPositionDraftRequirements(position);
                  if (missingItems.length > 0) {
                    const message = `新しい3-A下書きを作成できませんでした。必須項目が不足しています。${missingItems.join("、")}を確認してください。`;
                    setPositionActionErrors((current) => ({ ...current, [position.id]: message }));
                    setMessage(message);
                    return;
                  }
                  setLinkedPositionIds((current) => current.filter((id) => id !== position.id));
                  setLinkedPositionTargets((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setDraftedPositionIds((current) => current.filter((id) => id !== position.id));
                  setPositionActionErrors((current) => {
                    const next = { ...current };
                    delete next[position.id];
                    return next;
                  });
                  setDraftPosition(position);
                  setDraftedPositionIds((current) => (current.includes(position.id) ? current : [...current, position.id]));
                  const draftMessage =
                    "Saxo現在建玉から下書きを作り直しました。内容を確認し、必要な手数料・為替などを補足してから正式保存してください。";
                  setPositionActionNotices((current) => ({
                    ...current,
                    [position.id]: draftMessage,
                  }));
                  onCreatePositionDraft?.(position, effectiveHistoryItems, mappedHistoryFetchState);
                  setMessage(draftMessage);
                }}
                onDiscardDraft={(position) => {
                  setDraftPosition((current) => (current?.id === position.id ? null : current));
                  setDraftedPositionIds((current) => current.filter((id) => id !== position.id));
                  setMessage("Saxo建玉候補の下書き表示を破棄しました。正式建玉や口座残高は変更していません。");
                }}
                onCreateStockTransfer={(position, sourceSimulationId) => {
                  if (!onCreateStockTransferFromPosition) {
                    setMessage("P→N株式移管の記録処理が未接続です。手入力で移管記録を確認してください。");
                    return false;
                  }
                  const result = onCreateStockTransferFromPosition(position, sourceSimulationId);
                  if (result === false) return false;
                  setPositionActionNotices((current) => ({
                    ...current,
                    [position.id]: "P→N株式移管を記録しました。次は「N口座ホイールを確認」で、N株式保有になっていることを確認してください。確認後、JSONバックアップを保存してください。",
                  }));
                  return true;
                }}
                onOpenWheelManagement={onOpenWheelManagement}
                onDownloadJson={onDownloadJson}
                onOpenSyntheticForwardDashboard={onOpenSyntheticForwardDashboard}
                onOpenSimulationAt={(simulationId, anchorId) => {
                  onOpenLinkedSimulation?.(simulationId, anchorId);
                  setMessage("対応するP口座の権利行使済み建玉を開きました。");
                }}
              />
              <div ref={ordersRef} />
              <OrdersPreview
                orders={mappedOrders}
                positions={mappedPositions}
                exitOrderReviews={getSaxoExitOrderReviews(simulations, mappedOrders)}
                fetchedAt={ordersFetchedAt}
                isLoading={isLoading}
                expandedOrderId={expandedOrderId}
                onLoad={loadOrders}
                onToggleDetails={(id) => setExpandedOrderId((current) => (current === id ? "" : id))}
                onOpenExitOrderRule={(action) => onOpenExitOrderRule?.(action.simulationId, action.legId)}
              />
              <div ref={historyRef} />
              <HistoryDiscoveryPreview
                endpoints={effectiveHistoryEndpoints}
                workActionCount={reflectionSummary.historyActions.length}
                fetchedAt={historyFetchedAt}
                isLoading={isLoading}
                historyDraft={historyDraft}
                reflectionStates={historyReflectionStates}
                actionMessages={historyActionMessages}
                resolveHistoryTarget={resolveHistoryTarget}
                simulations={simulations}
                onLoad={loadHistoryDiscovery}
                onGoEntry={() => goToEditorAnchor("option-entry-executions")}
                onGoClose={(sourceTradeId) => goToEditorAnchor("option-close-executions", sourceTradeId)}
                onGoAssignment={(sourceTradeId) => goToEditorAnchor("stock-acquisition-record", sourceTradeId)}
                onGoStockSettlement={(sourceTradeId) => goToEditorAnchor("stock-settlement-record", sourceTradeId)}
                onIgnoreHistoryCandidate={ignoreHistoryCandidate}
                onUnignoreHistoryCandidate={unignoreHistoryCandidate}
                onCreateDraftAndOpen={(item) => createHistoryDraft(item, true)}
                onCreateDrafts={createHistoryDrafts}
                onShowEndedHistory={onShowEndedHistory}
              />
              <div className="flex justify-end">
                {onRequestClose ? <SaxoPanelCloseButton onRequestClose={onRequestClose} placement="footer" /> : null}
              </div>
          </div>
          {workspace === "demo" ? (
            <p className="mt-3 text-xs leading-5 text-slate-500">
              DEMOワークスペースはJPYベース検証用です。Saxo APIのsim接続値を本番N口座の検証済みUSD台帳として扱わないでください。
            </p>
          ) : status?.environment === "sim" ? (
            <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold leading-5 text-red-800">
              現在のSaxo接続はSIM環境です。REALワークスペースの口座残高・証拠金へは反映できません。実口座を反映する場合はLIVE環境で接続してください。
            </p>
          ) : null}
        </div>
    </section>
  );
}

/**
 * The API panel is purely a view. Both close controls deliberately call the
 * same parent callback so closing never reconnects, fetches, or mutates Saxo
 * reflection state.
 */
export function SaxoPanelCloseButton({ onRequestClose, placement }: { onRequestClose: () => void; placement: "header" | "footer" }) {
  return (
    <button
      type="button"
      aria-label={placement === "header" ? "Saxo API詳細を閉じる" : "Saxo API詳細を下部から閉じる"}
      className={placement === "header"
        ? "rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        : "rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"}
      onClick={onRequestClose}
    >
      閉じる
    </button>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold text-slate-950">{value}</dd>
    </div>
  );
}

export function SaxoDailySummary({
  statusLabel,
  connectionState,
  environment,
  status,
  isLoading,
  pMapping,
  nMapping,
  workspace,
  lastSyncedAt,
  onOpenDiagnostics,
  onEnablePersistence,
}: {
  statusLabel: string;
  connectionState: SaxoPanelConnectionState;
  environment: string;
  status: SaxoApiStatus | null;
  isLoading: boolean;
  pMapping?: SaxoAccountMapping;
  nMapping?: SaxoAccountMapping;
  workspace: WorkspaceMode;
  lastSyncedAt?: string;
  onOpenDiagnostics: () => void;
  onEnablePersistence: () => void;
}) {
  const persistence = status?.tokenPersistence;
  const canPersistConnection =
    connectionState === "connected" &&
    persistence?.supported === true &&
    persistence?.enabled !== true;
  const persistenceEnabled = connectionState === "connected" && persistence?.enabled === true;
  const tone =
    connectionState === "local_api_down"
      ? "border-red-200 bg-red-50 text-red-900"
      : connectionState === "connected"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : connectionState === "reconnect_required"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : "border-slate-200 bg-slate-50 text-slate-800";
  return (
    <div className={`rounded-md border px-3 py-2 ${tone}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
        <span>{statusLabel.replace("Saxo", "").replace(" / 発注機能なし", "")}</span>
        <span className="rounded bg-white px-2 py-0.5 text-slate-900">Read-only / 発注機能なし</span>
        <span>{environment}</span>
        <span>P口座 JPY: {pMapping ? "割当済み" : "未割当"}</span>
        {workspace !== "demo" ? <span>N口座 USD: {nMapping ? "割当済み" : "未割当"}</span> : null}
        <span>最終取得: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString("ja-JP") : "未取得"}</span>
        <button type="button" className="ml-auto rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-800" onClick={onOpenDiagnostics}>
          設定・診断を開く
        </button>
      </div>
      {canPersistConnection ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-white/80 px-3 py-2 text-xs leading-5 text-emerald-950">
          <div>
            <div className="font-bold">Saxo接続中です。この端末で接続保持を利用できます。</div>
            <div className="mt-0.5 text-emerald-800">保存するのはOAuth接続保持情報のみです。Saxo Account ID、パスワード、2FAコードは保存しません。</div>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            onClick={onEnablePersistence}
            disabled={isLoading}
          >
            <Save size={14} />
            この端末に接続を保持
          </button>
        </div>
      ) : null}
      {connectionState === "connected" && persistence?.supported === false ? (
        <div className="mt-2 rounded-md border border-slate-200 bg-white/80 px-3 py-2 text-xs leading-5 text-slate-700">
          この環境ではtokenはhelper稼働中のみ保持されます。helper終了後はSaxo公式画面で再ログインしてください。
        </div>
      ) : null}
      {persistenceEnabled ? (
        <div className="mt-2 rounded-md border border-emerald-200 bg-white/80 px-3 py-2 text-xs font-bold text-emerald-950">
          接続保持: 有効 / 保存先: {persistence?.storage ?? "未確認"}
        </div>
      ) : null}
    </div>
  );
}

function LocalApiDownCard({
  isLoading,
  onRefreshStatus,
  onCopyCommand,
  onOpenDiagnostics,
}: {
  isLoading: boolean;
  onRefreshStatus: () => void;
  onCopyCommand: () => void;
  onOpenDiagnostics: () => void;
}) {
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-amber-950">Saxo APIを使うには、この端末でローカルhelperへ接続します。</h3>
          <p className="mt-1 text-sm leading-6 text-amber-900">
            helperのZIPを展開し、package.json・scripts・serverがあるフォルダーを開いて、下のコマンドをターミナルで実行してください。ブラウザーにローカルネットワーク接続の確認が出た場合は、この公開サイトからのloopback接続を許可してください。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800" onClick={onCopyCommand}>
            <Clipboard size={15} />
            起動コマンドをコピー
          </button>
          <button
            className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-3 py-2 text-sm font-bold text-amber-900 disabled:opacity-40"
            onClick={onRefreshStatus}
            disabled={isLoading}
          >
            <RefreshCw size={15} />
            起動できたか確認
          </button>
          <button className="rounded-md border border-amber-300 bg-white px-3 py-2 text-sm font-bold text-amber-900" onClick={onOpenDiagnostics}>
            詳しい設定を見る
          </button>
        </div>
      </div>
      <ol className="mt-3 grid gap-2 text-sm text-amber-950 md:grid-cols-3">
        <li className="rounded-md border border-amber-200 bg-white p-3">
          <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">1</span>
          <span className="font-bold">「起動コマンドをコピー」を押す</span>
        </li>
        <li className="rounded-md border border-amber-200 bg-white p-3">
          <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">2</span>
          <span className="font-bold">ターミナルを開いて貼り付け、Enter</span>
        </li>
        <li className="rounded-md border border-amber-200 bg-white p-3">
          <span className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">3</span>
          <span className="font-bold">この画面に戻って「起動できたか確認」を押す</span>
        </li>
      </ol>
      <div className="mt-3 grid gap-3 text-xs">
        <div>
          <div className="font-bold text-amber-950">推奨コマンド</div>
          <pre className="mt-1 overflow-x-auto rounded bg-white p-2 text-slate-800">{SAXO_LOCAL_API_START_COMMAND}</pre>
          <a className="mt-2 inline-block font-semibold text-amber-900 underline" href="https://github.com/jimusaku-lab/us-options-risk-planner/blob/main/docs/saxo-api-windows-local-helper-guide-2026-07-08.md" target="_blank" rel="noreferrer">
            helperの準備・Saxo設定・接続手順を開く
          </a>
        </div>
      </div>
    </div>
  );
}

function SaxoDiagnostics({
  status,
  configStatus,
  setupGuidance,
  showSetupSection,
  setupClientId,
  setupEnvironment,
  isSavingConfig,
  isLoading,
  connectionState,
  onClientIdChange,
  onEnvironmentChange,
  onCopyPortalRegistrationUri,
  onSaveConfig,
  onRefreshStatus,
  onEnablePersistence,
  onDisablePersistence,
  onDisconnect,
}: {
  status: SaxoApiStatus | null;
  configStatus: SaxoConfigStatus | null;
  setupGuidance: SaxoSetupGuidance;
  showSetupSection: boolean;
  setupClientId: string;
  setupEnvironment: "sim" | "live";
  isSavingConfig: boolean;
  isLoading: boolean;
  connectionState: SaxoPanelConnectionState;
  onClientIdChange: (value: string) => void;
  onEnvironmentChange: (value: "sim" | "live") => void;
  onCopyPortalRegistrationUri: (uri: string) => void;
  onSaveConfig: () => void;
  onRefreshStatus: () => void;
  onEnablePersistence: () => void;
  onDisablePersistence: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <h3 className="text-sm font-bold text-slate-950">設定・診断</h3>
      <dl className="mt-3 grid gap-2 text-sm md:grid-cols-2">
        <StatusRow label="ローカルAPI bind" value={status?.bindAddress ?? "127.0.0.1"} />
        <StatusRow label="注文系endpoint" value={status?.orderEndpointsEnabled ? "有効" : "なし"} />
        <StatusRow label="OAuth設定" value={status?.oauthConfigured ? "LIVE AppKey設定済み" : "LIVE AppKey未設定"} />
        <StatusRow label="接続期限" value={formatDateTime(status?.connectionExpiresAt)} />
        <StatusRow label="access token期限" value={formatDateTime(status?.tokenExpiresAt)} />
        <StatusRow label="接続維持" value={formatPersistenceState(status)} />
        <StatusRow label="保存先" value={status?.tokenPersistence?.storage ?? "未確認"} />
        <StatusRow label="ローカルhelper実行時 callback URL（ポートあり）" value={status?.redirectUri ?? "http://localhost:18787/api/saxo/auth/callback"} />
      </dl>
      <ReadOnlyStorageNotice status={status} />
      <SetupGuidanceBox guidance={setupGuidance} redirectUri={status?.redirectUri ?? "http://localhost:18787/api/saxo/auth/callback"} />
      {connectionState === "local_api_down" ? (
        <div className="mt-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-700">
          <div className="font-bold text-slate-900">詳細起動コマンド</div>
          <p className="mt-1">フロントエンドが既に起動済みで、SaxoローカルAPIだけを起動する場合:</p>
          <pre className="mt-1 overflow-x-auto rounded bg-slate-50 p-2 text-slate-800">{SAXO_LOCAL_API_ONLY_COMMAND}</pre>
        </div>
      ) : null}
      {showSetupSection ? (
        <ConnectionSetupSection
          configStatus={configStatus}
          clientId={setupClientId}
          environment={setupEnvironment}
          isSaving={isSavingConfig}
          onClientIdChange={onClientIdChange}
          onEnvironmentChange={onEnvironmentChange}
          onCopyPortalRegistrationUri={onCopyPortalRegistrationUri}
          onSave={onSaveConfig}
        />
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800" onClick={onRefreshStatus}>
          <RefreshCw size={15} />
          {connectionState === "local_api_down" ? "起動できたか確認" : "接続状態を再確認"}
        </button>
        {status?.tokenPersistence?.supported === true ? (
          <>
            <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 disabled:opacity-40" onClick={onEnablePersistence} disabled={isLoading || connectionState !== "connected" || status?.tokenPersistence?.enabled === true}>
              <Save size={15} />この端末に接続を保持
            </button>
            <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 disabled:opacity-40" onClick={onDisablePersistence} disabled={isLoading || status?.tokenPersistence?.enabled !== true}>
              <Ban size={15} />接続保持を解除
            </button>
          </>
        ) : null}
        <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800" onClick={onDisconnect}>
          <LogOut size={15} />
          Saxo logout
        </button>
      </div>
    </div>
  );
}

function SaxoMainActions({
  isLoading,
  localApiDown,
  onLoadAll,
  onShowPending,
  onShowMapping,
  showIndividualFetch,
  onToggleIndividualFetch,
  onLoadSnapshots,
  onLoadPositions,
  onLoadOrders,
  onLoadHistory,
  bulkFetchButtonRef,
}: {
  isLoading: boolean;
  localApiDown: boolean;
  onLoadAll: () => void;
  onShowPending: () => void;
  onShowMapping: () => void;
  showIndividualFetch: boolean;
  onToggleIndividualFetch: () => void;
  onLoadSnapshots: () => void;
  onLoadPositions: () => void;
  onLoadOrders: () => void;
  onLoadHistory: () => void;
  bulkFetchButtonRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap gap-2">
        <button ref={bulkFetchButtonRef} className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={onLoadAll} disabled={isLoading || localApiDown}>
          <RefreshCw size={15} />
          まとめて取得
        </button>
        <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800" onClick={onShowPending}>
          反映待ちを確認
        </button>
        <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800" onClick={onShowMapping}>
          Saxo口座の割り当て
        </button>
        <button className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800 disabled:cursor-not-allowed disabled:opacity-40" onClick={onToggleIndividualFetch} disabled={localApiDown}>
          {showIndividualFetch ? "個別取得を隠す" : "個別に取得"}
        </button>
      </div>
      {showIndividualFetch ? (
        <div className="mt-3 flex flex-wrap gap-2 rounded-md border border-slate-200 bg-slate-50 p-2">
          <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:cursor-not-allowed disabled:opacity-40" onClick={onLoadSnapshots} disabled={isLoading || localApiDown}>
            残高だけ取得
          </button>
          <button id="saxo-fetch-positions" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:cursor-not-allowed disabled:opacity-40" onClick={onLoadPositions} disabled={isLoading || localApiDown}>
            建玉だけ取得
          </button>
          <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:cursor-not-allowed disabled:opacity-40" onClick={onLoadOrders} disabled={isLoading || localApiDown}>
            注文だけ取得
          </button>
          <button className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:cursor-not-allowed disabled:opacity-40" onClick={onLoadHistory} disabled={isLoading || localApiDown}>
            履歴だけ取得
          </button>
        </div>
      ) : null}
    </div>
  );
}

function PnMappingSummary({
  pMapping,
  nMapping,
  otherCount,
  workspace,
}: {
  pMapping?: SaxoAccountMapping;
  nMapping?: SaxoAccountMapping;
  otherCount: number;
  workspace: WorkspaceMode;
}) {
  return (
    <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
      <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
        <div className="text-xs font-bold text-slate-500">P口座</div>
        <div className="mt-1 font-semibold text-slate-950">
          {pMapping ? `${maskDisplayName(pMapping.displayName, pMapping.accountId, pMapping.accountKey)} / ${pMapping.currency} / ${pMapping.environment.toUpperCase()}` : "未割当"}
        </div>
      </div>
      {workspace !== "demo" ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-xs font-bold text-slate-500">N口座</div>
          <div className="mt-1 font-semibold text-slate-950">
            {nMapping ? `${maskDisplayName(nMapping.displayName, nMapping.accountId, nMapping.accountKey)} / ${nMapping.currency} / ${nMapping.environment.toUpperCase()}` : "未割当"}
          </div>
        </div>
      ) : null}
      {otherCount > 0 ? (
        <p className="text-xs leading-5 text-slate-500 md:col-span-2">その他{otherCount}口座は標準表示では非表示です。</p>
      ) : null}
    </div>
  );
}

type HistorySummaryAction = {
  item: SaxoHistoryDiscoveryItem;
  target: HistoryCandidateTarget;
  mode: "create" | "return" | "review";
  reason?: string;
  spreadCloseBatch?: {
    simulationId: string;
    strategyLabel?: string;
    actions: Array<{ item: SaxoHistoryDiscoveryItem; mode: "create" | "return" }>;
  };
};

export type ReflectionPendingAction =
  | { kind: "fetch"; label: string; actionLabel: string }
  | { kind: "stock_observation"; identity: string; label: string; actionLabel: string }
  | { kind: "account"; accountCode: SaxoAccountCode; target: "mapping" | "snapshot"; label: string; actionLabel: string }
  | { kind: "position"; label: string; actionLabel: string }
  | { kind: "spread"; label: string; actionLabel: string }
  | { kind: "order"; action: SaxoExitOrderReview; label: string; actionLabel: string }
  | { kind: "history"; action: HistorySummaryAction; label: string; actionLabel: string };

export type ReflectionSummary = {
  fetchState?: "not_fetched" | "partial" | "complete";
  accountLines: Array<{ key: string; label: string; detail: string; actionable: boolean; actionLabel: string; target: "mapping" | "snapshot" }>;
  positionLine: { detail: string; actionable: boolean; actionLabel: string; tone?: "primary" | "muted" };
  orderLine: { detail: string; actionable: boolean; actionLabel?: string };
  orderActions?: SaxoExitOrderReview[];
  historyLine: { detail: string; actionable: boolean; actionLabel: string };
  historyActions: HistorySummaryAction[];
  nextActionDetail?: string;
  hasNewPositionCandidates: boolean;
  historyIsSupplemental: boolean;
  requiredActionCount: number;
  stockOptionalCount?: number;
  hasPending: boolean;
  /** Uses exactly the same pending actions as the direct CTA list. */
  progress: { location: string; next: string; remaining: string };
  /** The one top-level CTA is derived from the same actionable source as the count. */
  primaryAction?: ReflectionPendingAction;
};

export const ReflectionPendingSummary = forwardRef<HTMLDivElement, {
  summary: ReflectionSummary;
  hasUnappliedCurrentPricePreview?: boolean;
  onShowMapping: () => void;
  onShowSnapshot: () => void;
  onShowPositions: () => void;
  onShowOrders: () => void;
  onShowHistory: () => void;
  onOpenHistoryAction: (action: HistorySummaryAction | SaxoHistoryDiscoveryItem) => void;
  onOpenOrderAction?: (action: SaxoExitOrderReview) => void;
  onPrimaryAction?: (action: ReflectionPendingAction) => void;
}>(function ReflectionPendingSummary(
  { summary, hasUnappliedCurrentPricePreview = false, onShowMapping, onShowSnapshot, onShowPositions, onShowOrders, onShowHistory, onOpenHistoryAction, onOpenOrderAction, onPrimaryAction },
  ref,
) {
  const orderActions = summary.orderActions ?? [];
  const hasFocusedSpread = summary.primaryAction?.kind === "spread";
  const visibleHistoryActions = summary.historyActions.filter((action) => !(summary.primaryAction?.kind === "history" && summary.primaryAction.action === action));
  const otherActionCount = Math.max(0, summary.requiredActionCount - (hasFocusedSpread ? 1 : 0));
  const progress = !summary.hasPending && hasUnappliedCurrentPricePreview
    ? { location: "価格候補の確認待ち", next: "未反映候補を確認・反映", remaining: "価格候補の確認・反映が残っています" }
    : summary.progress;
  const otherConfirmations = (
    <>
      {!hasFocusedSpread && summary.nextActionDetail ? <div className={`mt-2 rounded-md border px-3 py-2 text-sm font-bold ${summary.hasNewPositionCandidates ? "border-teal-300 bg-white text-teal-900" : "border-slate-200 bg-white text-slate-800"}`}>{!summary.hasPending && hasUnappliedCurrentPricePreview ? "口座・建玉・履歴の追加処理はありません。参考価格の確認・反映は残っています。" : summary.nextActionDetail}</div> : null}
      <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
        {summary.accountLines.map((line) => <PendingLine key={line.key} label={line.label} detail={line.detail} actionLabel={line.actionLabel} disabled={!line.actionable} onClick={line.target === "mapping" ? onShowMapping : onShowSnapshot} />)}
        {!hasFocusedSpread ? <PendingLine label="建玉候補" detail={summary.positionLine.detail} actionLabel={summary.positionLine.actionLabel} disabled={!summary.positionLine.actionable} tone={summary.positionLine.tone} onClick={onShowPositions} /> : null}
        <PendingLine label="注文候補" detail={summary.orderLine.detail} actionLabel={summary.orderLine.actionLabel ?? "注文候補を確認"} disabled={!summary.orderLine.actionable || orderActions.length > 0} onClick={onShowOrders} />
        <PendingLine label="履歴候補" detail={summary.historyLine.detail} actionLabel={summary.historyLine.actionLabel} disabled={!summary.historyLine.actionable} tone={summary.historyIsSupplemental ? "muted" : undefined} onClick={onShowHistory} />
      </div>
      {visibleHistoryActions.length > 0 ? <div className="mt-2 space-y-2 rounded-md border border-white/70 bg-white p-2">{visibleHistoryActions.map((action) => <HistorySummaryActionRow key={action.spreadCloseBatch ? `spread-close:${action.spreadCloseBatch.simulationId}` : action.item.id} action={action} onOpen={() => onOpenHistoryAction(action.spreadCloseBatch ? action : action.item)} onShowHistory={onShowHistory} />)}</div> : null}
      {orderActions.length > 0 ? <div className="mt-2 space-y-2 rounded-md border border-white/70 bg-white p-2">{orderActions.map((action) => <ExitOrderSummaryActionRow key={`${action.simulationId}:${action.legId}`} action={action} hideAction={summary.primaryAction?.kind === "order" && summary.primaryAction.action === action} onOpen={() => onOpenOrderAction?.(action)} />)}</div> : null}
    </>
  );
  return (
    <div ref={ref} className={`rounded-md border p-3 ${summary.hasPending ? "border-teal-200 bg-teal-50" : "border-slate-200 bg-slate-50"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-950">{summary.hasPending ? "確認待ちがあります" : summary.fetchState === "not_fetched" ? "まだ取得していません" : summary.fetchState === "partial" ? "取得が一部未完了です" : summary.primaryAction?.kind === "stock_observation" ? "現在保有を確認できます" : hasUnappliedCurrentPricePreview ? "価格候補が未反映です" : "今回の確認は完了しました"}</h3>
        <span className="text-xs font-semibold text-slate-600">全体の反映待ち {summary.requiredActionCount}件（保存・確認が必要） / 取得経緯の確認（保留可）{summary.stockOptionalCount ?? 0}件</span>
      </div>
      {hasUnappliedCurrentPricePreview ? <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900" role="status" data-testid="unapplied-current-price-preview">取得済み価格候補があります。ダッシュボードの「未反映候補を確認・反映」から内容を再表示してください。候補はまだ保存されていません。</p> : null}
      <div className="mt-2 rounded-md border border-white/80 bg-white px-3 py-2 text-xs leading-5 text-slate-700" aria-label="Saxo確認の現在地">
        <div><span className="font-bold text-slate-900">現在地:</span> {progress.location}</div>
        <div><span className="font-bold text-slate-900">次にすること:</span> {progress.next}</div>
        <div><span className="font-bold text-slate-900">完了まで:</span> {progress.remaining}</div>
      </div>
      {summary.primaryAction && !hasFocusedSpread ? (
        <button
          type="button"
          className="mt-2 rounded-md bg-teal-700 px-3 py-2 text-sm font-bold text-white hover:bg-teal-800"
          onClick={() => onPrimaryAction?.(summary.primaryAction!)}
        >
          {summary.primaryAction.actionLabel}
        </button>
      ) : null}
      {hasFocusedSpread ? <button type="button" className="mt-2 text-xs font-bold text-teal-800 underline underline-offset-2" onClick={() => onPrimaryAction?.(summary.primaryAction!)}>2脚の確認欄へ</button> : null}
      {hasFocusedSpread ? <details className="mt-3 rounded-md border border-slate-200 bg-white/70 p-2"><summary className="cursor-pointer text-sm font-bold text-slate-700">その他の確認（この建玉の保存とは別）{otherActionCount > 0 ? ` ${otherActionCount}件` : ""}</summary>{otherConfirmations}</details> : otherConfirmations}
    </div>
  );
});

function HistorySummaryActionRow({
  action,
  onOpen,
  onShowHistory,
}: {
  action: HistorySummaryAction;
  onOpen: () => void;
  onShowHistory: () => void;
}) {
  const symbol = resolveSaxoHistoryUnderlyingSymbol(action.item) ?? action.item.symbol ?? "対象銘柄";
  const targetLabel = action.target === "close" ? "決済" : action.target === "entry" ? "建玉開始" : action.target === "assignment" ? "権利行使" : action.target === "stock_settlement" ? "株式譲渡" : "要確認";
  const destination = action.target === "close" ? "Section 7" : action.target === "entry" ? "3-A" : action.target === "assignment" ? "6-A" : action.target === "stock_settlement" ? "6-B" : undefined;
  const optionLabel = action.item.optionType === "call" ? "C" : action.item.optionType === "put" ? "P" : "種類未確認";
  const contract = [optionLabel, action.item.strike !== undefined ? `行使価格 ${formatNumber(action.item.strike)}` : "行使価格未取得", action.item.expiry ?? "満期未取得"].join(" / ");
  const stockSettlementContract = [
    action.item.tradeDate ?? "譲渡日未取得",
    action.item.quantity !== undefined ? `${formatNumber(Math.abs(action.item.quantity))}株` : "株数未取得",
    action.item.price !== undefined ? `${formatNumber(action.item.price)} USD` : "売却単価未取得",
    targetLabel,
  ].join(" / ");
  const title = action.target === "stock_settlement"
    ? `${symbol} / ${stockSettlementContract}`
    : `${symbol} / ${contract} / ${action.item.tradeDate ?? "取引日未取得"} / ${targetLabel}`;
  const createLabel = action.target === "close" ? `${symbol}の決済内容を確認する` : action.target === "entry" ? `${symbol}の建玉開始内容を確認する` : action.target === "assignment" ? `${symbol}の権利行使内容を確認する` : `${symbol}の株式譲渡を確認する`;
  const returnLabel = action.target === "close" ? `${symbol}の決済確認へ戻る` : action.target === "entry" ? `${symbol}の建玉開始確認へ戻る` : action.target === "assignment" ? `${symbol}の権利行使確認へ戻る` : `${symbol}の株式譲渡を確認する`;
  const spreadBatch = action.spreadCloseBatch;
  const effectiveTitle = spreadBatch ? `${symbol} / ${spreadBatch.strategyLabel ?? "2脚戦略"} / 決済` : title;
  const effectiveLabel = spreadBatch ? `${symbol}の2脚の決済内容を確認する` : action.mode === "create" ? createLabel : returnLabel;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-2 text-xs">
      <div className="min-w-0">
        <div className="font-bold text-slate-900">{effectiveTitle}</div>
        {action.reason && action.mode !== "review" ? (
          <div className="mt-1 text-amber-900">{action.reason}</div>
        ) : null}
        {action.mode === "review" ? (
          <div className="mt-1 text-amber-900">{action.reason ?? "自動反映できません。履歴一覧で理由を確認してください。"}</div>
        ) : (
          <div className="mt-1 text-slate-600">{spreadBatch ? "既存下書きを保持し、不足する脚だけを反映して2脚の確認欄へ移動します。まだ正式保存されません。" : action.mode === "create" ? `${destination}へ確認用下書きを作成して移動します。まだ正式保存されません。` : `${destination}の既存確認用下書きへ移動します。まだ正式保存されません。`}</div>
        )}
      </div>
      {action.mode === "review" ? (
        <button type="button" className="rounded border border-slate-300 bg-white px-2 py-1 font-bold text-slate-800" onClick={onShowHistory}>履歴候補一覧を見る</button>
      ) : (
        <button type="button" className="rounded border border-teal-700 bg-teal-700 px-2 py-1 font-bold text-white hover:bg-teal-800" onClick={onOpen}>{effectiveLabel}</button>
      )}
    </div>
  );
}

function ExitOrderSummaryActionRow({ action, hideAction = false, onOpen }: { action: SaxoExitOrderReview; hideAction?: boolean; onOpen: () => void }) {
  const prices = [action.takeProfitOrder?.price, action.upperExitOrder?.stopPrice ?? action.upperExitOrder?.price]
    .filter((price): price is number => typeof price === "number" && Number.isFinite(price) && price > 0)
    .map((price) => formatUSD(price));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-sky-200 bg-sky-50 px-2 py-2 text-xs">
      <div className="min-w-0">
        <div className="font-bold text-slate-900">{action.ticker} / Saxo決済注文 / {prices.join(" / ") || "価格未取得"}</div>
        <div className="mt-1 text-slate-600">Saxoで設定済みの注文です。再入力は不要で、ここでの確認は注文を変更しません。</div>
      </div>
      {hideAction ? null : (
        <button type="button" className="rounded border border-teal-700 bg-teal-700 px-2 py-1 font-bold text-white hover:bg-teal-800" onClick={onOpen}>
          Saxoの注文を見る（任意）
        </button>
      )}
    </div>
  );
}

function PendingLine({
  label,
  detail,
  actionLabel,
  disabled,
  tone,
  onClick,
}: {
  label: string;
  detail: string;
  actionLabel: string;
  disabled: boolean;
  tone?: "primary" | "muted";
  onClick: () => void;
}) {
  const containerClass =
    tone === "primary"
      ? "border-teal-300 bg-white shadow-sm"
      : tone === "muted"
        ? "border-slate-100 bg-slate-50 text-slate-500"
        : "border-white/70 bg-white";
  const buttonClass =
    tone === "primary"
      ? "border-teal-700 bg-teal-700 text-white hover:bg-teal-800"
      : tone === "muted"
        ? "border-slate-200 bg-white text-slate-600"
        : "border-slate-300 text-slate-800";
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 ${containerClass}`}>
      <div>
        <div className="text-xs font-bold text-slate-500">{label}</div>
        <div className="mt-0.5 font-semibold text-slate-900">{detail}</div>
      </div>
      {disabled ? null : (
        <button
          type="button"
          className={`rounded-md border px-2 py-1 text-xs font-bold ${buttonClass}`}
          onClick={onClick}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function ReadOnlyStorageNotice({ status }: { status: SaxoApiStatus | null }) {
  const persistence = status?.tokenPersistence;
  return (
    <div className="mt-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-600">
      <div className="font-bold text-slate-800">保存しない情報</div>
      <p className="mt-1">
        Saxo Account ID、パスワード、2FAコードは保存しません。Saxoログインは公式画面で本人が行います。
      </p>
      <p className="mt-1">
        OAuth tokenはブラウザlocalStorageやGit管理下のファイルには保存しません。保存先と再起動後の動作はhelperが返す能力表示に従います。
      </p>
      <p className="mt-1">
        接続維持: <span className="font-bold">{persistence?.enabled ? "有効" : "無効"}</span> / 保存先:{" "}
        <span className="font-bold">{persistence?.storage ?? "未確認"}</span>
      </p>
      <p className="mt-1">
        {!persistence
          ? "保存能力を確認できていません。"
          : !persistence.supported
            ? "この環境ではtokenはhelper稼働中のメモリ内だけに保持されます。helper終了後はSaxo公式画面で再ログインが必要です。"
            : persistence.enabled
              ? "次回helper起動時に接続を復元できる場合があります。期限切れや失効時は再ログインが必要です。"
              : "接続保持が無効です。helper再起動後はSaxo公式画面で再ログインが必要です."}
      </p>
      {persistence?.message ? <p className="mt-1 text-slate-500">{persistence.message}</p> : null}
    </div>
  );
}

function SetupGuidanceBox({ guidance, redirectUri }: { guidance: SaxoSetupGuidance; redirectUri: string }) {
  const className =
    guidance.tone === "danger"
      ? "border-red-200 bg-red-50 text-red-800"
      : guidance.tone === "warning"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : guidance.tone === "success"
          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
          : "border-sky-200 bg-sky-50 text-sky-800";
  return (
    <div className={`mt-3 rounded-md border px-3 py-2 text-sm leading-6 ${className}`}>
      <div className="font-bold">{guidance.title}</div>
      <p>{guidance.detail}</p>
      {guidance.command ? <code className="mt-1 block font-mono text-xs">{guidance.command}</code> : null}
      <p className="mt-1 text-xs">ローカルhelper実行時 callback URL（ポートあり）: <code className="font-mono">{redirectUri}</code></p>
    </div>
  );
}

function ConnectionSetupSection({
  configStatus,
  clientId,
  environment,
  isSaving,
  onClientIdChange,
  onEnvironmentChange,
  onCopyPortalRegistrationUri,
  onSave,
}: {
  configStatus: SaxoConfigStatus | null;
  clientId: string;
  environment: "sim" | "live";
  isSaving: boolean;
  onClientIdChange: (value: string) => void;
  onEnvironmentChange: (value: "sim" | "live") => void;
  onCopyPortalRegistrationUri: (uri: string) => void;
  onSave: () => void;
}) {
  const redirectUri = configStatus?.redirectUri ?? "http://localhost:18787/api/saxo/auth/callback";
  const appKeyWarning = getLiveAppKeyInputWarning(clientId);
  return (
    <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-bold">接続セットアップ</h4>
          <p className="mt-1 leading-6">
            ここで設定するのは、Saxo Developer Portalで作成した「LIVE AppKey（Client ID）」です。
            これはこのアプリがSaxo APIを使うためのアプリ識別子です。
            SaxoTraderGOのログインID、Saxo Account ID、P/N口座番号ではありません。
          </p>
          <p className="mt-1 leading-6">
            保存済みの場合は、通常は何も入力しません。別のLIVE AppKeyへ変更する時だけ貼り替えます。
            Saxo Account ID、パスワード、2FAコード、Client Secretはこの画面に入力しません。
          </p>
        </div>
        {configStatus?.clientIdMasked ? (
          <span className="rounded bg-white px-2 py-1 text-xs font-bold text-slate-700">LIVE AppKey設定済み: {configStatus.clientIdMasked}</span>
        ) : null}
      </div>
      <div className="mt-3 rounded-md border border-amber-200 bg-white px-3 py-2 text-xs leading-5 text-amber-900">
        <div className="font-bold text-slate-800">ログインIDとAppKeyの違い</div>
        <p className="mt-1">
          <span className="font-bold">Saxo Account ID:</span> Saxo公式ログイン画面だけで入力します。このアプリには保存しません。
        </p>
        <p className="mt-1">
          <span className="font-bold">LIVE AppKey（Client ID）:</span>{" "}
          このアプリをSaxo APIに接続するための識別子です。Saxo Developer Portalで確認し、この端末内に保存します。
        </p>
      </div>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1">
          <span className="text-xs font-bold text-slate-700">LIVE AppKey（Client ID）</span>
          <input
            className="rounded-md border border-amber-300 bg-white px-3 py-2 font-mono text-sm text-slate-950"
            value={clientId}
            onChange={(event) => onClientIdChange(event.target.value)}
            placeholder={configStatus?.clientIdMasked ? "保存済みです。変更する場合だけLIVE AppKeyを貼り付け" : "Saxo Developer PortalのLIVE AppKeyを貼り付け"}
            autoComplete="off"
            spellCheck={false}
          />
          {appKeyWarning ? <span className="text-xs font-bold text-red-700">{appKeyWarning}</span> : null}
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-bold text-slate-700">環境</span>
          <select
            className="rounded-md border border-amber-300 bg-white px-3 py-2 text-sm font-semibold text-slate-950"
            value={environment}
            onChange={(event) => onEnvironmentChange(event.target.value as "sim" | "live")}
          >
            <option value="sim">SIM</option>
            <option value="live">LIVE</option>
          </select>
        </label>
        <SaxoCallbackUriSetup runtimeCallbackUri={redirectUri} onCopyPortalRegistrationUri={onCopyPortalRegistrationUri} />
        <button
          type="button"
          className="inline-flex w-fit items-center gap-1 rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
          onClick={onSave}
          disabled={isSaving || !clientId.trim() || Boolean(appKeyWarning)}
        >
          <Save size={15} />
          ローカル設定を保存
        </button>
      </div>
    </div>
  );
}

function getLiveAppKeyInputWarning(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = trimmed.replace(/\s/g, "");
  const looksLikeShortNumeric = /^\d{4,12}$/.test(normalized);
  const looksLikePnAccountNumber = /^(?:\d{3,}\/)?[PN]\d{4,}$/i.test(normalized);
  const looksLikeAccountIdWithSeparator = /^[PN]:/i.test(normalized) || /\/[PN]\d{4,}$/i.test(normalized);
  if (looksLikeShortNumeric || looksLikePnAccountNumber || looksLikeAccountIdWithSeparator) {
    return "これはSaxoのログインIDや口座番号ではありません。Saxo Developer Portalで発行されたLIVE AppKeyを入力してください。";
  }
  return "";
}

function formatDateTime(value?: string): string {
  if (!value) return "未接続";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "未取得";
  return new Date(timestamp).toLocaleString("ja-JP");
}

function formatSaxoEnvironmentStatus(status: SaxoApiStatus | null): string {
  if (!status) return "未確認";
  if (status.environmentConfigured === false) return `${status.environment.toUpperCase()}扱い / SAXO_ENVIRONMENT未設定`;
  return status.environment.toUpperCase();
}

function formatPersistenceState(status: SaxoApiStatus | null): string {
  const persistence = status?.tokenPersistence;
  if (!persistence) return "未確認";
  if (!persistence.supported) return "helper稼働中のみ保持 / 終了後は再ログイン";
  if (persistence.enabled) {
    if (persistence.restored) return "有効 / 保存先から復元";
    return "有効";
  }
  if (persistence.status === "expired" || persistence.status === "invalid") return "無効 / 再ログイン必要";
  return "無効";
}

function AccountMappingRow({
  account,
  value,
  allowNAccount,
  muted = false,
  onChange,
}: {
  account: SaxoApiAccount;
  value: SaxoMappedCode;
  allowNAccount: boolean;
  muted?: boolean;
  onChange: (mappedCode: SaxoMappedCode) => void;
}) {
  return (
    <div className={`grid gap-2 rounded-md border p-2 text-sm md:grid-cols-[1fr_auto] ${muted ? "border-slate-100 bg-white text-slate-600" : "border-slate-200 bg-slate-50"}`}>
      <div>
        <div className="font-bold text-slate-950">{maskDisplayName(account.displayName, account.accountId, account.accountKey)}</div>
        <div className="mt-0.5 text-xs text-slate-500">
          Key: {maskSaxoIdentifier(account.accountKey)} / 通貨: {account.currency ?? "未取得"} / {account.environment.toUpperCase()}
          {account.isTrialAccount ? " / Trial" : ""}
        </div>
      </div>
      <select
        className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold"
        value={value}
        onChange={(event) => onChange(event.target.value as SaxoMappedCode)}
      >
        <option value="unmapped">未割当</option>
        <option value="P">P口座</option>
        <option value="N" disabled={!allowNAccount}>N口座</option>
        <option value="ignore">使わない</option>
      </select>
    </div>
  );
}

function SnapshotPreview({
  accountCode,
  workspace,
  account,
  mapping,
  snapshot,
  onApply,
  highlighted = false,
  cardRef,
}: {
  accountCode: SaxoAccountCode;
  workspace: WorkspaceMode;
  account: AccountState;
  mapping?: SaxoAccountMapping;
  snapshot?: SaxoApiAccountSnapshot;
  onApply: (accountCode: SaxoAccountCode, snapshot: SaxoApiAccountSnapshot) => void;
  highlighted?: boolean;
  cardRef?: (node: HTMLDivElement | null) => void;
}) {
  const rows = snapshot ? createSaxoAccountDiffRows(account, snapshot) : [];
  const alreadyApplied = Boolean(snapshot && hasAppliedSaxoSnapshot(account, snapshot));
  const blockReason = getSaxoAccountReflectionBlockReason({ workspace, account, mapping, snapshot });
  const canApply = Boolean(
    !blockReason && mapping?.confirmedByUser && snapshot && !alreadyApplied && rows.some((row) => row.status === "changed"),
  );
  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      aria-label={`${accountCode}口座の差分確認カード`}
      className={`rounded-md border bg-slate-50 p-3 outline-none ${highlighted ? "border-teal-500 ring-2 ring-teal-200" : "border-slate-200"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-slate-950">{accountCode}口座</h4>
          <p className="mt-0.5 text-xs text-slate-500">
            {mapping
              ? `${maskDisplayName(mapping.displayName, mapping.accountId, mapping.accountKey)} / ${mapping.currency} / ${mapping.environment.toUpperCase()}${mapping.isTrialAccount ? " / Trial" : ""}`
              : "P/N割当が未確定です。"}
          </p>
        </div>
        <button
          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
          disabled={!canApply || !snapshot}
          onClick={() => snapshot && onApply(accountCode, snapshot)}
        >
          <CheckCircle2 size={14} />
          {alreadyApplied ? "反映済み" : `${accountCode}口座へ反映`}
        </button>
      </div>
      {!mapping || !snapshot ? (
        <p className={`mt-2 text-sm ${mapping ? "text-slate-500" : "text-amber-700"}`}>{blockReason}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          {canApply ? (
            <p className="mb-3 rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold leading-5 text-teal-900">
              「{accountCode}口座へ反映」を押すと、この取得時点の残高・余力・証拠金の差分だけをアプリ内の口座入力へ保存します。Saxoの口座や注文は変更しません。
            </p>
          ) : null}
          {blockReason ? (
            <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold leading-6 text-red-800">
              {blockReason}
            </div>
          ) : null}
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-1 pr-3">項目</th>
                <th className="py-1 pr-3 text-right">手入力値</th>
                <th className="py-1 pr-3 text-right">Saxo取得値</th>
                <th className="py-1 text-right">差分</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.field} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3 font-semibold text-slate-700">{row.label}</td>
                  <td className="numeric-input py-1.5 pr-3 text-right">{formatMaybeValue(row.currentValue, row.currency)}</td>
                  <td className="numeric-input py-1.5 pr-3 text-right font-bold text-slate-950">{formatMaybeValue(row.saxoValue, row.currency)}</td>
                  <td className={`numeric-input py-1.5 text-right font-bold ${row.status === "missing" ? "text-amber-700" : row.status === "changed" ? "text-teal-700" : "text-slate-500"}`}>
                    {row.status === "missing" ? "未取得" : row.status === "same" ? "一致" : formatDiff(row.currentValue, row.saxoValue, row.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {snapshot.missingFields.length > 0 ? (
            <p className="mt-2 text-xs text-amber-700">未取得: {snapshot.missingFields.join(", ")}。0として扱わず、必要なら手動確認してください。</p>
          ) : null}
          {alreadyApplied ? <p className="mt-2 text-xs font-semibold text-emerald-700">この取得値は反映済みです。同じ取得結果を二重反映できません。</p> : null}
          {(account.saxoSyncHistory?.length ?? 0) > 0 ? (
            <p className="mt-2 text-xs text-slate-500">反映履歴: {account.saxoSyncHistory?.length ?? 0}件</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function PositionsPreview({
  rows,
  positions,
  syntheticForwardPairs,
  syntheticForwardHolds,
  fetchedAt,
  isLoading,
  expandedPositionId,
  highlightedPositionId,
  draftPosition,
  draftedPositionIds,
  simulations,
  stockTransfers,
  historyItems,
  historyReady,
  spreadPositionIds,
  spreadCandidateCount,
  spreadIssueCount,
  holdingConnected,
  resolveLinkedSimulation,
  positionActionErrors,
  positionActionNotices,
  onLoad,
  onToggleDetails,
  onIgnore,
  onLink,
  onLinkExisting,
  onRepairLink,
  onOpenLinked,
  onCreateDraft,
  onCreateSyntheticForwardDraft,
  onCreateDraftFromBroken,
  onRecreateDraftFromStaleFlag,
  onDiscardDraft,
  onCreateStockTransfer,
  onOpenWheelManagement,
  onDownloadJson,
  onOpenSyntheticForwardDashboard,
  onOpenSimulationAt,
}: {
  rows: SaxoPositionReconciliationRow[];
  positions: SaxoApiPositionSnapshot[];
  syntheticForwardPairs: SaxoSyntheticForwardPair[];
  syntheticForwardHolds: SaxoSyntheticForwardHold[];
  fetchedAt: string;
  isLoading: boolean;
  expandedPositionId: string;
  highlightedPositionId: string;
  draftPosition: SaxoApiPositionSnapshot | null;
  draftedPositionIds: string[];
  simulations: TradeSimulation[];
  stockTransfers: StockTransferEvent[];
  historyItems: SaxoHistoryDiscoveryItem[];
  historyReady: boolean;
  spreadPositionIds: Set<string>;
  spreadCandidateCount: number;
  spreadIssueCount: number;
  holdingConnected: boolean;
  resolveLinkedSimulation: (row: SaxoPositionReconciliationRow) => LinkedSimulationResolution;
  positionActionErrors: Record<string, string>;
  positionActionNotices: Record<string, string>;
  onLoad: () => void;
  onToggleDetails: (id: string) => void;
  onIgnore: (position: SaxoApiPositionSnapshot) => void;
  onLink: (row: SaxoPositionReconciliationRow) => void;
  onLinkExisting: (row: SaxoPositionReconciliationRow) => void;
  onRepairLink: (row: SaxoPositionReconciliationRow) => void;
  onOpenLinked: (row: SaxoPositionReconciliationRow, anchorId?: string) => void;
  onCreateDraft: (position: SaxoApiPositionSnapshot) => void;
  onCreateSyntheticForwardDraft: (pair: SaxoSyntheticForwardPair, options?: { forceEntryConfirmation?: boolean; mode?: "position_only" | "fills" }) => void;
  onCreateDraftFromBroken: (position: SaxoApiPositionSnapshot) => void;
  onRecreateDraftFromStaleFlag: (position: SaxoApiPositionSnapshot) => void;
  onDiscardDraft: (position: SaxoApiPositionSnapshot) => void;
  onCreateStockTransfer: (position: SaxoApiPositionSnapshot, sourceSimulationId?: string) => boolean | void;
  onOpenWheelManagement?: (ticker?: string) => void;
  onDownloadJson?: () => void;
  onOpenSyntheticForwardDashboard?: (simulationId: string) => void;
  onOpenSimulationAt: (simulationId: string, anchorId?: string) => void;
}) {
  const assignedP = positions.filter((position) => position.accountAssignment === "P").length;
  const assignedN = positions.filter((position) => position.accountAssignment === "N").length;
  const unassigned = positions.filter((position) => position.accountAssignment === "unassigned").length;
  const ignored = positions.filter((position) => position.accountAssignment === "ignored").length;
  const accountStockRows = rows.filter(row => row.position?.kind === "stock" && (row.position.accountAssignment === "P" || row.position.accountAssignment === "N"));
  const stockTransferRows = accountStockRows.filter(row => isNAccountStockPosition(row.position));
  const optionalStockRows = accountStockRows.filter(row => {
    const id = row.position && stockObservationIdentity(row.position);
    return Boolean(holdingConnected && id && positions.filter(position => stockObservationIdentity(position) === id).length === 1);
  });
  const pendingStockTransferRows = accountStockRows.filter(row => !optionalStockRows.includes(row) && row.position && !getRecordedStockTransferForPosition(row.position, simulations, stockTransfers));
  const recordedStockTransferRows = stockTransferRows.filter(
    (row) => row.position && getRecordedStockTransferForPosition(row.position, simulations, stockTransfers),
  );
  const regularRows = rows.filter(row => !accountStockRows.includes(row));
  const syntheticPositionIds = new Set([
    ...syntheticForwardPairs.flatMap((pair) => [pair.callPosition.id, pair.putPosition.id]),
    ...syntheticForwardHolds.flatMap((hold) => [hold.callPosition.id, hold.putPosition.id]),
  ]);
  const standaloneRegularRows = regularRows.filter((row) => !row.position || !syntheticPositionIds.has(row.position.id));
  const linkedRegularRows = standaloneRegularRows.filter((row) => row.position && resolveLinkedSimulation(row).status === "linked");
  const actionRequiredRegularRows = standaloneRegularRows.filter((row) => {
    if (!row.position) return false;
    if (spreadPositionIds.has(row.position.id)) return false;
    const linked = resolveLinkedSimulation(row);
    const symbolConflict = resolveSaxoPositionSymbolResolution(row.position, simulations).sourceConflict;
    return isActionRequiredRegularPositionRow(row, linked, symbolConflict);
  });
  const isReviewableSynthetic = (simulation: TradeSimulation | undefined) => Boolean(simulation && (simulation.saxoSyntheticImport?.accountingStatus === "unmatched" || (["planned", "entry_confirmation"].includes(simulation.status) && simulation.fixtureMeta?.broker === "SaxoBank" && !simulation.entryDate && !simulation.optionEntryExecutions?.length && !simulation.optionCloseExecutions?.length && simulation.optionLegs.every(leg => leg.premiumUSD === undefined || leg.premiumUSD === null))));
  const existingSyntheticPairIds = new Set(
    syntheticForwardPairs
      .filter((pair) => { const found = findSaxoSyntheticForwardSimulationForPair(pair, simulations, resolveSaxoSyntheticForwardFillEvidence(pair, historyItems).parentHistory?.orderId); return Boolean(found && !isReviewableSynthetic(found)); })
      .map((pair) => pair.id),
  );
  const displaySyntheticForwardPairs = syntheticForwardPairs.filter((pair) => !existingSyntheticPairIds.has(pair.id));
  const actionRequiredRows = actionRequiredRegularRows.length + displaySyntheticForwardPairs.length + syntheticForwardHolds.length + pendingStockTransferRows.length + spreadCandidateCount;
  const confirmedCurrentHoldingRows = linkedRegularRows.length + recordedStockTransferRows.length + existingSyntheticPairIds.size;
  const draft = draftPosition ? createSaxoPositionDraftSummary(draftPosition, simulations) : null;
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-950">建玉候補</h3>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Saxoの現在建玉をread-onlyで取得し、既存建玉と安全条件で照合します。取得建玉は自動保存せず、建玉入力への下書き反映に留めます。
          </p>
        </div>
      </div>
      <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-5">
        <StatChip label="今回Saxoから取得" value={`${positions.length}件`} />
        <StatChip label="処理が必要" value={`${actionRequiredRows}件`} />
        <StatChip label="照合済みの現在保有" value={`${confirmedCurrentHoldingRows}件`} />
        <StatChip label="P口座" value={`${assignedP}件`} />
        <StatChip label="N口座" value={`${assignedN}件`} />
      </div>
      {positions.length > 0 ? (
        <p
          className={`mt-2 rounded-md border px-3 py-2 text-xs leading-5 ${
            actionRequiredRows > 0
              ? "border-teal-300 bg-teal-50 text-teal-950"
              : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {actionRequiredRows > 0
            ? `今回処理が必要なのは、Saxoで約定済みまたは未反映の建玉${actionRequiredRows}件です。`
            : spreadIssueCount > 0
              ? `今回追加で反映できるSaxo建玉はありません。ベア・プット候補${spreadIssueCount}件は取得証拠を一意に確認できないため停止しています。`
              : "今回追加で反映が必要なSaxo建玉はありません。"}
          {displaySyntheticForwardPairs.length > 0
            ? " C買い/P売りのペアは、個別には反映せず「2脚をシンセティックとして下書き反映」から3-Aへ進んでください。"
            : syntheticForwardHolds.length > 0
              ? " C買い/P売りの候補は原資産照合を保留しています。単脚の下書き反映はできません。Saxo接続を確認して再取得してください。"
            : actionRequiredRegularRows.length > 0
              ? " 次に押す主操作は、各候補の「建玉入力へ下書き反映」です。下書き作成後に3-Aで正式保存してください。"
              : ""}
          {confirmedCurrentHoldingRows > 0
            ? " 照合済みの現在保有は、新しく反映する必要はありません。"
            : ""}
        </p>
      ) : null}
      {confirmedCurrentHoldingRows > 0 ? (
        <p className="mt-1 text-xs font-semibold text-teal-700">
          照合済みの現在保有確認: {confirmedCurrentHoldingRows}件。正式保存済みのSaxo建玉と記録済みのN口座現物株は、未処理候補には含めません。
        </p>
      ) : null}
      {unassigned > 0 ? <p className="mt-1 text-xs text-amber-700">未割当口座: {unassigned}件</p> : null}
      {ignored > 0 ? <p className="mt-1 text-xs text-slate-500">使わない口座: {ignored}件</p> : null}
      <p className="mt-2 text-xs text-slate-500">最終取得: {fetchedAt ? new Date(fetchedAt).toLocaleString("ja-JP") : "未取得"}</p>
      {unassigned > 0 ? (
        <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
          未割当口座の建玉は照合対象外です。P/N/使わないをユーザー確認で割り当ててから再確認してください。
        </p>
      ) : null}
      <div className="mt-3 overflow-x-auto">
          {actionRequiredRegularRows.length === 0 && displaySyntheticForwardPairs.length === 0 && syntheticForwardHolds.length === 0 ? (
          <p className="text-sm text-slate-500">
            {rows.length === 0 ? "Saxo接続後に現在建玉を取得してください。" : spreadCandidateCount > 0 ? "2脚のベア・プット候補は上の組み合わせ確認に表示しています。" : spreadIssueCount > 0 ? "2脚のベア・プット候補は上の停止理由を確認してください。" : "通常のオプション建玉候補はありません。N口座の現物株確認は下の専用カードで確認してください。"}
          </p>
        ) : (
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-1 pr-3">Saxo建玉</th>
                <th className="py-1 pr-3">口座</th>
                <th className="py-1 pr-3 text-right">数量</th>
                <th className="py-1 pr-3 text-right">現在値</th>
                <th className="py-1 pr-3 text-right">評価損益</th>
                <th className="py-1 pr-3">照合</th>
                <th className="py-1">操作</th>
              </tr>
            </thead>
            <tbody>
              {displaySyntheticForwardPairs.map((pair) => {
                const evidence = resolveSaxoSyntheticForwardFillEvidence(pair, historyItems);
                const existingSynthetic = findSaxoSyntheticForwardSimulationForPair(pair, simulations, evidence.parentHistory?.orderId);
                const drafted = draftedPositionIds.includes(pair.callPosition.id) || draftedPositionIds.includes(pair.putPosition.id);
                const saved = Boolean(existingSynthetic && isSyntheticForwardEntrySaved(existingSynthetic));
                return <SyntheticForwardPairRow key={pair.id} pair={pair} filled={evidence.status === "filled"} evidence={evidence} integrated={Boolean(existingSynthetic && !isReviewableSynthetic(existingSynthetic))} saved={saved && !isReviewableSynthetic(existingSynthetic)} drafted={drafted && !isReviewableSynthetic(existingSynthetic)} recoveryRequired={drafted && !existingSynthetic} onCreateDraft={onCreateSyntheticForwardDraft} onOpenDashboard={existingSynthetic ? () => onOpenSyntheticForwardDashboard?.(existingSynthetic.id) : undefined} />;
              })}
              {syntheticForwardHolds.map((hold) => (
                <SyntheticForwardHoldRow key={hold.id} hold={hold} />
              ))}
              {actionRequiredRegularRows.map((row) => (
                <PositionRow
                  key={row.id}
                  row={row}
                  linkedResolution={resolveLinkedSimulation(row)}
                  expanded={Boolean(row.position && expandedPositionId === row.position.id)}
                  highlighted={Boolean(row.position && highlightedPositionId === row.position.id)}
                  onToggleDetails={onToggleDetails}
                  onIgnore={onIgnore}
                  onLink={onLink}
                  onLinkExisting={onLinkExisting}
                  onRepairLink={onRepairLink}
                  onOpenLinked={onOpenLinked}
                  onCreateDraft={onCreateDraft}
                  onCreateDraftFromBroken={onCreateDraftFromBroken}
                  onRecreateDraftFromStaleFlag={onRecreateDraftFromStaleFlag}
                  onDiscardDraft={onDiscardDraft}
                  drafted={Boolean(row.position && draftedPositionIds.includes(row.position.id))}
                  actionError={row.position ? positionActionErrors[row.position.id] : undefined}
                  actionNotice={row.position ? positionActionNotices[row.position.id] : undefined}
                  historyMatchCount={row.position ? findEntryHistoryMatches(row.position, historyItems).length : 0}
                  historyReady={historyReady}
                  simulations={simulations}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {stockTransferRows.length > 0 ? (
        <NStockTransferCandidates
          rows={stockTransferRows}
          simulations={simulations}
          stockTransfers={stockTransfers}
          expandedPositionId={expandedPositionId}
          highlightedPositionId={highlightedPositionId}
          actionNoticeByPositionId={positionActionNotices}
          onToggleDetails={onToggleDetails}
          onIgnore={onIgnore}
          onCreateStockTransfer={onCreateStockTransfer}
          onOpenWheelManagement={onOpenWheelManagement}
          onDownloadJson={onDownloadJson}
          onOpenSimulationAt={onOpenSimulationAt}
        />
      ) : null}
      {draft && draftPosition ? (
        <div className="mt-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold">建玉入力への反映下書き</h4>
            <span className="rounded bg-white px-2 py-1 text-xs font-bold text-teal-800">正式保存前 - 内容確認が必要です</span>
          </div>
          <p className="mt-1 text-xs leading-5">
            これはAPI取得値から作成した下書きです。銘柄、口座、売買方向、数量、権利行使価格、満期、建て価格を確認し、必要な不足項目を入力してから正式保存してください。
          </p>
          <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            <DraftRow label="名前" value={draft.name} />
            <DraftRow label="口座" value={draft.accountCode ? `${draft.accountCode} / ${draft.settlementCurrency}` : "未割当"} />
            <DraftRow label="戦略候補" value={draft.strategyType} />
            <DraftRow label="銘柄" value={draft.ticker || "未取得"} />
            <DraftRow label="売買方向" value={draft.side} />
            <DraftRow label="オプション" value={draft.optionType ?? draftPosition.kind} />
            <DraftRow label="権利行使価格" value={formatMaybeValue(draft.strike, "USD")} />
            <DraftRow label="満期日" value={draft.expiry ?? "未取得"} />
            <DraftRow label="数量" value={formatMaybeValue(draft.quantity)} />
            <DraftRow label="建て価格" value={formatMaybeValue(draft.premiumOpenPrice, "USD")} />
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-teal-900">
              建玉入力カードで内容を確認し、「確認して正式保存する」を押してください。
            </span>
            <button
              type="button"
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              onClick={() => onDiscardDraft(draftPosition)}
            >
              下書き表示を破棄
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function NStockTransferCandidates({
  rows,
  simulations,
  stockTransfers,
  expandedPositionId,
  highlightedPositionId,
  actionNoticeByPositionId,
  onToggleDetails,
  onIgnore,
  onCreateStockTransfer,
  onOpenWheelManagement,
  onDownloadJson,
  onOpenSimulationAt,
}: {
  rows: SaxoPositionReconciliationRow[];
  simulations: TradeSimulation[];
  stockTransfers: StockTransferEvent[];
  expandedPositionId: string;
  highlightedPositionId: string;
  actionNoticeByPositionId: Record<string, string>;
  onToggleDetails: (id: string) => void;
  onIgnore: (position: SaxoApiPositionSnapshot) => void;
  onCreateStockTransfer: (position: SaxoApiPositionSnapshot, sourceSimulationId?: string) => boolean | void;
  onOpenWheelManagement?: (ticker?: string) => void;
  onDownloadJson?: () => void;
  onOpenSimulationAt: (simulationId: string, anchorId?: string) => void;
}) {
  return (
    <div className="mt-3 rounded-md border border-teal-300 bg-teal-50 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-teal-950">N口座の現物株確認</h4>
          <p className="mt-1 text-xs leading-5 text-teal-900">
            SaxoではN口座に現物株が確認されました。新規オプションの登録は不要です。
            既にP→N移管済みの株式は照合済みの現在保有として扱い、追加反映は不要です。
          </p>
        </div>
        <span className="rounded bg-white px-2 py-1 text-xs font-bold text-teal-800">
          現在保有の確認候補 {rows.filter((row) => row.position && !getRecordedStockTransferForPosition(row.position, simulations, stockTransfers)).length}件
        </span>
      </div>
      <div className="mt-3 grid gap-3">
        {rows.map((row) => {
          const position = row.position;
          if (!position) return null;
          const matches = findPnTransferSourceSimulations(position, simulations);
          const primaryMatch = matches.length === 1 ? matches[0] : undefined;
          const expanded = expandedPositionId === position.id;
          const highlighted = highlightedPositionId === position.id;
          const notice = actionNoticeByPositionId[position.id];
          const transferShares = getSaxoStockShares(position);
          const recordedTransfer = primaryMatch
            ? stockTransfers.find(
                (transfer) =>
                  transfer.sourceSimulationId === primaryMatch.id &&
                  transfer.toAccountCode === "N" &&
                  Math.abs(transfer.shares - transferShares) <= 0.0001,
              )
            : undefined;
          const wheelTicker = recordedTransfer?.ticker ?? primaryMatch?.ticker ?? normalizeStockTicker(position.symbol ?? position.underlyingName ?? position.instrumentCode);
          const completedMessage = `P→N株式移管を記録しました。次は「N口座ホイールを確認」で、${wheelTicker || "対象銘柄"} ${formatMaybeValue(transferShares)}株がN株式保有になっていることを確認してください。確認後、JSONバックアップを保存してください。`;
          const recordedMessage = `このN口座現物株は、保存済みのP→N株式移管記録と照合済みです。未処理のP→N移管候補ではありません。N口座ホイールで${wheelTicker || "対象銘柄"} ${formatMaybeValue(transferShares)}株の保有を確認し、JSONバックアップを保存してください。`;
          return (
            <div key={row.id} className={`rounded-md border bg-white p-3 ${highlighted || recordedTransfer ? "border-teal-500 ring-2 ring-teal-200" : "border-teal-200"}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-slate-950">
                    {formatNStockTransferCandidateLabel(position, primaryMatch)}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    SaxoではN口座に{formatMaybeValue(getSaxoStockShares(position))}株があります。
                    {recordedTransfer
                      ? " すでにホイール管理のN株式保有として照合済みです。新しく反映する必要はありません。"
                      : " 取得経緯は未確認です。現在保有と過去の記録は別々に確認してください。"}
                  </p>
                </div>
                <span className="rounded bg-teal-100 px-2 py-1 text-xs font-bold text-teal-900">
                  {recordedTransfer ? "記録済みの移管を確認" : "現在保有・出自未確認"}
                </span>
              </div>
              <div className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
                <StatChip label="口座" value="N口座 / USD" />
                <StatChip label="株数" value={`${formatMaybeValue(getSaxoStockShares(position))}株`} />
                <StatChip label="平均取得単価" value={formatMaybeValue(getSaxoStockAveragePrice(position), "USD")} />
                <StatChip label="取得元候補" value={primaryMatch ? primaryMatch.name : matches.length > 1 ? `${matches.length}件あり` : "未照合"} />
              </div>
              {primaryMatch ? (
                <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs leading-5 text-emerald-900">
                  <div className="font-bold">
                    {recordedTransfer ? "対応するP口座の権利行使済み建玉と照合済みです" : "対応するP口座の権利行使済み建玉候補があります"}
                  </div>
                  <div>
                    {primaryMatch.ticker} / {primaryMatch.stockAcquisition?.shares ?? primaryMatch.stockPosition?.shares ?? 0}株 @ {formatMaybeValue(primaryMatch.stockAcquisition?.priceUSD ?? primaryMatch.stockPosition?.averageCostUSD, "USD")}
                  </div>
                </div>
              ) : matches.length > 1 ? (
                <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                  一致候補が複数あります。対応するP口座の権利行使済み建玉を確認してから、今回は手入力で移管記録を確認してください。
                </div>
              ) : (
                <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                  N口座に現物株が観測されました。取得経緯は未確認です。
                </div>
              )}
              {recordedTransfer ? (
                <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs leading-5 text-emerald-950">
                  <div className="font-bold">反映済み / 追加操作不要</div>
                  <p>{notice ?? recordedMessage}</p>
                  <p className="mt-1">
                    移管履歴: P口座からN口座へ{recordedTransfer.shares}株を移管 / 平均取得単価 {formatUSD(recordedTransfer.costBasisUSD)}
                  </p>
                </div>
              ) : notice ? (
                <p className="mt-2 rounded bg-teal-100 px-2 py-1 text-xs font-semibold text-teal-900">{notice}</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {recordedTransfer ? (
                  <>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md bg-teal-700 px-3 py-2 text-sm font-bold text-white hover:bg-teal-800"
                      onClick={() => onOpenWheelManagement?.(wheelTicker)}
                    >
                      <RefreshCw size={15} />
                      N口座ホイールを確認
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700"
                      onClick={onDownloadJson}
                    >
                      <Download size={15} />
                      JSONバックアップを保存
                    </button>
                    <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800">
                      移管記録済み
                    </span>
                  </>
                ) : primaryMatch ? (
                  <>
                    <button type="button" disabled onClick={() => onCreateStockTransfer(position, primaryMatch.id)} className="rounded-md border border-slate-300 px-3 py-2 text-xs opacity-50">P→N株式移管を記録</button>
                    <span className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">P→N移管の入出庫明細などの根拠が未確認のため、移管は記録できません。</span>
                  </>
                ) : null}
                {primaryMatch ? (
                  <button
                    type="button"
                    className="rounded-md border border-teal-300 bg-white px-3 py-2 text-sm font-bold text-teal-900"
                    onClick={() => onOpenSimulationAt(primaryMatch.id, "stock-acquisition-record")}
                  >
                    対応するP口座の権利行使済み建玉を開く
                  </button>
                ) : null}
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700"
                  onClick={() => onToggleDetails(position.id)}
                >
                  <Eye size={15} />
                  {expanded ? "詳細を閉じる" : "詳細を見る"}
                </button>
                {!recordedTransfer ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700"
                    onClick={() => onIgnore(position)}
                  >
                    <Ban size={15} />
                    今回は無視
                  </button>
                ) : null}
              </div>
              {expanded ? (
                <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-700">
                  <div className="font-bold text-slate-900">Saxo現在建玉から取得できた情報</div>
                  <dl className="mt-2 grid gap-1 sm:grid-cols-2">
                    <DraftRow label="AssetType" value={position.assetType ?? "未取得"} />
                    <DraftRow label="Account Key" value={maskSaxoIdentifier(position.accountKey)} />
                    <DraftRow label="Position ID" value={maskSaxoIdentifier(position.positionId)} />
                    <DraftRow label="Correlation" value={hasAutoAssignmentCorrelation(position) ? "AutoAssignment" : "未取得"} />
                    <DraftRow label="symbol" value={position.symbol ?? "未取得"} />
                    <DraftRow label="current price" value={formatMaybeValue(position.currentStockPrice ?? position.currentPrice, position.currency)} />
                  </dl>
                  <p className="mt-2">
                    銘柄を確認できないため、移管元や取得経緯は推定しません。商品情報を再取得してください。
                  </p>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrdersPreview({
  orders,
  positions,
  exitOrderReviews,
  fetchedAt,
  isLoading,
  expandedOrderId,
  onLoad,
  onToggleDetails,
  onOpenExitOrderRule,
}: {
  orders: SaxoApiOrderSnapshot[];
  positions: SaxoApiPositionSnapshot[];
  exitOrderReviews: SaxoExitOrderReview[];
  fetchedAt: string;
  isLoading: boolean;
  expandedOrderId: string;
  onLoad: () => void;
  onToggleDetails: (id: string) => void;
  onOpenExitOrderRule: (action: SaxoExitOrderReview) => void;
}) {
  const assignedP = orders.filter((order) => order.accountAssignment === "P").length;
  const assignedN = orders.filter((order) => order.accountAssignment === "N").length;
  const unassigned = orders.filter((order) => order.accountAssignment === "unassigned").length;
  const coveredCallOpenOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, positions) === "covered_call_open").length;
  const explicitExitOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, positions) === "exit_explicit").length;
  const matchedExitCandidates = orders.filter((order) => getSaxoOrderDisplayCategory(order, positions) === "exit_matched").length;
  const inactiveOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, positions) === "inactive").length;
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-950">未約定注文・出口注文取得</h3>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Saxoの未約定注文をread-onlyで取得します。未約定注文は、約定するまで建玉・決済実績・成績へ正式反映しません。
            約定後にまとめて取得を実行し、Saxo履歴から建玉開始候補または決済実績候補として確認します。
          </p>
        </div>
      </div>
      <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-6">
        <StatChip label="取得件数" value={`${orders.length}件`} />
        <StatChip label="P口座" value={`${assignedP}件`} />
        <StatChip label="N口座" value={`${assignedN}件`} />
        <StatChip label="未割当" value={`${unassigned}件`} />
        <StatChip label="未約定C売り" value={`${coveredCallOpenOrders}件`} />
        <StatChip label="明示決済・出口" value={`${explicitExitOrders}件`} />
        <StatChip label="保有照合の決済候補" value={`${matchedExitCandidates}件`} />
        <StatChip label="取消済み・失効" value={`${inactiveOrders}件`} />
      </div>
      <p className="mt-2 text-xs text-slate-500">最終取得: {fetchedAt ? new Date(fetchedAt).toLocaleString("ja-JP") : "未取得"}</p>
      <div className="mt-3 overflow-x-auto">
        {fetchedAt && orders.length === 0 ? (
          <p className="text-sm text-slate-500">Saxo側の未約定注文は0件です。</p>
        ) : !fetchedAt ? (
          <p className="text-sm text-slate-500">Saxo接続後に未約定注文を取得してください。</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-1 pr-3">注文</th>
                <th className="py-1 pr-3">口座</th>
                <th className="py-1 pr-3 text-right">数量</th>
                <th className="py-1 pr-3 text-right">価格</th>
                <th className="py-1 pr-3">状態</th>
                <th className="py-1">操作</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <OrderRow
                  key={order.id}
                  order={order}
                  positions={positions}
                  expanded={expandedOrderId === order.id}
                  onToggleDetails={onToggleDetails}
                  exitOrderReview={exitOrderReviews.find((review) => review.status === "pending" && (review.takeProfitOrder?.id === order.id || review.upperExitOrder?.id === order.id))}
                  onOpenExitOrderRule={onOpenExitOrderRule}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function OrderRow({
  order,
  positions,
  expanded,
  onToggleDetails,
  exitOrderReview,
  onOpenExitOrderRule,
}: {
  order: SaxoApiOrderSnapshot;
  positions: SaxoApiPositionSnapshot[];
  expanded: boolean;
  onToggleDetails: (id: string) => void;
  exitOrderReview?: SaxoExitOrderReview;
  onOpenExitOrderRule: (action: SaxoExitOrderReview) => void;
}) {
  const category = getSaxoOrderDisplayCategory(order, positions);
  return (
    <>
      <tr className="border-b border-slate-100 align-top">
        <td className="py-2 pr-3">
          <div className="font-bold text-slate-950">{formatOrderLabel(order)}</div>
          <div className="mt-0.5 text-xs text-slate-500">{order.orderType ?? "注文種別未取得"} / {order.orderRelation ?? "関連注文未取得"}</div>
          <div className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-bold ${getSaxoOrderCategoryBadgeClass(category)}`}>
            {getSaxoOrderCategoryLabel(category)}
          </div>
        </td>
        <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{formatPositionAccount(order as unknown as SaxoApiPositionSnapshot)}</td>
        <td className="numeric-input py-2 pr-3 text-right">{formatMaybeValue(order.quantity)}</td>
        <td className="numeric-input py-2 pr-3 text-right">{formatMaybeValue(order.price ?? order.stopPrice, order.currency)}</td>
        <td className="py-2 pr-3 text-xs text-slate-700">{order.status ?? "未取得"}</td>
        <td className="py-2">
          {exitOrderReview ? (
            <button type="button" className="mb-1 block rounded border border-teal-700 bg-teal-700 px-2 py-1 text-xs font-bold text-white hover:bg-teal-800" onClick={() => onOpenExitOrderRule(exitOrderReview)}>
              Saxoの注文を見る（任意）
            </button>
          ) : null}
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(order.id)}>
            <Eye size={13} />
            {category === "covered_call_open" ? "注文内容を確認" : "詳細を見る"}
          </button>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b border-slate-100 bg-slate-50">
          <td colSpan={6} className="px-3 py-2">
            <div className={`mb-2 rounded-md border px-3 py-2 text-xs leading-5 ${getSaxoOrderCategoryNoticeClass(category)}`}>
              <div className="font-bold">{getSaxoOrderCategoryLabel(category)}</div>
              <div>{getSaxoOrderCategoryNotice(order, category)}</div>
            </div>
            <dl className="grid gap-1 text-xs text-slate-700 sm:grid-cols-3">
              <DraftRow label="Order ID" value={maskSaxoIdentifier(order.orderId)} />
              <DraftRow label="Account Key" value={maskSaxoIdentifier(order.accountKey)} />
              <DraftRow label="通貨" value={order.currency ?? "未取得"} />
              <DraftRow label="Stop price" value={formatMaybeValue(order.stopPrice, order.currency)} />
              <DraftRow label="Duration" value={order.duration ?? "未取得"} />
              <DraftRow label="未取得項目" value={order.missingFields.length > 0 ? order.missingFields.join(", ") : "なし"} />
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function HistoryDiscoveryPreview({
  endpoints,
  workActionCount,
  fetchedAt,
  isLoading,
  historyDraft,
  reflectionStates,
  actionMessages,
  resolveHistoryTarget,
  simulations,
  onLoad,
  onGoEntry,
  onGoClose,
  onGoAssignment,
  onGoStockSettlement,
  onIgnoreHistoryCandidate,
  onUnignoreHistoryCandidate,
  onCreateDraftAndOpen,
  onCreateDrafts,
  onShowEndedHistory,
}: {
  endpoints: SaxoHistoryDiscoveryEndpoint[];
  workActionCount?: number;
  fetchedAt: string;
  isLoading: boolean;
  historyDraft: SaxoHistoryDiscoveryItem | null;
  reflectionStates: Record<string, HistoryReflectionState>;
  actionMessages: Record<string, { tone: "success" | "error" | "info"; message: string }>;
  resolveHistoryTarget: (item: SaxoHistoryDiscoveryItem) => ReturnType<typeof getSaxoHistoryCandidateTarget>;
  simulations: TradeSimulation[];
  onLoad: () => void;
  onGoEntry: () => void;
  onGoClose: (sourceTradeId?: string) => void;
  onGoAssignment: (sourceTradeId?: string) => void;
  onGoStockSettlement: (sourceTradeId?: string) => void;
  onIgnoreHistoryCandidate: (item: SaxoHistoryDiscoveryItem) => void;
  onUnignoreHistoryCandidate: (item: SaxoHistoryDiscoveryItem) => void;
  onCreateDraftAndOpen: (item: SaxoHistoryDiscoveryItem) => boolean;
  onCreateDrafts: (items: SaxoHistoryDiscoveryItem[]) => void;
  onShowEndedHistory?: () => void;
}) {
  // Endpoint-level history remains available in diagnostics. It is deliberately
  // not expanded from the normal reflection flow: completed executions belong
  // to the dashboard's ended-history view, not to a new pending-action list.
  const showCompletedHistory = false;
  const historyItems = useMemo(
    () => createEffectiveSaxoHistoryCandidates(endpoints.flatMap((endpoint) => endpoint.items ?? [])),
    [endpoints],
  );
  const actionableHistoryItems = historyItems.filter((item) => resolveHistoryTarget(item) !== "unknown");
  const isActualReflection = (item: SaxoHistoryDiscoveryItem) => {
    const state = reflectionStates[item.id];
    return state?.status === "candidate" || state?.status === "official";
  };
  const isPendingAssignmentReflection = (item: SaxoHistoryDiscoveryItem) => {
    const state = reflectionStates[item.id];
    return resolveHistoryTarget(item) === "assignment" && isActualReflection(item) && !isCompletedAssignmentReflection(state);
  };
  const creatableItems = actionableHistoryItems.filter((item) => {
    const target = resolveHistoryTarget(item);
    const state = reflectionStates[item.id] ?? { status: "none" as const };
    return isUserCreatableHistoryItem({ item, target, state, simulations, historyItems });
  });
  const recoveryItems = actionableHistoryItems.filter((item) => reflectionStates[item.id]?.status === "broken");
  const completionSummary = summarizeSaxoHistoryCompletion(
    historyItems.map((item) => {
      const target = resolveHistoryTarget(item);
      const state = reflectionStates[item.id] ?? { status: "none" as const };
      return {
        state: state.status,
        creatable: isUserCreatableHistoryItem({ item, target, state, simulations, historyItems }),
      };
    }),
  );
  const actionRequiredHistoryCount = completionSummary.actionRequiredCount;
  const resolutionActionCount = workActionCount ?? Math.max(0, actionRequiredHistoryCount - recoveryItems.length);
  const completedOrOutOfScopeCount = completionSummary.completedOrOutOfScopeCount;
  const hasCreatableItems = creatableItems.length > 0;
  const isPendingConfirmation = (item: SaxoHistoryDiscoveryItem) => reflectionStates[item.id]?.status === "candidate";
  const entryReflectedCount = historyItems.filter((item) => resolveHistoryTarget(item) === "entry" && isPendingConfirmation(item)).length;
  const closeReflectedCount = historyItems.filter((item) => resolveHistoryTarget(item) === "close" && isPendingConfirmation(item)).length;
  const assignmentReflectedCount = historyItems.filter(isPendingAssignmentReflection).length;
  const stockSettlementReflectedItems = historyItems.filter(
    (item) => resolveHistoryTarget(item) === "stock_settlement" && isPendingConfirmation(item),
  );
  const stockSettlementReflectedCount = stockSettlementReflectedItems.length;
  const stockSettlementCandidateCount = historyItems.filter((item) => resolveHistoryTarget(item) === "stock_settlement").length;
  const assignmentImportantCount = historyItems.filter(
    (item) => {
      const state = reflectionStates[item.id] ?? { status: "none" as const };
      return (
        resolveHistoryTarget(item) === "assignment" &&
        findSaxoAssignmentStockAcquisitionItem(item, historyItems) &&
        !isCompletedAssignmentReflection(state) &&
        (state.status === "none" || state.status === "broken")
      );
    },
  ).length;
  const firstReflectedCloseItem = historyItems.find((item) => resolveHistoryTarget(item) === "close" && isPendingConfirmation(item));
  const firstReflectedAssignmentItem = historyItems.find(isPendingAssignmentReflection);
  const firstReflectedStockSettlementItem = stockSettlementReflectedItems[0];
  const brokenCount = recoveryItems.length;
  const ignoredCount = historyItems.filter((item) => reflectionStates[item.id]?.status === "ignored").length;
  const unknownCount = historyItems.filter((item) => resolveHistoryTarget(item) === "unknown").length;
  const statusLabel = !fetchedAt
    ? "未取得"
    : historyItems.length > 0 && actionableHistoryItems.length === 0
      ? "対象外または確認不要"
      : brokenCount > 0
        ? "監査用の復旧候補あり"
      : completionSummary.isComplete
        ? "完了済み"
      : historyItems.length > 0 && !hasCreatableItems
        ? "反映候補作成済み"
        : "取得済み";
  const statusClass =
    statusLabel === "未取得"
      ? "bg-slate-100 text-slate-700"
      : statusLabel === "完了済み" || statusLabel === "反映候補作成済み" || statusLabel === "対象外または確認不要"
        ? "bg-teal-100 text-teal-800"
        : statusLabel === "監査用の復旧候補あり"
          ? "bg-amber-100 text-amber-800"
        : "bg-blue-100 text-blue-800";

  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-950">履歴候補</h3>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            履歴候補は、建玉候補を下書き反映した後に約定確認・決済実績を補完するための確認欄です。正式保存や現金残高反映は行いません。
          </p>
        </div>
        <span className={`rounded px-2 py-1 text-xs font-bold ${statusClass}`}>{statusLabel}</span>
      </div>
      <p className="mt-2 text-xs text-slate-500">最終確認: {fetchedAt ? new Date(fetchedAt).toLocaleString("ja-JP") : "未確認"}</p>
      {fetchedAt && historyItems.length > 0 ? (
        <div className="mt-3 grid gap-2 text-xs font-semibold text-slate-700 sm:grid-cols-3">
          <div className="rounded bg-slate-50 px-3 py-2">今ユーザーが処理する確認: {resolutionActionCount}件</div>
          {recoveryItems.length > 0 ? <div className="rounded bg-amber-50 px-3 py-2 text-amber-900">監査用の復旧候補: {recoveryItems.length}件</div> : null}
          <div className="rounded bg-teal-50 px-3 py-2 text-teal-900">確認済みまたは対象外: {completedOrOutOfScopeCount}件</div>
        </div>
      ) : null}
      <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
        {!fetchedAt ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm leading-6 text-slate-700">
              履歴候補は未取得です。先に建玉候補を反映し、必要に応じてSaxo履歴から約定確認や決済実績を補完します。
            </p>
            <button
              type="button"
              className="rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
              onClick={onLoad}
              disabled={isLoading}
            >
              履歴候補を取得
            </button>
          </div>
        ) : historyItems.length > 0 && resolutionActionCount > 0 ? (
          <div className="grid gap-3">
            <div className="text-sm leading-6 text-slate-700">
              {assignmentImportantCount > 0 ? (
                <div className="mb-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-950">
                  <div className="font-bold">重要: P売り権利行使候補 {assignmentImportantCount}件</div>
                  <div>推奨アクション: 6-Aへ進む</div>
                </div>
              ) : null}
              <p>
                {hasCreatableItems
                  ? "履歴候補があります。新規建玉候補が残っている場合は先に建玉入力へ下書き反映し、その後で履歴候補から約定確認・決済実績を補完してください。"
                  : "作成済みの履歴候補に確認待ちがあります。対応する建玉開始・決済実績・株式記録を開いて正式保存を確認してください。"}
                {brokenCount > 0 ? ` 監査用の復旧候補が${brokenCount}件あります。通常の未入力候補とは分けて確認します。` : ""}
                {stockSettlementCandidateCount > 0 ? ` Stock履歴のうちN口座売却は6-B株式譲渡候補として確認します。` : ""}
                {unknownCount > 0 ? ` 対象外または確認不要の履歴候補が${unknownCount}件あります。` : ""}
                {ignoredCount > 0 ? ` 無視済みの履歴候補が${ignoredCount}件あります。` : ""}
              </p>
            </div>
            <div className="grid gap-2 text-xs font-semibold text-slate-700 sm:grid-cols-2">
              {creatableItems.length > 0 ? <div className="rounded bg-white px-3 py-2 sm:col-span-2">追加で作成が必要: {creatableItems.length}件</div> : null}
              {entryReflectedCount > 0 ? <div className="rounded bg-white px-3 py-2">建玉開始の確認待ち: {entryReflectedCount}件</div> : null}
              {closeReflectedCount > 0 ? <div className="rounded bg-white px-3 py-2">決済実績の確認待ち: {closeReflectedCount}件</div> : null}
              {assignmentReflectedCount > 0 ? <div className="rounded bg-white px-3 py-2 sm:col-span-2">権利行使・株式取得の確認待ち: {assignmentReflectedCount}件</div> : null}
              {stockSettlementReflectedCount > 0 ? <div className="rounded bg-white px-3 py-2 sm:col-span-2">株式譲渡の確認待ち: {stockSettlementReflectedCount}件</div> : null}
              {brokenCount > 0 ? <div className="rounded bg-white px-3 py-2 sm:col-span-2">監査用の復旧候補: {brokenCount}件（候補実体が見つかりません。必要な場合だけ行ごとに再作成します）</div> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {creatableItems.length > 0 ? (
                <button type="button" className="rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white" onClick={() => onCreateDrafts(creatableItems)}>
                  不足している反映候補をまとめて作成
                </button>
              ) : null}
              {entryReflectedCount > 0 ? (
                <button type="button" className="rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white" onClick={onGoEntry}>
                  建玉開始確認へ移動（{entryReflectedCount}件）
                </button>
              ) : null}
              {closeReflectedCount > 0 ? (
                <button type="button" className="rounded-md bg-slate-900 px-3 py-2 text-sm font-bold text-white" onClick={() => onGoClose(firstReflectedCloseItem?.id)}>
                  決済実績へ移動（{closeReflectedCount}件）
                </button>
              ) : null}
              {assignmentReflectedCount > 0 ? (
                <button type="button" className="rounded-md bg-red-600 px-3 py-2 text-sm font-bold text-white" onClick={() => onGoAssignment(firstReflectedAssignmentItem?.id)}>
                  6-A 現物株取得へ移動（{assignmentReflectedCount}件）
                </button>
              ) : null}
              {stockSettlementReflectedCount > 0 ? (
                <button type="button" className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-bold text-white" onClick={() => onGoStockSettlement(firstReflectedStockSettlementItem?.id)}>
                  6-B 株式譲渡記録へ移動（{stockSettlementReflectedCount}件）
                </button>
              ) : null}
            </div>
          </div>
        ) : historyItems.length > 0 ? (
          <div className="rounded-md border border-teal-200 bg-teal-50 p-3 text-sm leading-6 text-teal-950">
            <div className="font-bold">今回の取得で追加処理はありません。</div>
            <p className="mt-1 text-xs">今回操作できる確認はありません。過去の監査候補は別に保持しています。</p>
            {onShowEndedHistory ? (
              <button type="button" className="mt-2 rounded-md border border-teal-300 bg-white px-3 py-1.5 text-xs font-bold text-teal-900" onClick={onShowEndedHistory}>
                反映済みの終了建玉を表示
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm leading-6 text-slate-700">
              Saxo現在建玉からは消失 / 決済履歴は未到着。次回取得で再確認してください。既存のopen建玉は変更しません。
            </p>
            <button type="button" className="rounded-md border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800" onClick={onLoad} disabled={isLoading}>
              履歴候補を再取得
            </button>
          </div>
        )}
      </div>
      {brokenCount > 0 && resolutionActionCount === 0 ? <details className="mt-3 rounded border border-slate-200 p-3 text-xs"><summary className="cursor-pointer font-semibold">過去履歴の監査（必要時） {brokenCount}件</summary><p className="mt-2">参照先が確認できない候補です。正式実績の欠損とは限りません。一括再作成せず、必要な項目だけ確認してください。</p></details> : null}
      {showCompletedHistory ? (
      <div className="mt-3 grid gap-2">
        {endpoints.length === 0 ? (
          <p className="text-sm text-slate-500">Saxo接続後に履歴候補を取得してください。</p>
        ) : (
          endpoints.map((endpoint) => {
            // A merged trade/closed-position candidate belongs to its explicit trade
            // row only.  Do not reintroduce the raw closed-position duplicate here.
            const endpointItems = (endpoint.items ?? []).filter((item) => historyItems.some((effective) => effective.id === item.id));
            const endpointReflectedCount = endpointItems.filter(isActualReflection).length;
            const endpointBrokenCount = endpointItems.filter((item) => reflectionStates[item.id]?.status === "broken").length;
            const endpointCreatableCount = endpointItems.filter((item) => {
              const target = resolveHistoryTarget(item);
              const state = reflectionStates[item.id] ?? { status: "none" as const };
              return isUserCreatableHistoryItem({ item, target, state, simulations, historyItems });
            }).length;
            const endpointStatus =
              endpointBrokenCount > 0
                ? "監査用の復旧候補あり"
                :
              endpointItems.length > 0 && endpointReflectedCount === endpointItems.length
                ? "任意確認"
                : endpointCreatableCount > 0
                  ? "未反映候補あり"
                : endpointItems.length > 0
                  ? "補足表示"
                  : "0件";
            return (
            <div key={endpoint.endpoint} className="rounded-md border border-slate-200 bg-slate-50 p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-950">{endpoint.label}</div>
                <span className="rounded bg-white px-2 py-1 text-xs font-bold text-slate-700">{endpointStatus}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500">{endpoint.endpoint} / 候補 {endpoint.itemCount}件</div>
              <p className="mt-1 text-xs leading-5 text-slate-600">{endpoint.message}</p>
              {endpoint.items && endpoint.items.length > 0 ? (
                <div className="mt-2 space-y-1">
                  {sortHistoryCandidatesForDisplay(endpoint.items, resolveHistoryTarget).slice(0, 5).map((item) => {
                    const target = resolveHistoryTarget(item);
                    const state = reflectionStates[item.id] ?? { status: "none" as const };
                    return (
                    <HistoryCandidateRow
                      key={item.id}
                      item={item}
                      target={target}
                      hasAssignmentStockItem={Boolean(findSaxoAssignmentStockAcquisitionItem(item, historyItems))}
                      reflectionState={state}
                      isCreatable={isUserCreatableHistoryItem({ item, target, state, simulations, historyItems })}
                      actionMessage={actionMessages[getSaxoHistoryStableKey(item)]}
                      onGoTarget={
                        target === "close"
                          ? () => onGoClose(item.id)
                          : target === "assignment"
                            ? () => onCreateDraftAndOpen(item)
                          : target === "stock_settlement"
                            ? () => onGoStockSettlement(item.id)
                          : target === "entry"
                            ? onGoEntry
                            : () => undefined
                      }
                      onCreateDraftAndOpen={onCreateDraftAndOpen}
                      onIgnore={() => onIgnoreHistoryCandidate(item)}
                      onUnignore={() => onUnignoreHistoryCandidate(item)}
                    />
                  );
                  })}
                  {endpoint.items.length > 5 ? (
                    <p className="text-xs text-slate-500">ほか {endpoint.items.length - 5}件。正式保存はしていません。</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
          })
        )}
      </div>
      ) : null}
      {historyDraft ? (
        <div className="mt-3 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm text-teal-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold">
              {resolveHistoryTarget(historyDraft) === "close"
                ? "決済実績への反映候補"
                : resolveHistoryTarget(historyDraft) === "assignment"
                  ? "権利行使・現物株取得への反映候補"
                : resolveHistoryTarget(historyDraft) === "stock_settlement"
                  ? "株式譲渡記録への反映候補"
                : resolveHistoryTarget(historyDraft) === "entry"
                  ? "建玉開始の約定確認への反映候補"
                  : "要確認の履歴候補"}
            </h4>
            <span className="rounded bg-white px-2 py-1 text-xs font-bold text-teal-800">正式保存前</span>
          </div>
          <p className="mt-1 text-xs leading-5">
            API履歴の取引ID、日付、価格、数量を二重反映防止キーとして保持しました。Saxo実現損益、記帳額、取引費用、為替など未取得の項目は手入力で補完してください。
          </p>
          <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
            <DraftRow label="日付" value={historyDraft.tradeDate ?? "未取得"} />
            <DraftRow label="銘柄" value={historyDraft.symbol ?? "未取得"} />
            <DraftRow label="売買" value={formatHistorySide(historyDraft, resolveHistoryTarget(historyDraft))} />
            <DraftRow label="数量" value={formatMaybeValue(historyDraft.quantity)} />
            <DraftRow label="価格" value={formatMaybeValue(historyDraft.price, historyDraft.currency)} />
            <DraftRow label="損益" value={formatHistoryProfitLoss(historyDraft)} />
          </dl>
        </div>
      ) : null}
    </div>
  );
}

function HistoryCandidateRow({
  item,
  target,
  hasAssignmentStockItem,
  reflectionState,
  isCreatable,
  actionMessage,
  onGoTarget,
  onCreateDraftAndOpen,
  onIgnore,
  onUnignore,
}: {
  item: SaxoHistoryDiscoveryItem;
  target: ReturnType<typeof getSaxoHistoryCandidateTarget>;
  hasAssignmentStockItem: boolean;
  reflectionState: HistoryReflectionState;
  isCreatable: boolean;
  actionMessage?: { tone: "success" | "error" | "info"; message: string };
  onGoTarget: () => void;
  onCreateDraftAndOpen: (item: SaxoHistoryDiscoveryItem) => boolean;
  onIgnore: () => void;
  onUnignore: () => void;
}) {
  const isAssignmentCompleted = target === "assignment" && isCompletedAssignmentReflection(reflectionState);
  const isAssignmentTransferred = target === "assignment" && isTransferredAssignmentReflection(reflectionState);
  const isPriorityAssignment =
    target === "assignment" &&
    hasAssignmentStockItem &&
    !isAssignmentCompleted &&
    (reflectionState.status === "none" || reflectionState.status === "broken");
  const labelParts = [
    item.tradeDate ?? "日付未取得",
    item.symbol ?? "銘柄未取得",
    item.assetType ?? "商品種別未取得",
    item.buySell ? (item.buySell === "buy" ? "買" : item.buySell === "sell" ? "売" : "売買不明") : "売買不明",
    item.openClose ? (item.openClose === "open" ? "建玉" : item.openClose === "close" ? "決済" : "新規/決済不明") : "新規/決済不明",
    item.quantity !== undefined ? `${formatNumber(item.quantity)}単位` : "数量未取得",
    item.price !== undefined ? `価格 ${formatNumber(item.price)}` : "価格未取得",
  ];
  const pnl = `損益 ${formatHistoryProfitLoss(item)}`;
  const isActivityOnlyClose = item.kind === "order_activity" && item.accountingState === "pending";
  return (
    <div className={`rounded border px-2 py-1 text-xs text-slate-700 ${isPriorityAssignment ? "border-red-300 bg-red-50" : "border-slate-200 bg-white"}`}>
      {isPriorityAssignment ? (
        <div className="mb-2 rounded-md border border-red-300 bg-white px-2 py-1.5 text-red-950">
          <div className="font-bold">重要: P売り権利行使候補</div>
          <div className="mt-0.5 font-semibold">推奨アクション: 6-Aへ進む</div>
          <p className="mt-1 leading-5">
            この履歴は価格0のPut買い決済です。通常の買戻しではなく、P売り権利行使として扱います。
            対応する現物株100株の買付履歴が見つかったため、6-A現物株取得へ進みます。
          </p>
        </div>
      ) : null}
      <div className="font-semibold text-slate-900">{labelParts.join(" / ")}</div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <div className="text-slate-500">
          {isActivityOnlyClose ? "決済約定済み / 精算情報待ち（損益・手数料・記帳額はレポート未到着）" : pnl} / {getHistoryCandidateTargetLabel(item, target)} / 移動先: {getHistoryCandidateDestinationLabel(item, target)}
          {item.sourceIdMasked ? ` / ID ${item.sourceIdMasked}` : ""}
        </div>
        {isActivityOnlyClose ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-950">
            <div className="font-bold">決済約定済み / 精算情報待ち</div>
            <div>約定日時・数量・約定価格だけを確認します。損益、手数料、記帳額は日次レポート到着まで確定しません。</div>
            <button type="button" className="mt-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-xs font-bold text-amber-900" onClick={() => onCreateDraftAndOpen(item)}>
              決済約定を確認
            </button>
          </div>
        ) : target === "unknown" ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-950">
            <div className="font-bold">要確認</div>
            <div>建玉開始か決済かを判定できないため、自動反映候補は作成しません。</div>
          </div>
        ) : reflectionState.status === "candidate" || reflectionState.status === "official" ? (
          <div className="rounded border border-teal-200 bg-teal-50 px-2 py-1 text-xs leading-5 text-teal-900">
            <div className="font-bold">{reflectionState.status === "official" ? "反映済み" : "反映候補作成済み"}</div>
            <div>
              {isAssignmentTransferred
                ? "P→N移管済み / N口座で株式保有中です。赤い反映待ち候補としては扱いません。"
                : isAssignmentCompleted
                  ? "6-A確認済み / 現物株取得反映済みです。追加の6-A確認は不要です。"
                : reflectionState.status === "official"
                  ? "正式保存済みです。重複作成は不要です。"
                : target === "assignment"
                  ? "6-Aで現物株取得を確認してください。通常の買戻し決済としては扱いません。"
                : `${getHistoryCandidateDestinationLabel(item, target)}で確認してください`}
            </div>
            {!isAssignmentCompleted ? (
              <button
                type="button"
                className={`mt-1 rounded border px-2 py-0.5 text-xs font-bold ${
                  target === "assignment"
                    ? "border-red-300 bg-red-600 text-white"
                    : "border-teal-300 bg-white text-teal-900"
                }`}
                onClick={onGoTarget}
              >
            {target === "assignment" ? "推奨: 6-Aで現物株取得を確認" : target === "close" ? "この履歴を決済実績で確認" : target === "stock_settlement" ? "この履歴を株式譲渡記録で確認" : "この履歴を3-Aで確認"}
              </button>
            ) : null}
          </div>
        ) : reflectionState.status === "broken" ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-950">
            <div className="font-bold">監査用の復旧候補です</div>
            <div>
              通常入力の不足ではありません。現在の正式保存済みデータと照合できない過去候補です。必要な場合だけ詳細を確認してください。
            </div>
            <div className="mt-0.5 text-amber-800">{reflectionState.reason}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              <button
                type="button"
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-700"
                onClick={onIgnore}
              >
                今回は表示しない
              </button>
              <button
                type="button"
                className="rounded border border-amber-300 bg-white px-2 py-0.5 text-xs font-bold text-amber-900"
                onClick={() => onCreateDraftAndOpen(item)}
              >
                手動で再作成する
              </button>
            </div>
          </div>
        ) : reflectionState.status === "ignored" ? (
          <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs leading-5 text-slate-700">
            <div className="font-bold">無視済み</div>
            <div>この履歴候補は復旧必要件数から除外されています。</div>
            <button
              type="button"
              className="mt-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-bold text-slate-700"
              onClick={onUnignore}
            >
              無視を取り消す
            </button>
          </div>
        ) : !isCreatable ? (
          <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-950">
            <div className="font-bold">要確認</div>
            <div>決済候補ですが売買方向が明示されていないため、自動反映候補は作成しません。</div>
          </div>
        ) : (
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700"
            onClick={() => onCreateDraftAndOpen(item)}
          >
            <FilePlus2 size={13} />
            {target === "assignment" ? "推奨: 権利行使候補を作成して6-Aへ進む" : target === "close" ? "決済実績候補を作成して7へ進む" : target === "stock_settlement" ? "株式譲渡候補を作成して6-Bへ進む" : "建玉開始候補を作成して3-Aへ進む"}
          </button>
        )}
      </div>
      {actionMessage ? (
        <div
          className={`mt-2 rounded px-2 py-1 text-xs leading-5 ${
            actionMessage.tone === "success"
              ? "border border-teal-200 bg-teal-50 text-teal-950"
              : actionMessage.tone === "error"
                ? "border border-rose-200 bg-rose-50 text-rose-950"
                : "border border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          {actionMessage.message}
        </div>
      ) : null}
    </div>
  );
}

export function createEffectiveHistoryEndpoints(
  endpoints: SaxoHistoryDiscoveryEndpoint[],
  effectiveItems: SaxoHistoryDiscoveryItem[],
): SaxoHistoryDiscoveryEndpoint[] {
  if (endpoints.length === 0) return [];
  return [{
    endpoint: "effective_history_candidates",
    label: "統合済み履歴候補",
    classification: "effective_candidates",
    itemCount: effectiveItems.length,
    message: "同一決済を統合した表示・下書き候補です。",
    items: effectiveItems,
  }];
}

function sortHistoryCandidatesForDisplay(
  items: SaxoHistoryDiscoveryItem[],
  resolveHistoryTarget: (item: SaxoHistoryDiscoveryItem) => ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget,
): SaxoHistoryDiscoveryItem[] {
  return [...items].sort((a, b) => getHistoryDisplayPriority(a, resolveHistoryTarget(a)) - getHistoryDisplayPriority(b, resolveHistoryTarget(b)));
}

function getHistoryDisplayPriority(item: SaxoHistoryDiscoveryItem, target: ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget(item)): number {
  if (target === "assignment") return 0;
  if (target === "close") return 1;
  if (target === "stock_settlement") return 2;
  if (target === "entry") return 3;
  return 4;
}

function getHistoryCandidateTargetLabel(item: SaxoHistoryDiscoveryItem, target: ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget(item)): string {
  if (target === "unknown") return "要確認";
  if (target === "assignment") return "権利行使履歴";
  if (target === "stock_settlement") return "株式売却履歴";
  return target === "close" ? "決済履歴" : "建玉開始履歴";
}

function getHistoryCandidateDestinationLabel(item: SaxoHistoryDiscoveryItem, target: ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget(item)): string {
  if (target === "unknown") return "自動反映なし";
  if (target === "assignment") return "6-A. 現物株の取得記録";
  if (target === "stock_settlement") return "6-B. 株式譲渡記録";
  return target === "close" ? "7. 決済実績" : "3-A. 建玉開始の約定確認";
}

function getHistoryCandidateAnchorId(
  item: SaxoHistoryDiscoveryItem,
  target: ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget(item),
): "option-entry-executions" | "option-close-executions" | "stock-acquisition-record" | "stock-settlement-record" {
  if (target === "assignment") return "stock-acquisition-record";
  if (target === "stock_settlement") return "stock-settlement-record";
  return target === "close" ? "option-close-executions" : "option-entry-executions";
}

export function SyntheticForwardPairRow({
  pair,
  evidence,
  drafted,
  filled = false,
  integrated = false,
  saved = false,
  recoveryRequired = false,
  onCreateDraft,
  onOpenDashboard,
}: {
  pair: SaxoSyntheticForwardPair;
  evidence?: ReturnType<typeof resolveSaxoSyntheticForwardFillEvidence>;
  drafted: boolean;
  filled?: boolean;
  integrated?: boolean;
  saved?: boolean;
  recoveryRequired?: boolean;
  onCreateDraft: (pair: SaxoSyntheticForwardPair, options?: { mode?: "position_only" | "fills" }) => void;
  onOpenDashboard?: () => void;
}) {
  const [positionOnlyReviewed, setPositionOnlyReviewed] = useState(false);
  const [fillsReviewed, setFillsReviewed] = useState(false);
  const fills = [...(evidence?.callHistories ?? []), ...(evidence?.putHistories ?? [])];
  const directFills = filled && Boolean(evidence && hasReviewedSyntheticAccountingEvidence(pair, evidence));
  return (
    <tr className="border-b border-teal-100 bg-teal-50 align-top">
      <td className="py-2 pr-3">
        <div className="font-bold text-slate-950">
          {pair.ticker} Synthetic Forward / {pair.expiry}
        </div>
        <div className="mt-0.5 text-xs text-slate-600">
          C{pair.strike} 買い + P{pair.strike} 売り / Saxo現在建玉の二脚ペア
        </div>
      </td>
      <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{pair.accountCode}口座</td>
      <td className="numeric-input py-2 pr-3 text-right">各{formatMaybeValue(pair.quantity)}枚</td>
      <td className="numeric-input py-2 pr-3 text-right">親注文で確認</td>
      <td className="numeric-input py-2 pr-3 text-right">二脚合算なし</td>
      <td className="py-2 pr-3">
        <span className="rounded bg-teal-100 px-2 py-1 text-xs font-bold text-teal-900">{saved ? "保存済み" : integrated && filled ? "二脚建玉中・親情報要確認" : integrated ? "3-A反映済み" : filled ? "二脚約定済み" : "二脚統合候補"}</span>
        <p className="mt-1 max-w-[290px] text-xs leading-5 text-teal-900">
          {saved ? "二脚と親シンセティック建玉は保存済みです。新規保存や下書き破棄は行いません。" : recoveryRequired ? "二脚の約定は保存済みですが、親シンセティック建玉が未作成です。" : integrated ? "既存の二脚記録を確認します。" : filled ? "取得済みの親・二脚の約定履歴を確認します。" : "現在保有は観測済みですが、開始日・価格・費用は未照合です。推定値は保存せず、確認後に現在保有だけを記録できます。"}
        </p>
      </td>
      <td className="py-2">
        {!saved && !integrated && directFills ? <><p className="mb-1 text-xs">{fills.map((item, index) => `${index < (evidence?.callHistories.length ?? 0) ? "C買い" : "P売り"}: ${item.tradeDate} / ${item.price} USD / ${Math.abs(item.quantity!)}枚 / 費用 ${item.transactionCost}（${item.transactionCostSource === "direct" ? "Saxo明細" : "同一通貨の記帳差額"}）`).join("、")}</p><label className="mb-2 block text-xs"><input type="checkbox" checked={fillsReviewed} onChange={event => setFillsReviewed(event.target.checked)} /> 取得済みの両脚の約定と費用を確認しました</label></> : null}
        {!saved && !integrated && !directFills ? <label className="mb-2 block text-xs"><input type="checkbox" checked={positionOnlyReviewed} onChange={event => setPositionOnlyReviewed(event.target.checked)} /> 開始約定は未照合のまま、現在保有のみを記録することを確認</label> : null}
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-teal-700 bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => saved || integrated ? onOpenDashboard?.() : onCreateDraft(pair, directFills ? { mode: "fills" } : { mode: "position_only" })}
          disabled={(drafted && !integrated && !recoveryRequired) || (!saved && !integrated && (directFills ? !fillsReviewed : !positionOnlyReviewed)) || evidence?.status === "conflict"}
        >
          <FilePlus2 size={13} />
          {saved ? "建玉ダッシュボードで確認" : integrated ? "既存記録を開く" : directFills ? "確認した二脚の開始実績を記録" : "現在保有を未照合のまま記録"}
        </button>
      </td>
    </tr>
  );
}

export function SyntheticForwardHoldRow({ hold }: { hold: SaxoSyntheticForwardHold }) {
  return (
    <tr className="border-b border-amber-100 bg-amber-50 align-top">
      <td className="py-2 pr-3">
        <div className="font-bold text-slate-950">Synthetic Forward候補 / 原資産照合保留</div>
        <div className="mt-0.5 text-xs text-slate-600">C{hold.strike} 買い + P{hold.strike} 売り / {hold.expiry}</div>
      </td>
      <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{hold.accountCode}口座</td>
      <td className="numeric-input py-2 pr-3 text-right">各{formatMaybeValue(hold.quantity)}枚</td>
      <td className="numeric-input py-2 pr-3 text-right">対象外</td>
      <td className="numeric-input py-2 pr-3 text-right">対象外</td>
      <td className="py-2 pr-3">
        <span className="rounded bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">統合保留</span>
        <p className="mt-1 max-w-[290px] text-xs leading-5 text-amber-900">{hold.reason}</p>
      </td>
      <td className="py-2 text-xs font-semibold text-amber-900">個別反映・今回無視は不可</td>
    </tr>
  );
}

function PositionRow({
  row,
  linkedResolution,
  expanded,
  highlighted,
  onToggleDetails,
  onIgnore,
  onLink,
  onLinkExisting,
  onRepairLink,
  onOpenLinked,
  onCreateDraft,
  onCreateDraftFromBroken,
  onRecreateDraftFromStaleFlag,
  onDiscardDraft,
  drafted,
  actionError,
  actionNotice,
  historyMatchCount,
  historyReady,
  simulations,
}: {
  row: SaxoPositionReconciliationRow;
  linkedResolution: LinkedSimulationResolution;
  expanded: boolean;
  highlighted: boolean;
  onToggleDetails: (id: string) => void;
  onIgnore: (position: SaxoApiPositionSnapshot) => void;
  onLink: (row: SaxoPositionReconciliationRow) => void;
  onLinkExisting: (row: SaxoPositionReconciliationRow) => void;
  onRepairLink: (row: SaxoPositionReconciliationRow) => void;
  onOpenLinked: (row: SaxoPositionReconciliationRow, anchorId?: string) => void;
  onCreateDraft: (position: SaxoApiPositionSnapshot) => void;
  onCreateDraftFromBroken: (position: SaxoApiPositionSnapshot) => void;
  onRecreateDraftFromStaleFlag: (position: SaxoApiPositionSnapshot) => void;
  onDiscardDraft: (position: SaxoApiPositionSnapshot) => void;
  drafted: boolean;
  actionError?: string;
  actionNotice?: string;
  historyMatchCount: number;
  historyReady: boolean;
  simulations: TradeSimulation[];
}) {
  const position = row.position;
  const symbolResolution = position ? resolveSaxoPositionSymbolResolution(position, simulations) : { sourceConflict: false };
  const resolvedSymbol = symbolResolution.symbol;
  const label = position
    ? formatPositionLabel(position, simulations)
    : row.leg && row.simulation
      ? `${row.simulation.ticker} ${row.leg.type.toUpperCase()} ${row.leg.strikeUSD} / ${row.leg.expiryDate}`
      : "判定不可";
  const isNewCandidate = row.status === "app_missing";
  const isExistingCandidate = row.status === "matched";
  const isReviewCandidate = row.status === "quantity_diff" || row.status === "price_diff" || row.status === "unknown";
  const linkStatus = linkedResolution.status;
  const linkedNeedsEntryConfirmation = linkedResolution.status === "linked" ? needsOptionEntryConfirmation(linkedResolution.simulation) : true;
  const draftSimulationName = linkedResolution.status === "draft" && linkedResolution.simulation ? linkedResolution.simulation.name : undefined;
  const hasDraftBody = linkedResolution.status === "draft" && Boolean(linkedResolution.simulation);
  const canCreateDraft = Boolean(historyReady && (position?.accountAssignment === "P" || position?.accountAssignment === "N") && !symbolResolution.sourceConflict && resolvedSymbol);
  const createDraftLabel = "確認して建玉入力へ";
  const isPlannedCoveredCallLink = Boolean(
    position &&
      row.simulation &&
      row.simulation.status === "planned" &&
      row.simulation.strategyType === "covered_call" &&
      position.kind === "option" &&
      position.accountAssignment === "N" &&
      position.optionType === "call" &&
      position.side === "short",
  );
  const linkReviewLabel = isPlannedCoveredCallLink
    ? "注文前建玉に紐づけて3-Aへ進む"
    : isReviewCandidate
      ? "候補を選んで紐づける"
      : "既存建玉に紐づける";
  const saxoActualDiffs = position && row.simulation && row.leg ? getSaxoPositionPlannedDiffs(position, row.simulation, row.leg) : [];
  const currentPositionInfo = position
    ? [
        ["銘柄", resolvedSymbol ?? "未取得"],
        ["口座割当", formatPositionAccount(position)],
        ["数量", formatMaybeValue(position.quantity)],
        ["売買方向", position.side],
        ["Put/Call", position.optionType ?? "未取得"],
        ["権利行使価格", formatMaybeValue(position.strike, "USD")],
        ["満期日", position.expiry ?? "未取得"],
        ["建て価格", formatMaybeValue(position.premiumOpenPrice, position.currency)],
        ["Position ID", maskSaxoIdentifier(position.positionId)],
        ["Account Key", maskSaxoIdentifier(position.accountKey)],
      ]
    : [];
  const inputUsableInfo = position
    ? [
        ["銘柄", resolvedSymbol ?? "未取得"],
        ["口座区分", formatPositionAccount(position)],
        ["数量", formatMaybeValue(position.quantity)],
        ["売買方向", position.side],
        ["Put/Call", position.optionType ?? "未取得"],
        ["権利行使価格", formatMaybeValue(position.strike, "USD")],
        ["満期日", position.expiry ?? "未取得"],
        ["建て価格", formatMaybeValue(position.premiumOpenPrice, position.currency)],
      ]
    : [];
  const historyRequiredInfo =
    position?.accountAssignment === "N"
      ? ["プレミアムUSD", "取引費用USD", "USD実績値"]
      : ["記帳額JPY", "プレミアムJPY", "取引費用JPY", "為替レート"];
  const isDirectNewCandidate = Boolean(position && isNewCandidate && linkStatus === "unlinked" && !isReviewCandidate && !symbolResolution.sourceConflict);
  const actionButtons = position ? isDirectNewCandidate ? (
    <div className="flex min-w-[260px] flex-wrap items-start gap-1">
      <button
        className="inline-flex items-center gap-1 rounded border border-teal-700 bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
        onClick={() => onCreateDraft(position)}
        disabled={drafted || !canCreateDraft}
      >
        <FilePlus2 size={13} />
        {drafted ? "下書き反映済み" : "確認して建玉入力へ"}
      </button>
      <details className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600">
        <summary className="cursor-pointer font-semibold">取得根拠・その他</summary>
        <div className="mt-2 flex flex-wrap gap-1">
          <button className="rounded border border-slate-300 px-2 py-1 font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>取得内容を見る</button>
          <button className="rounded border border-slate-300 px-2 py-1 font-bold text-slate-700" onClick={() => onIgnore(position)}>今回は無視</button>
        </div>
      </details>
    </div>
  ) : (
    <div className="flex min-w-[260px] flex-wrap gap-1">
      {linkStatus === "linked" ? (
        <>
          <button
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
            onClick={() => onOpenLinked(row, "option-entry-executions")}
          >
            <CheckCircle2 size={13} />
            {linkedNeedsEntryConfirmation ? "既存建玉の3-A約定確認へ進む（推奨）" : "確認済みの3-Aを開く"}
          </button>
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
            <Eye size={13} />
            詳細を見る
          </button>
        </>
      ) : linkStatus === "draft" ? (
        <>
          {hasDraftBody ? (
            <button
              className="inline-flex items-center gap-1 rounded border border-amber-600 bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600"
              onClick={() => onOpenLinked(row, "option-entry-executions")}
            >
              <FilePlus2 size={13} />
              下書きを開いて3-Aで正式保存
            </button>
          ) : (
            <button
              className="inline-flex items-center gap-1 rounded border border-amber-600 bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600"
              onClick={() => onRecreateDraftFromStaleFlag(position)}
            >
              <RefreshCw size={13} />
              古い下書きフラグを解除して3-A下書きを作り直す
            </button>
          )}
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
            <Eye size={13} />
            詳細を見る
          </button>
          {hasDraftBody ? (
            <button className="inline-flex items-center gap-1 rounded border border-orange-300 px-2 py-1 text-xs font-bold text-orange-800" onClick={() => onDiscardDraft(position)}>
              <RefreshCw size={13} />
              下書き状態を解除して作り直す
            </button>
          ) : (
            <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onIgnore(position)}>
              <Ban size={13} />
              今回は無視
            </button>
          )}
        </>
      ) : linkStatus === "broken" ? (
        <>
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
            <Eye size={13} />
            詳細を見る
          </button>
          <button className="inline-flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-xs font-bold text-amber-800" onClick={() => onLink(row)}>
            <Link2 size={13} />
            既存建玉候補を確認
          </button>
          <button className="inline-flex items-center gap-1 rounded border border-orange-300 px-2 py-1 text-xs font-bold text-orange-800" onClick={() => onRepairLink(row)}>
            <RefreshCw size={13} />
            紐づけをやり直す
          </button>
          <button
            className="inline-flex items-center gap-1 rounded border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-bold text-teal-800"
            onClick={() => onCreateDraftFromBroken(position)}
          >
            <FilePlus2 size={13} />
            新規下書きとして作成して3-Aへ進む
          </button>
        </>
      ) : isExistingCandidate && row.simulation ? (
        <>
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
            <Eye size={13} />
            詳細を見る
          </button>
          <button
            className={
              isPlannedCoveredCallLink
                ? "inline-flex items-center gap-1 rounded border border-sky-600 bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700"
                : "inline-flex items-center gap-1 rounded border border-emerald-300 px-2 py-1 text-xs font-bold text-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
            }
            onClick={() => onLinkExisting(row)}
          >
            <Link2 size={13} />
            {linkReviewLabel}
          </button>
        </>
      ) : null}
      {linkStatus === "unlinked" && isReviewCandidate ? (
        <>
          <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
            <Eye size={13} />
            詳細を見る
          </button>
          <button
            className={
              isPlannedCoveredCallLink
                ? "inline-flex items-center gap-1 rounded border border-sky-600 bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700"
                : "inline-flex items-center gap-1 rounded border border-amber-300 px-2 py-1 text-xs font-bold text-amber-800"
            }
            onClick={() => onLink(row)}
          >
            <Link2 size={13} />
            {linkReviewLabel}
          </button>
        </>
      ) : null}
      {linkStatus === "unlinked" && position ? (
        <button
          className={
            isNewCandidate
              ? "inline-flex items-center gap-1 rounded border border-teal-700 bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
              : "inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          }
          onClick={() => onCreateDraft(position)}
          disabled={drafted || !canCreateDraft}
        >
          <FilePlus2 size={13} />
          {drafted ? "下書き反映済み" : createDraftLabel}
        </button>
      ) : null}
      {linkStatus === "unlinked" && !isReviewCandidate && !(isExistingCandidate && row.simulation) ? (
        <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onToggleDetails(position.id)}>
          <Eye size={13} />
          詳細を見る
        </button>
      ) : null}
      {linkStatus !== "linked" && linkStatus !== "draft" ? (
        <button className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs font-bold text-slate-700" onClick={() => onIgnore(position)}>
          <Ban size={13} />
          今回は無視
        </button>
      ) : null}
    </div>
  ) : (
    <div className="text-xs text-slate-500">Saxo建玉候補がないため操作できません。</div>
  );
  return (
    <>
      <tr
        className={`border-b border-slate-100 align-top ${
          highlighted
            ? "bg-teal-50"
            : linkStatus === "linked"
              ? "bg-slate-50 text-slate-500"
              : isNewCandidate
                ? "bg-white"
                : ""
        }`}
      >
        <td className="py-2 pr-3">
          <div className="font-bold text-slate-950">{label}</div>
          <div className="mt-0.5 text-xs text-slate-500">{position?.assetType ?? row.simulation?.name ?? "Saxo側に見つからない"}</div>
        </td>
        <td className="py-2 pr-3 text-xs font-semibold text-slate-700">{formatPositionAccount(position)}</td>
        <td className="numeric-input py-2 pr-3 text-right">{formatMaybeValue(position?.quantity ?? row.leg?.quantity)}</td>
        <td className="numeric-input py-2 pr-3 text-right">{formatMaybeValue(position?.currentPrice ?? position?.currentOptionPrice, position?.currency)}</td>
        <td className="numeric-input py-2 pr-3 text-right">{formatMaybeValue(position?.unrealizedPnl, position?.unrealizedPnlCurrency)}</td>
        <td className="py-2 pr-3">
          <span className={`rounded px-2 py-1 text-xs font-bold ${getResolvedPositionStatusClass(linkedResolution, row.status)}`}>
            {getResolvedPositionStatusLabel(linkedResolution, row.status)}
          </span>
          <p className="mt-1 max-w-[280px] text-xs leading-5 text-slate-500">{row.detail}</p>
          {row.simulation && position && linkStatus !== "linked" && linkStatus !== "draft" ? (
            <p className="mt-1 max-w-[280px] rounded bg-amber-50 px-2 py-1 text-xs leading-5 text-amber-800">
              既存建玉と一致候補があります。内容を確認してください。
            </p>
          ) : null}
          {isPlannedCoveredCallLink ? (
            <div className="mt-1 max-w-[340px] rounded border border-sky-200 bg-sky-50 px-2 py-2 text-xs leading-5 text-sky-900">
              <div className="font-bold text-sky-950">注文前カバードコール候補とSaxo約定済み建玉を照合しています</div>
              <p className="mt-1">
                注文前入力値とSaxo実約定値が違う場合、正式建玉はSaxoの約定済み建玉情報を優先します。
              </p>
              {saxoActualDiffs.length > 0 ? (
                <ul className="mt-1 grid gap-1">
                  {saxoActualDiffs.map((diff) => (
                    <li key={diff}>{diff}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1">注文前入力値とSaxo実約定値に大きな差分はありません。</p>
              )}
            </div>
          ) : null}
          {linkStatus === "linked" ? (
            <div className="mt-1 max-w-[320px] rounded border border-emerald-200 bg-emerald-50 px-2 py-2 text-xs leading-5 text-emerald-900">
              <div className="font-bold text-emerald-950">既存建玉と一致しています</div>
              <p className="mt-1">
                このSaxo建玉は、すでにアプリ内の建玉に紐づいています。新規作成は不要です。
                {linkedResolution.repaired ? "保存済みIDが古い状態だったため、安定属性で紐づけを自動修復しました。" : ""}
                {linkedNeedsEntryConfirmation
                  ? "次に、既存建玉の約定確認を完了してください。"
                  : "建玉開始の約定確認は完了済みです。必要に応じて確認済みの3-Aを開けます。"}
              </p>
            </div>
          ) : null}
          {linkStatus === "draft" ? (
            <div className="mt-1 max-w-[340px] rounded border border-amber-200 bg-amber-50 px-2 py-2 text-xs leading-5 text-amber-900">
              <div className="font-bold text-amber-950">下書き未正式保存（{hasDraftBody ? "下書き本体あり" : "下書き本体なし"}）</div>
              {hasDraftBody ? (
                <>
                  <p className="mt-1">
                    {linkedResolution.reason}
                    {draftSimulationName ? ` 対象下書き: ${draftSimulationName}` : ""}
                  </p>
                  <p className="mt-1">新規下書きを重複作成せず、3-Aの下書きを開いて正式保存してください。</p>
                </>
              ) : (
                <p className="mt-1">
                  下書きの記録だけが残っていますが、下書き本体が見つかりません。このままでは正式保存へ進めません。
                  Saxoの現在建玉から新しい3-A下書きを作り直します。
                </p>
              )}
            </div>
          ) : null}
          {linkStatus === "broken" ? (
            <div className="mt-1 max-w-[320px] rounded bg-orange-50 px-2 py-1 text-xs font-semibold leading-5 text-orange-800">
              <p>
                紐づけ先が見つかりません。既存建玉を選び直してください。
                {linkedResolution.reason ? ` ${linkedResolution.reason}` : ""}
              </p>
              {!row.simulation && position ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded border border-teal-300 bg-white px-2 py-1 text-xs font-bold text-teal-800"
                    onClick={() => onCreateDraftFromBroken(position)}
                  >
                    <FilePlus2 size={13} />
                    新規下書きとして作成して3-Aへ進む
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-700"
                    onClick={() => onIgnore(position)}
                  >
                    <Ban size={13} />
                    今回は無視
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {actionError ? (
            <p className="mt-1 max-w-[280px] rounded bg-rose-50 px-2 py-1 text-xs font-semibold leading-5 text-rose-800">
              {actionError}
            </p>
          ) : null}
          {symbolResolution.sourceConflict ? (
            <p className="mt-1 max-w-[280px] rounded bg-rose-50 px-2 py-1 text-xs font-semibold leading-5 text-rose-800">
              銘柄の取得元が競合しているため、自動下書きは作成しません。
            </p>
          ) : null}
          {actionNotice ? (
            <p className="mt-1 max-w-[280px] rounded bg-teal-50 px-2 py-1 text-xs font-semibold leading-5 text-teal-800">
              {actionNotice}
            </p>
          ) : null}
          {position && historyMatchCount > 0 ? (
            <p className="mt-1 text-xs font-semibold text-teal-700">建玉開始の履歴補完候補 {historyMatchCount}件</p>
          ) : null}
        </td>
        <td className="py-2">
          {actionButtons}
        </td>
      </tr>
      {position && expanded ? (
        <tr className={`border-b border-slate-100 ${highlighted ? "bg-teal-50" : "bg-slate-50"}`}>
          <td colSpan={7} className="px-3 py-2">
            <div className="grid gap-3 text-xs text-slate-700 lg:grid-cols-3">
              <div className="rounded-md border border-slate-200 bg-white p-2">
                <h4 className="font-bold text-slate-800">Saxo現在建玉から取得できた情報</h4>
                <dl className="mt-2 grid gap-1">
                  {currentPositionInfo.map(([labelText, value]) => (
                    <DraftRow key={labelText} label={labelText} value={value} />
                  ))}
                </dl>
              </div>
              <div className="rounded-md border border-teal-200 bg-teal-50 p-2">
                <h4 className="font-bold text-teal-900">建玉入力に使える情報</h4>
                <dl className="mt-2 grid gap-1">
                  {inputUsableInfo.map(([labelText, value]) => (
                    <DraftRow key={labelText} label={labelText} value={value} />
                  ))}
                </dl>
                <p className="mt-2 rounded bg-white/70 px-2 py-1 text-[11px] leading-5 text-teal-900">
                  建玉入力に使える最低限の情報は取得済みです。約定実績の金額はSaxo取引履歴で補完するか、手入力してください。
                </p>
              </div>
              <div className="rounded-md border border-amber-200 bg-amber-50 p-2">
                <h4 className="font-bold text-amber-900">取引履歴または手入力が必要な情報</h4>
                <p className="mt-2 leading-5 text-amber-900">{historyRequiredInfo.join("、")}</p>
                <p className="mt-2 rounded bg-white/70 px-2 py-1 text-[11px] leading-5 text-amber-900">
                  これらは現在建玉APIではなく、Saxo取引履歴APIから補完します。取引履歴APIでも取得できない場合は要手入力として、Saxo画面の取引履歴を見て入力してください。
                </p>
              </div>
            </div>
            <div className="mt-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-600">
              <div className="font-bold text-slate-800">未取得項目の意味</div>
              <p className="mt-1">
                {getDisplayPositionMissingFields(position, resolvedSymbol).length > 0 ? getDisplayPositionMissingFields(position, resolvedSymbol).join("、") : "未取得項目はありません。"}
              </p>
              <p className="mt-1">
                `現在値 未取得`、`評価損益 未取得`、`Contract size 未取得` などは、Saxo現在建玉APIでは未取得という意味です。建玉入力に最低限必要な項目ではありません。反対売買判断や評価損益確認には、別途価格取得またはSaxo画面確認が必要です。
              </p>
            </div>
            <div className="mt-3 border-t border-slate-200 pt-2">
              <p className="mb-2 text-xs font-semibold text-slate-600">候補を確認した後、次の操作を選んでください。</p>
              {actionButtons}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function StatChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="text-[11px] font-bold text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-bold text-slate-950">{value}</div>
    </div>
  );
}

function DraftRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 rounded bg-white/70 px-2 py-1">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold text-slate-950">{value}</dd>
    </div>
  );
}

function formatPositionLabel(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[] = []): string {
  const symbol = resolveSaxoPositionSymbol(position, simulations) ?? "未取得";
  if (position.kind === "option") {
    return `${symbol} ${position.optionType === "call" ? "C" : position.optionType === "put" ? "P" : "?"} ${position.strike ?? "?"} / ${position.expiry ?? "満期未取得"} / ${position.side}`;
  }
  if (position.kind === "stock") {
    return `${symbol} / 株式`;
  }
  return `${symbol} / ${position.assetType ?? "種別未取得"}`;
}

export function getDisplayPositionMissingFields(position: SaxoApiPositionSnapshot, resolvedSymbol = resolveSaxoPositionSymbol(position)): string[] {
  return resolvedSymbol ? position.missingFields.filter((field) => field !== "symbol") : position.missingFields;
}

function getSaxoStockShares(position: SaxoApiPositionSnapshot): number {
  const value = position.shareQuantity ?? position.quantity;
  return value !== undefined && Number.isFinite(value) ? Math.abs(value) : 0;
}

function getSaxoStockAveragePrice(position: SaxoApiPositionSnapshot): number | undefined {
  const value = position.averageOpenPrice ?? position.currentStockPrice ?? position.currentPrice;
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function normalizeStockTicker(value?: string): string {
  if (!value) return "";
  const normalized = value.trim().toUpperCase();
  const saxoOptionMatch = normalized.match(/^([A-Z.]+)\//);
  if (saxoOptionMatch?.[1]) return saxoOptionMatch[1];
  return normalized.replace(/[^A-Z.]/g, "");
}

function isNAccountStockPosition(position?: SaxoApiPositionSnapshot): boolean {
  return Boolean(position && position.kind === "stock" && position.accountAssignment === "N" && getSaxoStockShares(position) > 0);
}

function hasAutoAssignmentCorrelation(position: SaxoApiPositionSnapshot): boolean {
  try {
    return JSON.stringify(position.raw ?? {}).toLowerCase().includes("autoassignment");
  } catch {
    return false;
  }
}

function findPnTransferSourceSimulations(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[]): TradeSimulation[] {
  const shares = getSaxoStockShares(position);
  const averagePrice = getSaxoStockAveragePrice(position);
  const positionTicker = normalizeStockTicker(position.symbol);
  if (!positionTicker || !position.accountKey || !Number.isFinite(position.uic) || shares <= 0 || averagePrice === undefined || !Number.isFinite(averagePrice) || position.stockIdentityStatus !== "verified") return [];
  return simulations
    .filter((simulation) => {
      const acquisition = simulation.stockAcquisition;
      if (simulation.status !== "assigned") return false;
      if (simulation.accountEnvironment !== "PROD_P_JPY_SETTLEMENT") return false;
      if (!acquisition?.enabled) return false;
      if (acquisition.accountEnvironment !== "PROD_P_JPY_SETTLEMENT") return false;
      if (!Number.isFinite(acquisition.shares) || Math.abs(acquisition.shares - shares) > 0.0001) return false;
      if (averagePrice !== undefined && Number.isFinite(acquisition.priceUSD) && Math.abs(acquisition.priceUSD - averagePrice) > 0.05) {
        return false;
      }
      const simulationTicker = normalizeStockTicker(simulation.ticker);
      if (!simulationTicker || positionTicker !== simulationTicker) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aDate = a.stockAcquisition?.acquisitionDate ?? "";
      const bDate = b.stockAcquisition?.acquisitionDate ?? "";
      return bDate.localeCompare(aDate);
    });
}

function formatNStockTransferCandidateLabel(position: SaxoApiPositionSnapshot, primaryMatch?: TradeSimulation): string {
  const ticker = normalizeStockTicker(position.symbol) || primaryMatch?.ticker || position.underlyingName || "銘柄未取得";
  const shares = getSaxoStockShares(position);
  const averagePrice = getSaxoStockAveragePrice(position);
  return `${ticker} ${formatMaybeValue(shares)}株 @ ${formatMaybeValue(averagePrice, "USD")} / N口座`;
}

function formatOrderLabel(order: SaxoApiOrderSnapshot): string {
  const option = order.optionType === "call" ? "C" : order.optionType === "put" ? "P" : "?";
  if (order.strike || order.expiry) {
    return `${order.symbol ?? "未取得"} ${option} ${order.strike ?? "?"} / ${order.expiry ?? "満期未取得"} / ${order.side ?? "unknown"}`;
  }
  return `${order.symbol ?? "未取得"} / ${order.side ?? "unknown"}`;
}

export type SaxoOrderDisplayCategory = "covered_call_open" | "opening" | "exit_explicit" | "exit_matched" | "exit_quantity_excess" | "inactive" | "working" | "other";

export function getSaxoOrderDisplayCategory(order: SaxoApiOrderSnapshot, positions: SaxoApiPositionSnapshot[] = []): SaxoOrderDisplayCategory {
  if (isInactiveSaxoOrder(order)) return "inactive";
  const resolution = classifySaxoOrderRole(order, positions.filter((position) => position.kind === "option").map((position) => ({
    id: position.id,
    accountAssignment: position.accountAssignment,
    accountKey: position.accountKey,
    environment: position.environment,
    uic: position.uic,
    ticker: normalizeStockTicker(position.underlyingSymbol ?? position.symbol),
    optionType: position.optionType,
    strike: position.strike,
    expiry: position.expiry,
    side: position.side,
    remainingQuantity: position.quantity === undefined ? undefined : Math.abs(position.quantity),
  })));
  if (resolution.role === "exit") return resolution.evidence === "explicit_close" ? "exit_explicit" : "exit_matched";
  if (resolution.role === "exit_quantity_excess") return "exit_quantity_excess";
  if (resolution.role === "opening") return "opening";
  if (isWorkingSaxoOrder(order)) return "working";
  return "other";
}

function isWorkingSaxoOrder(order: SaxoApiOrderSnapshot): boolean {
  const status = order.status?.toLowerCase() ?? "";
  return ["working", "open", "pending", "placed"].some((keyword) => status.includes(keyword));
}

function isInactiveSaxoOrder(order: SaxoApiOrderSnapshot): boolean {
  const status = order.status?.toLowerCase() ?? "";
  return ["cancel", "cancelled", "canceled", "expired", "rejected", "done for day"].some((keyword) => status.includes(keyword));
}

export function getSaxoOrderCategoryLabel(category: SaxoOrderDisplayCategory): string {
  switch (category) {
    case "covered_call_open":
      return "未約定カバードコール売り注文";
    case "exit_explicit":
      return "決済・出口注文";
    case "exit_matched":
      return "決済候補（既存建玉と照合）";
    case "exit_quantity_excess":
      return "決済数量を確認";
    case "opening":
      return "新規注文";
    case "inactive":
      return "取消済み・失効注文";
    case "working":
      return "未約定注文";
    default:
      return "注文候補";
  }
}

function getSaxoOrderCategoryBadgeClass(category: SaxoOrderDisplayCategory): string {
  switch (category) {
    case "covered_call_open":
      return "bg-amber-100 text-amber-900";
    case "exit_explicit":
    case "exit_matched":
      return "bg-sky-100 text-sky-800";
    case "exit_quantity_excess":
      return "bg-amber-100 text-amber-900";
    case "inactive":
      return "bg-slate-100 text-slate-700";
    default:
      return "bg-blue-100 text-blue-800";
  }
}

function getSaxoOrderCategoryNoticeClass(category: SaxoOrderDisplayCategory): string {
  switch (category) {
    case "covered_call_open":
      return "border-amber-200 bg-amber-50 text-amber-950";
    case "exit_explicit":
    case "exit_matched":
      return "border-sky-200 bg-sky-50 text-sky-950";
    case "exit_quantity_excess":
      return "border-amber-200 bg-amber-50 text-amber-950";
    case "inactive":
      return "border-slate-200 bg-slate-50 text-slate-700";
    default:
      return "border-blue-200 bg-blue-50 text-blue-950";
  }
}

function getSaxoOrderCategoryNotice(order: SaxoApiOrderSnapshot, category: SaxoOrderDisplayCategory): string {
  if (category === "covered_call_open") {
    return "まだ約定していません。約定するまでは建玉・実績には反映しません。約定後にまとめて取得を実行し、建玉開始候補として確認してください。";
  }
  if (category === "exit_explicit") {
    return "Saxoが決済注文として明示した未約定注文です。約定済み履歴が取得された場合だけ、決済実績確認へ進みます。";
  }
  if (category === "exit_matched") {
    return "Saxo側にある決済・出口注文候補です。これはアプリ内の利確/損切りルールとは別物です。約定済み履歴が取得された場合だけ、決済実績確認へ進みます。";
  }
  if (category === "exit_quantity_excess") return "既存建玉との照合候補はありますが、数量または対応先が一意ではありません。決済注文とは確定せず診断に保持します。";
  if (category === "opening") return "Saxoが新規注文として返した未約定注文です。約定するまで建玉へ反映しません。";
  if (category === "inactive") {
    return "取消済みまたは失効した注文です。建玉・決済実績・成績には反映しません。";
  }
  if (isWorkingSaxoOrder(order)) {
    return "まだ約定していません。約定するまでは建玉・実績には反映しません。約定後にまとめて取得を実行し、履歴候補で確認してください。";
  }
  return "注文内容の確認用表示です。未約定注文だけでは建玉開始・決済実績・成績に正式反映しません。";
}

function formatHistorySide(item: SaxoHistoryDiscoveryItem, target: ReturnType<typeof getSaxoHistoryCandidateTarget> = getSaxoHistoryCandidateTarget(item)): string {
  if (target === "assignment") return "買 / 権利行使候補";
  if (item.buySell === "buy") return target === "close" ? "買 / 決済候補" : "買 / 建玉開始候補";
  if (item.buySell === "sell") return target === "close" ? "売 / 決済候補" : "売 / 建玉開始候補";
  return "売買不明 / ユーザー確認";
}

function formatPositionAccount(position?: SaxoApiPositionSnapshot): string {
  if (!position) return "Saxo側なし";
  if (position.accountAssignment === "P" || position.accountAssignment === "N") return `${position.accountAssignment}口座`;
  if (position.accountAssignment === "ignored") return "使わない";
  return "未割当";
}

function getMatchStatusLabel(status: SaxoPositionReconciliationRow["status"]): string {
  switch (status) {
    case "matched":
      return "既存候補あり";
    case "quantity_diff":
    case "price_diff":
    case "unknown":
      return "要確認候補";
    case "app_missing":
      return "新規候補";
    case "saxo_missing":
      return "Saxo側に見つからない";
  }
}

function getResolvedPositionStatusLabel(resolution: LinkedSimulationResolution, fallbackStatus: SaxoPositionReconciliationRow["status"]): string {
  switch (resolution.status) {
    case "linked":
      return "照合済み";
    case "draft":
      return "下書き未正式保存";
    case "broken":
      return "紐づけ切れ";
    case "unlinked":
      return getMatchStatusLabel(fallbackStatus);
  }
}

function getResolvedPositionStatusClass(resolution: LinkedSimulationResolution, fallbackStatus: SaxoPositionReconciliationRow["status"]): string {
  switch (resolution.status) {
    case "linked":
      return "bg-emerald-100 text-emerald-800";
    case "draft":
      return "bg-amber-100 text-amber-800";
    case "broken":
      return "bg-orange-100 text-orange-800";
    case "unlinked":
      return getMatchStatusClass(fallbackStatus);
  }
}

function getMatchStatusClass(status: SaxoPositionReconciliationRow["status"]): string {
  switch (status) {
    case "matched":
      return "bg-emerald-100 text-emerald-800";
    case "quantity_diff":
    case "price_diff":
      return "bg-amber-100 text-amber-800";
    case "app_missing":
      return "bg-sky-100 text-sky-800";
    case "saxo_missing":
      return "bg-red-100 text-red-800";
    case "unknown":
      return "bg-slate-100 text-slate-700";
  }
}

function formatMaybeValue(value: number | undefined, currency?: string): string {
  if (value === undefined || !Number.isFinite(value)) return "未取得";
  if (currency === "JPY") return formatJPY(value);
  if (currency === "USD") return formatUSD(value);
  if (currency === "%") return formatPct(value);
  return formatNumber(value);
}

function formatHistoryProfitLoss(item: SaxoHistoryDiscoveryItem): string {
  if (item.accountCode === "P" || item.accountCurrency === "JPY") {
    return item.accountCurrency === "JPY" && item.profitLossAccountCurrency !== undefined
      ? formatMaybeValue(item.profitLossAccountCurrency, "JPY")
      : "未取得";
  }
  return item.profitLoss !== undefined
    ? formatMaybeValue(item.profitLoss, item.currency)
    : item.profitLossBase !== undefined
      ? formatNumber(item.profitLossBase)
      : "未取得";
}

function formatDiff(currentValue: number | undefined, saxoValue: number | undefined, currency?: string): string {
  if (saxoValue === undefined || !Number.isFinite(saxoValue)) return "未取得";
  const diff = saxoValue - (currentValue ?? 0);
  if (currency === "JPY") return formatJPY(diff, { signed: true });
  if (currency === "USD") return `${diff > 0 ? "+" : ""}${formatUSD(diff)}`;
  if (currency === "%") return `${diff > 0 ? "+" : ""}${formatPct(diff)}`;
  return `${diff > 0 ? "+" : ""}${formatNumber(diff)}`;
}

function normalizeDisplayDate(value?: string): string {
  return value?.slice(0, 10) ?? "";
}

function getSaxoPositionPlannedDiffs(position: SaxoApiPositionSnapshot, simulation: TradeSimulation, leg: OptionLeg): string[] {
  const diffs: string[] = [];
  if (position.optionType && position.optionType !== leg.type) {
    diffs.push(`Put/Call: ${leg.type.toUpperCase()} → ${position.optionType.toUpperCase()}`);
  }
  const saxoSide = position.side === "long" ? "buy" : position.side === "short" ? "sell" : undefined;
  if (saxoSide && saxoSide !== leg.side) {
    diffs.push(`売買方向: ${leg.side} → ${saxoSide}`);
  }
  if (position.strike !== undefined && Number.isFinite(position.strike) && Math.abs(leg.strikeUSD - position.strike) > 0.001) {
    diffs.push(`権利行使価格: ${leg.type.toUpperCase()}${formatNumber(leg.strikeUSD)} → ${position.optionType?.toUpperCase() ?? leg.type.toUpperCase()}${formatNumber(position.strike)}`);
  }
  const saxoExpiry = normalizeDisplayDate(position.expiry);
  const appExpiry = normalizeDisplayDate(leg.expiryDate || simulation.expiryDate);
  if (saxoExpiry && appExpiry && saxoExpiry !== appExpiry) {
    diffs.push(`満期: ${appExpiry} → ${saxoExpiry}`);
  }
  const saxoPremium = position.premiumOpenPrice ?? position.currentOptionPrice;
  if (saxoPremium !== undefined && Number.isFinite(saxoPremium) && Math.abs(leg.premiumUSD - saxoPremium) > 0.005) {
    diffs.push(`プレミアム: ${formatUSD(leg.premiumUSD)} → ${formatUSD(saxoPremium)}`);
  }
  const saxoQuantity = position.quantity !== undefined && Number.isFinite(position.quantity) ? Math.abs(position.quantity) : undefined;
  if (saxoQuantity !== undefined && Math.abs(leg.quantity - saxoQuantity) > 0.0001) {
    diffs.push(`数量: ${formatNumber(leg.quantity)}枚 → ${formatNumber(saxoQuantity)}枚`);
  }
  return diffs;
}

function getMissingPositionDraftRequirements(position: SaxoApiPositionSnapshot): string[] {
  const missing: string[] = [];
  if (position.accountAssignment !== "P" && position.accountAssignment !== "N") missing.push("口座区分");
  if (!position.optionType) missing.push("Put/Call");
  if (position.strike === undefined || !Number.isFinite(position.strike)) missing.push("権利行使価格");
  if (!position.expiry) missing.push("満期日");
  if (position.quantity === undefined || !Number.isFinite(position.quantity) || position.quantity === 0) missing.push("数量");
  if (!position.side) missing.push("売買方向");
  return missing;
}

function getPositionDraftCreatedMessage(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[] = []): string {
  const hasSymbol = Boolean(resolveSaxoPositionSymbol(position, simulations));
  return hasSymbol
    ? "Saxo建玉候補から3-Aの下書きを作成しました。約定履歴で補完できる項目を確認し、最後に『確認して正式保存する』を押してください。"
    : "Saxo建玉候補から3-Aの下書きを作成しました。銘柄は未取得のため、建玉入力の1.銘柄・価格で銘柄ティッカーを入力し、3-Aで約定確認を完了してください。";
}

function findStableSavedSimulationForSaxoPosition(
  position: SaxoApiPositionSnapshot,
  simulations: TradeSimulation[],
): { simulation: TradeSimulation; leg: OptionLeg } | undefined {
  return findStableSaxoPositionSimulation(position, simulations, "saved");
}

function findStableDraftSimulationForSaxoPosition(
  position: SaxoApiPositionSnapshot,
  simulations: TradeSimulation[],
): { simulation: TradeSimulation; leg: OptionLeg } | undefined {
  return findStableSaxoPositionSimulation(position, simulations, "draft");
}

function findStableSaxoPositionSimulation(
  position: SaxoApiPositionSnapshot,
  simulations: TradeSimulation[],
  targetState: "saved" | "draft",
): { simulation: TradeSimulation; leg: OptionLeg } | undefined {
  if (position.kind !== "option") return undefined;
  if (position.accountAssignment !== "P" && position.accountAssignment !== "N") return undefined;
  const targetSide = position.side === "short" ? "sell" : position.side === "long" ? "buy" : undefined;
  if (!position.optionType || !targetSide) return undefined;
  const resolvedSymbol = normalizeSaxoPanelSymbol(resolveSaxoPositionSymbol(position, simulations) ?? "");
  const matches = simulations
    .flatMap((simulation) =>
      simulation.optionLegs.map((leg) => ({ simulation, leg })),
    )
    .filter(({ simulation, leg }) => {
      if (targetState === "saved" && !isSaxoPositionFormallySaved(simulation)) return false;
      if (targetState === "draft" && !isSaxoPositionDraftOrPendingSave(simulation)) return false;
      if (simulation.status !== "planned" && simulation.status !== "open") return false;
      if (simulation.accountCode !== position.accountAssignment) return false;
      if (position.accountAssignment === "N" && simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT") return false;
      if (position.accountAssignment === "P" && simulation.accountEnvironment !== "PROD_P_JPY_SETTLEMENT") return false;
      if (position.optionType === "call" && targetSide === "sell" && simulation.strategyType !== "covered_call") return false;
      if (resolvedSymbol && normalizeSaxoPanelSymbol(simulation.ticker) !== resolvedSymbol) return false;
      if (leg.type !== position.optionType) return false;
      if (leg.side !== targetSide) return false;
      if (position.strike === undefined || Math.abs(leg.strikeUSD - position.strike) > 0.001) return false;
      if (!position.expiry || normalizeSaxoPanelDate(leg.expiryDate) !== normalizeSaxoPanelDate(position.expiry)) return false;
      if (position.quantity !== undefined && Math.abs(Math.abs(position.quantity) - leg.quantity) > 0.0001) return false;
      return saxoPositionPriceMatches(position, simulation, leg);
    })
    .sort((left, right) => getStableSaxoPositionMatchScore(position, right) - getStableSaxoPositionMatchScore(position, left));
  return matches[0];
}

function isSaxoPositionFormallySaved(simulation: TradeSimulation): boolean {
  const notes = simulation.fixtureMeta?.notes ?? "";
  return notes.includes("正式保存しました") || (simulation.optionEntryExecutions ?? []).some((execution) => execution.confirmed);
}

function isSaxoPositionDraftOrPendingSave(simulation: TradeSimulation): boolean {
  if (isSaxoPositionFormallySaved(simulation)) return false;
  const notes = simulation.fixtureMeta?.notes ?? "";
  return (
    simulation.id.startsWith("saxo-position-draft-") ||
    simulation.name.includes("API取込下書き") ||
    notes.includes("Saxo API read-onlyの現在建玉候補から作成した下書き") ||
    (simulation.optionEntryExecutions ?? []).some(
      (execution) => !execution.confirmed && (execution.saxoSourceType === "current_position" || execution.source === "saxo_api_estimate"),
    )
  );
}

function saxoPositionPriceMatches(position: SaxoApiPositionSnapshot, simulation: TradeSimulation, leg: OptionLeg): boolean {
  const saxoPrice = position.premiumOpenPrice ?? position.currentOptionPrice;
  if (saxoPrice === undefined || !Number.isFinite(saxoPrice) || saxoPrice <= 0) return true;
  const appPrices = [
    leg.premiumUSD,
    ...(simulation.optionEntryExecutions ?? [])
      .filter((execution) => execution.legId === leg.id)
      .map((execution) => execution.fillPriceUSD),
  ].filter((value): value is number => value !== undefined && Number.isFinite(value) && value > 0);
  if (appPrices.length === 0) return true;
  return appPrices.some((value) => Math.abs(value - saxoPrice) <= 0.025);
}

function getStableSaxoPositionMatchScore(
  position: SaxoApiPositionSnapshot,
  match: { simulation: TradeSimulation; leg: OptionLeg },
): number {
  let score = 0;
  const saxoPrice = position.premiumOpenPrice ?? position.currentOptionPrice;
  if (saxoPrice !== undefined && Number.isFinite(saxoPrice)) {
    const prices = [
      match.leg.premiumUSD,
      ...(match.simulation.optionEntryExecutions ?? [])
        .filter((execution) => execution.legId === match.leg.id)
        .map((execution) => execution.fillPriceUSD),
    ].filter((value): value is number => value !== undefined && Number.isFinite(value));
    const bestDiff = Math.min(...prices.map((value) => Math.abs(value - saxoPrice)), Number.POSITIVE_INFINITY);
    if (Number.isFinite(bestDiff)) score += Math.max(0, 20 - bestDiff * 100);
  }
  if (isSaxoPositionFormallySaved(match.simulation)) score += 50;
  if ((match.simulation.optionEntryExecutions ?? []).some((execution) => execution.legId === match.leg.id)) score += 10;
  return score;
}

function normalizeSaxoPanelSymbol(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9.]/g, "");
}

function normalizeSaxoPanelDate(value: string): string {
  return value.replace(/\//g, "-").slice(0, 10);
}

function getStockSettlementStateReason(simulation: TradeSimulation): string | undefined {
  return describeStockSettlementPendingReason(simulation.stockSettlement);
}

export function createHistoryReflectionStates(
  endpoints: SaxoHistoryDiscoveryEndpoint[],
  simulations: TradeSimulation[],
  reflectedHistoryIds: string[],
  ignoredHistoryIds: string[],
  stockTransfers: StockTransferEvent[],
): Record<string, HistoryReflectionState> {
  const states: Record<string, HistoryReflectionState> = {};
  const items = endpoints.flatMap((endpoint) => endpoint.items ?? []);
  for (const item of items) {
    const historyKeys = getSaxoHistoryCandidateKeys(item);
    const hasIgnoredKey = historyKeys.some((key) => ignoredHistoryIds.includes(key));
    const hasReflectedKey = historyKeys.some((key) => reflectedHistoryIds.includes(key));
    if (hasIgnoredKey) {
      states[item.id] = { status: "ignored" };
      continue;
    }
    const target = getSaxoHistoryCandidateTargetForSimulations(item, simulations);
    if (target === "unknown") {
      states[item.id] = hasReflectedKey
        ? { status: "broken", target, reason: "過去の作成済みフラグはありますが、建玉開始か決済かを判定できないため候補実体を作成できません。" }
        : { status: "none" };
      continue;
    }
    const entryRecords = target === "entry"
      ? simulations.flatMap((simulation) =>
          simulation.optionLegs.flatMap((leg) =>
            (simulation.optionEntryExecutions ?? []).map((execution) => ({ simulation, leg, execution })),
          ),
        ).filter(({ simulation, leg, execution }) =>
          (execution.historyCandidateIds ?? []).some((candidateId) => historyKeys.includes(candidateId)) ||
          isSaxoHistoryMatchingEntryExecution(simulation, leg, execution, item),
        )
      : undefined;
    if (entryRecords && entryRecords.length > 0) {
      const entryRecord =
        entryRecords.find((record) => record.execution.confirmed) ??
        // An open parent has already passed the application's formal entry
        // transition. Historical, unconfirmed helper executions attached to
        // that parent must not reopen its old Saxo entry as a 3-A task.
        entryRecords.find((record) => isFormalSimulationEntry(record.simulation)) ??
        entryRecords[0];
      states[item.id] = {
        status: entryRecord.execution.confirmed || isFormalSimulationEntry(entryRecord.simulation) ? "official" : "candidate",
        simulationId: entryRecord.simulation.id,
        recordId: entryRecord.execution.id,
        target,
      };
      continue;
    }
    // Older formal simulations can predate persistent Saxo history keys. Do
    // not revive those saved entries solely because their former array-index
    // key was discarded during migration. This is intentionally limited to a
    // unique, already-open simulation with a complete semantic execution
    // shape; pending 3-A drafts remain actionable.
    const legacyFormalEntryRecords = target === "entry"
      ? findLegacyFormalEntryRecords(simulations, item)
      : [];
    if (legacyFormalEntryRecords.length === 1) {
      const record = legacyFormalEntryRecords[0];
      states[item.id] = {
        status: "official",
        simulationId: record.simulation.id,
        recordId: record.recordId,
        target,
      };
      continue;
    }
    const closeRecord = target === "close"
      ? simulations.flatMap((simulation) =>
          simulation.optionLegs.flatMap((leg) =>
            (simulation.optionCloseExecutions ?? []).map((execution) => ({ simulation, leg, execution })),
          ),
        ).find(({ simulation, leg, execution }) =>
          historyKeys.includes(execution.sourceCandidateId ?? "") ||
          historyKeys.includes(execution.sourceTradeId ?? "") ||
          isSaxoHistoryMatchingCloseExecution(simulation, leg, execution, item),
        )
      : undefined;
    if (closeRecord) {
      if (closeRecord.execution.confirmationStatus === "ignored") {
        states[item.id] = { status: "none" };
      } else if (closeRecord.execution.confirmationStatus === "invalid") {
        states[item.id] = {
          status: "broken",
          target,
          reason: closeRecord.execution.invalidReason ?? "決済実績候補はありますが、対象建玉または元履歴との照合に失敗しています。",
        };
      } else {
        states[item.id] = {
          status: closeRecord.execution.confirmed ? "official" : "candidate",
          simulationId: closeRecord.simulation.id,
          recordId: closeRecord.execution.id,
          target,
        };
      }
      continue;
    }
    const assignmentRecord = target === "assignment"
      ? simulations.find((simulation) => {
          const acquisition = simulation.stockAcquisition;
          if (!acquisition?.enabled) return false;
          return (
            historyKeys.includes(acquisition.sourceCandidateId ?? "") ||
            historyKeys.includes(acquisition.sourceTradeId ?? "") ||
            isSaxoHistoryMatchingStockAcquisition(simulation, acquisition, item)
          );
        })
      : undefined;
    if (assignmentRecord?.stockAcquisition) {
      const assignmentWorkflow = getAssignmentWorkflowState(assignmentRecord, stockTransfers);
      if (assignmentRecord.stockAcquisition.confirmationStatus === "ignored") {
        states[item.id] = { status: "none" };
      } else if (assignmentRecord.stockAcquisition.confirmationStatus === "invalid") {
        states[item.id] = {
          status: "broken",
          target,
          reason: "現物株取得候補はありますが、元Saxo履歴または対象建玉との照合に失敗しています。",
        };
      } else {
        states[item.id] = {
          status: assignmentWorkflow.completed ? "official" : "candidate",
          simulationId: assignmentRecord.id,
          recordId: assignmentRecord.stockAcquisition.sourceCandidateId ?? assignmentRecord.stockAcquisition.sourceTradeId ?? assignmentRecord.id,
          target,
          assignmentCompleted: assignmentWorkflow.completed,
          assignmentTransferred: assignmentWorkflow.transferred,
        };
      }
      continue;
    }
    const stockSettlementRecord = target === "stock_settlement"
      ? simulations.find((simulation) => {
          const settlement = normalizeStockSettlement(simulation.stockSettlement);
          if (!settlement?.enabled) return false;
          const settlementHistoryKeys = getStockSettlementHistoryKeys(settlement);
          return settlementHistoryKeys.length > 0 && historyKeys.some((key) => key && settlementHistoryKeys.includes(key));
        })
      : undefined;
    if (stockSettlementRecord?.stockSettlement) {
      const settlement = normalizeStockSettlement(stockSettlementRecord.stockSettlement);
      if (settlement?.completionStatus === "conflict") {
        states[item.id] = {
          status: "broken",
          target,
          reason: settlement.invalidReason ?? "株式譲渡候補はありますが、保存済み記録の照合に失敗しています。",
        };
      } else {
        states[item.id] = {
          status: isConfirmedStockSettlement(settlement) ? "official" : "candidate",
          simulationId: stockSettlementRecord.id,
          recordId: settlement?.sourceCandidateId ?? settlement?.sourceTradeId ?? stockSettlementRecord.id,
          target,
        };
      }
      continue;
    }
    states[item.id] = hasReflectedKey
      ? { status: "broken", target, reason: "作成済みフラグだけが残っており、対応する反映候補または正式保存済み実績が見つかりません。" }
      : { status: "none" };
  }
  return states;
}

type LegacyFormalEntryRecord = {
  simulation: TradeSimulation;
  recordId: string;
};

/**
 * Recognizes only a uniquely matching formal open position after the legacy
 * response-index migration. It never promotes an entry-confirmation draft.
 */
export function findLegacyFormalEntryRecords(
  simulations: TradeSimulation[],
  item: SaxoHistoryDiscoveryItem,
): LegacyFormalEntryRecord[] {
  if (item.price === undefined || item.quantity === undefined || !item.tradeDate) return [];
  const itemTradeDate = item.tradeDate;
  return simulations.flatMap((simulation) => {
    if (!isFormalSimulationEntry(simulation)) return [];
    return simulation.optionLegs.flatMap((leg) => {
      if (!isSaxoHistoryMatchingEntryLegWithAccount(simulation, leg, item)) return [];
      if (!Number.isFinite(leg.premiumUSD) || Math.abs(leg.premiumUSD - item.price!) > 0.0001) return [];
      const entries = (simulation.optionEntryExecutions ?? []).filter((execution) => execution.legId === leg.id);
      const confirmed = entries.filter((execution) => execution.confirmed);
      // `status: open` is the formal parent transition. Older saved records
      // may retain an unconfirmed helper execution, but are not 3-A drafts.
      const candidateDates = new Set([
        simulation.entryDate,
        ...confirmed.flatMap((execution) => [execution.tradeDate, execution.sourceTradeDate, execution.canonicalTradeDate]),
      ].filter((value): value is string => Boolean(value)).map(normalizeSaxoPanelDate));
      if (!candidateDates.has(normalizeSaxoPanelDate(itemTradeDate))) return [];
      return [{ simulation, recordId: confirmed[0]?.id ?? `legacy-entry:${leg.id}` }];
    });
  });
}

function isFormalSimulationEntry(simulation: TradeSimulation): boolean {
  return simulation.status !== "planned" && simulation.status !== "entry_confirmation";
}

function isSaxoHistoryMatchingEntryLegWithAccount(
  simulation: TradeSimulation,
  leg: TradeSimulation["optionLegs"][number],
  item: SaxoHistoryDiscoveryItem,
): boolean {
  if (!isSaxoHistoryMatchingOptionLeg(simulation, leg, item, "entry")) return false;
  const expectedAccountKey = leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey;
  return Boolean(
    (item.accountCode && simulation.accountCode && item.accountCode === simulation.accountCode) ||
      (item.accountKey && expectedAccountKey && (
        item.accountKey === expectedAccountKey || item.accountKey === maskSaxoIdentifier(expectedAccountKey)
      )),
  );
}

function getAssignmentWorkflowState(
  simulation: TradeSimulation,
  stockTransfers: StockTransferEvent[],
): { completed: boolean; transferred: boolean } {
  const acquisition = simulation.stockAcquisition;
  const transferred = Boolean(findStockTransferForSimulation(simulation, stockTransfers));
  const completed =
    !isPendingSaxoStockAcquisition(simulation) && (transferred ||
    acquisition?.confirmationStatus === "confirmed" ||
    isStockAcquisitionRequiredFieldsComplete(simulation));
  return { completed, transferred };
}

function isStockAcquisitionRequiredFieldsComplete(simulation: TradeSimulation): boolean {
  const acquisition = simulation.stockAcquisition;
  return Boolean(
    simulation.status === "assigned" &&
      acquisition?.enabled &&
      Number.isFinite(acquisition.shares) &&
      acquisition.shares > 0 &&
      Number.isFinite(acquisition.priceUSD) &&
      acquisition.priceUSD > 0,
  );
}

function findStockTransferForSimulation(
  simulation: TradeSimulation,
  stockTransfers: StockTransferEvent[],
): StockTransferEvent | undefined {
  const shares = simulation.stockPosition?.shares ?? simulation.stockAcquisition?.shares ?? 0;
  if (shares <= 0) return undefined;
  return stockTransfers.find(
    (transfer) =>
      transfer.sourceSimulationId === simulation.id &&
      transfer.toAccountCode === "N" &&
      Math.abs(transfer.shares - shares) <= 0.0001,
  );
}

function getRecordedStockTransferForPosition(
  position: SaxoApiPositionSnapshot,
  simulations: TradeSimulation[],
  stockTransfers: StockTransferEvent[],
): StockTransferEvent | undefined {
  const matches = findPnTransferSourceSimulations(position, simulations);
  const transferShares = getSaxoStockShares(position);
  if (transferShares <= 0) return undefined;
  return matches
    .map((simulation) =>
      stockTransfers.find(
        (transfer) =>
          transfer.sourceSimulationId === simulation.id &&
          transfer.toAccountCode === "N" &&
          Math.abs(transfer.shares - transferShares) <= 0.0001,
      ),
    )
    .find((transfer): transfer is StockTransferEvent => Boolean(transfer));
}

function isCompletedAssignmentReflection(state: HistoryReflectionState | undefined): boolean {
  if (!state || (state.status !== "candidate" && state.status !== "official")) return false;
  return state.target === "assignment" && (state.assignmentCompleted === true || state.status === "official");
}

function isTransferredAssignmentReflection(state: HistoryReflectionState | undefined): boolean {
  if (!state || (state.status !== "candidate" && state.status !== "official")) return false;
  return state.target === "assignment" && state.assignmentTransferred === true;
}

export function createReflectionSummary({
  mappedSnapshots,
  accountInputs,
  positionRows,
  simulations,
  stockTransfers,
  orders,
  historyEndpoints,
  historyReflectionStates,
  spreadCandidates = [],
  spreadIssues = [],
  spreadPositionIds = new Set<string>(),
  holdingConnected = false,
  viewedStockIdentities = [],
  fetchState = "complete",
}: {
  mappedSnapshots: Array<{ accountCode: SaxoAccountCode; mapping?: SaxoAccountMapping; snapshot?: SaxoApiAccountSnapshot }>;
  accountInputs: AccountInputs;
  positionRows: SaxoPositionReconciliationRow[];
  simulations: TradeSimulation[];
  stockTransfers: StockTransferEvent[];
  orders: SaxoApiOrderSnapshot[];
  historyEndpoints: SaxoHistoryDiscoveryEndpoint[];
  historyReflectionStates: Record<string, HistoryReflectionState>;
  spreadCandidates?: StrategyCandidate[];
  spreadIssues?: SpreadImportIssue[];
  spreadPositionIds?: Set<string>;
  holdingConnected?: boolean;
  viewedStockIdentities?: string[];
  fetchState?: "not_fetched" | "partial" | "complete";
}): ReflectionSummary {
  const accountLines = mappedSnapshots.map(({ accountCode, mapping, snapshot }) => {
    if (!mapping) {
      return {
        key: accountCode,
        label: `${accountCode}口座残高`,
        detail: "先にSaxo口座の割り当てが必要です。P/N口座を割り当てるまで、残高・建玉・履歴は正式反映できません。",
        actionable: true,
        actionLabel: "Saxo口座の割り当てへ",
        target: "mapping" as const,
      };
    }
    const rows = snapshot ? createSaxoAccountDiffRows(accountInputs[accountCode], snapshot) : [];
    const changed = rows.filter((row) => row.status === "changed").length;
    const missing = rows.filter((row) => row.status === "missing").length;
    return {
      key: accountCode,
      label: `${accountCode}口座残高`,
      detail: snapshot ? (changed > 0 ? `差分${changed}件` : missing > 0 ? `未取得${missing}件` : "差分なし") : "未取得",
      actionable: changed > 0,
      actionLabel: "確認して反映",
      target: "snapshot" as const,
    };
  });
  const stockTransferCandidateRows = positionRows.filter((row) => row.position?.kind === "stock" && (row.position.accountAssignment === "P" || row.position.accountAssignment === "N"));
  const allPositions = positionRows.flatMap(row => row.position ? [row.position] : []);
  const optionalStocks = stockTransferCandidateRows.filter(row => { const identity = row.position && stockObservationIdentity(row.position); return Boolean(holdingConnected && identity && allPositions.filter(p => stockObservationIdentity(p) === identity).length === 1); });
  const nextStock = optionalStocks.find(row => row.position && !viewedStockIdentities.includes(stockObservationIdentity(row.position)!));
  const pendingStockTransferCandidateRows = stockTransferCandidateRows.filter(row => !optionalStocks.includes(row) && row.position && !getRecordedStockTransferForPosition(row.position, simulations, stockTransfers));
  const recordedStockTransferCandidateRows = stockTransferCandidateRows.filter(
    (row) => row.position && getRecordedStockTransferForPosition(row.position, simulations, stockTransfers),
  );
  const regularPositionRows = positionRows.filter((row) => !stockTransferCandidateRows.includes(row) && (!row.position || !spreadPositionIds.has(row.position.id)));
  const stockTransferCandidates = pendingStockTransferCandidateRows.filter((row) =>
    row.position ? findPnTransferSourceSimulations(row.position, simulations).length > 0 : false,
  ).length;
  const newPositions = regularPositionRows.filter((row) => row.status === "app_missing").length;
  const matchedPositions = regularPositionRows.filter((row) => row.status === "matched").length;
  const unknownPositions = regularPositionRows.filter((row) => row.status === "unknown" || row.status === "quantity_diff" || row.status === "price_diff").length;
  const orderPositions = positionRows.flatMap(row => row.position ? [row.position] : []);
  const coveredCallOpenOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, orderPositions) === "covered_call_open").length;
  const explicitExitOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, orderPositions) === "exit_explicit").length;
  const matchedExitCandidates = orders.filter((order) => getSaxoOrderDisplayCategory(order, orderPositions) === "exit_matched").length;
  const inactiveOrders = orders.filter((order) => getSaxoOrderDisplayCategory(order, orderPositions) === "inactive").length;
  // A working broker order is information, not an unfinished application
  // task. It must not inflate reflection-pending or become the next required
  // action merely because it has not been viewed in this app.
  const informationalOrderReviews = getSaxoExitOrderReviews(simulations, orders);
  const orderActions: SaxoExitOrderReview[] = [];
  const historyItems = historyEndpoints.flatMap((endpoint) => endpoint.items ?? []);
  const resolveHistoryTarget = (item: SaxoHistoryDiscoveryItem) => getSaxoHistoryCandidateTargetForSimulations(item, simulations);
  const entryCandidates = historyItems.filter((item) => resolveHistoryTarget(item) === "entry").length;
  const closeCandidates = historyItems.filter((item) => resolveHistoryTarget(item) === "close").length;
  const assignmentCandidates = historyItems.filter((item) => resolveHistoryTarget(item) === "assignment").length;
  const stockSettlementCandidates = historyItems.filter((item) => resolveHistoryTarget(item) === "stock_settlement").length;
  const unknownHistoryCandidates = historyItems.filter((item) => resolveHistoryTarget(item) === "unknown").length;
  const actionableHistoryItems = historyItems.filter((item) => resolveHistoryTarget(item) !== "unknown");
  const newCreatableHistoryItems = actionableHistoryItems.filter((item) => {
    const target = resolveHistoryTarget(item);
    const state = historyReflectionStates[item.id] ?? { status: "none" as const };
    return isUserCreatableHistoryItem({ item, target, state, simulations, historyItems });
  });
  const rawHistoryActions: HistorySummaryAction[] = historyItems
    .map((item): HistorySummaryAction | undefined => {
      const target = resolveHistoryTarget(item);
      const state = historyReflectionStates[item.id] ?? { status: "none" as const };
      // Unknown audit rows are diagnostics, not work.  Keeping this as a pure
      // view decision avoids creating hundreds of ignored local records.
      if (target === "unknown") return undefined;
      // A diagnostic without a dedicated resolution surface is never a
      // pending action.  It remains available only under settings/diagnostics.
      if (item.duplicateResolution) return undefined;
      if (target === "close" && !isSaxoHistoryAutoCreatableClose(item)) return undefined;
      if (state.status === "candidate") {
        const stockSettlementSimulation =
          target === "stock_settlement"
            ? simulations.find((simulation) => simulation.id === state.simulationId)
            : undefined;
        const stockSettlementReason = stockSettlementSimulation ? getStockSettlementStateReason(stockSettlementSimulation) : undefined;
        return { item, target, mode: "return" as const, reason: stockSettlementReason };
      }
      if (isUserCreatableHistoryItem({ item, target, state, simulations, historyItems })) return { item, target, mode: "create" as const };
      return undefined;
    })
    .filter((action): action is HistorySummaryAction => Boolean(action));
  const spreadCloseGroups = new Map<string, Array<HistorySummaryAction & { mode: "create" | "return" }>>();
  for (const action of rawHistoryActions) {
    if (action.target !== "close" || action.mode === "review") continue;
    const match = resolveSaxoHistoryOptionLegMatch(simulations, action.item, "close", undefined, { allowCloseAccountMismatch: true });
    if (!match || !isManagedTwoLegStrategy(match.simulation)) continue;
    const group = spreadCloseGroups.get(match.simulation.id) ?? [];
    group.push(action as HistorySummaryAction & { mode: "create" | "return" });
    spreadCloseGroups.set(match.simulation.id, group);
  }
  const groupedHistoryIds = new Set(Array.from(spreadCloseGroups.values()).flatMap((actions) => actions.map((action) => action.item.id)));
  const spreadCloseBatchActions: HistorySummaryAction[] = Array.from(spreadCloseGroups.entries()).map(([simulationId, actions]) => {
    const representative = actions.find((action) => action.mode === "create") ?? actions[0];
    return { ...representative, spreadCloseBatch: { simulationId, strategyLabel: getStrategyLabel(simulations.find((simulation) => simulation.id === simulationId)?.strategyType ?? "custom"), actions: actions.map(({ item, mode }) => ({ item, mode })) } };
  });
  const historyActions: HistorySummaryAction[] = [
    ...spreadCloseBatchActions,
    ...rawHistoryActions.filter((action) => !groupedHistoryIds.has(action.item.id)),
  ];
  const recoveryHistoryItems = actionableHistoryItems.filter((item) => historyReflectionStates[item.id]?.status === "broken");
  const reflectedHistoryCount = actionableHistoryItems.filter((item) => {
    const state = historyReflectionStates[item.id];
    return state?.status === "candidate" || state?.status === "official";
  }).length;
  const officialHistoryCount = actionableHistoryItems.filter((item) => historyReflectionStates[item.id]?.status === "official").length;
  const pendingHistoryConfirmationCount = actionableHistoryItems.filter((item) => historyReflectionStates[item.id]?.status === "candidate").length;
  const createNeededHistoryCount = newCreatableHistoryItems.length;
  const reviewHistoryCount = historyActions.filter((action) => action.mode === "review").length;
  const historyRequiredCount = historyActions.length;
  const allHistoryReflected = actionableHistoryItems.length > 0 && reflectedHistoryCount === actionableHistoryItems.length && pendingHistoryConfirmationCount === 0;
  const anyHistoryReflected = reflectedHistoryCount > 0;
  const orderActionable = orderActions.length > 0;
  const historyActionable = historyRequiredCount > 0;
  const spreadRequiredCount = spreadCandidates.length;
  const hasNewPositionCandidates = newPositions > 0 || spreadRequiredCount > 0;
  const positionNeedsAction = newPositions > 0 || unknownPositions > 0 || pendingStockTransferCandidateRows.length > 0 || spreadRequiredCount > 0;
  const positionHasOptionalReview = matchedPositions > 0 || recordedStockTransferCandidateRows.length > 0 || positionRows.length > 0;
  const positionActionable = positionNeedsAction;
  const historyIsSupplemental = positionNeedsAction && historyItems.length > 0;
  const accountActionCount = accountLines.filter((line) => line.actionable).length;
  const positionRequiredCount = newPositions + unknownPositions + pendingStockTransferCandidateRows.length + spreadRequiredCount;
  const requiredActionCount = accountActionCount + positionRequiredCount + historyRequiredCount + orderActions.length;
  const unresolvedMapping = accountLines.find(line => line.actionable && line.target === "mapping");
  const primaryAction: ReflectionPendingAction | undefined = unresolvedMapping
    ? { kind: "account", accountCode: unresolvedMapping.key as SaxoAccountCode, target: "mapping", label: `${unresolvedMapping.key}口座の割り当てを確認`, actionLabel: `${unresolvedMapping.key}口座の割り当てを確認へ` }
    : spreadCandidates[0]
    ? { kind: "spread", label: `${spreadCandidates[0].fills[0].contract.ticker} ${getStrategyLabel(spreadCandidates[0].strategyType ?? "custom")}の2脚を確認`, actionLabel: `${spreadCandidates[0].fills[0].contract.ticker} ${getStrategyLabel(spreadCandidates[0].strategyType ?? "custom")}：2脚を確認` }
    : hasNewPositionCandidates
    ? { kind: "position", label: "建玉候補を確認", actionLabel: "建玉候補を確認して反映へ" }
    : positionNeedsAction
      ? { kind: "position", label: "建玉照合を確認", actionLabel: "建玉照合を確認へ" }
      : orderActions[0]
        ? {
            kind: "order",
            action: orderActions[0],
            label: `${orderActions[0].ticker}の${orderActions[0].takeProfitOrder && orderActions[0].upperExitOrder ? "OCO出口注文" : "Saxo決済注文"}を確認`,
            actionLabel: `${orderActions[0].ticker}の出口ルールを確認`,
          }
        : historyActions[0]
          ? {
              kind: "history",
              action: historyActions[0],
              label: historyActions[0].spreadCloseBatch ? `${historyActions[0].item.symbol ?? "対象銘柄"}の${historyActions[0].spreadCloseBatch.strategyLabel ?? "2脚戦略"}を確認` : `${historyActions[0].item.symbol ?? "履歴候補"}の履歴候補を確認`,
              actionLabel: historyActions[0].spreadCloseBatch ? `${historyActions[0].item.symbol ?? "対象銘柄"}の2脚の決済内容を確認する` : historyActions[0].mode === "return" ? "履歴候補の確認へ戻る" : "履歴候補を確認して反映へ",
            }
          : nextStock?.position
            ? { kind: "stock_observation", identity: stockObservationIdentity(nextStock.position)!, label: `${nextStock.position.symbol}の現在保有を確認`, actionLabel: `${nextStock.position.symbol}の現在保有を確認` }
          : accountLines.find((line) => line.actionable)
            ? (() => {
                const line = accountLines.find((item) => item.actionable)!;
                return {
                  kind: "account" as const,
                  accountCode: line.key as SaxoAccountCode,
                  target: line.target,
                  label: line.target === "snapshot" ? `${line.key}口座の残高差分を確認` : `${line.key}口座の割り当てを確認`,
                  actionLabel: line.target === "snapshot" ? `${line.key}口座の差分を確認して反映へ` : `${line.key}口座の割り当てを確認へ`,
                };
              })()
            : fetchState !== "complete" ? { kind: "fetch", label: fetchState === "not_fetched" ? "まだ取得していません" : "未取得の情報を確認", actionLabel: "まとめて取得" } : undefined;
  const progress = requiredActionCount === 0 && fetchState !== "complete" && !nextStock
    ? { location: fetchState === "not_fetched" ? "まだ取得していません" : "一部取得済み", next: "まとめて取得して確認", remaining: fetchState === "not_fetched" ? "取得前" : "取得済み範囲の反映待ち0件・未取得あり" }
    : requiredActionCount === 0 && optionalStocks.length > 0
    ? { location: "現在保有を取得", next: nextStock?.position ? `${nextStock.position.symbol}の現在保有を確認` : "取得経緯の確認は保留できます", remaining: `取得経緯の確認 ${optionalStocks.length}件（保留可）` }
    : requiredActionCount === 0
    ? {
        location: "Saxo取得・照合完了",
        next: "今回の確認は完了しました",
        remaining: "0操作",
      }
    : primaryAction
      ? {
          location: "Saxo取得完了",
          next: primaryAction.label,
          remaining: `必要な確認 ${requiredActionCount}件${optionalStocks.length ? ` / 取得経緯 ${optionalStocks.length}件（保留可）` : ""}`,
        }
      : {
          location: "Saxo取得完了",
          next: "確認対象を解決できません",
          remaining: `${requiredActionCount}操作`,
        };
  const nextActionDetail = primaryAction?.kind === "fetch" ? "まだ取得していない情報があります。まとめて取得してから確認してください。"
    : primaryAction?.kind === "stock_observation" ? "まず現在保有を表示します。残高更新や過去の取得記録の確認は別の操作です。取得経緯は保留できます。"
    : primaryAction?.kind === "account" && primaryAction.target === "snapshot" ? "次は口座残高の差分を確認してください。保存するまでは残高は変わりません。"
    : spreadIssues.length > 0
    ? `新規スプレッド追加の判定待ち${spreadIssues.length}件。現在保有の表示と保存済み建玉の閲覧・管理は利用できます。新規追加する場合に不足情報を確認してください。`
    : spreadCandidates.length > 0
    ? `次は2脚戦略候補を確認: 2脚の取得済み約定と費用を確認してから、1つの戦略として反映します。`
    : hasNewPositionCandidates
    ? `次は建玉候補を反映: 建玉候補を開き、各候補の「建玉入力へ下書き反映」を押してください。履歴候補は建玉反映後の補完確認です。`
    : positionNeedsAction
      ? "次は建玉候補を確認: 既存建玉との照合を確認してください。現物株の取得経緯は別途確認できます。"
      : orderActionable
        ? "次はSaxo出口注文を確認: 注文内容をアプリ内の出口ルールとして確認します。Saxo側の注文は変更しません。"
      : historyActionable
        ? "次は履歴候補を確認: 建玉候補の未処理がなければ、決済実績・権利行使・株式譲渡候補を確認してください。"
        : "今回の取得で追加処理はありません。必要な場合だけ、照合済みの建玉や反映済み履歴を任意確認してください。";
  return {
    fetchState,
    stockOptionalCount: optionalStocks.length,
    accountLines,
    positionLine: {
      detail:
        positionRows.length === 0
          ? "未取得"
          : stockTransferCandidateRows.length > 0
            ? `現在保有の観測${optionalStocks.length}件（取得経緯は保留可）${pendingStockTransferCandidateRows.length ? ` / 現物の照合待ち${pendingStockTransferCandidateRows.length}件` : ""}${regularPositionRows.length ? ` / 通常建玉候補${regularPositionRows.length}件` : ""}`
            : `新規${newPositions}件 / 2脚戦略候補${spreadRequiredCount}件 / 既存候補${matchedPositions}件 / 要確認${unknownPositions}件${spreadIssues.length ? ` / 新規スプレッド追加の判定待ち${spreadIssues.length}件` : ""}`,
      actionable: positionActionable,
      actionLabel: hasNewPositionCandidates
        ? "建玉候補を確認して反映"
        : positionNeedsAction
          ? "建玉照合を確認"
          : "建玉照合を確認",
      tone: hasNewPositionCandidates ? "primary" : positionNeedsAction ? undefined : "muted",
    },
    orderLine: {
      detail:
        orders.length === 0
          ? "0件"
          : informationalOrderReviews.length > 0
            ? `未約定の決済注文${informationalOrderReviews.length}件（任意確認） / 未約定C売り${coveredCallOpenOrders}件 / 明示決済${explicitExitOrders}件 / 保有照合候補${matchedExitCandidates}件`
            : `未約定C売り${coveredCallOpenOrders}件 / 明示決済${explicitExitOrders}件 / 保有照合候補${matchedExitCandidates}件 / 取消・失効${inactiveOrders}件`,
      actionable: orderActionable,
      actionLabel: "Saxoの注文を見る（任意）",
    },
    orderActions,
    historyLine: {
      detail:
        historyItems.length === 0
          ? "未取得または0件"
          : reviewHistoryCount > 0
            ? `要確認${reviewHistoryCount}件 / 確認待ち${pendingHistoryConfirmationCount}件 / 追加で作成が必要${createNeededHistoryCount}件`
          : allHistoryReflected
            ? `反映済み${officialHistoryCount}件 / 対象外または確認不要${unknownHistoryCandidates}件 / 追加で作成が必要0件`
            : pendingHistoryConfirmationCount > 0 || anyHistoryReflected
              ? `確認待ち${pendingHistoryConfirmationCount}件 / 反映済み${officialHistoryCount}件 / 追加で作成が必要${createNeededHistoryCount}件`
              : createNeededHistoryCount > 0
                ? `建玉${entryCandidates}件 / 決済${closeCandidates}件 / 権利行使${assignmentCandidates}件 / 株式譲渡${stockSettlementCandidates}件 / 追加で作成が必要${createNeededHistoryCount}件`
                : "今回処理する候補はありません",
      actionable: historyActionable,
      actionLabel: historyActionable
        ? reviewHistoryCount > 0
          ? "監査用の復旧候補を確認"
          : "履歴候補一覧を見る"
        : "履歴候補は確認済み",
    },
    historyActions,
    nextActionDetail,
    hasNewPositionCandidates,
    historyIsSupplemental,
    requiredActionCount,
    hasPending: requiredActionCount > 0,
    progress,
    primaryAction,
  };
}

function loadMappings(): SaxoAccountMapping[] {
  if (typeof window === "undefined") return [];
  const raw = window.localStorage.getItem(SAXO_MAPPING_STORAGE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as SaxoAccountMapping[];
  } catch {
    return [];
  }
}

function saveMappings(mappings: SaxoAccountMapping[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_MAPPING_STORAGE_KEY, JSON.stringify(mappings));
}

export function enrichHistoryEndpointsWithAccountMappings(
  endpoints: SaxoHistoryDiscoveryEndpoint[],
  mappings: SaxoAccountMapping[],
): SaxoHistoryDiscoveryEndpoint[] {
  return endpoints.map((endpoint) => ({
    ...endpoint,
    items: endpoint.items?.map((item) => {
      const mapping = mappings.find(
        (candidate) =>
          candidate.confirmedByUser &&
          (
            (Boolean(item.accountKey) && (candidate.accountKey === item.accountKey || maskSaxoIdentifier(candidate.accountKey) === item.accountKey)) ||
            (Boolean(item.accountId && candidate.accountId) && (candidate.accountId === item.accountId || maskSaxoIdentifier(candidate.accountId) === item.accountId))
            || (Boolean(item.accountNumber && candidate.accountNumber) && (candidate.accountNumber === item.accountNumber || maskSaxoIdentifier(candidate.accountNumber) === item.accountNumber))
          ),
      );
      if (!mapping || (mapping.mappedCode !== "P" && mapping.mappedCode !== "N")) return item;
      return { ...item, accountCode: mapping.mappedCode };
    }),
  }));
}

export function sanitizePersistedSaxoHistoryKeys(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(new Set(values.filter((item): item is string => typeof item === "string" && !isSaxoHistoryEphemeralInstanceKey(item))));
}

function loadReflectedHistoryIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = window.localStorage.getItem(SAXO_REFLECTED_HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return sanitizePersistedSaxoHistoryKeys(parsed);
  } catch {
    return [];
  }
}

function saveReflectedHistoryIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_REFLECTED_HISTORY_KEY, JSON.stringify(ids));
}

function loadIgnoredHistoryIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = window.localStorage.getItem(SAXO_IGNORED_HISTORY_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return sanitizePersistedSaxoHistoryKeys(parsed);
  } catch {
    return [];
  }
}

function saveIgnoredHistoryIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_IGNORED_HISTORY_KEY, JSON.stringify(ids));
}

function loadDraftedPositionIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = window.localStorage.getItem(SAXO_DRAFTED_POSITION_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function saveDraftedPositionIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_DRAFTED_POSITION_KEY, JSON.stringify(ids));
}

function loadLinkedPositionIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = window.localStorage.getItem(SAXO_LINKED_POSITION_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function saveLinkedPositionIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_LINKED_POSITION_KEY, JSON.stringify(ids));
}

function loadLinkedPositionTargets(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const raw = window.localStorage.getItem(SAXO_LINKED_POSITION_TARGET_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[0] === "string" && typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

function saveLinkedPositionTargets(targets: Record<string, string>): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SAXO_LINKED_POSITION_TARGET_KEY, JSON.stringify(targets));
}

function isSaxoNotConnectedError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("401") || lower.includes("not_connected") || message.includes("Saxo接続が必要") || message.includes("未接続");
}

function shouldShowAccountByDefault(account: SaxoApiAccount, mappedCode: SaxoMappedCode): boolean {
  if (mappedCode === "P" || mappedCode === "N") return true;
  if (mappedCode === "ignore") return false;
  const name = `${account.displayName ?? ""} ${account.accountId ?? ""}`.toLowerCase();
  if (name.includes("option")) return true;
  if (name.includes("cfd") || name.includes("fx") || name.includes("cash equities") || name.includes("commodity")) return false;
  return false;
}

function maskDisplayName(displayName?: string, accountId?: string, accountKey?: string): string {
  if (displayName && displayName !== accountId && displayName !== accountKey) return displayName;
  return maskSaxoIdentifier(accountId ?? accountKey);
}
