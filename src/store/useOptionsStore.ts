import { create } from "zustand";
import { commitStrategyImport as commitStrategyLedgerImport, emptyStrategyLedger, materializeStrategyEntries, mergeStrategyViewUpdates, projectStrategyWorkspace, strategyContractState, strategyViewKey, type PreparedStrategyImport, type StrategyLedger } from "@/domain/strategyLedger";
import { getSaxoHistoryStableKey } from "@/features/saxo/saxoAccountSync";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { resolveCurrentStockWheel } from "@/domain/currentStockWheel";
import { ownerConfirmedAssignment } from "@/domain/ownerAssignment";
import { classifyVerticalSpreadLegs, getVerticalSpreadDefinition } from "@/domain/verticalSpread";
import type {
  AccountCashAdjustment,
  AccountState,
  AccountEnvironment,
  BrokerAccount,
  Currency,
  OptionCloseExecution,
  SaxoAccountCode,
  StockTransferEvent,
  TradeSimulation,
  WheelCycle,
  WheelEvent,
  WheelPhase,
} from "@/types/domain";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import { getCoveredCallRequiredShares } from "@/domain/coveredCallCoverage";
import { getDefaultExitOrderPlan, normalizeExitOrderPlan, normalizeExitOrderPlans } from "@/domain/exitOrderPlan";
import {
  calculateOptionCloseExecutionResults,
  normalizeOptionCloseExecutionsForStatus,
  sanitizeSaxoHistoryCloseExecutions,
} from "@/domain/optionCloseExecutions";
import { normalizeStockSettlement } from "@/domain/stockSettlementState";
import { addLocalDays, formatLocalDate } from "@/lib/date";
import {
  DEFAULT_N_OPTION_STANDARD_COMMISSION_USD,
  migrateNOptionEntryStandardCommissions,
  reconcileLegacyConfirmedOpeningDuplicates,
} from "@/domain/optionEntryExecutions";
import { finalizeSyntheticForwardParent } from "@/domain/compositeOptionPosition";
import {
  isNShortPutWheelSimulation,
  isOpenNShortPutWheelSimulation,
  reconcileWheelDerivedState,
} from "@/domain/wheelReconciliation";

export type WorkspaceMode = "demo" | "live";

const LEGACY_SIMULATIONS_KEY = "us-options-simulations";
const SIMULATIONS_KEY = "us-options-simulations-v2";
const WHEEL_KEY = "us-options-wheel-cycles-v2";
const WHEEL_EVENTS_KEY = "us-options-wheel-events-v2";
const STOCK_TRANSFERS_KEY = "us-options-stock-transfers-v2";
const SETTINGS_KEY = "us-options-settings";
const ACCOUNT_KEY = "us-options-account-snapshots-v2";

export const SAXO_ACCOUNTS: BrokerAccount[] = [
  {
    id: "saxo-p",
    broker: "SAXO_BANK_JP",
    accountCode: "P",
    displayName: "P: 外国株式等オプション（円建て / JPY決済）",
    baseCurrency: "JPY",
    settlementCurrency: "JPY",
    productType: "FOREIGN_STOCK_INDEX_OPTIONS",
  },
  {
    id: "saxo-n",
    broker: "SAXO_BANK_JP",
    accountCode: "N",
    displayName: "N: 外国株式等オプション（ドル建て / USD決済）",
    baseCurrency: "USD",
    settlementCurrency: "USD",
    productType: "FOREIGN_STOCK_INDEX_OPTIONS",
  },
];

export type AppSettings = {
  beginnerMode: boolean;
  defaultMarginBufferMultiplier: number;
  defaultNisaExpectedAnnualReturnPct: number;
  defaultNOptionCommissionUSD?: number;
};

export type AccountInputs = Record<SaxoAccountCode, AccountState>;

type WorkspaceImportData = {
  strategyLedger?: StrategyLedger;
  simulations: TradeSimulation[];
  accountStates?: AccountState[];
  wheelCycles?: WheelCycle[];
  wheelEvents?: WheelEvent[];
  stockTransfers?: StockTransferEvent[];
};

type OptionsStore = {
  strategyLedgersByWorkspace: Record<WorkspaceMode, StrategyLedger>;
  commitSpreadImport: (prepared: PreparedStrategyImport, requestRevision: number) => Promise<{ strategyId?: string; reasons?: string[] }>;
  ungroupSpread: (id: string) => { reason?: string };
  activeWorkspace: WorkspaceMode;
  simulationsByWorkspace: Record<WorkspaceMode, TradeSimulation[]>;
  wheelCyclesByWorkspace: Record<WorkspaceMode, WheelCycle[]>;
  wheelEventsByWorkspace: Record<WorkspaceMode, WheelEvent[]>;
  stockTransfersByWorkspace: Record<WorkspaceMode, StockTransferEvent[]>;
  accountInputsByWorkspace: Record<WorkspaceMode, AccountInputs>;
  selectedSimulationIds: Record<WorkspaceMode, string>;
  simulations: TradeSimulation[];
  wheelCycles: WheelCycle[];
  wheelEvents: WheelEvent[];
  stockTransfers: StockTransferEvent[];
  accountInputs: AccountInputs;
  settings: AppSettings;
  selectedSimulationId: string;
  switchWorkspace: (workspace: WorkspaceMode) => void;
  createSimulationFromTemplate: () => void;
  updateAccountState: (accountCode: SaxoAccountCode, accountInputs: Partial<AccountState>) => void;
  applyAccountCashAdjustment: (adjustment: AccountCashAdjustment) => void;
  upsertSimulation: (simulation: TradeSimulation) => void;
  commitSaxoAcquisition: (workspace: WorkspaceMode, expected: TradeSimulation, next: TradeSimulation, mode?: "owner_confirmed") => { ok: boolean; reason?: string };
  registerCurrentStockWheel: (position: SaxoApiPositionSnapshot, positions: SaxoApiPositionSnapshot[], coverage: string, connected: boolean) => {ok:boolean; cycleId?:string; reason?:string; existing?:boolean};
  commitSaxoSyntheticPosition: (workspace: WorkspaceMode, next: TradeSimulation) => { ok: boolean; reason?: string };
  commitSaxoSyntheticReview: (workspace: WorkspaceMode, expected: TradeSimulation, next: TradeSimulation) => { ok: boolean; reason?: string };
  /** One persistence transaction for read-only current-price previews. */
  applySimulationBatch: (simulations: TradeSimulation[]) => void;
  replaceWorkspaceData: (data: WorkspaceImportData) => void;
  deleteSimulation: (id: string) => void;
  selectSimulation: (id: string) => void;
  createWheelCycleFromSimulation: (simulation: TradeSimulation) => void;
  createStockTransferFromSimulation: (simulation: TradeSimulation) => void;
  createCoveredCallDraftFromWheelCycle: (cycleId: string) => string | undefined;
  linkCoveredCallToWheelCycle: (simulationId: string, cycleId?: string) => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
};

export const DEFAULT_BROKER_COMMISSION_USD = DEFAULT_N_OPTION_STANDARD_COMMISSION_USD;
export const DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT = 9;

function loadJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const raw = window.localStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(key === SIMULATIONS_KEY ? packStrategyEnvelope(value as Record<WorkspaceMode, TradeSimulation[]>, runtimeStrategyLedgers) : value));
}

let runtimeStrategyLedgers: Record<WorkspaceMode, StrategyLedger> = loadJson<{ strategyLedgers?: Record<WorkspaceMode, StrategyLedger> }>(SIMULATIONS_KEY, {}).strategyLedgers ?? { demo: emptyStrategyLedger(), live: emptyStrategyLedger() };
const bootStrategyLedgers: Record<WorkspaceMode, StrategyLedger> = JSON.parse(JSON.stringify(runtimeStrategyLedgers));

function stableWorkspaceJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (typeof input === "number" && !Number.isFinite(input)) return null;
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === "object") return Object.fromEntries(Object.keys(input as Record<string, unknown>).filter(key => (input as Record<string, unknown>)[key] !== undefined).sort().map(key => [key, normalize((input as Record<string, unknown>)[key])]));
    return input;
  };
  return JSON.stringify(normalize(value));
}
function canonicalWorkspaceSimulations(simulations: TradeSimulation[], workspace: WorkspaceMode, ledger: StrategyLedger): TradeSimulation[] {
  const migrated = workspace === "live" ? simulations.map(simulation => migrateStoredLiveSimulation(simulation)) : simulations;
  return hydrateStrategyRecords(migrated, ledger).map(simulation => normalizeSimulation(simulation, workspace));
}
export function packStrategyEnvelope(simulations: Record<WorkspaceMode, TradeSimulation[]>, ledgers: Record<WorkspaceMode, StrategyLedger>) {
  const strip = (items: TradeSimulation[]) => items.map(simulation => simulation.strategyGroupId ? { ...simulation, optionEntryExecutions: [] } : simulation);
  return { demo: strip(simulations.demo), live: strip(simulations.live), strategyLedgers: ledgers };
}
export function hydrateStrategyRecords(simulations: TradeSimulation[], ledger: StrategyLedger): TradeSimulation[] {
  return simulations.map(simulation => {
    if (!simulation.strategyGroupId) return simulation;
    const projected = materializeStrategyEntries(simulation.strategyGroupId, ledger, simulations);
    return { ...simulation, optionEntryExecutions: projected.entries, optionLegs: projected.legs.map(leg => ({ ...simulation.optionLegs.find(saved => saved.id === leg.id), ...leg })) };
  });
}

function getAccountCurrency(accountEnvironment: AccountEnvironment): Currency {
  return accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "USD" : "JPY";
}

function getAccountCode(accountEnvironment: AccountEnvironment): SaxoAccountCode {
  return accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "N" : "P";
}

function createDefaultAccountInputs(overrides?: Partial<Record<SaxoAccountCode, Partial<AccountState>>>): AccountInputs {
  const now = new Date().toISOString();
  return {
    P: {
      accountCode: "P",
      accountEnvironment: "PROD_P_JPY_SETTLEMENT",
      currency: "JPY",
      cashBalance: 0,
      marginUsagePercent: 0,
      updatedAt: now,
      ...(overrides?.P ?? {}),
      marginAvailable: overrides?.P?.marginAvailable ?? overrides?.P?.marginRequirement ?? 0,
      marginRequirement: undefined,
    },
    N: {
      accountCode: "N",
      accountEnvironment: "PROD_N_USD_SETTLEMENT",
      currency: "USD",
      cashBalance: 0,
      marginUsagePercent: 0,
      updatedAt: now,
      ...(overrides?.N ?? {}),
      marginAvailable: overrides?.N?.marginAvailable ?? overrides?.N?.marginRequirement ?? 0,
      marginRequirement: undefined,
    },
  };
}

function inferAccountEnvironment(simulation: TradeSimulation, workspace: WorkspaceMode): AccountEnvironment {
  if (workspace === "demo") return "DEMO_JPY_BASE";
  if (simulation.accountEnvironment) return simulation.accountEnvironment;
  return simulation.accountCode === "N" ? "PROD_N_USD_SETTLEMENT" : "PROD_P_JPY_SETTLEMENT";
}

export function normalizeSimulation(simulation: TradeSimulation, workspace: WorkspaceMode = "live"): TradeSimulation {
  const accountEnvironment = inferAccountEnvironment(simulation, workspace);
  const accountCode = getAccountCode(accountEnvironment);
  const accountCurrency = getAccountCurrency(accountEnvironment);
  const normalized: TradeSimulation = {
    ...simulation,
    accountCode,
    accountEnvironment,
    accountCurrency,
    referenceFxRateJPY: simulation.referenceFxRateJPY ?? simulation.fxRateJPY,
    brokerMarginUSD:
      simulation.brokerMarginUSD ??
      (accountEnvironment === "PROD_N_USD_SETTLEMENT" && simulation.fxRateJPY > 0 ? simulation.brokerMarginJPY / simulation.fxRateJPY : undefined),
  };
  const migrated = migrateNOptionEntryStandardCommissions(normalized);
  const exitOrderPlan = normalizeExitOrderPlan(migrated);
  const exitOrderPlans = normalizeExitOrderPlans({ ...normalized, exitOrderPlan });
  return finalizeSyntheticForwardParent(sanitizeSaxoHistoryCloseExecutions({
    ...migrated,
    stockSettlement: normalizeStockSettlement(migrated.stockSettlement),
    optionEntryExecutions: migrated.optionEntryExecutions ?? [],
    optionCloseExecutions: normalizeOptionCloseExecutionsForStatus(migrated.optionCloseExecutions, migrated.status),
    exitOrderPlan,
    exitOrderPlans,
    profitTakeRule: normalized.profitTakeRule ?? {
      enabled: exitOrderPlan.profitTakeEnabled,
      targetPremiumKeepPercent: exitOrderPlan.profitTakePremiumKeepPercent ?? 60,
      latestCloseDaysBeforeExpiry: exitOrderPlan.latestCloseDaysBeforeExpiry,
    },
    stopLossRule: normalized.stopLossRule ?? {
      enabled: exitOrderPlan.stopLossEnabled,
      type:
        exitOrderPlan.stopLossType === "stock_price_line"
          ? "stock_price_line"
          : exitOrderPlan.stopLossType === "loss_amount"
            ? "loss_amount_jpy"
            : "option_buyback_price",
      value:
        exitOrderPlan.stopLossType === "stock_price_line"
          ? exitOrderPlan.stopLossStockPriceUSD ?? 0
          : exitOrderPlan.stopLossType === "loss_amount"
            ? accountEnvironment === "PROD_N_USD_SETTLEMENT"
              ? exitOrderPlan.stopLossAmountUSD ?? 0
              : exitOrderPlan.stopLossAmountJPY ?? 0
            : exitOrderPlan.stopLossBuybackPriceUSD ?? 0,
    },
  }));
}

/**
 * Persist only the confirmed N-leg commission correction and any safely-derived
 * synthetic parent totals that it changes. Other normalization remains in-memory.
 */
function getApprovedLegacyEntryRepairKeys(): ReadonlySet<string> {
  const raw = import.meta.env.VITE_APPROVED_LEGACY_ENTRY_REPAIR_KEYS as string | undefined;
  return new Set((raw ?? "").split(",").map((value) => value.trim()).filter(Boolean));
}

export function migrateStoredLiveSimulation(
  simulation: TradeSimulation,
  approvedLegacyEntryRepairKeys: ReadonlySet<string> = getApprovedLegacyEntryRepairKeys(),
): TradeSimulation {
  return finalizeSyntheticForwardParent(reconcileLegacyConfirmedOpeningDuplicates(
    migrateNOptionEntryStandardCommissions(simulation),
    approvedLegacyEntryRepairKeys,
  ));
}

function normalizeAccountInputs(value: unknown, fallback: AccountInputs): AccountInputs {
  if (!value || typeof value !== "object") return fallback;
  const legacy = value as Partial<AccountInputs> & { availableCashJPY?: number; marginUsagePercent?: number; updatedAt?: string };
  if ("availableCashJPY" in legacy || !("P" in legacy)) {
    return createDefaultAccountInputs({
      P: {
        cashBalance: legacy.availableCashJPY ?? fallback.P.cashBalance,
        marginUsagePercent: legacy.marginUsagePercent ?? fallback.P.marginUsagePercent,
        updatedAt: legacy.updatedAt ?? fallback.P.updatedAt,
      },
      N: fallback.N,
    });
  }
  return createDefaultAccountInputs({ P: legacy.P, N: legacy.N });
}

type LegacyWheelCycle = Partial<WheelCycle> & {
  id: string;
  ticker: string;
  phase?: string;
  trades?: string[];
  cumulativePremiumJPY?: number;
  cumulativeRealizedPnlJPY?: number;
  currentCostBasisUSD?: number;
};

function normalizeWheelCycle(cycle: LegacyWheelCycle): WheelCycle {
  const legacyPhase = cycle.phase ?? "short_put";
  const currentPhase: WheelPhase = cycle.currentPhase
    ? cycle.currentPhase
    : legacyPhase === "covered_call"
      ? "n_covered_call"
      : legacyPhase === "assigned_stock"
        ? "n_stock_holding"
        : legacyPhase === "called_away"
          ? "n_called_away"
          : legacyPhase === "cash"
            ? "n_cash"
            : "n_short_put";
  const premiumUSD = cycle.cumulativePremiumJPY && cycle.referenceFxRateJPY ? cycle.cumulativePremiumJPY / cycle.referenceFxRateJPY : 0;
  const stockPnlUSD =
    cycle.cumulativeRealizedPnlJPY && cycle.referenceFxRateJPY ? cycle.cumulativeRealizedPnlJPY / cycle.referenceFxRateJPY : 0;
  const currentAccountCode: SaxoAccountCode = currentPhase.startsWith("n_")
    ? "N"
    : currentPhase.startsWith("p_")
      ? "P"
      : cycle.currentAccountCode ?? "N";
  return {
    id: cycle.id,
    ticker: cycle.ticker,
    primaryAccountCode: "N",
    currentPhase,
    currentAccountCode,
    currentShares: cycle.currentShares ?? 0,
    averageCostUSD: cycle.averageCostUSD ?? cycle.currentCostBasisUSD ?? 0,
    usdCashImpact: cycle.usdCashImpact ?? premiumUSD + stockPnlUSD,
    cumulativePremiumUSD: cycle.cumulativePremiumUSD ?? premiumUSD,
    cumulativeStockRealizedPnlUSD: cycle.cumulativeStockRealizedPnlUSD ?? stockPnlUSD,
    cumulativeFeesUSD: cycle.cumulativeFeesUSD ?? 0,
    cumulativeTotalPnlUSD: cycle.cumulativeTotalPnlUSD ?? premiumUSD + stockPnlUSD,
    referenceFxRateJPY: cycle.referenceFxRateJPY,
    eventIds: cycle.eventIds ?? [],
    linkedSimulationIds: cycle.linkedSimulationIds ?? cycle.trades ?? [],
    openedAt: cycle.openedAt ?? formatLocalDate(),
    closedAt: cycle.closedAt,
    memo: cycle.memo,
    reconciliationVersion: cycle.reconciliationVersion,
    openingStockBalance: cycle.openingStockBalance,
  };
}

function repairWheelCyclePhase(cycle: WheelCycle, simulations: TradeSimulation[]): WheelCycle {
  const linkedSimulations = cycle.linkedSimulationIds
    .map((id) => simulations.find((simulation) => simulation.id === id))
    .filter((simulation): simulation is TradeSimulation => Boolean(simulation));
  const openNShortPut =
    linkedSimulations.find(
      (simulation) =>
        isOpenNShortPut(simulation) &&
        normalizeWheelTicker(simulation.ticker) !== "" &&
        normalizeWheelTicker(simulation.ticker) === normalizeWheelTicker(cycle.ticker),
    ) ??
    simulations.find(
      (simulation) =>
        isOpenNShortPut(simulation) &&
        simulation.ticker.trim() !== "" &&
        simulation.ticker.toUpperCase() === cycle.ticker.toUpperCase() &&
        cycle.currentAccountCode === "N" &&
        cycle.currentShares <= 0 &&
        ["n_cash", "n_called_away", "n_short_put"].includes(cycle.currentPhase),
    );
  if (openNShortPut) {
    return withRecalculatedWheelCycleFees({
      ...cycle,
      currentPhase: "n_short_put",
      currentAccountCode: "N",
      currentShares: 0,
      closedAt: undefined,
      linkedSimulationIds: Array.from(new Set([...cycle.linkedSimulationIds, openNShortPut.id])),
      memo: "現在はN口座プット売り建玉を管理中です。満期保有、買戻し、または権利行使時の株式取得を確認します。",
    }, simulations);
  }
  const relatedCoveredCall =
    linkedSimulations.find((simulation) => simulation.strategyType === "covered_call") ??
    simulations.find(
      (simulation) =>
        simulation.strategyType === "covered_call" &&
        simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" &&
        simulation.ticker.toUpperCase() === cycle.ticker.toUpperCase() &&
        (getActiveStockSettlement(simulation) || hasConfirmedCoveredCallClose(simulation)),
    );
  if (relatedCoveredCall) {
    const settlement = getActiveStockSettlement(relatedCoveredCall);
    if (settlement) {
      const remainingShares = Math.max(0, cycle.currentShares - settlement.shares);
      return withRecalculatedWheelCycleFees({
        ...cycle,
        currentPhase: remainingShares > 0 ? "n_stock_holding" : "n_called_away",
        currentAccountCode: "N",
        currentShares: remainingShares,
        closedAt: remainingShares <= 0 ? settlement.settlementDate || cycle.closedAt : cycle.closedAt,
        linkedSimulationIds: Array.from(new Set([...cycle.linkedSimulationIds, relatedCoveredCall.id])),
      }, simulations);
    }
    if (hasConfirmedCoveredCallClose(relatedCoveredCall) && cycle.currentPhase === "n_covered_call") {
      return withRecalculatedWheelCycleFees({
        ...cycle,
        currentPhase: cycle.currentShares > 0 ? "n_stock_holding" : "n_cash",
        currentAccountCode: "N",
        linkedSimulationIds: Array.from(new Set([...cycle.linkedSimulationIds, relatedCoveredCall.id])),
      }, simulations);
    }
  }
  const hasNAccountLink = linkedSimulations.some(
    (simulation) =>
      simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" ||
      simulation.accountCode === "N",
  );
  const hasPAccountLink = linkedSimulations.some(
    (simulation) => simulation.accountEnvironment === "PROD_P_JPY_SETTLEMENT",
  );
  const hasTransferToN = cycle.currentPhase.startsWith("n_");

  if (hasPAccountLink && !hasNAccountLink && !hasTransferToN) {
    return withRecalculatedWheelCycleFees({
      ...cycle,
      currentPhase: cycle.currentShares > 0 ? "p_assigned_stock" : "p_short_put",
      currentAccountCode: "P",
    }, simulations);
  }

  return withRecalculatedWheelCycleFees(cycle, simulations);
}

function hasConfirmedCoveredCallEntry(simulation: TradeSimulation): boolean {
  if (simulation.strategyType !== "covered_call") return false;
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT" && simulation.accountCode !== "N") return false;
  const callLegIds = simulation.optionLegs
    .filter((leg) => leg.type === "call" && leg.side === "sell")
    .map((leg) => leg.id);
  if (callLegIds.length === 0) return false;
  const executions = simulation.optionEntryExecutions ?? [];
  return callLegIds.every((legId) => executions.some((execution) => execution.legId === legId && execution.confirmed));
}

function hasConfirmedCoveredCallClose(simulation: TradeSimulation): boolean {
  if (simulation.status !== "closed" && simulation.status !== "expired") return false;
  if (simulation.strategyType !== "covered_call") return false;
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT" && simulation.accountCode !== "N") return false;
  const callLegIds = simulation.optionLegs
    .filter((leg) => leg.type === "call" && leg.side === "sell")
    .map((leg) => leg.id);
  if (callLegIds.length === 0) return false;
  const executions = simulation.optionCloseExecutions ?? [];
  return callLegIds.every((legId) => executions.some((execution) => execution.legId === legId && execution.confirmed));
}

function getCoveredCallCloseDate(simulation: TradeSimulation): string {
  const closeDates = (simulation.optionCloseExecutions ?? [])
    .filter((execution) => execution.confirmed && execution.closeDate)
    .map((execution) => execution.closeDate)
    .sort();
  return closeDates[closeDates.length - 1] ?? simulation.expiryDate ?? formatLocalDate();
}

function getActiveStockSettlement(simulation: TradeSimulation): NonNullable<TradeSimulation["stockSettlement"]> | undefined {
  const settlement = simulation.stockSettlement;
  if (!settlement?.enabled) return undefined;
  if (!Number.isFinite(settlement.shares) || settlement.shares <= 0) return undefined;
  return settlement;
}

function getWheelEventTypeForStockSettlement(
  settlement: NonNullable<TradeSimulation["stockSettlement"]>,
): WheelEvent["type"] {
  return settlement.kind === "covered_call_assignment" ? "call_assigned" : "stock_sold";
}

function calculateStockSettlementPnlUSD(settlement: NonNullable<TradeSimulation["stockSettlement"]>): number {
  return (settlement.sellPriceUSD - settlement.costBasisUSD) * settlement.shares - (settlement.commissionUSD ?? 0);
}

function findRelatedWheelCycle(
  simulation: TradeSimulation,
  wheelCycles: WheelCycle[],
): WheelCycle | undefined {
  const ticker = simulation.ticker.toUpperCase();
  return (
    wheelCycles.find((cycle) => cycle.linkedSimulationIds.includes(simulation.id)) ??
    wheelCycles.find(
      (cycle) =>
        cycle.ticker.toUpperCase() === ticker &&
        cycle.currentAccountCode === "N" &&
        cycle.currentPhase !== "cycle_closed" &&
        ["n_stock_holding", "n_covered_call", "n_called_away", "n_cash"].includes(cycle.currentPhase),
    )
  );
}

function isOpenNShortPut(simulation: TradeSimulation): boolean {
  return isOpenNShortPutWheelSimulation(simulation);
}

function normalizeWheelTicker(value: string | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

function calculateShortPutPremiumUSD(simulation: TradeSimulation): number {
  return simulation.optionLegs
    .filter((leg) => leg.type === "put" && leg.side === "sell")
    .reduce((sum, leg) => sum + leg.premiumUSD * leg.quantity * 100, 0);
}

function sumConfirmedEntryFeesUSD(
  simulation: TradeSimulation,
  predicate: (legId: string) => boolean,
): number {
  return (simulation.optionEntryExecutions ?? [])
    .filter((execution) => execution.confirmed && predicate(execution.legId))
    .reduce((sum, execution) => sum + (execution.commissionUSD ?? 0), 0);
}

function sumConfirmedCloseFeesUSD(
  simulation: TradeSimulation,
  predicate: (legId: string) => boolean,
): number {
  return (simulation.optionCloseExecutions ?? [])
    .filter((execution) => execution.confirmed && predicate(execution.legId))
    .reduce((sum, execution) => sum + (execution.commissionUSD ?? 0), 0);
}

function getShortPutLegIds(simulation: TradeSimulation): Set<string> {
  return new Set(simulation.optionLegs.filter((leg) => leg.type === "put" && leg.side === "sell").map((leg) => leg.id));
}

function getCoveredCallLegIds(simulation: TradeSimulation): Set<string> {
  return new Set(simulation.optionLegs.filter((leg) => leg.type === "call" && leg.side === "sell").map((leg) => leg.id));
}

function calculateShortPutFeesUSD(simulation: TradeSimulation): number {
  const putLegIds = getShortPutLegIds(simulation);
  const executionFeesUSD = sumConfirmedEntryFeesUSD(simulation, (legId) => putLegIds.has(legId));
  return executionFeesUSD > 0 ? executionFeesUSD : simulation.brokerCommissionUSD ?? 0;
}

function calculateCoveredCallEntryFeesUSD(simulation: TradeSimulation): number {
  const callLegIds = getCoveredCallLegIds(simulation);
  return sumConfirmedEntryFeesUSD(simulation, (legId) => callLegIds.has(legId));
}

function calculateCoveredCallCloseFeesUSD(simulation: TradeSimulation): number {
  const callLegIds = getCoveredCallLegIds(simulation);
  return sumConfirmedCloseFeesUSD(simulation, (legId) => callLegIds.has(legId));
}

function calculateWheelFeesFromSimulation(simulation: TradeSimulation): number {
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT" && simulation.accountCode !== "N") return 0;
  if (simulation.strategyType === "short_put") return calculateShortPutFeesUSD(simulation);
  if (simulation.strategyType !== "covered_call") return getActiveStockSettlement(simulation)?.commissionUSD ?? 0;
  return (
    calculateCoveredCallEntryFeesUSD(simulation) +
    calculateCoveredCallCloseFeesUSD(simulation) +
    (getActiveStockSettlement(simulation)?.commissionUSD ?? 0)
  );
}

function calculateWheelCycleFeesFromLinkedSimulations(cycle: WheelCycle, simulations: TradeSimulation[]): number {
  const linkedIds = new Set(cycle.linkedSimulationIds);
  return simulations
    .filter((simulation) => linkedIds.has(simulation.id))
    .reduce((sum, simulation) => sum + calculateWheelFeesFromSimulation(simulation), 0);
}

function withRecalculatedWheelCycleFees(cycle: WheelCycle, simulations: TradeSimulation[]): WheelCycle {
  const feesUSD = calculateWheelCycleFeesFromLinkedSimulations(cycle, simulations);
  return feesUSD > 0 ? { ...cycle, cumulativeFeesUSD: feesUSD } : cycle;
}

function updateWheelEventFee(
  wheelEvents: WheelEvent[],
  eventType: WheelEvent["type"],
  linkedSimulationId: string,
  feeUSD: number,
): WheelEvent[] {
  return wheelEvents.map((event) =>
    event.type === eventType && event.linkedSimulationId === linkedSimulationId ? { ...event, feeUSD } : event,
  );
}

export function syncWheelCycleWithNShortPutSimulation(params: {
  simulation: TradeSimulation;
  wheelCycles: WheelCycle[];
  wheelEvents: WheelEvent[];
  workspace: WorkspaceMode;
  simulations?: TradeSimulation[];
}): { wheelCycles: WheelCycle[]; wheelEvents: WheelEvent[] } {
  if (!isNShortPutWheelSimulation(params.simulation)) return params;
  const simulations = params.simulations?.some((item) => item.id === params.simulation.id)
    ? params.simulations
    : [params.simulation, ...(params.simulations ?? [])];
  const reconciled = reconcileWheelDerivedState({
    cycles: params.wheelCycles,
    events: params.wheelEvents,
    simulations,
    workspace: params.workspace,
  });
  return { wheelCycles: reconciled.cycles, wheelEvents: reconciled.events };
}

export function syncWheelCycleWithCoveredCallSimulation(params: {
  simulation: TradeSimulation;
  wheelCycles: WheelCycle[];
  wheelEvents: WheelEvent[];
  workspace: WorkspaceMode;
  simulations?: TradeSimulation[];
}): { wheelCycles: WheelCycle[]; wheelEvents: WheelEvent[] } {
  const { simulation, workspace } = params;
  if (simulation.strategyType !== "covered_call") return params;
  if (simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT" && simulation.accountCode !== "N") return params;
  const targetCycle = findRelatedWheelCycle(simulation, params.wheelCycles);
  if (!targetCycle) return params;

  let wheelCycles = params.wheelCycles;
  let wheelEvents = params.wheelEvents;
  let nextCycle = targetCycle;
  const nextEventIds = new Set(targetCycle.eventIds);
  const nextLinkedSimulationIds = new Set([...targetCycle.linkedSimulationIds, simulation.id]);

  if (hasConfirmedCoveredCallEntry(simulation)) {
    const entryFeesUSD = calculateCoveredCallEntryFeesUSD(simulation);
    const alreadyOpened = wheelEvents.some(
      (event) => event.type === "covered_call_opened" && event.linkedSimulationId === simulation.id,
    );
    if (!alreadyOpened) {
      const event: WheelEvent = {
        id: `wheel-event-${workspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        wheelCycleId: targetCycle.id,
        type: "covered_call_opened",
        occurredAt: simulation.entryDate,
        accountCode: "N",
        description: `${simulation.ticker} N口座カバードコールを建玉開始`,
        feeUSD: entryFeesUSD,
        usdPnl: 0,
        phaseAfter: "n_covered_call",
        linkedSimulationId: simulation.id,
      };
      wheelEvents = [event, ...wheelEvents];
      nextEventIds.add(event.id);
    } else {
      wheelEvents = updateWheelEventFee(wheelEvents, "covered_call_opened", simulation.id, entryFeesUSD);
    }
  }

  if (hasConfirmedCoveredCallClose(simulation)) {
    const alreadyClosed = wheelEvents.some(
      (event) => event.type === "covered_call_closed" && event.linkedSimulationId === simulation.id,
    );
    const closeResults = calculateOptionCloseExecutionResults(simulation);
    const closePnlUSD = closeResults.reduce((sum, result) => sum + result.realizedPnlUSD, 0);
    const closeFeesUSD = calculateCoveredCallCloseFeesUSD(simulation);
    if (!alreadyClosed) {
      const event: WheelEvent = {
        id: `wheel-event-${workspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        wheelCycleId: targetCycle.id,
        type: "covered_call_closed",
        occurredAt: getCoveredCallCloseDate(simulation),
        accountCode: "N",
        description: `${simulation.ticker} N口座カバードコールを決済`,
        feeUSD: closeFeesUSD,
        usdPnl: closePnlUSD,
        phaseAfter: "n_stock_holding",
        linkedSimulationId: simulation.id,
      };
      wheelEvents = [event, ...wheelEvents];
      nextEventIds.add(event.id);
    } else {
      wheelEvents = updateWheelEventFee(wheelEvents, "covered_call_closed", simulation.id, closeFeesUSD);
    }
    nextCycle = {
      ...nextCycle,
      currentPhase: nextCycle.currentShares > 0 ? "n_stock_holding" : "n_cash",
      currentAccountCode: "N",
    };
  }

  const settlement = getActiveStockSettlement(simulation);
  if (settlement) {
    const eventType = getWheelEventTypeForStockSettlement(settlement);
    const alreadySold = wheelEvents.some(
      (event) => event.type === eventType && event.linkedSimulationId === simulation.id,
    );
    const soldShares = Math.min(Math.max(0, nextCycle.currentShares), settlement.shares);
    const remainingShares = Math.max(0, nextCycle.currentShares - settlement.shares);
    const stockPnlUSD = calculateStockSettlementPnlUSD(settlement);
    const stockFeeUSD = settlement.commissionUSD ?? 0;
    const phaseAfter: WheelPhase = remainingShares > 0 ? "n_stock_holding" : "n_called_away";
    if (!alreadySold) {
      const event: WheelEvent = {
        id: `wheel-event-${workspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        wheelCycleId: targetCycle.id,
        type: eventType,
        occurredAt: settlement.settlementDate || getCoveredCallCloseDate(simulation),
        accountCode: "N",
        description:
          eventType === "call_assigned"
            ? `${simulation.ticker} C権利行使でN口座株式を譲渡`
            : `${simulation.ticker} N口座株式を売却`,
        feeUSD: stockFeeUSD,
        usdPnl: stockPnlUSD,
        sharesChange: -settlement.shares,
        phaseAfter,
        linkedSimulationId: simulation.id,
      };
      wheelEvents = [event, ...wheelEvents];
      nextEventIds.add(event.id);
    } else {
      wheelEvents = updateWheelEventFee(wheelEvents, eventType, simulation.id, stockFeeUSD);
    }
    nextCycle = {
      ...nextCycle,
      currentPhase: phaseAfter,
      currentAccountCode: "N",
      currentShares: remainingShares,
      cumulativeStockRealizedPnlUSD: alreadySold
        ? nextCycle.cumulativeStockRealizedPnlUSD
        : nextCycle.cumulativeStockRealizedPnlUSD + stockPnlUSD,
      cumulativeFeesUSD: nextCycle.cumulativeFeesUSD,
      cumulativeTotalPnlUSD: alreadySold
        ? nextCycle.cumulativeTotalPnlUSD
        : nextCycle.cumulativeTotalPnlUSD + stockPnlUSD,
      closedAt: remainingShares <= 0 ? settlement.settlementDate || getCoveredCallCloseDate(simulation) : nextCycle.closedAt,
      memo:
        remainingShares <= 0
          ? "N口座株式は売却済みです。次はN現金待機として次候補を確認します。"
          : nextCycle.memo,
    };
    if (soldShares <= 0 && nextCycle.currentShares <= 0) {
      nextCycle = { ...nextCycle, currentPhase: "n_called_away" };
    }
  }

  nextCycle = withRecalculatedWheelCycleFees({
    ...nextCycle,
    eventIds: Array.from(nextEventIds),
    linkedSimulationIds: Array.from(nextLinkedSimulationIds),
  }, params.simulations ?? [simulation]);
  wheelCycles = wheelCycles.map((cycle) => (cycle.id === targetCycle.id ? nextCycle : cycle));
  return { wheelCycles, wheelEvents };
}

function buildCoveredCallDraftFromWheelCycle(cycle: WheelCycle, workspace: WorkspaceMode): TradeSimulation | undefined {
  if (cycle.currentPhase !== "n_stock_holding") return undefined;
  const quantity = Math.floor(cycle.currentShares / 100);
  if (quantity <= 0) return undefined;
  const today = formatLocalDate();
  const expiryDate = formatLocalDate(addLocalDays(new Date(), 30));
  const id = `wheel-covered-call-${cycle.id}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id,
    status: "planned",
    name: `${cycle.ticker} N口座カバードコール下書き`,
    ticker: cycle.ticker,
    underlyingName: "",
    strategyType: "covered_call",
    currentPriceUSD: cycle.averageCostUSD,
    fxRateJPY: cycle.referenceFxRateJPY ?? 0,
    accountCode: "N",
    accountEnvironment: "PROD_N_USD_SETTLEMENT",
    accountCurrency: "USD",
    referenceFxRateJPY: cycle.referenceFxRateJPY ?? 0,
    entryDate: today,
    expiryDate,
    dte: 30,
    stockPosition: {
      shares: cycle.currentShares,
      averageCostUSD: cycle.averageCostUSD,
      denominatorPriceMode: "average_cost",
      canSellAtStrike: false,
    },
    optionLegs: [
      {
        id: `${id}-call`,
        type: "call",
        side: "sell",
        strikeUSD: 0,
        premiumUSD: 0,
        quantity,
        expiryDate,
        isCovered: true,
        assignmentPolicy: "unknown",
        callExitIntent: "covered_can_sell",
      },
    ],
    brokerMarginJPY: 0,
    marginBufferMultiplier: 1,
    marginUsagePercent: 0,
    availableCashJPY: 0,
    denominatorMode: "stock_plus_margin",
    profitTakeRule: {
      enabled: false,
      targetPremiumKeepPercent: 60,
      latestCloseDaysBeforeExpiry: 7,
    },
    stopLossRule: {
      enabled: false,
      type: "option_buyback_price",
      value: 0,
    },
    taxProfileId: "japan_derivative_separate_tax_user_confirm",
    nisaExpectedAnnualReturnPct: DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT,
    brokerCommissionUSD: DEFAULT_BROKER_COMMISSION_USD,
    beginnerMode: workspace === "demo",
    notes:
      "N口座で100株保有中です。\n" +
      "この入力は、次のホイール工程であるN口座カバードコール用の下書きです。\n" +
      "SaxoのC売り注文チケットを見ながら、満期日、権利行使価格、プレミアム、手数料を入力してください。\n" +
      "注文・発注はこのアプリでは行いません。",
  };
}

const storedSettings = loadJson<AppSettings>(SETTINGS_KEY, {
  beginnerMode: true,
  defaultMarginBufferMultiplier: 2,
  defaultNisaExpectedAnnualReturnPct: DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT,
  defaultNOptionCommissionUSD: DEFAULT_N_OPTION_STANDARD_COMMISSION_USD,
});

export function normalizeStoredSettings(storedSettings: AppSettings): AppSettings {
  return {
  ...storedSettings,
  defaultNisaExpectedAnnualReturnPct:
    storedSettings.defaultNisaExpectedAnnualReturnPct === 6
      ? DEFAULT_NISA_EXPECTED_ANNUAL_RETURN_PCT
      : storedSettings.defaultNisaExpectedAnnualReturnPct,
  defaultNOptionCommissionUSD:
    typeof storedSettings.defaultNOptionCommissionUSD === "number" &&
    Number.isFinite(storedSettings.defaultNOptionCommissionUSD) &&
    storedSettings.defaultNOptionCommissionUSD >= 0
      ? storedSettings.defaultNOptionCommissionUSD === 2.25
        ? DEFAULT_N_OPTION_STANDARD_COMMISSION_USD
        : storedSettings.defaultNOptionCommissionUSD
      : DEFAULT_N_OPTION_STANDARD_COMMISSION_USD,
  };
}
const initialSettings: AppSettings = normalizeStoredSettings(storedSettings);
if (storedSettings.defaultNOptionCommissionUSD === 2.25) saveJson(SETTINGS_KEY, initialSettings);

function createBlankSimulation(workspace: WorkspaceMode, settings: AppSettings): TradeSimulation {
  const today = new Date();
  const entryDate = formatLocalDate(today);
  const expiryDate = formatLocalDate(addLocalDays(today, 45));
  return {
    id: `${workspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    status: "planned",
    name: workspace === "demo" ? "デモ口座 新規建玉" : "リアル口座 新規建玉",
    ticker: "",
    underlyingName: "",
    strategyType: "covered_call_plus_short_put",
    currentPriceUSD: 0,
    fxRateJPY: 0,
    accountCode: "P",
    accountEnvironment: workspace === "demo" ? "DEMO_JPY_BASE" : "PROD_P_JPY_SETTLEMENT",
    entryDate,
    expiryDate,
    dte: 45,
    accountCurrency: "JPY",
    referenceFxRateJPY: 0,
    stockPosition: {
      shares: 0,
      averageCostUSD: 0,
      denominatorPriceMode: "current_price",
    },
    optionLegs: [
      {
        id: `${workspace}-call-${Date.now()}`,
        type: "call",
        side: "sell",
        strikeUSD: 0,
        premiumUSD: 0,
        quantity: 1,
        expiryDate,
        isCovered: false,
        assignmentPolicy: "unknown",
      },
      {
        id: `${workspace}-put-${Date.now()}`,
        type: "put",
        side: "sell",
        strikeUSD: 0,
        premiumUSD: 0,
        quantity: 1,
        expiryDate,
        putIntent: "accept_assignment",
        assignmentPolicy: "unknown",
      },
    ],
    brokerMarginJPY: 0,
    brokerMarginUSD: 0,
    marginBufferMultiplier: settings.defaultMarginBufferMultiplier,
    marginUsagePercent: 0,
    availableCashJPY: 0,
    denominatorMode: "stock_plus_margin",
    profitTakeRule: {
      enabled: false,
      targetPremiumKeepPercent: 60,
      latestCloseDaysBeforeExpiry: 7,
    },
    stopLossRule: {
      enabled: false,
      type: "option_buyback_price",
      value: 0,
    },
    exitOrderPlan: getDefaultExitOrderPlan(),
    exitOrderPlans: [],
    taxProfileId: "japan_derivative_separate_tax_user_confirm",
    nisaExpectedAnnualReturnPct: settings.defaultNisaExpectedAnnualReturnPct,
    brokerCommissionUSD: DEFAULT_BROKER_COMMISSION_USD,
    beginnerMode: settings.beginnerMode,
    fixtureMeta:
      workspace === "demo"
        ? {
            source: "demo",
            isRealMoney: false,
            broker: "SaxoBank",
            purpose: "development-fixture",
            createdAt: entryDate,
            notes: "デモ口座ワークスペースの手入力建玉です。実取引ではありません。",
          }
        : {
            source: "live",
            isRealMoney: true,
            broker: "SaxoBank",
            purpose: "development-fixture",
            createdAt: entryDate,
            notes: "リアル口座管理用。数値はユーザーが実口座画面を見て入力してください。",
          },
  };
}

function loadInitialSimulations(): Record<WorkspaceMode, TradeSimulation[]> {
  const legacy = loadJson<TradeSimulation[] | null>(LEGACY_SIMULATIONS_KEY, null);
  const loaded = loadJson<Record<WorkspaceMode, TradeSimulation[]>>(SIMULATIONS_KEY, {
    demo: legacy && legacy.length > 0 ? legacy : [sampleAmznSimulation],
    live: [],
  });
  const migratedLive = loaded.live.map((simulation) => migrateStoredLiveSimulation(simulation));
  const didMigrateLive = migratedLive.some((simulation, index) => simulation !== loaded.live[index]);
  if (didMigrateLive) saveJson(SIMULATIONS_KEY, { ...loaded, live: migratedLive });
  return {
    demo: hydrateStrategyRecords(loaded.demo, runtimeStrategyLedgers.demo).map((simulation) => normalizeSimulation(simulation, "demo")),
    live: hydrateStrategyRecords(migratedLive, runtimeStrategyLedgers.live).map((simulation) => normalizeSimulation(simulation, "live")),
  };
}

function loadInitialWheelCycles(): Record<WorkspaceMode, WheelCycle[]> {
  const loaded = loadJson<Record<WorkspaceMode, WheelCycle[]>>(WHEEL_KEY, {
    demo: [],
    live: [],
  });
  return {
    demo: loaded.demo.map(normalizeWheelCycle),
    live: loaded.live.map(normalizeWheelCycle),
  };
}

function loadInitialWheelEvents(): Record<WorkspaceMode, WheelEvent[]> {
  return loadJson<Record<WorkspaceMode, WheelEvent[]>>(WHEEL_EVENTS_KEY, { demo: [], live: [] });
}

function loadInitialStockTransfers(): Record<WorkspaceMode, StockTransferEvent[]> {
  return loadJson<Record<WorkspaceMode, StockTransferEvent[]>>(STOCK_TRANSFERS_KEY, { demo: [], live: [] });
}

function loadInitialAccountInputs(): Record<WorkspaceMode, AccountInputs> {
  const fallback = {
    demo: createDefaultAccountInputs({
      P: {
        accountEnvironment: "DEMO_JPY_BASE",
        cashBalance: sampleAmznSimulation.availableCashJPY ?? 0,
        marginUsagePercent: sampleAmznSimulation.marginUsagePercent ?? 0,
        updatedAt: "2026-05-26",
      },
    }),
    live: createDefaultAccountInputs(),
  };
  const loaded = loadJson<Record<WorkspaceMode, unknown>>(ACCOUNT_KEY, fallback);
  return {
    demo: normalizeAccountInputs(loaded.demo, fallback.demo),
    live: normalizeAccountInputs(loaded.live, fallback.live),
  };
}

function accountStatesToInputs(accountStates: AccountState[] | undefined, fallback: AccountInputs): AccountInputs {
  return createDefaultAccountInputs({
    P: accountStates?.find((account) => account.accountCode === "P") ?? fallback.P,
    N: accountStates?.find((account) => account.accountCode === "N") ?? fallback.N,
  });
}

const initialWorkspace: WorkspaceMode = loadJson<WorkspaceMode>("us-options-active-workspace", "demo");
const initialSimulationsByWorkspace = loadInitialSimulations();
const loadedWheelCyclesByWorkspace = loadInitialWheelCycles();
const loadedWheelEventsByWorkspace = loadInitialWheelEvents();
const initialDemoWheelReconciliation = reconcileWheelDerivedState({
  cycles: loadedWheelCyclesByWorkspace.demo,
  events: loadedWheelEventsByWorkspace.demo,
  simulations: initialSimulationsByWorkspace.demo,
  workspace: "demo",
});
const initialLiveWheelReconciliation = reconcileWheelDerivedState({
  cycles: loadedWheelCyclesByWorkspace.live,
  events: loadedWheelEventsByWorkspace.live,
  simulations: initialSimulationsByWorkspace.live,
  workspace: "live",
});
const initialWheelCyclesByWorkspace = {
  demo: initialDemoWheelReconciliation.cycles,
  live: initialLiveWheelReconciliation.cycles,
};
const initialWheelEventsByWorkspace = {
  demo: initialDemoWheelReconciliation.events,
  live: initialLiveWheelReconciliation.events,
};
if (initialLiveWheelReconciliation.changed) {
  saveJson(WHEEL_KEY, initialWheelCyclesByWorkspace);
  saveJson(WHEEL_EVENTS_KEY, initialWheelEventsByWorkspace);
}
const initialStockTransfersByWorkspace = loadInitialStockTransfers();
const initialAccountInputsByWorkspace = loadInitialAccountInputs();
const initialSelectedIds: Record<WorkspaceMode, string> = {
  demo: initialSimulationsByWorkspace.demo[0]?.id ?? sampleAmznSimulation.id,
  live: initialSimulationsByWorkspace.live[0]?.id ?? "",
};

export const useOptionsStore = create<OptionsStore>((set, get) => ({
  strategyLedgersByWorkspace: runtimeStrategyLedgers,
  ungroupSpread: (id) => {
    const state = get(), workspace = state.activeWorkspace;
    const parent = state.simulationsByWorkspace[workspace].find(item => item.id === id);
    if (!parent?.strategyGroupId) return { reason: "対象の組み合わせがありません" };
    if (parent.optionCloseExecutions?.length) return { reason: "決済記録のある組み合わせは解除できません。実績を保持しています。" };
    const ledger = state.strategyLedgersByWorkspace[workspace];
    const sources = state.simulationsByWorkspace[workspace].filter(item => item.id !== id);
    const fills = ledger.fills.map(fill => {
      const allocation = ledger.allocations.find(item => item.strategyId === id && item.eventKey === fill.key);
      if (!allocation || fill.existing || !fill.execution) return fill;
      const leg = parent.optionLegs.find(item => item.id === allocation.legId)!;
      const sourceId = `${id}:source:${leg.id}`;
      sources.push({ ...parent, id: sourceId, strategyGroupId: undefined, strategyContractVerification: undefined,
        strategyType: leg.side === "buy" ? (leg.type === "call" ? "long_call" : "long_put") : (leg.type === "put" ? "short_put" : "covered_call"), name: `${parent.ticker} ${leg.type === "call" ? "C" : "P"}${leg.side === "buy" ? "買い" : "売り"}`,
        optionLegs: [{ ...leg, quantity: fill.execution.contracts }], optionEntryExecutions: [{ ...fill.execution, legId: leg.id }], optionCloseExecutions: [] });
      return { ...fill, existing: { simulationId: sourceId, executionId: fill.execution.id, legId: leg.id }, execution: undefined };
    });
    const updated = { ...ledger, revision: ledger.revision + 1, fills, allocations: ledger.allocations.filter(item => item.strategyId !== id), commits: ledger.commits.filter(item => item !== id) };
    const ledgers = { ...state.strategyLedgersByWorkspace, [workspace]: updated };
    const simulationsByWorkspace = { ...state.simulationsByWorkspace, [workspace]: sources };
    try { window.localStorage.setItem(SIMULATIONS_KEY, JSON.stringify(packStrategyEnvelope(simulationsByWorkspace, ledgers))); }
    catch { return { reason: "保存に失敗しました。組み合わせは変更していません。" }; }
    runtimeStrategyLedgers = ledgers;
    set({ strategyLedgersByWorkspace: ledgers, simulationsByWorkspace, simulations: projectStrategyWorkspace(sources, updated), selectedSimulationId: sources[0]?.id ?? "", selectedSimulationIds: { ...state.selectedSimulationIds, [workspace]: sources[0]?.id ?? "" } });
    return {};
  },
  commitSpreadImport: async (prepared, requestRevision) => {
    const requestedWorkspace = get().activeWorkspace;
    const transaction = () => {
      const state = get();
      if (state.activeWorkspace !== requestedWorkspace) return { reasons: ["保存中にワークスペースが切り替わりました。元の画面へ戻って再確認してください"] };
      const workspace = requestedWorkspace;
      const ledger = state.strategyLedgersByWorkspace[workspace];
      let storedText: string | null;
      try { storedText = window.localStorage.getItem(SIMULATIONS_KEY); } catch { return { reasons: ["保存済みデータを読み取れません。元データは変更していません。"] }; }
      let persistedEnvelope: (Partial<Record<WorkspaceMode, TradeSimulation[]>> & { strategyLedgers?: Record<WorkspaceMode, StrategyLedger> }) | undefined;
      if (storedText) { try { persistedEnvelope = JSON.parse(storedText); } catch { return { reasons: ["保存済みデータを読み取れません。元データは変更していません。"] }; } }
      for (const mode of ["demo", "live"] as WorkspaceMode[]) {
        const currentLedger = state.strategyLedgersByWorkspace[mode];
        const storedWorkspace = persistedEnvelope?.[mode];
        const storedLedger = persistedEnvelope ? persistedEnvelope.strategyLedgers?.[mode] ?? emptyStrategyLedger() : bootStrategyLedgers[mode];
        if (persistedEnvelope && !Array.isArray(storedWorkspace)) return { reasons: ["保存済み建玉が更新されています。再読込して組み合わせを再確認してください"] };
        if (stableWorkspaceJson(storedLedger) !== stableWorkspaceJson(currentLedger)) return { reasons: ["別画面で保存が更新されました。再読込して組み合わせを再確認してください"] };
        const saved = canonicalWorkspaceSimulations(storedWorkspace ?? initialSimulationsByWorkspace[mode], mode, storedLedger);
        const current = canonicalWorkspaceSimulations(state.simulationsByWorkspace[mode], mode, currentLedger);
        if (stableWorkspaceJson(saved) !== stableWorkspaceJson(current)) return { reasons: ["保存済み建玉が更新されています。再読込して組み合わせを再確認してください"] };
      }
      const committed = commitStrategyLedgerImport(prepared, ledger, state.simulationsByWorkspace[workspace], requestRevision);
      if ("reasons" in committed) return committed;
      if (!committed.changed) return { strategyId: committed.strategyId };
      const projected = materializeStrategyEntries(committed.strategyId, committed.ledger, state.simulationsByWorkspace[workspace]);
      const contract = prepared.candidate.fills[0].contract;
      const inferredStrategyType = prepared.candidate.strategyType ?? classifyVerticalSpreadLegs(projected.legs);
      const definition = getVerticalSpreadDefinition(inferredStrategyType);
      if (!definition) return { reasons: ["垂直スプレッドの2脚契約を確認できません"] };
      if (prepared.candidate.historicalClose && (workspace !== "live" || prepared.candidate.fills.some(fill => fill.identity.environment !== "live"))) return { reasons: ["実口座の履歴はREALワークスペースで確認してください"] };
      const historicalCloses: OptionCloseExecution[] = (prepared.candidate.historicalClose ?? []).map((close, index) => ({
        id: `saxo-closed-${strategyViewKey(close.tradeId!)}`, legId: projected.legs[index].id,
        closeKind: "buyback", confirmed: true, confirmationStatus: "confirmed", closeDate: close.tradeDate!, closeTime: close.executionTime,
        contracts: Math.abs(close.quantity!), closePriceUSD: close.price, commissionUSD: close.transactionCost,
        commissionSource: close.transactionCostSource === "direct" ? "saxo_actual" : undefined,
        settlementCurrency: "USD", source: "saxo_history", sourceCandidateId: getSaxoHistoryStableKey(close), sourceTradeId: close.tradeId, positionId: close.closingPositionId, targetPositionId: committed.strategyId,
        memo: close.transactionCostSource === "derived_same_currency_booked_difference" ? "Saxo同一通貨の記帳差額から取引費用を導出。" : "Saxo取引履歴の決済費用。",
      }));
      const parent: TradeSimulation = { ...createBlankSimulation(workspace, state.settings), id: committed.strategyId, strategyGroupId: committed.strategyId,
        strategyContractVerification: { state: strategyContractState(prepared.candidate) },
        name: `${contract.ticker} ${definition.label} Spread`, ticker: contract.ticker, strategyType: inferredStrategyType!, status: historicalCloses.length ? "closed" : "open", accountCode: "N", accountCurrency: "USD", accountEnvironment: "PROD_N_USD_SETTLEMENT",
        entryDate: projected.entries[0].tradeDate, expiryDate: contract.expiry, optionLegs: projected.legs, optionEntryExecutions: projected.entries, optionCloseExecutions: historicalCloses, stockPosition: null,
        currentPriceUSD: Number.NaN, fxRateJPY: Number.NaN, brokerMarginJPY: Number.NaN };
      const simulations = [parent, ...state.simulationsByWorkspace[workspace]];
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [workspace]: simulations };
      const ledgers = { ...state.strategyLedgersByWorkspace, [workspace]: committed.ledger };
      // One atomic storage item owns parent, references and reservations. No
      // wheel/cash action is dispatched by grouping existing economic evidence.
      try { window.localStorage.setItem(SIMULATIONS_KEY, JSON.stringify(packStrategyEnvelope(simulationsByWorkspace, ledgers))); }
      catch { return { reasons: ["保存できませんでした。親・数量割当は変更していません"] }; }
      runtimeStrategyLedgers = ledgers;
      set({ strategyLedgersByWorkspace: ledgers, simulationsByWorkspace, simulations: projectStrategyWorkspace(simulations, committed.ledger), selectedSimulationId: parent.id, selectedSimulationIds: { ...state.selectedSimulationIds, [workspace]: parent.id } });
      return { strategyId: parent.id };
    };
    return typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("us-options-strategy-import", transaction) : transaction();
  },
  activeWorkspace: initialWorkspace,
  simulationsByWorkspace: initialSimulationsByWorkspace,
  wheelCyclesByWorkspace: initialWheelCyclesByWorkspace,
  wheelEventsByWorkspace: initialWheelEventsByWorkspace,
  stockTransfersByWorkspace: initialStockTransfersByWorkspace,
  accountInputsByWorkspace: initialAccountInputsByWorkspace,
  selectedSimulationIds: initialSelectedIds,
  simulations: projectStrategyWorkspace(initialSimulationsByWorkspace[initialWorkspace], runtimeStrategyLedgers[initialWorkspace]),
  wheelCycles: initialWheelCyclesByWorkspace[initialWorkspace],
  wheelEvents: initialWheelEventsByWorkspace[initialWorkspace],
  stockTransfers: initialStockTransfersByWorkspace[initialWorkspace],
  accountInputs: initialAccountInputsByWorkspace[initialWorkspace],
  settings: initialSettings,
  selectedSimulationId: initialSelectedIds[initialWorkspace],
  switchWorkspace: (workspace) =>
    set((state) => {
      saveJson("us-options-active-workspace", workspace);
      return {
        activeWorkspace: workspace,
        simulations: projectStrategyWorkspace(state.simulationsByWorkspace[workspace], state.strategyLedgersByWorkspace[workspace]),
        wheelCycles: state.wheelCyclesByWorkspace[workspace],
        wheelEvents: state.wheelEventsByWorkspace[workspace],
        stockTransfers: state.stockTransfersByWorkspace[workspace],
        accountInputs: state.accountInputsByWorkspace[workspace],
        selectedSimulationId: state.selectedSimulationIds[workspace],
      };
    }),
  createSimulationFromTemplate: () =>
    set((state) => {
      const simulation = createBlankSimulation(state.activeWorkspace, state.settings);
      const simulations = [simulation, ...state.simulationsByWorkspace[state.activeWorkspace]];
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: simulations };
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: simulation.id };
      saveJson(SIMULATIONS_KEY, simulationsByWorkspace);
      return { simulationsByWorkspace, selectedSimulationIds, simulations, selectedSimulationId: simulation.id };
    }),
  updateAccountState: (accountCode, accountInputs) =>
    set((state) => {
      const marginAvailable = accountInputs.marginAvailable ?? accountInputs.marginRequirement;
      const next = {
        ...state.accountInputsByWorkspace[state.activeWorkspace],
        [accountCode]: {
          ...state.accountInputsByWorkspace[state.activeWorkspace][accountCode],
          ...accountInputs,
          ...(marginAvailable !== undefined ? { marginAvailable, marginRequirement: undefined } : {}),
          accountCode,
          accountEnvironment:
            state.activeWorkspace === "demo"
              ? "DEMO_JPY_BASE"
              : accountCode === "N"
                ? "PROD_N_USD_SETTLEMENT"
                : "PROD_P_JPY_SETTLEMENT",
          currency: accountCode === "N" ? "USD" : "JPY",
          updatedAt: new Date().toISOString(),
        },
      };
      const accountInputsByWorkspace = { ...state.accountInputsByWorkspace, [state.activeWorkspace]: next };
      saveJson(ACCOUNT_KEY, accountInputsByWorkspace);
      return { accountInputsByWorkspace, accountInputs: next };
    }),
  applyAccountCashAdjustment: (adjustment) =>
    set((state) => {
      const currentWorkspaceAccounts = state.accountInputsByWorkspace[state.activeWorkspace];
      const account = currentWorkspaceAccounts[adjustment.accountCode];
      if (account.currency !== adjustment.currency) return {};
      if (account.cashAdjustments?.some((item) => item.id === adjustment.id)) return {};

      const nextAccount: AccountState = {
        ...account,
        cashBalance: account.cashBalance + adjustment.amount,
        cashAdjustments: [...(account.cashAdjustments ?? []), adjustment],
        updatedAt: new Date().toISOString(),
      };
      const next = {
        ...currentWorkspaceAccounts,
        [adjustment.accountCode]: nextAccount,
      };
      const accountInputsByWorkspace = { ...state.accountInputsByWorkspace, [state.activeWorkspace]: next };
      saveJson(ACCOUNT_KEY, accountInputsByWorkspace);
      return { accountInputsByWorkspace, accountInputs: next };
    }),
  commitSaxoSyntheticPosition: (workspace, next) => {
    const state = get();
    if (state.activeWorkspace !== workspace || state.simulationsByWorkspace[workspace].some(item => item.id === next.id)) return { ok: false, reason: "対象またはワークスペースが変わりました。再確認してください。" };
    let stored: string | null;
    try { stored = window.localStorage.getItem(SIMULATIONS_KEY); } catch { return { ok: false, reason: "保存済みデータを確認できません。" }; }
    let envelope: (Partial<Record<WorkspaceMode, TradeSimulation[]>> & { strategyLedgers?: Record<WorkspaceMode, StrategyLedger> }) | undefined;
    if (stored) { try { envelope = JSON.parse(stored); } catch { return { ok: false, reason: "保存済みデータを読み取れません。" }; } }
    for (const mode of ["demo", "live"] as WorkspaceMode[]) {
      const ledger = state.strategyLedgersByWorkspace[mode];
      const savedLedger = envelope ? envelope.strategyLedgers?.[mode] ?? emptyStrategyLedger() : bootStrategyLedgers[mode];
      const saved = envelope?.[mode];
      if (envelope && !Array.isArray(saved)) return { ok: false, reason: "保存済みデータが変わりました。再確認してください。" };
      if (stableWorkspaceJson(savedLedger) !== stableWorkspaceJson(ledger) || stableWorkspaceJson(canonicalWorkspaceSimulations(saved ?? initialSimulationsByWorkspace[mode], mode, savedLedger)) !== stableWorkspaceJson(canonicalWorkspaceSimulations(state.simulationsByWorkspace[mode], mode, ledger))) return { ok: false, reason: "保存済みデータが別の画面で更新されました。再確認してください。" };
    }
    const normalized = normalizeSimulation(next, workspace);
    const simulationsByWorkspace = { ...state.simulationsByWorkspace, [workspace]: [normalized, ...state.simulationsByWorkspace[workspace]] };
    try { window.localStorage.setItem(SIMULATIONS_KEY, JSON.stringify(packStrategyEnvelope(simulationsByWorkspace, state.strategyLedgersByWorkspace))); }
    catch { return { ok: false, reason: "保存できませんでした。元の建玉は変更していません。" }; }
    set({ simulationsByWorkspace, simulations: projectStrategyWorkspace(simulationsByWorkspace[workspace], state.strategyLedgersByWorkspace[workspace]), selectedSimulationId: next.id, selectedSimulationIds: { ...state.selectedSimulationIds, [workspace]: next.id } });
    return { ok: true };
  },
  commitSaxoSyntheticReview: (workspace, expected, next) => get().commitSaxoAcquisition(workspace, expected, normalizeSimulation(next, workspace)),
  registerCurrentStockWheel: (position, positions, coverage, connected) => {
    const state=get();
    if (state.activeWorkspace !== "live") return {ok:false,reason:"REALワークスペースで確認してください。"};
    const resolved=resolveCurrentStockWheel(position,positions,coverage,connected,state.wheelCyclesByWorkspace.live);
    if (resolved.kind==="blocked") return {ok:false,reason:resolved.reason};
    if (resolved.kind==="existing") return {ok:true,cycleId:resolved.cycleId,existing:true};
    const snapshot=state.wheelCyclesByWorkspace;
    let persisted: string | null;
    try {
      if (window.localStorage.getItem("us-options-active-workspace") !== JSON.stringify("live")) return {ok:false,reason:"ワークスペースが変更されました。再確認してください。"};
      persisted=window.localStorage.getItem(WHEEL_KEY);
      const parsed=persisted===null ? {demo:[],live:[]} : JSON.parse(persisted);
      if (JSON.stringify(parsed)!==JSON.stringify(snapshot)) return {ok:false,reason:"保存済みホイールが別の画面で変更されました。再確認してください。"};
      const checkpointKey="us-options-wheel-opening-checkpoint-v1";
      const existing=window.localStorage.getItem(checkpointKey);
      const checkpoints=existing===null?[]:JSON.parse(existing);
      if (!Array.isArray(checkpoints)) return {ok:false,reason:"保全記録を確認できません。保存しません。"};
      const next=JSON.stringify([...checkpoints,{version:1,workspace:"live",createdAt:new Date().toISOString(),wheelPresent:persisted!==null,wheelRaw:persisted,wheelEnvelope:parsed}]);
      window.localStorage.setItem(checkpointKey,next);
      if(window.localStorage.getItem(checkpointKey)!==next) return {ok:false,reason:"保存前の保全を確認できません。"};
      if (window.localStorage.getItem(WHEEL_KEY)!==persisted || window.localStorage.getItem("us-options-active-workspace")!==JSON.stringify("live") || get().activeWorkspace!=="live" || JSON.stringify(get().wheelCyclesByWorkspace)!==JSON.stringify(snapshot)) return {ok:false,reason:"保全中に記録が変更されました。再確認してください。"};
    } catch { return {ok:false,reason:"保存前の保全に失敗しました。変更していません。"}; }
    const registeredAt=new Date().toISOString(), id=`wheel-current-${crypto.randomUUID()}`;
    const cycle:WheelCycle={id,ticker:position.symbol!.trim().toUpperCase(),primaryAccountCode:"N",currentPhase:"n_stock_holding",currentAccountCode:"N",currentShares:position.quantity!,averageCostUSD:position.averageOpenPrice!,usdCashImpact:0,cumulativePremiumUSD:0,cumulativeStockRealizedPnlUSD:0,cumulativeFeesUSD:0,cumulativeTotalPnlUSD:0,eventIds:[],linkedSimulationIds:[],openedAt:formatLocalDate(),openingStockBalance:{source:"saxo_current_position",environment:"live",accountKey:position.accountKey!,uic:position.uic!,positionId:position.positionId!,observedAt:position.fetchedAt!,registeredAt,shares:position.quantity!,averageCostUSD:position.averageOpenPrice!,priorHistory:"unreconciled"}};
    const wheelCyclesByWorkspace={...snapshot,live:[cycle,...snapshot.live]};
    try {window.localStorage.setItem(WHEEL_KEY,JSON.stringify(wheelCyclesByWorkspace));} catch {return {ok:false,reason:"管理記録の保存に失敗しました。変更していません。"};}
    set({wheelCyclesByWorkspace,wheelCycles:wheelCyclesByWorkspace.live});
    return {ok:true,cycleId:id};
  },
  commitSaxoAcquisition: (workspace, expected, next, mode) => {
    const state = get();
    const displayed = state.simulations.find(item => item.id === expected.id);
    if (state.activeWorkspace !== workspace || !displayed || JSON.stringify(displayed) !== JSON.stringify(expected) || next.id !== expected.id) return { ok: false, reason: "対象が更新されました。もう一度確認してください。" };
    const current = state.simulationsByWorkspace[workspace];
    if (!current.some(item => item.id === expected.id)) return { ok: false, reason: "対象が見つかりません。" };
    let persisted: string | null;
    try {
      persisted = window.localStorage.getItem(SIMULATIONS_KEY);
      const envelope = JSON.stringify(packStrategyEnvelope(state.simulationsByWorkspace, state.strategyLedgersByWorkspace));
      if (!persisted || JSON.stringify(JSON.parse(persisted)) !== envelope) return { ok: false, reason: "保存データが別の画面で更新されたか、現在の表示と一致しません。再確認してください。" };
    } catch { return { ok: false, reason: "保存データを確認できません。確認待ちのままです。" }; }
    if (mode === "owner_confirmed") {
      const allowed = ownerConfirmedAssignment(expected);
      if (workspace !== "live" || !allowed || JSON.stringify(allowed) !== JSON.stringify(next)) return { ok: false, reason: "取得記録の内容や口座に不足・不一致があります。変更していません。" };
      try {
        if (window.localStorage.getItem("us-options-active-workspace") !== JSON.stringify("live")) return { ok: false, reason: "作業対象の口座表示が変更されました。保存していません。" };
        const key = "us-options-owner-assignment-checkpoint-v1";
        const raw = window.localStorage.getItem(key);
        const checkpoints = raw === null ? [] : JSON.parse(raw);
        if (!Array.isArray(checkpoints)) return { ok: false, reason: "保存前の保全記録を確認できません。" };
        const backup = JSON.stringify([...checkpoints, { version: 1, workspace, createdAt: new Date().toISOString(), simulationsRaw: persisted }]);
        window.localStorage.setItem(key, backup);
        if (window.localStorage.getItem(key) !== backup || window.localStorage.getItem(SIMULATIONS_KEY) !== persisted ||
            window.localStorage.getItem("us-options-active-workspace") !== JSON.stringify("live") ||
            get().activeWorkspace !== workspace || JSON.stringify(get().simulationsByWorkspace) !== JSON.stringify(state.simulationsByWorkspace) ||
            JSON.stringify(get().strategyLedgersByWorkspace) !== JSON.stringify(state.strategyLedgersByWorkspace)) {
          return { ok: false, reason: "保全中に記録が変更されました。保存していません。" };
        }
      } catch { return { ok: false, reason: "保存前の保全に失敗しました。確認待ちのままです。" }; }
    }
    const sourceSafe = mergeStrategyViewUpdates(current, [next], state.strategyLedgersByWorkspace[workspace]).find(item => item.id === next.id);
    if (!sourceSafe) return { ok: false, reason: "対象を安全に保存できません。" };
    const simulations = current.map(item => item.id === next.id ? sourceSafe : item);
    const simulationsByWorkspace = { ...state.simulationsByWorkspace, [workspace]: simulations };
    try { window.localStorage.setItem(SIMULATIONS_KEY, JSON.stringify(packStrategyEnvelope(simulationsByWorkspace, state.strategyLedgersByWorkspace))); }
    catch { return { ok: false, reason: "保存に失敗しました。確認待ちのままです。" }; }
    set({ simulationsByWorkspace, simulations: projectStrategyWorkspace(simulations, state.strategyLedgersByWorkspace[workspace]) });
    return { ok: true };
  },
  upsertSimulation: (simulation) =>
    set((state) => {
      const current = state.simulationsByWorkspace[state.activeWorkspace];
      const sourceSafe = mergeStrategyViewUpdates(current, [simulation], state.strategyLedgersByWorkspace[state.activeWorkspace]).find(item => item.id === simulation.id)!;
      const normalized = normalizeSimulation(hydrateStrategyRecords([sourceSafe, ...current.filter(item => item.id !== sourceSafe.id)], state.strategyLedgersByWorkspace[state.activeWorkspace])[0], state.activeWorkspace);
      const exists = current.some((item) => item.id === normalized.id);
      const simulations = exists ? current.map((item) => (item.id === normalized.id ? normalized : item)) : [normalized, ...current];
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: simulations };
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: normalized.id };
      let wheelCycles = state.wheelCyclesByWorkspace[state.activeWorkspace];
      let wheelEvents = state.wheelEventsByWorkspace[state.activeWorkspace];
      if (hasConfirmedCoveredCallEntry(normalized)) {
        const alreadyOpened = wheelEvents.some((event) => event.type === "covered_call_opened" && event.linkedSimulationId === normalized.id);
        const targetCycle = wheelCycles.find(
          (cycle) =>
            cycle.currentPhase === "n_stock_holding" &&
            cycle.ticker.toUpperCase() === normalized.ticker.toUpperCase() &&
            (cycle.linkedSimulationIds.includes(normalized.id) || cycle.currentShares >= (normalized.stockPosition?.shares ?? 0)),
        );
        if (!alreadyOpened && targetCycle) {
          const event: WheelEvent = {
            id: `wheel-event-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            wheelCycleId: targetCycle.id,
            type: "covered_call_opened",
            occurredAt: normalized.entryDate,
            accountCode: "N",
            description: `${normalized.ticker} N口座カバードコールを建玉開始`,
            feeUSD: calculateCoveredCallEntryFeesUSD(normalized),
            usdPnl: 0,
            phaseAfter: "n_covered_call",
            linkedSimulationId: normalized.id,
          };
          wheelEvents = [event, ...wheelEvents];
          wheelCycles = wheelCycles.map((cycle) =>
            cycle.id === targetCycle.id
              ? {
                  ...cycle,
                  currentPhase: "n_covered_call",
                  currentAccountCode: "N",
                  eventIds: [...cycle.eventIds, event.id],
                  linkedSimulationIds: Array.from(new Set([...cycle.linkedSimulationIds, normalized.id])),
                }
              : cycle,
          );
        }
      }
      const synced = syncWheelCycleWithCoveredCallSimulation({
        simulation: normalized,
        wheelCycles,
        wheelEvents,
        workspace: state.activeWorkspace,
        simulations,
      });
      wheelCycles = synced.wheelCycles;
      wheelEvents = synced.wheelEvents;
      const shortPutSynced = syncWheelCycleWithNShortPutSimulation({
        simulation: normalized,
        wheelCycles,
        wheelEvents,
        workspace: state.activeWorkspace,
        simulations,
      });
      wheelCycles = shortPutSynced.wheelCycles;
      wheelEvents = shortPutSynced.wheelEvents;
      const reconciled = reconcileWheelDerivedState({
        cycles: wheelCycles,
        events: wheelEvents,
        simulations,
        workspace: state.activeWorkspace,
      });
      wheelCycles = reconciled.cycles;
      wheelEvents = reconciled.events;
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      const wheelEventsByWorkspace = { ...state.wheelEventsByWorkspace, [state.activeWorkspace]: wheelEvents };
      saveJson(SIMULATIONS_KEY, simulationsByWorkspace);
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      saveJson(WHEEL_EVENTS_KEY, wheelEventsByWorkspace);
      return { simulationsByWorkspace, selectedSimulationIds, wheelCyclesByWorkspace, wheelEventsByWorkspace, simulations: projectStrategyWorkspace(simulations, state.strategyLedgersByWorkspace[state.activeWorkspace]), wheelCycles, wheelEvents, selectedSimulationId: normalized.id };
    }),
  applySimulationBatch: (simulations) =>
    set((state) => {
      const records = mergeStrategyViewUpdates(state.simulationsByWorkspace[state.activeWorkspace], simulations, state.strategyLedgersByWorkspace[state.activeWorkspace]);
      const normalized = hydrateStrategyRecords(records, state.strategyLedgersByWorkspace[state.activeWorkspace]).map((simulation) => normalizeSimulation(simulation, state.activeWorkspace));
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: normalized };
      const reconciled = reconcileWheelDerivedState({
        cycles: state.wheelCyclesByWorkspace[state.activeWorkspace],
        events: state.wheelEventsByWorkspace[state.activeWorkspace],
        simulations: projectStrategyWorkspace(normalized, state.strategyLedgersByWorkspace[state.activeWorkspace]),
        workspace: state.activeWorkspace,
      });
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: reconciled.cycles };
      const wheelEventsByWorkspace = { ...state.wheelEventsByWorkspace, [state.activeWorkspace]: reconciled.events };
      saveJson(SIMULATIONS_KEY, simulationsByWorkspace);
      if (reconciled.changed) {
        saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
        saveJson(WHEEL_EVENTS_KEY, wheelEventsByWorkspace);
      }
      return {
        simulationsByWorkspace,
        simulations: projectStrategyWorkspace(normalized, state.strategyLedgersByWorkspace[state.activeWorkspace]),
        wheelCyclesByWorkspace,
        wheelEventsByWorkspace,
        wheelCycles: reconciled.cycles,
        wheelEvents: reconciled.events,
      };
    }),
  replaceWorkspaceData: (incoming) =>
    set((state) => {
      if (incoming.simulations.some(simulation => simulation.strategyGroupId) && !incoming.strategyLedger) throw new Error("戦略台帳を含まないバックアップです。現在の記録は変更していません。");
      const importedLedger = incoming.strategyLedger ?? emptyStrategyLedger();
      if (importedLedger.schema !== 1 || !Array.isArray(importedLedger.fills) || !Array.isArray(importedLedger.allocations) || !Array.isArray(importedLedger.commits)) throw new Error("戦略台帳の形式が不正です。");
      const simulations = hydrateStrategyRecords(incoming.simulations, importedLedger).map((simulation) =>
        normalizeSimulation({
          ...simulation,
          id: simulation.id || `${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        }, state.activeWorkspace),
      );
      const accountInputs = accountStatesToInputs(incoming.accountStates, state.accountInputsByWorkspace[state.activeWorkspace]);
      const reconciled = reconcileWheelDerivedState({
        cycles: (incoming.wheelCycles ?? state.wheelCyclesByWorkspace[state.activeWorkspace]).map(normalizeWheelCycle),
        events: incoming.wheelEvents ?? state.wheelEventsByWorkspace[state.activeWorkspace],
        simulations,
        workspace: state.activeWorkspace,
      });
      const wheelCycles = reconciled.cycles;
      const wheelEvents = reconciled.events;
      const stockTransfers = incoming.stockTransfers ?? state.stockTransfersByWorkspace[state.activeWorkspace];
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: simulations };
      const accountInputsByWorkspace = { ...state.accountInputsByWorkspace, [state.activeWorkspace]: accountInputs };
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      const wheelEventsByWorkspace = { ...state.wheelEventsByWorkspace, [state.activeWorkspace]: wheelEvents };
      const stockTransfersByWorkspace = { ...state.stockTransfersByWorkspace, [state.activeWorkspace]: stockTransfers };
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: simulations[0]?.id ?? "" };
      const strategyLedgersByWorkspace = { ...state.strategyLedgersByWorkspace, [state.activeWorkspace]: importedLedger };
      window.localStorage.setItem(SIMULATIONS_KEY, JSON.stringify(packStrategyEnvelope(simulationsByWorkspace, strategyLedgersByWorkspace)));
      runtimeStrategyLedgers = strategyLedgersByWorkspace;
      saveJson(ACCOUNT_KEY, accountInputsByWorkspace);
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      saveJson(WHEEL_EVENTS_KEY, wheelEventsByWorkspace);
      saveJson(STOCK_TRANSFERS_KEY, stockTransfersByWorkspace);
      return {
        simulationsByWorkspace,
        accountInputsByWorkspace,
        wheelCyclesByWorkspace,
        wheelEventsByWorkspace,
        stockTransfersByWorkspace,
        selectedSimulationIds,
        strategyLedgersByWorkspace,
        simulations: projectStrategyWorkspace(simulations, importedLedger),
        accountInputs,
        wheelCycles,
        wheelEvents,
        stockTransfers,
        selectedSimulationId: selectedSimulationIds[state.activeWorkspace],
      };
    }),
  deleteSimulation: (id) =>
    set((state) => {
      const ledger = state.strategyLedgersByWorkspace[state.activeWorkspace];
      if (state.simulationsByWorkspace[state.activeWorkspace].some(item => item.id === id && item.strategyGroupId) || ledger.fills.some(fill => fill.existing?.simulationId === id && ledger.allocations.some(allocation => allocation.eventKey === fill.key))) return state;
      const simulations = state.simulationsByWorkspace[state.activeWorkspace].filter((item) => item.id !== id);
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: simulations };
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: simulations[0]?.id ?? "" };
      saveJson(SIMULATIONS_KEY, simulationsByWorkspace);
      return {
        simulationsByWorkspace,
        selectedSimulationIds,
        simulations,
        selectedSimulationId: selectedSimulationIds[state.activeWorkspace],
      };
    }),
  selectSimulation: (id) =>
    set((state) => {
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: id };
      return { selectedSimulationIds, selectedSimulationId: id };
    }),
  createWheelCycleFromSimulation: (simulation) =>
    set((state) => {
      const normalized = normalizeSimulation(simulation, state.activeWorkspace);
      const isNPutPolicyManaged =
        (normalized.accountEnvironment === "PROD_N_USD_SETTLEMENT" || normalized.accountCode === "N") &&
        (normalized.strategyType === "short_put" || normalized.strategyType === "synthetic_forward") &&
        normalized.optionLegs.some((leg) => leg.type === "put" && leg.side === "sell");
      if (isNPutPolicyManaged) return {};
      const existing = state.wheelCyclesByWorkspace[state.activeWorkspace].find(
        (cycle) => cycle.ticker === normalized.ticker && cycle.linkedSimulationIds.includes(normalized.id),
      );
      if (existing) return {};
      const phase: WheelPhase =
        normalized.accountEnvironment !== "PROD_N_USD_SETTLEMENT"
          ? normalized.status === "assigned"
            ? "p_assigned_stock"
            : "p_short_put"
          : normalized.strategyType === "covered_call"
            ? "n_covered_call"
            : normalized.status === "assigned"
              ? "n_stock_holding"
              : "n_short_put";
      const premiumUSD = normalized.optionLegs
        .filter((leg) => leg.side === "sell")
        .reduce((sum, leg) => sum + leg.premiumUSD * leg.quantity * 100, 0);
      const feesUSD = calculateWheelFeesFromSimulation(normalized);
      const cycle: WheelCycle = {
        id: `wheel-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        ticker: normalized.ticker,
        primaryAccountCode: "N",
        currentPhase: phase,
        currentAccountCode: normalized.accountCode,
        currentShares: normalized.stockPosition?.shares ?? 0,
        averageCostUSD: normalized.stockPosition?.averageCostUSD ?? 0,
        usdCashImpact: premiumUSD - feesUSD,
        cumulativePremiumUSD: premiumUSD,
        cumulativeStockRealizedPnlUSD: 0,
        cumulativeFeesUSD: feesUSD,
        cumulativeTotalPnlUSD: premiumUSD - feesUSD,
        referenceFxRateJPY: normalized.referenceFxRateJPY ?? normalized.fxRateJPY,
        eventIds: [],
        linkedSimulationIds: [normalized.id],
        openedAt: normalized.entryDate,
      };
      const wheelCycles = [cycle, ...state.wheelCyclesByWorkspace[state.activeWorkspace]];
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      return { wheelCyclesByWorkspace, wheelCycles };
    }),
  createStockTransferFromSimulation: (simulation) =>
    set((state) => {
      const normalized = normalizeSimulation(simulation, state.activeWorkspace);
      const shares = normalized.stockPosition?.shares ?? 0;
      if (normalized.accountEnvironment !== "PROD_P_JPY_SETTLEMENT" || shares <= 0) return {};
      const existingTransfer = state.stockTransfersByWorkspace[state.activeWorkspace].some(
        (transfer) =>
          transfer.sourceSimulationId === normalized.id &&
          transfer.toAccountCode === "N" &&
          Math.abs(transfer.shares - shares) <= 0.0001,
      );
      if (existingTransfer) return {};
      const id = `stock-transfer-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const transfer: StockTransferEvent = {
        id,
        ticker: normalized.ticker,
        fromAccountCode: "P",
        toAccountCode: "N",
        shares,
        transferDate: formatLocalDate(),
        costBasisUSD: normalized.stockPosition?.averageCostUSD ?? normalized.currentPriceUSD,
        sourceSimulationId: normalized.id,
        memo: "P口座で取得した株式をN口座ホイールへ移管。売却損益には含めません。",
      };
      const existingCycle = state.wheelCyclesByWorkspace[state.activeWorkspace].find(
        (cycle) => cycle.ticker === normalized.ticker && cycle.currentPhase !== "cycle_closed",
      );
      const wheelCycleId = existingCycle?.id ?? `wheel-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      transfer.destinationWheelCycleId = wheelCycleId;
      const event: WheelEvent = {
        id: `wheel-event-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        wheelCycleId,
        type: "stock_transfer",
        occurredAt: transfer.transferDate,
        accountCode: "N",
        description: `${normalized.ticker} ${shares}株をP口座からN口座へ移管`,
        sharesChange: shares,
        phaseAfter: "n_stock_holding",
        linkedSimulationId: normalized.id,
        linkedTransferId: id,
      };
      const nextCycle: WheelCycle = existingCycle
        ? {
            ...existingCycle,
            currentPhase: "n_stock_holding",
            currentAccountCode: "N",
            currentShares: existingCycle.currentShares + shares,
            averageCostUSD: transfer.costBasisUSD,
            eventIds: [...existingCycle.eventIds, event.id],
            linkedSimulationIds: Array.from(new Set([...existingCycle.linkedSimulationIds, normalized.id])),
          }
        : {
            id: wheelCycleId,
            ticker: normalized.ticker,
            primaryAccountCode: "N",
            currentPhase: "n_stock_holding",
            currentAccountCode: "N",
            currentShares: shares,
            averageCostUSD: transfer.costBasisUSD,
            usdCashImpact: 0,
            cumulativePremiumUSD: 0,
            cumulativeStockRealizedPnlUSD: 0,
            cumulativeFeesUSD: 0,
            cumulativeTotalPnlUSD: 0,
            referenceFxRateJPY: normalized.referenceFxRateJPY ?? normalized.fxRateJPY,
            eventIds: [event.id],
            linkedSimulationIds: [normalized.id],
            openedAt: transfer.transferDate,
            memo: "P口座から移管した株式をN口座カバードコールに使うサイクル。",
          };
      const wheelCycles = existingCycle
        ? state.wheelCyclesByWorkspace[state.activeWorkspace].map((cycle) => (cycle.id === existingCycle.id ? nextCycle : cycle))
        : [nextCycle, ...state.wheelCyclesByWorkspace[state.activeWorkspace]];
      const wheelEvents = [event, ...state.wheelEventsByWorkspace[state.activeWorkspace]];
      const stockTransfers = [transfer, ...state.stockTransfersByWorkspace[state.activeWorkspace]];
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      const wheelEventsByWorkspace = { ...state.wheelEventsByWorkspace, [state.activeWorkspace]: wheelEvents };
      const stockTransfersByWorkspace = { ...state.stockTransfersByWorkspace, [state.activeWorkspace]: stockTransfers };
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      saveJson(WHEEL_EVENTS_KEY, wheelEventsByWorkspace);
      saveJson(STOCK_TRANSFERS_KEY, stockTransfersByWorkspace);
      return { wheelCyclesByWorkspace, wheelEventsByWorkspace, stockTransfersByWorkspace, wheelCycles, wheelEvents, stockTransfers };
    }),
  createCoveredCallDraftFromWheelCycle: (cycleId) => {
    let targetId: string | undefined;
    set((state) => {
      const cycle = state.wheelCyclesByWorkspace[state.activeWorkspace].find((item) => item.id === cycleId);
      if (!cycle || cycle.currentPhase !== "n_stock_holding" || cycle.currentShares < 100) return {};
      const existing = state.simulationsByWorkspace[state.activeWorkspace].find(
        (simulation) =>
          simulation.strategyType === "covered_call" &&
          simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" &&
          simulation.ticker.toUpperCase() === cycle.ticker.toUpperCase() &&
          ["planned", "open"].includes(simulation.status) &&
          (cycle.linkedSimulationIds.includes(simulation.id) ||
            (simulation.stockPosition?.shares ?? 0) <= cycle.currentShares),
      );
      if (existing) {
        targetId = existing.id;
        const wheelCycles = state.wheelCyclesByWorkspace[state.activeWorkspace].map((item) =>
          item.id === cycle.id && !item.linkedSimulationIds.includes(existing.id)
            ? { ...item, linkedSimulationIds: [...item.linkedSimulationIds, existing.id] }
            : item,
        );
        const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
        saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
        return { wheelCyclesByWorkspace, wheelCycles };
      }
      const draft = buildCoveredCallDraftFromWheelCycle(cycle, state.activeWorkspace);
      if (!draft) return {};
      const normalized = normalizeSimulation(draft, state.activeWorkspace);
      targetId = normalized.id;
      const simulations = [normalized, ...state.simulationsByWorkspace[state.activeWorkspace]];
      const wheelCycles = state.wheelCyclesByWorkspace[state.activeWorkspace].map((item) =>
        item.id === cycle.id
          ? { ...item, linkedSimulationIds: Array.from(new Set([...item.linkedSimulationIds, normalized.id])) }
          : item,
      );
      const simulationsByWorkspace = { ...state.simulationsByWorkspace, [state.activeWorkspace]: simulations };
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      const selectedSimulationIds = { ...state.selectedSimulationIds, [state.activeWorkspace]: normalized.id };
      saveJson(SIMULATIONS_KEY, simulationsByWorkspace);
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      return {
        simulationsByWorkspace,
        wheelCyclesByWorkspace,
        selectedSimulationIds,
        simulations,
        wheelCycles,
        selectedSimulationId: normalized.id,
      };
    });
    return targetId;
  },
  linkCoveredCallToWheelCycle: (simulationId, cycleId) =>
    set((state) => {
      const simulation = state.simulationsByWorkspace[state.activeWorkspace].find((item) => item.id === simulationId);
      if (!simulation || simulation.strategyType !== "covered_call") return {};
      const requiredShares = getCoveredCallRequiredShares(simulation);
      if (requiredShares <= 0) return {};
      const targetCycle = state.wheelCyclesByWorkspace[state.activeWorkspace].find(
        (cycle) =>
          (cycleId ? cycle.id === cycleId : true) &&
          cycle.ticker.toUpperCase() === simulation.ticker.toUpperCase() &&
          ["n_stock_holding", "n_covered_call"].includes(cycle.currentPhase) &&
          cycle.currentShares >= requiredShares,
      );
      if (!targetCycle) return {};

      let wheelEvents = state.wheelEventsByWorkspace[state.activeWorkspace];
      let eventIds = targetCycle.eventIds;
      const alreadyOpened = wheelEvents.some(
        (event) => event.type === "covered_call_opened" && event.linkedSimulationId === simulation.id,
      );
      const shouldOpenCoveredCall = hasConfirmedCoveredCallEntry(simulation) && targetCycle.currentPhase === "n_stock_holding";
      if (shouldOpenCoveredCall && !alreadyOpened) {
        const event: WheelEvent = {
          id: `wheel-event-${state.activeWorkspace}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          wheelCycleId: targetCycle.id,
          type: "covered_call_opened",
          occurredAt: simulation.entryDate,
          accountCode: "N",
          description: `${simulation.ticker} N口座カバードコールを建玉開始`,
          feeUSD: calculateCoveredCallEntryFeesUSD(simulation),
          usdPnl: 0,
          phaseAfter: "n_covered_call",
          linkedSimulationId: simulation.id,
        };
        wheelEvents = [event, ...wheelEvents];
        eventIds = [...eventIds, event.id];
      } else if (alreadyOpened) {
        wheelEvents = updateWheelEventFee(wheelEvents, "covered_call_opened", simulation.id, calculateCoveredCallEntryFeesUSD(simulation));
      }

      const wheelCycles: WheelCycle[] = state.wheelCyclesByWorkspace[state.activeWorkspace].map((cycle) =>
        cycle.id === targetCycle.id
          ? withRecalculatedWheelCycleFees({
              ...cycle,
              currentPhase: shouldOpenCoveredCall ? "n_covered_call" : cycle.currentPhase,
              currentAccountCode: "N" as const,
              eventIds,
              linkedSimulationIds: Array.from(new Set([...cycle.linkedSimulationIds, simulation.id])),
            }, state.simulationsByWorkspace[state.activeWorkspace])
          : cycle,
      );
      const wheelCyclesByWorkspace = { ...state.wheelCyclesByWorkspace, [state.activeWorkspace]: wheelCycles };
      const wheelEventsByWorkspace = { ...state.wheelEventsByWorkspace, [state.activeWorkspace]: wheelEvents };
      saveJson(WHEEL_KEY, wheelCyclesByWorkspace);
      saveJson(WHEEL_EVENTS_KEY, wheelEventsByWorkspace);
      return {
        wheelCyclesByWorkspace,
        wheelEventsByWorkspace,
        wheelCycles,
        wheelEvents,
      };
    }),
  updateSettings: (settings) =>
    set((state) => {
      const next = { ...state.settings, ...settings };
      saveJson(SETTINGS_KEY, next);
      return { settings: next };
    }),
}));

useOptionsStore.subscribe(state => { runtimeStrategyLedgers = state.strategyLedgersByWorkspace; });
