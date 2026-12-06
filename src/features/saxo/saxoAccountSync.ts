import type {
  AccountState,
  Currency,
  OptionCloseExecution,
  OptionEntryExecution,
  OptionLeg,
  SaxoAccountCode,
  StockAcquisition,
  TradeSimulation,
} from "@/types/domain";
import { getOptionLegCloseProgress } from "@/domain/optionCloseExecutions";
import { isValidCalendarDate } from "@/domain/syntheticPositionDates";

export type SaxoEnvironment = "sim" | "live";
export type SaxoMappedCode = SaxoAccountCode | "ignore" | "unmapped";

export type SaxoApiStatus = {
  mode: "saxo_readonly";
  apiContractVersion?: string;
  capabilities?: { optionPremiumCandidate?: boolean; bulkOptionPremiumPreview?: boolean; tokenPersistence?: boolean };
  connected: boolean;
  connectionState?: "disconnected" | "connected" | "reconnect_required";
  environment: SaxoEnvironment;
  environmentConfigured?: boolean;
  environmentRaw?: string;
  hasToken: boolean;
  tokenExpiresAt?: string;
  refreshTokenExpiresAt?: string;
  connectionExpiresAt?: string;
  lastSyncedAt?: string;
  readOnly: true;
  orderEndpointsEnabled: false;
  bindAddress: "127.0.0.1";
  oauthConfigured: boolean;
  clientIdConfigured?: boolean;
  redirectUri?: string;
  expectedRedirectUri?: string;
  connectionError?: string;
  configurationWarnings?: { code: string; message: string }[];
  tokenPersistence?: SaxoTokenPersistenceStatus;
  message?: string;
};

export type SaxoTokenPersistenceStatus = {
  supported: boolean;
  enabled: boolean;
  restored: boolean;
  storage: "macOS Keychain" | string;
  status:
    | "not_checked"
    | "unsupported"
    | "not_configured"
    | "not_saved"
    | "saved"
    | "restored"
    | "refreshed"
    | "disabled"
    | "logged_out"
    | "expired"
    | "invalid"
    | "mismatch"
    | "client_changed"
    | string;
  message?: string;
  savedAt?: string;
  restoredAt?: string;
};

export type SaxoConfigStatus = {
  mode: "saxo_readonly";
  readOnly: true;
  bindAddress: "127.0.0.1";
  clientIdConfigured: boolean;
  clientIdMasked?: string;
  environment: SaxoEnvironment;
  environmentConfigured: boolean;
  redirectUri: string;
  expectedRedirectUri: string;
  localConfigFile: ".env.local";
  localConfigFileExists: boolean;
  configurationWarnings: { code: string; message: string }[];
  message?: string;
};

export type SaxoApiAccount = {
  accountKey: string;
  accountId?: string;
  accountNumber?: string;
  displayName?: string;
  currency?: Currency | string;
  environment: SaxoEnvironment;
  isTrialAccount?: boolean;
  raw?: unknown;
};

export type SaxoAccountMapping = {
  workspace: "demo" | "real";
  accountKey: string;
  accountId?: string;
  accountNumber?: string;
  displayName?: string;
  currency: Currency | string;
  mappedCode: SaxoMappedCode;
  environment: SaxoEnvironment;
  isTrialAccount?: boolean;
  confirmedByUser: boolean;
  confirmedAt?: string;
};

export type SaxoApiAccountSnapshot = {
  accountKey: string;
  accountId?: string;
  displayName?: string;
  currency: Currency | string;
  environment?: SaxoEnvironment;
  isTrialAccount?: boolean;
  values: {
    cashBalance?: number;
    buyingPower?: number;
    accountValue?: number;
    saxoTotalValue?: number;
    marginAvailable?: number;
    marginUsagePercent?: number;
  };
  missingFields: string[];
  fetchedAt: string;
  raw?: unknown;
};

export type SaxoPositionAccountAssignment = SaxoAccountCode | "unassigned" | "ignored";
export type SaxoPositionKind = "option" | "stock" | "other";
export type SaxoPositionSide = "short" | "long" | "unknown";
export type SaxoPositionMatchStatus =
  | "matched"
  | "quantity_diff"
  | "price_diff"
  | "app_missing"
  | "saxo_missing"
  | "unknown";

export type SaxoApiPositionSnapshot = {
  valuation?: import("@/types/domain").SaxoPositionValuation;
  id: string;
  positionId?: string;
  accountKey: string;
  accountId?: string;
  displayName?: string;
  accountAssignment: SaxoPositionAccountAssignment;
  accountCode?: SaxoAccountCode;
  environment?: SaxoEnvironment;
  symbol?: string;
  stockIdentityStatus?: "verified" | "missing_identity" | "missing_symbol" | "conflict" | "unavailable";
  stockIdentityFetchedAt?: string;
  stockIdentityErrorStatus?: number;
  symbolSourceField?: string;
  underlyingName?: string;
  underlyingSymbol?: string;
  underlyingIdentity?: string;
  underlyingIdentitySource?: string;
  underlyingUic?: number;
  underlyingAssetType?: string;
  assetType?: string;
  kind: SaxoPositionKind;
  quantity?: number;
  side: SaxoPositionSide;
  currentPrice?: number;
  unrealizedPnl?: number;
  unrealizedPnlCurrency?: Currency | string;
  marketValue?: number;
  marketValueCurrency?: Currency | string;
  currency?: Currency | string;
  currencySourceField?: string;
  optionType?: "call" | "put" | "unknown";
  strike?: number;
  expiry?: string;
  contractSize?: number;
  contractSizeSourceField?: string;
  sourceMissingFields?: string[];
  specificationConflicts?: Array<"currency" | "contractSize">;
  premiumOpenPrice?: number;
  currentOptionPrice?: number;
  instrumentCode?: string;
  uic?: number;
  /** Explicit Saxo parent evidence only. Absence must not trigger automatic pairing. */
  multiLegOrderId?: string;
  multiLegOrderIdSourceField?: string;
  /** Explicit instrument specification only; no standard-deliverable fallback. */
  settlementType?: string;
  deliverableIdentity?: string;
  underlyingTypeCategory?: string;
  contractSpecificationSource?: string;
  shareQuantity?: number;
  averageOpenPrice?: number;
  currentStockPrice?: number;
  openingExecution?: {
    executionTimeUtc?: string;
    executionTimeSourceField?: string;
    openingFxRate?: number;
    openingFxRateSourceField?: string;
    marketValueOpenInBaseCurrency?: number;
    marketValueOpenSourceField?: string;
    tradeCostsTotalInBaseCurrency?: number;
    tradeCostsTotalSourceField?: string;
    /** Explicit OpenCostInBaseCurrency components only; omitted components are never zero-filled. */
    openingTransactionCostComponents?: Record<string, number>;
    openingTransactionCostCompleteness?: "component_aggregate" | "partial";
    openingTransactionCostSourceField?: string;
    capturedAt: string;
  };
  missingFields: string[];
  fetchedAt: string;
  raw?: unknown;
};

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function getOpeningTransactionCostComponents(position: SaxoApiPositionSnapshot): Record<string, number> | undefined {
  const normalizedComponents = position.openingExecution?.openingTransactionCostComponents;
  if (normalizedComponents && Object.keys(normalizedComponents).length > 0) return normalizedComponents;
  const rawOpenCost = (position.raw as { Costs?: { OpenCostInBaseCurrency?: Record<string, unknown> } } | undefined)
    ?.Costs?.OpenCostInBaseCurrency;
  if (!rawOpenCost) return undefined;
  const componentEntries = Object.entries(rawOpenCost)
    .map(([name, value]) => [name, parseFiniteNumber(value)] as const)
    .filter((entry): entry is [string, number] => entry[1] !== undefined);
  return componentEntries.length > 0 ? Object.fromEntries(componentEntries) : undefined;
}

export type OpeningEvidenceSource = "position" | "trade_history" | "manual";
export type OpeningExecutionEvidence<T> = {
  value: T;
  source: OpeningEvidenceSource;
  sourceField: string;
  capturedAt: string;
  completeness: "direct" | "component_aggregate" | "partial" | "cross_validated_component_aggregate";
  components?: Record<string, number>;
};
export type OpeningExecutionResolution = {
  executionTimeUtc?: OpeningExecutionEvidence<string>;
  openingFxRate?: OpeningExecutionEvidence<number>;
  openingPremiumJpy?: OpeningExecutionEvidence<number>;
  openingTransactionCostJpy?: OpeningExecutionEvidence<number>;
  currencyConversionCostJpy?: OpeningExecutionEvidence<number>;
  totalTransactionCostJpy?: OpeningExecutionEvidence<number>;
  openingBookedAmountJpy?: OpeningExecutionEvidence<number>;
  historyStatus: "history_not_fetched" | "history_fetch_failed" | "history_no_usable_match" | "history_match_missing_fields" | "history_match_complete" | "source_conflict";
};

export type OpeningHistoryFetchState = "fetched" | "not_fetched" | "fetch_failed";

export function mapOpeningExecutionHistoryStatusToEntryCompletionStatus(
  historyStatus: OpeningExecutionResolution["historyStatus"],
): OptionEntryExecution["historyCompletionStatus"] {
  return historyStatus;
}

/**
 * Resolves direct opening evidence only.  In particular, it never derives a
 * premium from price × FX, never uses current P/L or TradeCostsTotal, and
 * never substitutes omitted OpenCost components with zero.
 */
export function resolveOpeningExecution(
  position: SaxoApiPositionSnapshot,
  historyMatches: SaxoEntryHistoryMatch[],
  historyFetchState: OpeningHistoryFetchState | boolean = "fetched",
): OpeningExecutionResolution {
  const normalizedFetchState: OpeningHistoryFetchState = typeof historyFetchState === "boolean"
    ? historyFetchState ? "fetched" : "not_fetched"
    : historyFetchState;
  const historyEvidence = resolveEntryHistoryEvidence(historyMatches);
  const history = historyEvidence.item;
  const capturedAt = position.openingExecution?.capturedAt ?? position.fetchedAt;
  const resolvedAccountCode = position.accountAssignment === "P" || position.accountAssignment === "N"
    ? position.accountAssignment
    : history?.accountCode;
  const fromPosition = <T,>(value: T | undefined, sourceField: string | undefined, completeness: OpeningExecutionEvidence<T>["completeness"] = "direct") =>
    value === undefined || !sourceField ? undefined : { value, source: "position" as const, sourceField, capturedAt, completeness };
  const fromHistory = <T,>(value: T | undefined, sourceField: string) =>
    value === undefined ? undefined : { value, source: "trade_history" as const, sourceField, capturedAt: position.fetchedAt, completeness: "direct" as const };
  const isPJPY = resolvedAccountCode === "P";
  const componentValues = getOpeningTransactionCostComponents(position);
  const componentCost = componentValues && Object.keys(componentValues).length > 0
    ? Object.values(componentValues).reduce((sum, value) => sum + value, 0)
    : undefined;
  const booked = isPJPY ? history?.bookedAmountAccountCurrency : undefined;
  const premium = isPJPY ? position.openingExecution?.marketValueOpenInBaseCurrency : history?.premiumAmount;
  // Saxo's direct booked amount equals the direct opening market value less
  // explicit opening costs.  Validate that relationship before admitting the
  // component aggregate; neither side is manufactured when it does not hold.
  const costRelationshipMatches = booked !== undefined && premium !== undefined && componentCost !== undefined
    && Math.abs(booked - (premium - Math.abs(componentCost))) <= 1;
  const openingTransactionCostJpy = costRelationshipMatches
    ? {
        value: componentCost!, source: "position" as const,
        sourceField: position.openingExecution?.openingTransactionCostSourceField ?? "Costs.OpenCostInBaseCurrency",
        capturedAt,
        completeness: "cross_validated_component_aggregate" as const,
        components: componentValues,
      }
    : undefined;
  const conflict = isPJPY && history !== undefined && componentCost !== undefined && !costRelationshipMatches;
  const resolution = {
    executionTimeUtc: fromPosition(position.openingExecution?.executionTimeUtc, position.openingExecution?.executionTimeSourceField) ?? fromHistory(history?.tradeDate, "tradeDate"),
    openingFxRate: fromPosition(position.openingExecution?.openingFxRate, position.openingExecution?.openingFxRateSourceField) ?? fromHistory(history?.exchangeRate, "exchangeRate"),
    openingPremiumJpy: isPJPY
      ? fromPosition(position.openingExecution?.marketValueOpenInBaseCurrency, position.openingExecution?.marketValueOpenSourceField)
      : fromHistory(history?.premiumAmount, "premiumAmount"),
    openingTransactionCostJpy: isPJPY
      ? openingTransactionCostJpy
      : fromHistory(history?.transactionCost, "transactionCost"),
    openingBookedAmountJpy: isPJPY
      ? fromHistory(history?.bookedAmountAccountCurrency, "BookedAmountAccountCurrency")
      : fromHistory(history?.bookedAmount, "bookedAmount"),
  };
  const allPFieldsPresent = Boolean(
    resolution.executionTimeUtc && resolution.openingFxRate && resolution.openingPremiumJpy
      && resolution.openingTransactionCostJpy && resolution.openingBookedAmountJpy,
  );
  return {
    ...resolution,
    historyStatus: normalizedFetchState === "not_fetched"
      ? "history_not_fetched"
      : normalizedFetchState === "fetch_failed"
        ? "history_fetch_failed"
        : historyEvidence.sourceConflict
          ? "source_conflict"
          : !history
            ? "history_no_usable_match"
            : conflict
              ? "source_conflict"
              : isPJPY && allPFieldsPresent
                ? "history_match_complete"
                : "history_match_missing_fields",
  };
}

export function mergeOpeningExecutionIntoEntryExecution(
  execution: OptionEntryExecution,
  resolution: OpeningExecutionResolution,
): OptionEntryExecution {
  const hasMissingAutofillableField =
    !execution.tradeDate ||
    execution.brokerBookedAmountJPY === undefined ||
    execution.brokerPremiumJPY === undefined ||
    execution.brokerTransactionCostJPY === undefined ||
    execution.brokerExchangeRateJPY === undefined;
  // A complete confirmed record stays immutable. A historical record saved
  // while a direct field was unavailable may only receive that missing value;
  // manual sources below remain protected.
  const executionTimeUtc = resolution.executionTimeUtc?.source === "position" ? resolution.executionTimeUtc.value : execution.executionTimeUtc;
  const canonicalTradeDate = executionTimeUtc ? toTokyoDate(executionTimeUtc) : execution.canonicalTradeDate;
  const sourceTradeDate = resolution.executionTimeUtc?.source === "trade_history" ? resolution.executionTimeUtc.value : execution.sourceTradeDate;
  const provenanceOnly = {
    ...(executionTimeUtc ? { executionTimeUtc } : {}),
    ...(canonicalTradeDate ? { canonicalTradeDate } : {}),
    ...(sourceTradeDate ? { sourceTradeDate } : {}),
  };
  if (execution.confirmed && !hasMissingAutofillableField) {
    return Object.keys(provenanceOnly).length === 0 ? execution : { ...execution, ...provenanceOnly };
  }
  const nextFieldSources = { ...(execution.openingFieldSources ?? {}) };
  const nextFieldEvidence = { ...(execution.openingFieldEvidence ?? {}) };
  const hasManualTradeDate = execution.openingFieldSources?.tradeDate === "manual";
  const hasDirectHistoryTradeDate = resolution.executionTimeUtc?.source === "trade_history";
  const hasManualTradeDateConflict = Boolean(
    hasManualTradeDate &&
      hasDirectHistoryTradeDate &&
      execution.tradeDate &&
      resolution.executionTimeUtc?.value &&
      execution.tradeDate !== resolution.executionTimeUtc.value,
  );
  const nextExecution: OptionEntryExecution = {
    ...execution,
    ...provenanceOnly,
    historyCompletionStatus: hasManualTradeDateConflict
      ? "source_conflict"
      : mapOpeningExecutionHistoryStatusToEntryCompletionStatus(resolution.historyStatus),
  };
  const canAutofill = (field: keyof NonNullable<OptionEntryExecution["openingFieldSources"]>) => nextFieldSources[field] !== "manual";
  const applyEvidence = (field: keyof NonNullable<OptionEntryExecution["openingFieldEvidence"]>, evidence: OpeningExecutionEvidence<unknown> | undefined) => {
    if (!evidence) return;
    nextFieldEvidence[field] = {
      source: evidence.source,
      sourceField: evidence.sourceField,
      capturedAt: evidence.capturedAt,
      completeness: evidence.completeness,
      ...(evidence.components ? { components: evidence.components } : {}),
    };
  };
  if (!execution.tradeDate && resolution.executionTimeUtc && canAutofill("tradeDate")) {
    nextExecution.tradeDate = resolution.executionTimeUtc.value;
    nextFieldSources.tradeDate = resolution.executionTimeUtc.source;
    applyEvidence("tradeDate", resolution.executionTimeUtc);
  }
  if (
    (execution.brokerBookedAmountJPY === undefined || !Number.isFinite(execution.brokerBookedAmountJPY)) &&
    resolution.openingBookedAmountJpy &&
    canAutofill("brokerBookedAmountJPY")
  ) {
    nextExecution.brokerBookedAmountJPY = resolution.openingBookedAmountJpy.value;
    nextFieldSources.brokerBookedAmountJPY = resolution.openingBookedAmountJpy.source;
    applyEvidence("brokerBookedAmountJPY", resolution.openingBookedAmountJpy);
  }
  if (
    (execution.brokerPremiumJPY === undefined || !Number.isFinite(execution.brokerPremiumJPY)) &&
    resolution.openingPremiumJpy &&
    canAutofill("brokerPremiumJPY")
  ) {
    nextExecution.brokerPremiumJPY = resolution.openingPremiumJpy.value;
    nextFieldSources.brokerPremiumJPY = resolution.openingPremiumJpy.source;
    applyEvidence("brokerPremiumJPY", resolution.openingPremiumJpy);
  }
  if (
    (execution.brokerTransactionCostJPY === undefined || !Number.isFinite(execution.brokerTransactionCostJPY)) &&
    resolution.openingTransactionCostJpy &&
    canAutofill("brokerTransactionCostJPY")
  ) {
    nextExecution.brokerTransactionCostJPY = resolution.openingTransactionCostJpy.value;
    nextFieldSources.brokerTransactionCostJPY = resolution.openingTransactionCostJpy.source;
    applyEvidence("brokerTransactionCostJPY", resolution.openingTransactionCostJpy);
    if ((execution.brokerFeeJPY === undefined || !Number.isFinite(execution.brokerFeeJPY)) && Number.isFinite(resolution.openingTransactionCostJpy.components?.Commission)) {
      nextExecution.brokerFeeJPY = resolution.openingTransactionCostJpy.components?.Commission;
    }
    if ((execution.brokerExchangeFeeJPY === undefined || !Number.isFinite(execution.brokerExchangeFeeJPY)) && Number.isFinite(resolution.openingTransactionCostJpy.components?.ExchangeFee)) {
      nextExecution.brokerExchangeFeeJPY = resolution.openingTransactionCostJpy.components?.ExchangeFee;
    }
    if ((execution.brokerTaxIncludedFeeJPY === undefined || !Number.isFinite(execution.brokerTaxIncludedFeeJPY)) && Number.isFinite(resolution.openingTransactionCostJpy.components?.StampDuty)) {
      nextExecution.brokerTaxIncludedFeeJPY = resolution.openingTransactionCostJpy.components?.StampDuty;
    }
    const otherTransactionCost =
      (resolution.openingTransactionCostJpy.components?.AdditionalTransactionCosts ?? 0) +
      (resolution.openingTransactionCostJpy.components?.ExternalCharges ?? 0) +
      (resolution.openingTransactionCostJpy.components?.PerformanceFee ?? 0);
    if ((execution.brokerOtherTransactionCostJPY === undefined || !Number.isFinite(execution.brokerOtherTransactionCostJPY)) && otherTransactionCost > 0) {
      nextExecution.brokerOtherTransactionCostJPY = otherTransactionCost;
    }
  }
  if (
    (execution.brokerCurrencyConversionCostJPY === undefined || !Number.isFinite(execution.brokerCurrencyConversionCostJPY)) &&
    resolution.currencyConversionCostJpy &&
    canAutofill("brokerCurrencyConversionCostJPY")
  ) {
    nextExecution.brokerCurrencyConversionCostJPY = resolution.currencyConversionCostJpy.value;
    nextFieldSources.brokerCurrencyConversionCostJPY = resolution.currencyConversionCostJpy.source;
    applyEvidence("brokerCurrencyConversionCostJPY", resolution.currencyConversionCostJpy);
  }
  if (
    (execution.brokerTotalTransactionCostJPY === undefined || !Number.isFinite(execution.brokerTotalTransactionCostJPY)) &&
    resolution.totalTransactionCostJpy &&
    canAutofill("brokerTotalTransactionCostJPY")
  ) {
    nextExecution.brokerTotalTransactionCostJPY = resolution.totalTransactionCostJpy.value;
    nextFieldSources.brokerTotalTransactionCostJPY = resolution.totalTransactionCostJpy.source;
    applyEvidence("brokerTotalTransactionCostJPY", resolution.totalTransactionCostJpy);
  }
  if (
    (execution.brokerExchangeRateJPY === undefined || !Number.isFinite(execution.brokerExchangeRateJPY)) &&
    resolution.openingFxRate &&
    canAutofill("brokerExchangeRateJPY")
  ) {
    nextExecution.brokerExchangeRateJPY = resolution.openingFxRate.value;
    nextFieldSources.brokerExchangeRateJPY = resolution.openingFxRate.source;
    applyEvidence("brokerExchangeRateJPY", resolution.openingFxRate);
  }
  if (Object.keys(nextFieldSources).length > 0) {
    nextExecution.openingFieldSources = nextFieldSources;
  }
  if (Object.keys(nextFieldEvidence).length > 0) {
    nextExecution.openingFieldEvidence = nextFieldEvidence;
  }
  return nextExecution;
}

export type SaxoSyntheticForwardPair = {
  id: string;
  callPosition: SaxoApiPositionSnapshot;
  putPosition: SaxoApiPositionSnapshot;
  ticker: string;
  underlyingIdentity: string;
  accountCode: SaxoAccountCode;
  accountKey: string;
  expiry: string;
  strike: number;
  quantity: number;
};

export type SaxoSyntheticForwardHold = {
  id: string;
  callPosition: SaxoApiPositionSnapshot;
  putPosition: SaxoApiPositionSnapshot;
  accountCode: SaxoAccountCode;
  expiry: string;
  strike: number;
  quantity: number;
  reason: string;
};

export type SaxoSyntheticForwardPairing = {
  pairs: SaxoSyntheticForwardPair[];
  holds: SaxoSyntheticForwardHold[];
};

export function findSaxoSyntheticForwardPairs(positions: SaxoApiPositionSnapshot[]): SaxoSyntheticForwardPair[] {
  return findSaxoSyntheticForwardPairing(positions).pairs;
}

export function findSaxoSyntheticForwardPairing(positions: SaxoApiPositionSnapshot[]): SaxoSyntheticForwardPairing {
  const calls = positions.filter((position) => isSaxoSyntheticForwardOption(position) && getSaxoSyntheticForwardOptionDetails(position)?.optionType === "call" && resolveSaxoSyntheticForwardSide(position) === "long" && (position.quantity ?? 0) > 0);
  const puts = positions.filter((position) => isSaxoSyntheticForwardOption(position) && getSaxoSyntheticForwardOptionDetails(position)?.optionType === "put" && resolveSaxoSyntheticForwardSide(position) === "short" && (position.quantity ?? 0) < 0);
  const pairedPutIds = new Set<string>();
  const heldPutIds = new Set<string>();
  const pairs: SaxoSyntheticForwardPair[] = [];
  const holds: SaxoSyntheticForwardHold[] = [];
  for (const callPosition of calls) {
    const callContract = getSaxoSyntheticForwardOptionDetails(callPosition);
    if (!callContract?.expiry || callContract.strike === undefined || callPosition.quantity === undefined) continue;
    const matchingPut = puts.find((candidate) =>
      !pairedPutIds.has(candidate.id) && !heldPutIds.has(candidate.id) &&
      candidate.accountKey === callPosition.accountKey &&
      candidate.accountAssignment === callPosition.accountAssignment &&
      getSaxoSyntheticForwardOptionDetails(candidate)?.expiry === callContract.expiry &&
      Math.abs((getSaxoSyntheticForwardOptionDetails(candidate)?.strike ?? Number.NaN) - callContract.strike) < 0.001 &&
      Math.abs(Math.abs(candidate.quantity ?? 0) - Math.abs(callPosition.quantity ?? 0)) < 0.0001,
    );
    if (!matchingPut) continue;
    const callIdentity = callPosition.underlyingIdentity;
    const putIdentity = matchingPut.underlyingIdentity;
    if (!callIdentity || !putIdentity || callIdentity !== putIdentity) {
      heldPutIds.add(matchingPut.id);
      holds.push({
        id: `synthetic-hold:${callPosition.id}:${matchingPut.id}`,
        callPosition,
        putPosition: matchingPut,
        accountCode: callPosition.accountAssignment as SaxoAccountCode,
        expiry: callContract.expiry,
        strike: callContract.strike,
        quantity: Math.abs(callPosition.quantity),
        reason: !callIdentity || !putIdentity ? "原資産識別子をSaxoから取得できませんでした。" : "二脚のSaxo原資産識別子が一致しません。",
      });
      continue;
    }
    const ticker = callPosition.underlyingSymbol ?? matchingPut.underlyingSymbol ?? resolveSaxoPositionSymbol(callPosition) ?? resolveSaxoPositionSymbol(matchingPut) ?? "原資産識別子あり";
    pairedPutIds.add(matchingPut.id);
    pairs.push({
      id: `synthetic:${callPosition.accountKey}:${callIdentity}:${callContract.expiry}:${callContract.strike}:${Math.abs(callPosition.quantity ?? 0)}`,
      callPosition,
      putPosition: matchingPut,
      ticker,
      underlyingIdentity: callIdentity,
      accountCode: callPosition.accountAssignment as SaxoAccountCode,
      accountKey: callPosition.accountKey,
      expiry: callContract.expiry,
      strike: callContract.strike,
      quantity: Math.abs(callPosition.quantity!),
    });
  }
  return { pairs, holds };
}

function isSaxoSyntheticForwardOption(position: SaxoApiPositionSnapshot): boolean {
  return position.accountAssignment !== "unassigned" && position.accountAssignment !== "ignored" &&
    (position.kind === "option" || position.assetType?.toLowerCase().includes("option") === true || Boolean(getSaxoSyntheticForwardOptionDetails(position)));
}

function resolveSaxoSyntheticForwardSide(position: SaxoApiPositionSnapshot): SaxoPositionSide {
  if (position.side !== "unknown") return position.side;
  return (position.quantity ?? 0) < 0 ? "short" : (position.quantity ?? 0) > 0 ? "long" : "unknown";
}

function getSaxoSyntheticForwardOptionDetails(
  position: SaxoApiPositionSnapshot,
): { optionType: "call" | "put"; strike: number; expiry?: string } | undefined {
  const contract = parseSaxoOptionContract(position.instrumentCode ?? "") ?? parseSaxoOptionContract(position.symbol ?? "");
  const optionType = position.optionType === "call" || position.optionType === "put" ? position.optionType : contract?.optionType;
  const strike = position.strike ?? contract?.strike;
  const expiry = position.expiry ?? contract?.expiry;
  return optionType && strike !== undefined && Number.isFinite(strike) ? { optionType, strike, expiry } : undefined;
}

/** Select the broker's composite ticket record without deriving a net fill from either leg. */
export function findSaxoSyntheticForwardParentHistory(
  pair: SaxoSyntheticForwardPair,
  historyItems: SaxoHistoryDiscoveryItem[],
): SaxoHistoryDiscoveryItem | undefined {
  return historyItems
    .filter((item) => item.accountKey === pair.accountKey || item.accountKey === maskSaxoIdentifier(pair.accountKey))
    .filter((item) => !item.accountCode || item.accountCode === pair.accountCode)
    .filter((item) => (item.assetType ?? "").toLowerCase().includes("syntheticunderlying"))
    .filter((item) => (resolveSaxoHistoryUnderlyingSymbol(item) ?? "").toUpperCase() === pair.ticker)
    .sort((left, right) => {
      const leftScore = Number(Boolean(left.orderId)) + Number(left.price !== undefined);
      const rightScore = Number(Boolean(right.orderId)) + Number(right.price !== undefined);
      return rightScore - leftScore;
    })[0];
}

/** Resolve only one exact composite parent. A tie is intentionally left unresolved to avoid opening another position. */
export function findSaxoSyntheticForwardSimulationForPair(
  pair: SaxoSyntheticForwardPair,
  simulations: TradeSimulation[],
  parentOrderId?: string,
): TradeSimulation | undefined {
  const matches = simulations
    .filter((simulation) => simulation.strategyType === "synthetic_forward")
    .filter((simulation) => simulation.accountCode === pair.accountCode)
    .filter((simulation) => simulation.ticker.trim().toUpperCase() === pair.ticker.toUpperCase())
    .map((simulation) => {
      const callLeg = simulation.optionLegs.find((leg) => leg.type === "call" && leg.side === "buy");
      const putLeg = simulation.optionLegs.find((leg) => leg.type === "put" && leg.side === "sell");
      if (!callLeg || !putLeg) return undefined;
      if (callLeg.expiryDate !== pair.expiry || putLeg.expiryDate !== pair.expiry) return undefined;
      if (callLeg.strikeUSD !== pair.strike || putLeg.strikeUSD !== pair.strike) return undefined;
      if (callLeg.quantity !== pair.quantity || putLeg.quantity !== pair.quantity) return undefined;
      const callPositionId = pair.callPosition.positionId ?? pair.callPosition.id;
      const putPositionId = pair.putPosition.positionId ?? pair.putPosition.id;
      const positionScore = Number(callLeg.saxoPositionId === callPositionId) + Number(putLeg.saxoPositionId === putPositionId);
      const orderScore = Number(Boolean(parentOrderId) && simulation.syntheticForwardTicket?.orderId === parentOrderId);
      return { simulation, score: positionScore * 10 + orderScore };
    })
    .filter((match): match is { simulation: TradeSimulation; score: number } => Boolean(match))
    .sort((left, right) => right.score - left.score);
  if (matches.length === 0) return undefined;
  if (matches.length > 1 && matches[0].score === matches[1].score) return undefined;
  return matches[0].simulation;
}

export type SaxoSyntheticForwardFillEvidence = {
  status: "filled" | "position_only" | "incomplete" | "conflict";
  parentHistory?: SaxoHistoryDiscoveryItem;
  callHistory?: SaxoHistoryDiscoveryItem;
  putHistory?: SaxoHistoryDiscoveryItem;
  callHistories: SaxoHistoryDiscoveryItem[];
  putHistories: SaxoHistoryDiscoveryItem[];
  missing: ("call" | "put" | "history")[];
  parentNetConflict?: boolean;
  legEvidenceConflict?: boolean;
  legNetFillPriceUSD?: number;
  reason?: string;
};

export type SaxoBearPutSpreadPair = {
  id: string;
  parentOrderId: string;
  accountCode: SaxoAccountCode;
  accountKey: string;
  ticker: string;
  expiry: string;
  quantity: number;
  contractSize: number;
  longPutPosition: SaxoApiPositionSnapshot;
  shortPutPosition: SaxoApiPositionSnapshot;
};

export type SaxoBearPutSpreadHold = {
  parentOrderId: string;
  positions: SaxoApiPositionSnapshot[];
  reason: string;
};

/**
 * Groups a broker spread only when both legs carry the same explicit Saxo
 * MultiLegOrderId. Similar strikes, expiry dates, or a lone matching position
 * are never enough to create a parent strategy automatically.
 */
export function findSaxoBearPutSpreadPairs(positions: SaxoApiPositionSnapshot[]): { pairs: SaxoBearPutSpreadPair[]; holds: SaxoBearPutSpreadHold[] } {
  const groups = new Map<string, SaxoApiPositionSnapshot[]>();
  for (const position of positions) {
    if (!position.multiLegOrderId) continue;
    groups.set(position.multiLegOrderId, [...(groups.get(position.multiLegOrderId) ?? []), position]);
  }
  const pairs: SaxoBearPutSpreadPair[] = [];
  const holds: SaxoBearPutSpreadHold[] = [];
  for (const [parentOrderId, candidates] of groups) {
    const puts = candidates.filter((position) => getSaxoSyntheticForwardOptionDetails(position)?.optionType === "put");
    const longs = puts.filter((position) => resolveSaxoSyntheticForwardSide(position) === "long");
    const shorts = puts.filter((position) => resolveSaxoSyntheticForwardSide(position) === "short");
    if (candidates.length !== 2 || longs.length !== 1 || shorts.length !== 1) {
      holds.push({ parentOrderId, positions: candidates, reason: "明示親注文にP買い1脚とP売り1脚が一意にそろいません。" });
      continue;
    }
    const longPutPosition = longs[0];
    const shortPutPosition = shorts[0];
    const longDetails = getSaxoSyntheticForwardOptionDetails(longPutPosition)!;
    const shortDetails = getSaxoSyntheticForwardOptionDetails(shortPutPosition)!;
    const sameIdentity = Boolean(longPutPosition.underlyingIdentity && longPutPosition.underlyingIdentity === shortPutPosition.underlyingIdentity);
    const sameAccount = longPutPosition.accountKey === shortPutPosition.accountKey && longPutPosition.accountAssignment === shortPutPosition.accountAssignment && (longPutPosition.accountAssignment === "P" || longPutPosition.accountAssignment === "N");
    const quantity = Math.abs(longPutPosition.quantity ?? Number.NaN);
    const sameQuantity = Number.isInteger(quantity) && quantity > 0 && quantity === Math.abs(shortPutPosition.quantity ?? Number.NaN);
    const contractSize = longPutPosition.contractSize;
    const sameContract = Number.isInteger(contractSize) && (contractSize ?? 0) > 0 && contractSize === shortPutPosition.contractSize;
    if (!sameIdentity || !sameAccount || !sameQuantity || !sameContract || !longDetails.expiry || longDetails.expiry !== shortDetails.expiry || !(longDetails.strike > shortDetails.strike)) {
      holds.push({ parentOrderId, positions: candidates, reason: "口座・原資産・満期・数量・倍率・行使価格関係のいずれかを確認できません。" });
      continue;
    }
    const ticker = longPutPosition.underlyingSymbol ?? shortPutPosition.underlyingSymbol ?? resolveSaxoPositionSymbol(longPutPosition) ?? resolveSaxoPositionSymbol(shortPutPosition);
    if (!ticker) {
      holds.push({ parentOrderId, positions: candidates, reason: "原資産銘柄を確認できません。" });
      continue;
    }
    pairs.push({ id: `bear-put-spread:${parentOrderId}`, parentOrderId, accountCode: longPutPosition.accountAssignment as SaxoAccountCode, accountKey: longPutPosition.accountKey, ticker, expiry: longDetails.expiry, quantity, contractSize: contractSize!, longPutPosition, shortPutPosition });
  }
  return { pairs, holds };
}

function isSaxoFilledTradeHistory(item: SaxoHistoryDiscoveryItem | undefined, direction: "buy" | "sell"): item is SaxoHistoryDiscoveryItem {
  if (!item || item.kind !== "trade" || item.openClose !== "open" || item.buySell !== direction || item.price === undefined || !Number.isFinite(item.price) || item.quantity === undefined || !Number.isFinite(item.quantity) || Math.abs(item.quantity) <= 0 || !item.tradeDate) return false;
  const status = (item.sourceStatus ?? "").toLowerCase();
  return !/(cancel|reject|unfilled|working|pending)/.test(status);
}

function resolveSyntheticOpeningFills(position: SaxoApiPositionSnapshot, historyItems: SaxoHistoryDiscoveryItem[], direction: "buy" | "sell"): { fills: SaxoHistoryDiscoveryItem[]; state: "none" | "complete" | "incomplete" | "conflict" } {
  const trades = findEntryHistoryMatches(position, historyItems).map(match => match.item).filter(item => item.kind === "trade" && item.openClose !== "close");
  const fills = trades.filter(item => isSaxoFilledTradeHistory(item, direction));
  if (!fills.length) return { fills: [], state: trades.length ? "incomplete" : "none" };
  const families: Array<{ keys: Set<string>; items: SaxoHistoryDiscoveryItem[] }> = [];
  for (const item of fills) {
    const keys = new Set([item.brokerHistoryId, item.tradeId, item.id, ...(item.relatedCandidateKeys ?? [])].filter((value): value is string => Boolean(value)));
    const matches = families.filter(family => [...keys].some(key => family.keys.has(key)));
    if (matches.length > 1) return { fills: [], state: "conflict" };
    if (matches.length) {
      const family = matches[0], merged = resolveEntryHistoryEvidence([...family.items, item].map(candidate => ({ item: candidate, score: 10, reasons: [] })));
      if (merged.sourceConflict || !merged.item) return { fills: [], state: "conflict" };
      family.items.push(item); for (const key of keys) family.keys.add(key);
    } else families.push({ keys, items: [item] });
  }
  const unique = families.map(family => resolveEntryHistoryEvidence(family.items.map(item => ({ item, score: 10, reasons: [] })))).map(result => result.item).filter((item): item is SaxoHistoryDiscoveryItem => Boolean(item));
  const expected = Math.abs(position.quantity ?? Number.NaN);
  if (unique.length !== families.length || !Number.isInteger(expected) || expected <= 0) return { fills: [], state: "conflict" };
  return { fills: unique, state: unique.reduce((sum, item) => sum + Math.abs(item.quantity!), 0) === expected ? "complete" : "incomplete" };
}

/** Parent orders are optional corroboration, never a substitute for leg fills. */
export function resolveSaxoSyntheticForwardFillEvidence(
  pair: SaxoSyntheticForwardPair,
  historyItems: SaxoHistoryDiscoveryItem[],
): SaxoSyntheticForwardFillEvidence {
  const call = resolveSyntheticOpeningFills(pair.callPosition, historyItems, "buy"), put = resolveSyntheticOpeningFills(pair.putPosition, historyItems, "sell");
  const legs = [...call.fills, ...put.fills];
  const parentCandidates = historyItems.filter(item => item.kind === "trade" && item.openClose === "open" && (item.assetType ?? "").toLowerCase().includes("syntheticunderlying") && (item.brokerAccountKey === pair.accountKey || item.accountKey === pair.accountKey || item.accountKey === maskSaxoIdentifier(pair.accountKey)) && (!item.accountCode || item.accountCode === pair.accountCode) && resolveSaxoHistoryUnderlyingSymbol(item)?.toUpperCase() === pair.ticker.toUpperCase() && Boolean(item.orderId) && legs.length > 0 && legs.every(leg => leg.orderId === item.orderId));
  const parentHistory = parentCandidates.length === 1 ? parentCandidates[0] : undefined;
  const missing: SaxoSyntheticForwardFillEvidence["missing"] = [];
  if (call.state !== "complete") missing.push("call");
  if (put.state !== "complete") missing.push("put");
  const callQty = call.fills.reduce((sum, item) => sum + Math.abs(item.quantity!), 0), putQty = put.fills.reduce((sum, item) => sum + Math.abs(item.quantity!), 0);
  const callNet = callQty ? call.fills.reduce((sum, item) => sum + item.price! * Math.abs(item.quantity!), 0) / callQty : undefined;
  const putNet = putQty ? put.fills.reduce((sum, item) => sum + item.price! * Math.abs(item.quantity!), 0) / putQty : undefined;
  const legNetFillPriceUSD = callNet !== undefined && putNet !== undefined && callQty === putQty ? callNet - putNet : undefined;
  const parentNetConflict = parentHistory?.price !== undefined && legNetFillPriceUSD !== undefined && Math.abs(parentHistory.price - legNetFillPriceUSD) > 0.01;
  const legEvidenceConflict = call.state === "conflict" || put.state === "conflict" || parentCandidates.length > 1;
  return {
    status: legEvidenceConflict || parentNetConflict ? "conflict" : call.state === "complete" && put.state === "complete" ? "filled" : call.state === "none" && put.state === "none" ? "position_only" : "incomplete",
    parentHistory,
    callHistory: call.fills.length === 1 ? call.fills[0] : undefined,
    putHistory: put.fills.length === 1 ? put.fills[0] : undefined,
    callHistories: call.fills,
    putHistories: put.fills,
    missing,
    parentNetConflict, legEvidenceConflict, legNetFillPriceUSD,
    reason: legEvidenceConflict ? "同一開始約定の識別子で内容が競合しています。" : parentNetConflict ? "親ネット価格と脚別約定の集計が一致しません。" : undefined,
  };
}

/** Only reviewed, uniquely matched leg fills with explicit accounting evidence can become opening records. */
export function hasReviewedSyntheticAccountingEvidence(pair: SaxoSyntheticForwardPair, evidence: SaxoSyntheticForwardFillEvidence): boolean {
  const fills = [...evidence.callHistories, ...evidence.putHistories], multiplier = pair.callPosition.contractSize;
  return evidence.status === "filled" && evidence.callHistories.length > 0 && evidence.putHistories.length > 0 && multiplier !== undefined && Number.isInteger(multiplier) && multiplier > 0 && multiplier === pair.putPosition.contractSize && fills.every(item =>
    isValidCalendarDate(item.tradeDate) && item.tradeDate! < pair.expiry && item.accountCode === pair.accountCode &&
    !["ambiguous", "conflict", "environment_mismatch"].includes(item.brokerAccountIdentityStatus ?? "") &&
    (item.brokerAccountKey ? item.brokerAccountKey === pair.accountKey : item.accountKey === pair.accountKey || item.accountKey === maskSaxoIdentifier(pair.accountKey)) &&
    item.price !== undefined && Number.isFinite(item.price) && item.price >= 0 && item.quantity !== undefined && Number.isInteger(Math.abs(item.quantity)) && Math.abs(item.quantity) > 0 &&
    item.transactionCost !== undefined && Number.isFinite(item.transactionCost) && (item.transactionCostSource === "direct" || item.transactionCostSource === "derived_same_currency_booked_difference") && !item.transactionCostConflict &&
    !item.currencyConflict && item.currency === "USD" && (pair.accountCode !== "P" || (item.bookedAmountAccountCurrency !== undefined && Number.isFinite(item.bookedAmountAccountCurrency) && item.premiumAmount !== undefined && Number.isFinite(item.premiumAmount))));
}

export type SaxoPositionReconciliationRow = {
  id: string;
  status: SaxoPositionMatchStatus;
  position?: SaxoApiPositionSnapshot;
  simulation?: TradeSimulation;
  leg?: OptionLeg;
  detail: string;
};

export type SaxoApiOrderSnapshot = {
  id: string;
  orderId?: string;
  multiLegOrderId?: string;
  multiLegOrderIdSourceField?: string;
  /** Local-runtime only: never render or export the unmasked activity identity. */
  positionId?: string;
  accountKey: string;
  accountId?: string;
  displayName?: string;
  accountAssignment: SaxoPositionAccountAssignment;
  accountCode?: SaxoAccountCode;
  environment?: SaxoEnvironment;
  symbol?: string;
  assetType?: string;
  quantity?: number;
  side?: "buy" | "sell" | "unknown";
  orderType?: string;
  orderRelation?: string;
  status?: string;
  price?: number;
  stopPrice?: number;
  duration?: string;
  currency?: Currency | string;
  optionType?: "call" | "put" | "unknown";
  uic?: number;
  openClose?: "open" | "close" | "unknown";
  openCloseSourceField?: string;
  strike?: number;
  expiry?: string;
  isExitCandidate?: boolean;
  missingFields: string[];
  fetchedAt: string;
  raw?: unknown;
};

export type SaxoHistoryDiscoveryEndpoint = {
  coverage?: { completedPages: number; status: "complete" | "partial" };
  endpoint: string;
  label: string;
  classification: string;
  itemCount: number;
  message: string;
  items?: SaxoHistoryDiscoveryItem[];
};

export type SaxoHistoryDiscoveryItem = {
  /** Read-only acquisition metadata attached by the client; never used as trade evidence. */
  acquisitionFetchedAt?: string;
  acquisitionCoverage?: { completedPages: number; status: "complete" | "partial" };
  /** Local-only canonical reconciliation identity, never rendered. */
  brokerAccountKey?: string;
  brokerAccountIdentityStatus?: "direct" | "resolved" | "unmatched" | "ambiguous" | "conflict" | "environment_mismatch" | "missing";
  brokerAccountKeySourceField?: string;
  brokerHistoryId?: string;
  id: string;
  tradeId?: string;
  orderId?: string;
  positionId?: string;
  ticketId?: string;
  kind: "closed_position" | "trade" | string;
  sourceIdMasked?: string;
  accountKey?: string;
  accountId?: string;
  accountNumber?: string;
  accountCode?: SaxoAccountCode;
  symbol?: string;
  assetType?: string;
  optionType?: "call" | "put" | "unknown";
  strike?: number;
  expiry?: string;
  instrumentCode?: string;
  uic?: number;
  quantity?: number;
  contractSize?: number;
  contractSizeSource?: "InstrumentDetails.ContractSize";
  executionTime?: string;
  openingTradeDate?: string;
  openingPrice?: number;
  closingTradeDate?: string;
  openingPositionId?: string;
  closingPositionId?: string;
  buySell?: "buy" | "sell" | "unknown";
  openClose?: "open" | "close" | "unknown";
  price?: number;
  tradeDate?: string;
  currency?: Currency | string;
  currencySourceField?: string;
  currencyEvidenceFetchedAt?: string;
  currencyEvidenceError?: string;
  currencyConflict?: boolean;
  accountCurrency?: Currency | string;
  accountCurrencySourceField?: string;
  profitLoss?: number;
  profitLossBase?: number;
  profitLossAccountCurrency?: number;
  profitLossClientCurrency?: number;
  profitLossBaseCurrency?: number;
  bookedAmount?: number;
  bookedAmountAccountCurrency?: number;
  bookedAmountUSD?: number;
  premiumAmount?: number;
  transactionCost?: number;
  transactionCostSource?: "direct" | "derived_same_currency_booked_difference";
  transactionCostSourceField?: string;
  transactionCostConflict?: boolean;
  feeAmount?: number;
  exchangeFee?: number;
  spreadCostAccountCurrency?: number;
  spreadCostClientCurrency?: number;
  spreadCostUSD?: number;
  exchangeRate?: number;
  taxIncludedFee?: number;
  activityTime?: string;
  activityStatus?: string;
  activitySubStatus?: string;
  fillAmount?: number;
  cumulativeFilledAmount?: number;
  requestedAmount?: number;
  /** order activity is execution evidence only; reports supply accounting. */
  accountingState?: "unavailable" | "pending" | "arrived";
  evidenceSources?: Array<"order_activity" | "trade" | "closed_position">;
  hasFinalFillEvidence?: boolean;
  hasExplicitCloseEvidence?: boolean;
  fieldProvenance?: Record<string, "order_activity" | "trade" | "closed_position">;
  rawFieldNames?: string[];
  fieldDiagnostics?: SaxoHistoryFieldDiagnostic[];
  sourceStatus?: "draft_candidate" | string;
  missingFields?: string[];
  relatedCandidateKeys?: string[];
  duplicateResolution?: "ambiguous_duplicate" | "source_conflict";
};

function normalizeHistoryKeyPart(value: unknown): string {
  if (value === undefined || value === null || value === "") return "_";
  if (typeof value === "number") return Number.isFinite(value) ? String(Number(value.toFixed(8))) : "_";
  return String(value).trim().toLowerCase();
}

export function getSaxoHistoryStableKey(item: SaxoHistoryDiscoveryItem): string {
  const instrument = item.instrumentCode ?? item.uic ?? item.symbol ?? "_";
  return [
    "saxo-history",
    item.kind,
    item.sourceIdMasked,
    item.accountKey,
    instrument,
    item.tradeDate,
    item.buySell,
    item.openClose,
    item.quantity,
    item.price,
  ]
    .map(normalizeHistoryKeyPart)
    .join("|");
}

/**
 * A response-local key may use the normalizer's array index. It is safe only
 * for React rows and in-memory expansion state; it must never be persisted.
 */
export function getSaxoHistoryInstanceKeys(item: SaxoHistoryDiscoveryItem): string[] {
  return item.id ? [item.id] : [];
}

export function isSaxoHistoryEphemeralInstanceKey(value: string): boolean {
  return /^(?:order_activity|trade|closed_position)-\d+$/.test(value);
}

/**
 * Stable, semantic identities for reflected/ignored state and execution
 * provenance. Deliberately excludes `${kind}-${index}` normalizer IDs.
 */
export function getSaxoHistoryPersistentKeys(item: SaxoHistoryDiscoveryItem): string[] {
  return Array.from(
    new Set(
      [getSaxoHistoryStableKey(item), ...(item.relatedCandidateKeys ?? [])]
        .filter((key): key is string => Boolean(key) && !isSaxoHistoryEphemeralInstanceKey(key)),
    ),
  );
}

/** @deprecated Use getSaxoHistoryPersistentKeys for durable state. */
export function getSaxoHistoryCandidateKeys(item: SaxoHistoryDiscoveryItem): string[] {
  return getSaxoHistoryPersistentKeys(item);
}

function historyCloseFingerprint(item: SaxoHistoryDiscoveryItem): string | undefined {
  if (getSaxoHistoryCandidateTarget(item) !== "close") return undefined;
  // A close is never merged just because it happened on the same date.  When
  // stable IDs are unavailable across report families, every explicit
  // contract/side/quantity/price field must agree before it is eligible.
  const contract = [
    // A confirmed P/N assignment is the primary boundary.  Only when neither
    // source has one may the same-kind masked source account key be auxiliary.
    resolveHistoryAccountIdentity(item),
    item.assetType?.toLowerCase(),
    resolveSaxoHistoryUnderlyingSymbol(item),
    resolveSaxoHistoryOptionType(item),
    item.strike,
    item.expiry,
    item.tradeDate,
    item.quantity === undefined ? undefined : Math.abs(item.quantity),
  ];
  if (contract.some((value) => value === undefined || value === "")) return undefined;
  return contract.map(normalizeHistoryKeyPart).join("|");
}

function resolveHistoryAccountIdentity(item: SaxoHistoryDiscoveryItem): string | undefined {
  // Cross-source report correlation must use only the same identity kind.
  // AccountKey is intentionally not substituted here: it is not present in
  // every report family and must not override a matching masked AccountId.
  return item.accountCode ? `code:${item.accountCode}` : item.accountId ? `id:${item.accountId}` : item.accountNumber ? `number:${item.accountNumber}` : item.accountKey ? `key:${item.accountKey}` : undefined;
}

/**
 * Collapses all uniquely matching close evidence before it reaches UI or draft
 * creation.  An order activity is a fill observation, not accounting: it can
 * stand alone and later converge with either report family without creating a
 * second execution.
 */
export function createEffectiveSaxoHistoryCandidates(items: SaxoHistoryDiscoveryItem[]): SaxoHistoryDiscoveryItem[] {
  const groups = new Map<string, SaxoHistoryDiscoveryItem[]>();
  const untouched: SaxoHistoryDiscoveryItem[] = [];
  for (const item of items) {
    const fingerprint = historyCloseFingerprint(item);
    if (!fingerprint) {
      untouched.push(item);
      continue;
    }
    groups.set(fingerprint, [...(groups.get(fingerprint) ?? []), item]);
  }
  const effective = [...untouched];
  for (const group of groups.values()) {
    const trades = group.filter((item) => item.kind === "trade" && item.openClose === "close");
    const closed = group.filter((item) => item.kind === "closed_position");
    const prices = new Set(group.map((item) => normalizeHistoryKeyPart(item.price)).filter((value) => value !== "_"));
    const uics = new Set(group.map((item) => normalizeHistoryKeyPart(item.uic)).filter((uic) => uic !== "_"));
    const relatedCandidateKeys = Array.from(new Set(group.flatMap((item) => getSaxoHistoryPersistentKeys(item))));
    const directValueConflict = (field: keyof SaxoHistoryDiscoveryItem) => {
      const values = new Set(group.map((item) => normalizeHistoryKeyPart(item[field])).filter((value) => value !== "_" && value !== "unknown"));
      return values.size > 1;
    };
    if (prices.size > 1 || uics.size > 1 || directValueConflict("buySell") || directValueConflict("openClose") || directValueConflict("profitLossAccountCurrency") || directValueConflict("bookedAmountAccountCurrency")) {
      effective.push(...group.map((item) => ({ ...item, relatedCandidateKeys, duplicateResolution: "source_conflict" as const })));
      continue;
    }
    const activities = group.filter((item) => item.kind === "order_activity" && isFinalOrderActivityClose(item));
    const reports = [...trades, ...closed];
    if (trades.length <= 1 && closed.length <= 1 && activities.length <= 1 && group.length === reports.length + activities.length) {
      const trade = trades[0];
      const closedItem = closed[0];
      const activity = activities[0];
      const accountingItem = closedItem ?? trade;
      const primary = activity ?? trade ?? closedItem;
      if (!primary) continue;
      effective.push({
        ...primary,
        // An activity identity remains the stable local linkage when present;
        // report data completes that same candidate rather than replacing it.
        id: activity?.id ?? trade?.id ?? closedItem?.id ?? primary.id,
        kind: activity ? "order_activity" : primary.kind,
        orderId: activity?.orderId ?? trade?.orderId ?? closedItem?.orderId,
        accountCode: trade?.accountCode ?? closedItem?.accountCode ?? activity?.accountCode,
        accountCurrency: closedItem?.accountCurrency ?? trade?.accountCurrency ?? activity?.accountCurrency,
        symbol: trade?.symbol ?? closedItem?.symbol ?? activity?.symbol,
        assetType: trade?.assetType ?? closedItem?.assetType ?? activity?.assetType,
        optionType: trade?.optionType ?? closedItem?.optionType ?? activity?.optionType,
        strike: trade?.strike ?? closedItem?.strike ?? activity?.strike,
        expiry: trade?.expiry ?? closedItem?.expiry ?? activity?.expiry,
        instrumentCode: trade?.instrumentCode ?? closedItem?.instrumentCode ?? activity?.instrumentCode,
        uic: trade?.uic ?? closedItem?.uic ?? activity?.uic,
        quantity: trade?.quantity ?? closedItem?.quantity ?? activity?.quantity,
        buySell: trade?.buySell ?? activity?.buySell ?? closedItem?.buySell,
        openClose: trade?.openClose ?? activity?.openClose ?? closedItem?.openClose,
        price: trade?.price ?? closedItem?.price ?? activity?.price,
        tradeDate: trade?.tradeDate ?? closedItem?.tradeDate ?? activity?.tradeDate,
        activityTime: activity?.activityTime,
        activityStatus: activity?.activityStatus,
        activitySubStatus: activity?.activitySubStatus,
        fillAmount: activity?.fillAmount,
        cumulativeFilledAmount: activity?.cumulativeFilledAmount,
        requestedAmount: activity?.requestedAmount,
        accountingState: accountingItem ? "arrived" : "pending",
        evidenceSources: Array.from(new Set(group.map((item) => item.kind).filter((kind): kind is "order_activity" | "trade" | "closed_position" => kind === "order_activity" || kind === "trade" || kind === "closed_position"))),
        hasFinalFillEvidence: activities.length > 0,
        hasExplicitCloseEvidence: Boolean(trade?.openClose === "close" || closedItem),
        fieldProvenance: {
          ...(activity ? { activityTime: "order_activity" as const, fillAmount: "order_activity" as const } : {}),
          ...(trade ? { buySell: "trade" as const, openClose: "trade" as const, price: "trade" as const } : {}),
          ...(closedItem ? { profitLossAccountCurrency: "closed_position" as const, bookedAmountAccountCurrency: "closed_position" as const } : {}),
        },
        bookedAmount: closedItem?.bookedAmountAccountCurrency ?? trade?.bookedAmountAccountCurrency ?? closedItem?.bookedAmount ?? trade?.bookedAmount,
        bookedAmountAccountCurrency: closedItem?.bookedAmountAccountCurrency ?? trade?.bookedAmountAccountCurrency,
        bookedAmountUSD: trade?.bookedAmountUSD ?? closedItem?.bookedAmountUSD,
        profitLossAccountCurrency: closedItem?.profitLossAccountCurrency ?? trade?.profitLossAccountCurrency,
        profitLossClientCurrency: closedItem?.profitLossClientCurrency ?? trade?.profitLossClientCurrency,
        profitLossBaseCurrency: closedItem?.profitLossBaseCurrency ?? trade?.profitLossBaseCurrency,
        profitLoss: closedItem?.profitLossAccountCurrency ?? trade?.profitLossAccountCurrency,
        profitLossBase: closedItem?.profitLossBaseCurrency ?? trade?.profitLossBaseCurrency,
        spreadCostAccountCurrency: trade?.spreadCostAccountCurrency ?? closedItem?.spreadCostAccountCurrency,
        spreadCostClientCurrency: trade?.spreadCostClientCurrency ?? closedItem?.spreadCostClientCurrency,
        spreadCostUSD: trade?.spreadCostUSD ?? closedItem?.spreadCostUSD,
        relatedCandidateKeys,
        fieldDiagnostics: [...(activity?.fieldDiagnostics ?? []), ...(trade?.fieldDiagnostics ?? []), ...(closedItem?.fieldDiagnostics ?? [])],
        rawFieldNames: Array.from(new Set([...(activity?.rawFieldNames ?? []), ...(trade?.rawFieldNames ?? []), ...(closedItem?.rawFieldNames ?? [])])),
      });
      continue;
    }
    if (group.length > 1) {
      effective.push(...group.map((item) => ({ ...item, relatedCandidateKeys, duplicateResolution: "ambiguous_duplicate" as const })));
      continue;
    }
    effective.push(group[0]);
  }
  return effective;
}

export type SaxoHistoryDualSourceMappingDiagnostic = {
  hasAccountKey: boolean;
  accountKeysEqual: boolean;
  confirmedMappingMatched: boolean;
  accountCodeAssigned: boolean;
  accountCodesEqual: boolean;
  oneSidedAssignment: boolean;
  effectiveSingle: boolean;
};

/**
 * Produces boolean-only diagnostics for matching trade/closed-position records.
 * It intentionally exposes neither account identifiers nor execution values.
 */
export function diagnoseSaxoHistoryDualSourceMapping(
  rawEndpoints: SaxoHistoryDiscoveryEndpoint[],
  mappedEndpoints: SaxoHistoryDiscoveryEndpoint[],
): SaxoHistoryDualSourceMappingDiagnostic[] {
  const rawById = new Map(rawEndpoints.flatMap((endpoint) => endpoint.items ?? []).map((item) => [item.id, item]));
  const mappedItems = mappedEndpoints.flatMap((endpoint) => endpoint.items ?? []);
  const groups = new Map<string, SaxoHistoryDiscoveryItem[]>();
  for (const item of mappedItems) {
    if (getSaxoHistoryCandidateTarget(item) !== "close") continue;
    const key = [
      item.assetType?.toLowerCase(),
      resolveSaxoHistoryUnderlyingSymbol(item),
      resolveSaxoHistoryOptionType(item),
      item.strike,
      item.expiry,
      item.tradeDate,
      item.quantity === undefined ? undefined : Math.abs(item.quantity),
      item.price,
    ];
    if (key.some((value) => value === undefined || value === "")) continue;
    const fingerprint = key.map(normalizeHistoryKeyPart).join("|");
    groups.set(fingerprint, [...(groups.get(fingerprint) ?? []), item]);
  }
  return Array.from(groups.values())
    .filter((group) => group.length === 2 && group.some((item) => item.kind === "trade" && item.openClose === "close") && group.some((item) => item.kind === "closed_position"))
    .map((group) => {
      const trade = group.find((item) => item.kind === "trade")!;
      const closed = group.find((item) => item.kind === "closed_position")!;
      const rawTrade = rawById.get(trade.id);
      const rawClosed = rawById.get(closed.id);
      const tradeAssigned = trade.accountCode === "P" || trade.accountCode === "N";
      const closedAssigned = closed.accountCode === "P" || closed.accountCode === "N";
      return {
        hasAccountKey: Boolean(rawTrade?.accountKey && rawClosed?.accountKey),
        accountKeysEqual: Boolean(rawTrade?.accountKey && rawClosed?.accountKey && rawTrade.accountKey === rawClosed.accountKey),
        confirmedMappingMatched: tradeAssigned && closedAssigned,
        accountCodeAssigned: tradeAssigned || closedAssigned,
        accountCodesEqual: tradeAssigned && closedAssigned && trade.accountCode === closed.accountCode,
        oneSidedAssignment: tradeAssigned !== closedAssigned,
        effectiveSingle: createEffectiveSaxoHistoryCandidates(group).length === 1,
      };
    });
}

export type SaxoHistoryFieldDiagnostic = {
  target: string;
  searched: string[];
  matched?: string;
  reason?: string;
};

export type SaxoOptionPremiumCandidate = {
  sourceTimestamp?: string;
  environment: SaxoEnvironment;
  fetchedAt: string;
  status: "available" | "endpoint_unidentified" | "permission_denied" | "unavailable";
  classification: string;
  source: string;
  symbol?: string;
  expiry?: string;
  strike?: number;
  optionType?: string;
  accountKey?: string;
  optionRootId?: number;
  optionUic?: number;
  assetType?: string;
  positionId?: string;
  instrumentCode?: string;
  bid?: number;
  ask?: number;
  last?: number;
  mid?: number;
  referencePriceUSD?: number;
  referencePriceLabel?: string;
  manualInputGuidance?: string;
  quoteDiagnostics?: {
    reasonLabel?: string;
    errorCode?: string;
    priceTypeBid?: string;
    priceTypeAsk?: string;
    delayedByMinutes?: number;
    isMarketOpen?: boolean;
    calculationReliability?: string;
    selectedSource?: string;
    sourceQuote?: {
      bid: { presence: "absent" | "null" | "number" | "other"; value?: number };
      ask: { presence: "absent" | "null" | "number" | "other"; value?: number };
    };
    attemptedSources?: string[];
    details?: string[];
  };
  message: string;
};

export type SaxoAccountDiffRow = {
  field: keyof SaxoApiAccountSnapshot["values"];
  label: string;
  currentValue?: number;
  saxoValue?: number;
  currency?: Currency | string;
  status: "changed" | "same" | "missing";
};

export const SAXO_READONLY_ENDPOINTS = [
  "GET /api/saxo/status",
  "GET /api/saxo/config/status",
  "POST /api/saxo/config/local",
  "GET /api/saxo/auth/start",
  "GET /api/saxo/auth/callback",
  "POST /api/saxo/logout",
  "POST /api/saxo/persistence/enable",
  "POST /api/saxo/persistence/disable",
  "GET /api/saxo/session/capabilities",
  "GET /api/saxo/client",
  "GET /api/saxo/accounts",
  "GET /api/saxo/accounts/:accountKey/balance",
  "GET /api/saxo/accounts/:accountKey/margin",
  "GET /api/saxo/accounts/snapshot",
  "GET /api/saxo/positions",
  "GET /api/saxo/accounts/:accountKey/positions",
  "GET /api/saxo/positions/snapshot",
  "GET /api/saxo/orders",
  "GET /api/saxo/accounts/:accountKey/orders",
  "GET /api/saxo/orders/snapshot",
  "GET /api/saxo/history/discovery",
  "GET /api/saxo/order-activities",
  "GET /api/saxo/closed-positions",
  "GET /api/saxo/trades",
  "GET /api/saxo/options/premium-candidate",
  "POST /api/saxo/options/premium-candidates/preview",
] as const;

export const SAXO_FORBIDDEN_ORDER_ROUTE_PATTERNS = [
  /\/trade\/v\d+\/orders?/i,
  /\/api\/saxo\/positions?\/.*\/orders?/i,
] as const;

export function isForbiddenSaxoOrderRoute(path: string, method = "GET"): boolean {
  if (/\/api\/saxo\/orders?/i.test(path) && method !== "GET") return true;
  return SAXO_FORBIDDEN_ORDER_ROUTE_PATTERNS.some((pattern) => pattern.test(path));
}

export function createSaxoAccountDiffRows(
  account: AccountState,
  snapshot: SaxoApiAccountSnapshot,
): SaxoAccountDiffRow[] {
  const rows: SaxoAccountDiffRow[] = [
    {
      field: "cashBalance",
      label: account.currency === "USD" ? "USD現金残高" : "現金残高",
      currentValue: account.cashBalance,
      saxoValue: snapshot.values.cashBalance,
      currency: account.currency,
      status: getDiffStatus(account.cashBalance, snapshot.values.cashBalance),
    },
    {
      field: "buyingPower",
      label: account.currency === "USD" ? "USD買付可能額" : "買付可能額",
      currentValue: account.buyingPower,
      saxoValue: snapshot.values.buyingPower,
      currency: account.currency,
      status: getDiffStatus(account.buyingPower, snapshot.values.buyingPower),
    },
    {
      field: "accountValue",
      label: account.currency === "USD" ? "USD口座純資産" : "口座純資産",
      currentValue: account.accountValue,
      saxoValue: snapshot.values.accountValue,
      currency: account.currency,
      status: getDiffStatus(account.accountValue, snapshot.values.accountValue),
    },
    {
      field: "saxoTotalValue",
      label: account.currency === "USD" ? "Saxo資産額 USD" : "Saxo資産額",
      currentValue: account.saxoTotalValue,
      saxoValue: snapshot.values.saxoTotalValue,
      currency: account.currency,
      status: getDiffStatus(account.saxoTotalValue, snapshot.values.saxoTotalValue),
    },
    {
      field: "marginAvailable",
      label: "必要証拠金余力",
      currentValue: account.marginAvailable,
      saxoValue: snapshot.values.marginAvailable,
      currency: account.currency,
      status: getDiffStatus(account.marginAvailable, snapshot.values.marginAvailable),
    },
    {
      field: "marginUsagePercent",
      label: "証拠金使用率",
      currentValue: account.marginUsagePercent,
      saxoValue: snapshot.values.marginUsagePercent,
      currency: "%",
      status: getDiffStatus(account.marginUsagePercent, snapshot.values.marginUsagePercent),
    },
  ];
  return rows;
}

export function createAccountPatchFromSaxoSnapshot(snapshot: SaxoApiAccountSnapshot): Partial<AccountState> {
  return {
    ...(snapshot.values.cashBalance !== undefined ? { cashBalance: snapshot.values.cashBalance } : {}),
    ...(snapshot.values.buyingPower !== undefined ? { buyingPower: snapshot.values.buyingPower } : {}),
    ...(snapshot.values.accountValue !== undefined ? { accountValue: snapshot.values.accountValue } : {}),
    ...(snapshot.values.saxoTotalValue !== undefined ? { saxoTotalValue: snapshot.values.saxoTotalValue } : {}),
    ...(snapshot.values.marginAvailable !== undefined ? { marginAvailable: snapshot.values.marginAvailable } : {}),
    ...(snapshot.values.marginUsagePercent !== undefined ? { marginUsagePercent: snapshot.values.marginUsagePercent } : {}),
    updatedAt: snapshot.fetchedAt,
  };
}

export function getSaxoAccountReflectionBlockReason({
  workspace,
  account,
  mapping,
  snapshot,
}: {
  workspace: "demo" | "live";
  account: AccountState;
  mapping?: SaxoAccountMapping;
  snapshot?: SaxoApiAccountSnapshot;
}): string | undefined {
  if (!mapping) return "残高反映には、この口座のP/N割当が必要です。";
  if (!snapshot) return "残高取得後に差分を表示します。";
  const snapshotEnvironment = snapshot.environment ?? mapping.environment;
  const isTrialAccount = Boolean(snapshot.isTrialAccount ?? mapping.isTrialAccount);
  if (workspace === "live" && snapshotEnvironment !== "live") {
    return "REALワークスペースにはSaxo SIM口座の値を反映できません。LIVE環境で接続し直してください。";
  }
  if (workspace === "live" && isTrialAccount) {
    return "REALワークスペースにはTrial口座の値を反映できません。本番口座を取得してください。";
  }
  if (snapshot.currency !== account.currency) {
    return `口座通貨が一致しません。アプリ側は${account.currency}、Saxo取得口座は${snapshot.currency}です。換算せずに反映すると誤った残高になります。`;
  }
  return undefined;
}

export function hasConfirmedMappingForAccount(
  mappings: SaxoAccountMapping[],
  accountCode: SaxoAccountCode,
): boolean {
  return mappings.some((mapping) => mapping.confirmedByUser && mapping.mappedCode === accountCode);
}

export function getConfirmedMappingForAccount(
  mappings: SaxoAccountMapping[],
  accountCode: SaxoAccountCode,
): SaxoAccountMapping | undefined {
  return mappings.find((mapping) => mapping.confirmedByUser && mapping.mappedCode === accountCode);
}

export function maskSaxoIdentifier(value?: string): string {
  if (!value) return "未取得";
  if (value.length <= 8) return "****";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function hasAppliedSaxoSnapshot(account: AccountState, snapshot: SaxoApiAccountSnapshot): boolean {
  return (account.saxoSyncHistory ?? []).some(
    (history) => history.source === "saxo_api" && history.accountKey === snapshot.accountKey && history.fetchedAt === snapshot.fetchedAt,
  );
}

export function applyPositionAccountMappings(
  positions: SaxoApiPositionSnapshot[],
  mappings: SaxoAccountMapping[],
): SaxoApiPositionSnapshot[] {
  return positions.map((position) => {
    const mapping = mappings.find((item) => item.accountKey === position.accountKey);
    if (!mapping || mapping.mappedCode === "unmapped") {
      return { ...position, accountAssignment: "unassigned", accountCode: undefined };
    }
    if (mapping.mappedCode === "ignore") {
      return { ...position, accountAssignment: "ignored", accountCode: undefined };
    }
    return { ...position, accountAssignment: mapping.mappedCode, accountCode: mapping.mappedCode };
  });
}

export function applyOrderAccountMappings(
  orders: SaxoApiOrderSnapshot[],
  mappings: SaxoAccountMapping[],
): SaxoApiOrderSnapshot[] {
  return orders.map((order) => {
    const mapping = mappings.find((item) => item.accountKey === order.accountKey);
    if (!mapping || mapping.mappedCode === "unmapped") {
      return { ...order, accountAssignment: "unassigned", accountCode: undefined };
    }
    if (mapping.mappedCode === "ignore") {
      return { ...order, accountAssignment: "ignored", accountCode: undefined };
    }
    return { ...order, accountAssignment: mapping.mappedCode, accountCode: mapping.mappedCode };
  });
}

export function findOrderCandidatesForLeg(
  simulation: TradeSimulation,
  leg: OptionLeg,
  orders: SaxoApiOrderSnapshot[],
): SaxoApiOrderSnapshot[] {
  if (orders.length === 0 || orders.every((order) => order.openClose === "open")) return [];
  const progress = getOptionLegCloseProgress(simulation).legs.find((item) => item.legId === leg.id);
  const accountKey = leg.saxoAccountKey ?? (simulation.optionLegs.length === 1 ? simulation.fixtureMeta?.saxoAccountKey : undefined);
  const uic = leg.saxoUic ?? (simulation.optionLegs.length === 1 ? simulation.fixtureMeta?.saxoUic : undefined);
  return orders.filter((order) => classifySaxoOrderRole(order, [{
    id: leg.id,
    accountAssignment: simulation.accountCode,
    accountKey,
    environment: simulation.fixtureMeta?.source === "live" ? "live" : simulation.fixtureMeta?.source === "demo" ? "sim" : undefined,
    uic,
    ticker: normalizeSymbol(simulation.ticker),
    optionType: leg.type,
    strike: leg.strikeUSD,
    expiry: leg.expiryDate,
    side: leg.side === "buy" ? "long" : "short",
    remainingQuantity: progress?.remainingContracts,
  }]).role === "exit");
}

export type SaxoOrderRoleTarget = {
  id: string;
  accountAssignment: SaxoPositionAccountAssignment;
  accountKey?: string;
  environment?: SaxoEnvironment | string;
  uic?: number;
  ticker?: string;
  optionType?: "call" | "put" | "unknown";
  strike?: number;
  expiry?: string;
  side: SaxoPositionSide;
  remainingQuantity?: number;
};

export type SaxoOrderRoleResolution = {
  role: "opening" | "exit" | "exit_quantity_excess" | "unknown";
  matchedTargetId?: string;
  evidence: "explicit_open" | "explicit_close" | "holding_match" | "insufficient";
};

/** One source of truth for display, counts and actionable exit reviews. */
export function classifySaxoOrderRole(order: SaxoApiOrderSnapshot, targets: SaxoOrderRoleTarget[]): SaxoOrderRoleResolution {
  const status = order.status?.toLowerCase() ?? "";
  if (!status.includes("working")) return { role: "unknown", evidence: "insufficient" };
  if (order.openClose === "open") return { role: "opening", evidence: "explicit_open" };
  const orderTicker = resolveSaxoOrderUnderlyingSymbol(order);
  const matching = targets.filter((target) => {
    if (!order.accountKey || !target.accountKey || order.accountKey !== target.accountKey) return false;
    if (order.accountAssignment !== target.accountAssignment || order.accountAssignment === "unassigned" || order.accountAssignment === "ignored") return false;
    if (order.environment && target.environment && order.environment.toLowerCase() !== target.environment.toLowerCase()) return false;
    if (order.uic !== undefined && target.uic !== undefined && order.uic !== target.uic) return false;
    const uicConfirmed = order.uic !== undefined && target.uic !== undefined && order.uic === target.uic;
    if (order.optionType !== target.optionType) return false;
    if (!uicConfirmed) {
      if (!orderTicker || !target.ticker || orderTicker !== normalizeSymbol(target.ticker)) return false;
      if (!Number.isFinite(order.strike) || !Number.isFinite(target.strike) || Math.abs((order.strike ?? 0) - (target.strike ?? 0)) > 0.001) return false;
      if (!order.expiry || !target.expiry || normalizeDate(order.expiry) !== normalizeDate(target.expiry)) return false;
    }
    const expectedCloseSide = target.side === "short" ? "buy" : target.side === "long" ? "sell" : undefined;
    return expectedCloseSide !== undefined && order.side === expectedCloseSide;
  });
  if (matching.length !== 1) return { role: order.openClose === "close" ? "exit_quantity_excess" : "unknown", evidence: "insufficient" };
  const target = matching[0];
  const orderQuantity = Math.abs(order.quantity ?? Number.NaN);
  const remainingQuantity = target.remainingQuantity;
  if (!Number.isFinite(orderQuantity) || orderQuantity <= 0 || !Number.isFinite(remainingQuantity) || (remainingQuantity ?? 0) <= 0 || orderQuantity > (remainingQuantity ?? 0)) {
    return { role: "exit_quantity_excess", matchedTargetId: target.id, evidence: "insufficient" };
  }
  return { role: "exit", matchedTargetId: target.id, evidence: order.openClose === "close" ? "explicit_close" : "holding_match" };
}

/**
 * Read-only information about working Saxo exit orders for one option leg.
 * Multiple orders may share one leg, but their actual orderType/relation is
 * preserved; co-presence alone is not evidence that they form an OCO pair.
 * Viewing this information is optional and never a reflection-pending task.
 * This function never writes broker data and only returns orders that already
 * passed the strict contract/account/side matcher above.
 */
export type SaxoExitOrderReview = {
  simulationId: string;
  legId: string;
  ticker: string;
  accountCode: SaxoAccountCode;
  takeProfitOrder?: SaxoApiOrderSnapshot;
  upperExitOrder?: SaxoApiOrderSnapshot;
  /** Legacy app-side link state only; `pending` does not mean user action is required. */
  status: "pending" | "confirmed";
};

export function getSaxoExitOrderReviews(
  simulations: TradeSimulation[],
  orders: SaxoApiOrderSnapshot[],
): SaxoExitOrderReview[] {
  const reviews: SaxoExitOrderReview[] = [];
  for (const simulation of simulations) {
    if (simulation.status !== "open") continue;
    for (const leg of simulation.optionLegs) {
      // Both a short leg's buyback and a long leg's sell-to-close order use
      // the same strict account/contract/side review path. This only creates
      // an app-side review link and never changes the broker order.
      const matching = findOrderCandidatesForLeg(simulation, leg, orders);
      const takeProfitOrder = matching.find((order) => order.orderType?.toLowerCase() === "limit");
      const upperExitOrder = matching.find((order) => /stop/.test(order.orderType?.toLowerCase() ?? ""));
      if (!takeProfitOrder && !upperExitOrder) continue;

      const link = simulation.exitOrderPlans?.find((plan) => plan.legId === leg.id)?.brokerOrderLink;
      const sameOrder = (savedKey: string | undefined, current: SaxoApiOrderSnapshot | undefined) =>
        current === undefined ? savedKey === undefined : savedKey === current.id;
      const samePrice = (saved: number | undefined, current: number | undefined) =>
        saved === undefined || current === undefined ? saved === current : Math.abs(saved - current) < 0.000001;
      const confirmed =
        link?.source === "saxo_orders" &&
        link.status === "confirmed" &&
        sameOrder(link.takeProfitOrderKey, takeProfitOrder) &&
        sameOrder(link.upperExitOrderKey, upperExitOrder) &&
        samePrice(link.takeProfitPriceUSD, takeProfitOrder?.price) &&
        samePrice(link.upperExitPriceUSD, upperExitOrder?.stopPrice ?? upperExitOrder?.price);

      reviews.push({
        simulationId: simulation.id,
        legId: leg.id,
        ticker: simulation.ticker,
        accountCode: simulation.accountCode,
        takeProfitOrder,
        upperExitOrder,
        status: confirmed ? "confirmed" : "pending",
      });
    }
  }
  return reviews;
}

/** Resolve the underlying before matching.  Saxo option symbols such as
 * `SPGI/16V26P400:XCBF` are contract identifiers, not raw ticker strings. */
function resolveSaxoOrderUnderlyingSymbol(order: SaxoApiOrderSnapshot): string | undefined {
  const parsed = parseLikelyTicker(order.symbol ?? "");
  return parsed ?? undefined;
}

export function reconcileSaxoPositions(
  simulations: TradeSimulation[],
  positions: SaxoApiPositionSnapshot[],
): SaxoPositionReconciliationRow[] {
  const activeSimulations = simulations.filter((simulation) => simulation.status === "planned" || simulation.status === "entry_confirmation" || simulation.status === "open");
  const matchedLegIds = new Set<string>();
  const rows: SaxoPositionReconciliationRow[] = [];

  for (const position of positions) {
    if (position.accountAssignment !== "P" && position.accountAssignment !== "N") {
      rows.push({
        id: `position-${position.id}`,
        status: "unknown",
        position,
        detail: position.accountAssignment === "ignored" ? "使わない口座のため照合対象外です。" : "P/N未割当口座のため照合対象外です。",
      });
      continue;
    }

    if (position.kind !== "option") {
      rows.push({
        id: `position-${position.id}`,
        status: "unknown",
        position,
        detail: position.kind === "stock" ? "株式建玉です。現物株記録との照合は候補表示に留めます。" : "未対応の建玉種別です。",
      });
      continue;
    }

    const candidates = findMatchingOptionLegs(activeSimulations, position);
    const fallbackCandidates = candidates.length === 0 ? findPlannedCoveredCallCandidates(activeSimulations, position) : [];
    const effectiveCandidates = candidates.length > 0 ? candidates : fallbackCandidates;
    if (effectiveCandidates.length === 0) {
      rows.push({
        id: `position-${position.id}`,
        status: "app_missing",
        position,
        detail: "Saxo側にありますが、アプリ側の既存建玉に一致候補がありません。",
      });
      continue;
    }

    const candidate = effectiveCandidates[0];
    matchedLegIds.add(`${candidate.simulation.id}:${candidate.leg.id}`);
    const quantityDiff = getQuantityDiff(position, candidate.leg);
    const priceDiff = getPriceDiff(position, candidate.leg);
    const shapeDiff = hasOptionShapeDiff(position, candidate.leg);
    const status: SaxoPositionMatchStatus =
      quantityDiff !== undefined && Math.abs(quantityDiff) > 0.0001
        ? "quantity_diff"
        : shapeDiff || (priceDiff !== undefined && Math.abs(priceDiff) > 0.01)
          ? "price_diff"
          : "matched";
    rows.push({
      id: `position-${position.id}`,
      status,
      position,
      simulation: candidate.simulation,
      leg: candidate.leg,
      detail:
        status === "matched"
          ? "既存建玉と一致しています。"
          : status === "quantity_diff"
            ? `数量差があります。Saxo ${formatComparableNumber(Math.abs(position.quantity ?? 0))} / アプリ ${formatComparableNumber(candidate.leg.quantity)}`
            : [
                position.strike !== undefined && Math.abs(candidate.leg.strikeUSD - position.strike) > 0.001
                  ? `権利行使価格差 Saxo ${formatComparableNumber(position.strike)} / アプリ ${formatComparableNumber(candidate.leg.strikeUSD)}`
                  : undefined,
                position.expiry && normalizeDate(candidate.leg.expiryDate) !== normalizeDate(position.expiry)
                  ? `満期差 Saxo ${position.expiry} / アプリ ${candidate.leg.expiryDate}`
                  : undefined,
                priceDiff !== undefined && Math.abs(priceDiff) > 0.01
                  ? `価格差 Saxo ${formatComparableNumber(position.premiumOpenPrice ?? position.currentOptionPrice)} / アプリ ${formatComparableNumber(candidate.leg.premiumUSD)}`
                  : undefined,
              ].filter(Boolean).join("、") || "Saxo実約定値と注文前入力値に差分があります。",
    });
  }

  for (const simulation of activeSimulations) {
    for (const leg of simulation.optionLegs) {
      if (leg.side !== "sell") continue;
      if (matchedLegIds.has(`${simulation.id}:${leg.id}`)) continue;
      rows.push({
        id: `app-${simulation.id}-${leg.id}`,
        status: "saxo_missing",
        simulation,
        leg,
        detail: "アプリ側にありますが、今回取得したSaxo建玉には一致候補がありません。",
      });
    }
  }

  return rows;
}

function findPlannedCoveredCallCandidates(
  simulations: TradeSimulation[],
  position: SaxoApiPositionSnapshot,
): Array<{ simulation: TradeSimulation; leg: OptionLeg }> {
  if (position.kind !== "option") return [];
  if (position.accountAssignment !== "N") return [];
  if (position.optionType !== "call") return [];
  if (position.side !== "short") return [];
  const resolvedSymbol = resolveSaxoPositionSymbol(position, simulations);
  return simulations.flatMap((simulation) =>
    simulation.optionLegs
      .filter((leg) => {
        if (simulation.status !== "planned") return false;
        if (simulation.strategyType !== "covered_call") return false;
        if (simulation.accountCode !== "N" || simulation.accountEnvironment !== "PROD_N_USD_SETTLEMENT") return false;
        if (resolvedSymbol && normalizeSymbol(simulation.ticker) !== resolvedSymbol) return false;
        if (leg.type !== "call" || leg.side !== "sell") return false;
        if (position.quantity !== undefined && leg.quantity > 0 && Math.abs(Math.abs(position.quantity) - leg.quantity) > 0.0001) return false;
        return true;
      })
      .map((leg) => ({ simulation, leg })),
  );
}

function hasOptionShapeDiff(position: SaxoApiPositionSnapshot, leg: OptionLeg): boolean {
  if (position.strike !== undefined && Math.abs(leg.strikeUSD - position.strike) > 0.001) return true;
  if (position.expiry && normalizeDate(leg.expiryDate) !== normalizeDate(position.expiry)) return true;
  return false;
}

export type SaxoPositionSymbolResolution = { symbol?: string; sourceConflict: boolean };

export type SaxoCompositeCorrectionCandidate = {
  simulationId: string;
  fromTicker: string;
  fromStrategyType: TradeSimulation["strategyType"];
  strategyType: "bull_call_spread";
  ticker: string;
  accountCode: SaxoAccountCode;
  underlyingIdentity: string;
  legIds: string[];
  positionIds: string[];
  reason: string;
};

export function resolveSaxoCompositeCorrectionCandidate(simulation: TradeSimulation, positions: SaxoApiPositionSnapshot[]): SaxoCompositeCorrectionCandidate | undefined {
  if (simulation.optionLegs.length !== 2 || simulation.accountCode !== "N" || simulation.stockPosition && simulation.stockPosition.shares > 0) return undefined;
  const buy = simulation.optionLegs.find((leg) => leg.type === "call" && leg.side === "buy");
  const sell = simulation.optionLegs.find((leg) => leg.type === "call" && leg.side === "sell");
  const expiry = buy?.expiryDate;
  const date = expiry ? new Date(`${expiry}T00:00:00Z`) : new Date(Number.NaN);
  if (!buy || !sell || buy.expiryDate !== sell.expiryDate || !expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== expiry || !Number.isFinite(buy.strikeUSD) || !Number.isFinite(sell.strikeUSD) || buy.strikeUSD >= sell.strikeUSD || buy.quantity <= 0 || buy.quantity !== sell.quantity) return undefined;
  const found = [buy, sell].map((leg) => positions.filter((position) => position.kind === "option" && position.accountAssignment === "N" && position.side === (leg.side === "buy" ? "long" : "short") && position.optionType === "call" && position.uic === leg.saxoUic && position.expiry === expiry && position.strike !== undefined && Math.abs(position.strike - leg.strikeUSD) < 0.001 && Number.isFinite(position.quantity) && Math.abs(Math.abs(position.quantity!) - leg.quantity) < 0.0001));
  if (found.some((items) => items.length !== 1)) return undefined;
  const [buyPosition, sellPosition] = found.map((items) => items[0]);
  const savedKeys = simulation.optionLegs.map((leg) => leg.saxoAccountKey).filter(Boolean);
  if (!buyPosition?.accountKey || buyPosition.accountKey !== sellPosition?.accountKey || savedKeys.some((key) => key !== buyPosition.accountKey) || !buyPosition.underlyingIdentity || buyPosition.underlyingIdentity !== sellPosition?.underlyingIdentity || !buyPosition.underlyingSymbol || buyPosition.underlyingSymbol !== sellPosition?.underlyingSymbol || simulation.strategyType === "bull_call_spread" && simulation.ticker === buyPosition.underlyingSymbol) return undefined;
  return { simulationId: simulation.id, fromTicker: simulation.ticker, fromStrategyType: simulation.strategyType, strategyType: "bull_call_spread", ticker: buyPosition.underlyingSymbol, accountCode: "N", underlyingIdentity: buyPosition.underlyingIdentity, legIds: [buy.id, sell.id], positionIds: [buyPosition.positionId ?? buyPosition.id, sellPosition.positionId ?? sellPosition.id], reason: "確認済み両脚の原資産一致による分類訂正候補です。" };
}

export function resolveSaxoPositionSymbolResolution(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[] = []): SaxoPositionSymbolResolution {
  const directText = position.symbol?.trim() ?? "";
  const directTicker = directText ? parseLikelyTicker(directText) : undefined;
  const direct = normalizeSymbol(directText);
  const normalizedDirect = directTicker ?? (direct && /^[A-Z][A-Z0-9.]{0,9}$/.test(direct) ? direct : undefined);

  const verifiedUnderlyingCandidates = (position.underlyingSymbol?.trim() ? [position.underlyingSymbol] : [position.underlyingName]).filter(
    (value): value is string => Boolean(value?.trim()),
  );
  const resolvedUnderlying = [...new Set(verifiedUnderlyingCandidates.map((candidate) => parseLikelyTicker(candidate)).filter((value): value is string => Boolean(value)))];
  if (resolvedUnderlying.length > 1) return { sourceConflict: true };
  if (resolvedUnderlying.length === 1) {
    if (normalizedDirect && normalizedDirect !== resolvedUnderlying[0] && !(position.kind === "option" && position.underlyingIdentity)) return { sourceConflict: true };
    return { symbol: resolvedUnderlying[0], sourceConflict: false };
  }
  const textCandidates = [position.instrumentCode, position.displayName].filter((value): value is string => Boolean(value?.trim()));
  if (position.kind === "option" && normalizedDirect && position.instrumentCode?.includes(":")) return { sourceConflict: true };
  if (normalizedDirect) return { symbol: normalizedDirect, sourceConflict: false };
  for (const candidate of textCandidates) {
    const parsed = parseLikelyTicker(candidate);
    if (parsed) return { symbol: parsed, sourceConflict: false };
  }

  const matchingTickers = new Set(
    simulations
      .filter((simulation) => simulation.status === "planned" || simulation.status === "entry_confirmation" || simulation.status === "open")
      .filter((simulation) => simulationOptionShapeMatchesPosition(simulation, position))
      .map((simulation) => normalizeSymbol(simulation.ticker))
      .filter(Boolean),
  );

  return matchingTickers.size === 1 ? { symbol: [...matchingTickers][0], sourceConflict: false } : { sourceConflict: matchingTickers.size > 1 };
}

export function resolveSaxoPositionSymbol(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[] = []): string | undefined {
  return resolveSaxoPositionSymbolResolution(position, simulations).symbol;
}

export function createSaxoPositionDraftSummary(position: SaxoApiPositionSnapshot, simulations: TradeSimulation[] = []): {
  name: string;
  accountCode?: SaxoAccountCode;
  accountEnvironment?: "PROD_P_JPY_SETTLEMENT" | "PROD_N_USD_SETTLEMENT";
  strategyType: "long_put" | "long_call" | "short_put" | "covered_call" | "custom";
  ticker: string;
  side: string;
  optionType?: string;
  strike?: number;
  expiry?: string;
  quantity?: number;
  premiumOpenPrice?: number;
  currentPrice?: number;
  settlementCurrency?: Currency;
} {
  const accountCode = position.accountAssignment === "P" || position.accountAssignment === "N" ? position.accountAssignment : undefined;
  const ticker = resolveSaxoPositionSymbol(position, simulations) ?? "";
  return {
    name: `${ticker || "未取得"} / Saxo取込下書き`,
    accountCode,
    accountEnvironment: accountCode === "N" ? "PROD_N_USD_SETTLEMENT" : accountCode === "P" ? "PROD_P_JPY_SETTLEMENT" : undefined,
    strategyType: position.kind === "option"
      ? position.side === "long"
        ? position.optionType === "put"
          ? "long_put"
          : position.optionType === "call"
            ? "long_call"
            : "custom"
        : position.side === "short"
          ? position.optionType === "put"
            ? "short_put"
            : position.optionType === "call"
              ? "covered_call"
              : "custom"
          : "custom"
      : "custom",
    ticker,
    side: position.side,
    optionType: position.optionType,
    strike: position.strike,
    expiry: position.expiry,
    quantity: position.quantity !== undefined ? Math.abs(position.quantity) : undefined,
    premiumOpenPrice: position.premiumOpenPrice,
    currentPrice: position.currentPrice ?? position.currentStockPrice,
    settlementCurrency: accountCode === "N" ? "USD" : accountCode === "P" ? "JPY" : undefined,
  };
}

export type SaxoEntryHistoryMatch = {
  item: SaxoHistoryDiscoveryItem;
  score: number;
  reasons: string[];
};

/**
 * A Saxo order activity and the later accounting trade can describe the same
 * opening fill.  They are corroborating evidence, not competing fills.  This
 * resolver deliberately accepts only one exact economic-fill family and then
 * prefers the accounting-complete trade for booked values and trade date.
 */
export function resolveEntryHistoryEvidence(matches: SaxoEntryHistoryMatch[]): {
  item?: SaxoHistoryDiscoveryItem;
  relatedCandidateIds: string[];
  sourceConflict: boolean;
} {
  if (matches.length === 0) return { relatedCandidateIds: [], sourceConflict: false };
  // Order Activities can omit the price that the later accounting trade has.
  // Omitted evidence is compatible with an otherwise exact fill family; only
  // two present, different values create a source conflict.
  const familyValues = (family: SaxoEntryHistoryMatch[], select: (item: SaxoHistoryDiscoveryItem) => string | undefined) =>
    Array.from(new Set(family.map((match) => select(match.item)).filter((value): value is string => Boolean(value))));
  const accountIdentity = (item: SaxoHistoryDiscoveryItem) =>
    item.accountCode ?? item.accountKey ?? item.accountId ?? item.accountNumber;
  const comparableFields: Array<(item: SaxoHistoryDiscoveryItem) => string | undefined> = [
    accountIdentity,
    (item) => resolveSaxoHistoryUnderlyingSymbol(item) ?? (normalizeSymbol(item.symbol ?? "") || undefined),
    (item) => resolveSaxoHistoryOptionType(item),
    (item) => resolveSaxoHistoryStrike(item)?.toFixed(6),
    (item) => {
      const expiry = resolveSaxoHistoryExpiry(item);
      return expiry ? normalizeDate(expiry) : undefined;
    },
    (item) => item.buySell,
    (item) => item.quantity === undefined ? undefined : Math.abs(item.quantity).toFixed(6),
    (item) => item.price === undefined ? undefined : item.price.toFixed(6),
    (item) => item.tradeDate ? normalizeDate(item.tradeDate) : undefined,
  ];
  const isCompatible = (family: SaxoEntryHistoryMatch[], candidate: SaxoEntryHistoryMatch) =>
    comparableFields.every((select) => {
      const candidateValue = select(candidate.item);
      const known = familyValues(family, select);
      return !candidateValue || known.length === 0 || (known.length === 1 && known[0] === candidateValue);
    });
  const families: SaxoEntryHistoryMatch[][] = [];
  const ambiguousMembers = new Set<SaxoEntryHistoryMatch>();
  for (const match of [...matches].sort((a, b) => openingEvidencePriority(b.item) - openingEvidencePriority(a.item) || b.score - a.score)) {
    const compatible = families.filter((family) => isCompatible(family, match));
    if (compatible.length === 1) compatible[0].push(match);
    else if (compatible.length === 0) families.push([match]);
    else ambiguousMembers.add(match);
  }
  const relatedCandidateIds = matches.map((match) => match.item.id);
  if (families.length !== 1 || ambiguousMembers.size > 0) return { relatedCandidateIds, sourceConflict: true };
  const family = families[0];
  const item = [...family]
    .sort((a, b) => openingEvidencePriority(b.item) - openingEvidencePriority(a.item) || b.score - a.score)[0]
    ?.item;
  return { item, relatedCandidateIds, sourceConflict: false };
}

function openingEvidencePriority(item: SaxoHistoryDiscoveryItem): number {
  // A trade with an account-currency booked amount is the accounting record.
  if (item.kind === "trade" && item.bookedAmountAccountCurrency !== undefined) return 4;
  if (item.kind === "trade" && item.bookedAmount !== undefined) return 3;
  if (item.kind === "trade") return 2;
  if (item.kind === "order_activity") return 1;
  return 0;
}

export type SaxoHistoryCandidateTarget = "entry" | "close" | "assignment" | "stock_settlement" | "unknown";
export const SAXO_CLOSE_ACCOUNT_CONFIRMATION_WARNING =
  "Saxo履歴側の口座情報が建玉側と一致しない、または信頼できないため、正式保存前にN/P口座を確認してください。";

export function getSaxoHistoryCandidateTarget(item: SaxoHistoryDiscoveryItem): SaxoHistoryCandidateTarget {
  if (isSaxoHistoryPutAssignmentOptionCandidate(item)) return "assignment";
  if (isSaxoHistoryStockSettlementCandidate(item)) return "stock_settlement";
  if (!isSaxoOptionHistoryItem(item)) return "unknown";
  if (item.kind === "order_activity") return isFinalOrderActivityClose(item) ? "close" : "unknown";
  if (item.kind === "closed_position") return "close";
  if (item.openClose === "close") return "close";
  if (item.openClose === "open") return "entry";
  return "unknown";
}

/** Strictly classify the audit record; an order lifecycle update is not a close fill. */
export function isFinalOrderActivityClose(item: SaxoHistoryDiscoveryItem): boolean {
  if (item.kind !== "order_activity") return false;
  return item.activityStatus === "FinalFill" && item.activitySubStatus === "Confirmed";
}

/**
 * Order Activities omit ToOpenClose in the observed Saxo shape.  They become
 * close evidence only through this exact saved-leg identity match; no ticker,
 * date, singleton-position or missing-position inference is permitted.
 */
export function resolveOrderActivityCloseMatch(item: SaxoHistoryDiscoveryItem, simulations: TradeSimulation[]): SaxoHistoryResolvedOptionLegMatch | undefined {
  if (!isFinalOrderActivityClose(item) || !item.positionId || !item.accountCode || !Number.isFinite(item.uic)) return undefined;
  const quantity = Math.abs(item.fillAmount ?? item.cumulativeFilledAmount ?? 0);
  if (!(quantity > 0)) return undefined;
  const matches = simulations.flatMap((simulation) => {
    if (simulation.status !== "open" || simulation.accountCode !== item.accountCode) return [];
    return simulation.optionLegs.flatMap((leg) => {
      const opposite = leg.side === "buy" ? "sell" : "buy";
      if (leg.saxoPositionId !== item.positionId || leg.saxoUic !== item.uic || item.buySell !== opposite) return [];
      const remaining = leg.quantity - (simulation.optionCloseExecutions ?? [])
        .filter((execution) => execution.confirmed && execution.legId === leg.id)
        .reduce((sum, execution) => sum + execution.contracts, 0);
      if (quantity > remaining) return [];
      return [{ simulation, leg, diagnostics: getSaxoHistoryOptionLegMatchDiagnostics(simulation, leg, { ...item, openClose: "close" }, "close") }];
    });
  });
  return matches.length === 1 ? { ...matches[0], accountConfirmationWarning: undefined } : undefined;
}

export function isSaxoHistoryAutoCreatableClose(item: SaxoHistoryDiscoveryItem): boolean {
  // Activity can create only an unconfirmed accounting-pending draft; it
  // remains insufficient for a formal close until a report arrives.
  return (item.kind === "order_activity" ? isFinalOrderActivityClose(item) : getSaxoHistoryCandidateTarget(item) === "close") && (item.buySell === "buy" || item.buySell === "sell");
}

export function getSaxoHistoryCandidateTargetForSimulations(
  item: SaxoHistoryDiscoveryItem,
  simulations: TradeSimulation[],
): SaxoHistoryCandidateTarget {
  if (item.hasExplicitCloseEvidence) {
    return resolveSaxoHistoryOptionLegMatch(simulations, item, "close") ? "close" : "unknown";
  }
  if (item.kind === "order_activity") return resolveOrderActivityCloseMatch(item, simulations) ? "close" : "unknown";
  const baseTarget = getSaxoHistoryCandidateTarget(item);
  if (baseTarget === "assignment" || baseTarget === "stock_settlement") return baseTarget;
  if (!isSaxoOptionHistoryItem(item)) return "unknown";
  if (item.kind === "closed_position") return "close";
  if (item.openClose === "close") return "close";
  if (item.openClose === "open") return "entry";

  return baseTarget;
}

function isSaxoOptionHistoryItem(item: SaxoHistoryDiscoveryItem): boolean {
  const assetType = (item.assetType ?? "").toLowerCase();
  return assetType.includes("option") || Boolean(resolveSaxoHistoryOptionContract(item));
}

export function isSaxoHistoryStockSettlementCandidate(item: SaxoHistoryDiscoveryItem): boolean {
  const assetType = (item.assetType ?? "").toLowerCase();
  if (!assetType.includes("stock") || assetType.includes("option")) return false;
  if (item.buySell !== "sell") return false;
  if (item.accountCode === "P") return false;
  const quantity = item.quantity !== undefined ? Math.abs(item.quantity) : undefined;
  if (quantity === undefined || quantity < 1) return false;
  if (item.price === undefined || !Number.isFinite(item.price) || item.price <= 0) return false;
  if (item.accountCode !== "N") {
    const hasNonZeroBooking = item.bookedAmount !== undefined && Math.abs(item.bookedAmount) > 0.0001;
    const hasTransactionCost = item.transactionCost !== undefined && Math.abs(item.transactionCost) > 0.0001;
    if (!hasNonZeroBooking && !hasTransactionCost) return false;
  }
  return Boolean(resolveSaxoHistoryUnderlyingSymbol(item));
}

export function isSaxoHistoryPutAssignmentOptionCandidate(item: SaxoHistoryDiscoveryItem): boolean {
  if (resolveSaxoHistoryOptionType(item) !== "put") return false;
  if (item.buySell !== "buy") return false;
  if (item.openClose && item.openClose !== "close" && item.openClose !== "unknown") return false;
  if (item.price === undefined || !Number.isFinite(item.price) || Math.abs(item.price) > 0.0001) return false;
  const assetType = (item.assetType ?? "").toLowerCase();
  return assetType.includes("option") || Boolean(resolveSaxoHistoryOptionContract(item));
}

export function resolveSaxoHistoryUnderlyingSymbol(item: SaxoHistoryDiscoveryItem): string | undefined {
  return parseLikelyTicker(item.symbol ?? "") ?? parseLikelyTicker(item.instrumentCode ?? "");
}

export function findSaxoAssignmentStockAcquisitionItem(
  optionItem: SaxoHistoryDiscoveryItem,
  historyItems: SaxoHistoryDiscoveryItem[],
): SaxoHistoryDiscoveryItem | undefined {
  const optionSymbol = resolveSaxoHistoryUnderlyingSymbol(optionItem);
  const validDate = (value?: string) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  };
  if (!isSaxoHistoryPutAssignmentOptionCandidate(optionItem) || !optionSymbol || !optionItem.accountCode || !validDate(optionItem.tradeDate) ||
      typeof optionItem.quantity !== "number" || !Number.isFinite(optionItem.quantity) || !optionItem.quantity ||
      typeof optionItem.contractSize !== "number" || !Number.isInteger(optionItem.contractSize) || optionItem.contractSize <= 0 ||
      optionItem.contractSizeSource !== "InstrumentDetails.ContractSize") return undefined;
  const expectedShares = Math.abs(optionItem.quantity) * optionItem.contractSize;
  const expectedPrice = resolveSaxoHistoryStrike(optionItem);
  const optionDate = optionItem.tradeDate ? Date.parse(normalizeDate(optionItem.tradeDate)) : Number.NaN;
  if (expectedPrice === undefined || !Number.isFinite(expectedPrice)) return undefined;
  const matches = historyItems
    .filter((candidate) => candidate.id !== optionItem.id)
    .filter((candidate) => {
      const assetType = (candidate.assetType ?? "").toLowerCase();
      if (!assetType.includes("stock") || assetType.includes("option")) return false;
      if (candidate.buySell !== "buy") return false;
      if (candidate.currency?.toUpperCase() !== "USD" || candidate.currencyConflict) return false;
      const badIdentity = (status: SaxoHistoryDiscoveryItem["brokerAccountIdentityStatus"]) => status !== undefined && status !== "direct" && status !== "resolved";
      if (badIdentity(optionItem.brokerAccountIdentityStatus) || badIdentity(candidate.brokerAccountIdentityStatus)) return false;
      if (optionItem.brokerAccountKey && candidate.brokerAccountKey && optionItem.brokerAccountKey !== candidate.brokerAccountKey) return false;
      if (!candidate.accountCode || optionItem.accountCode !== candidate.accountCode) return false;
      if (optionItem.accountKey && candidate.accountKey && optionItem.accountKey !== candidate.accountKey) return false;
      const stockSymbol = resolveSaxoHistoryUnderlyingSymbol(candidate);
      if (!stockSymbol || optionSymbol !== stockSymbol) return false;
      if (candidate.quantity === undefined || !Number.isFinite(candidate.quantity) || Math.abs(Math.abs(candidate.quantity) - expectedShares) > 0.0001) return false;
      if (candidate.price === undefined || !Number.isFinite(candidate.price) || Math.abs(candidate.price - expectedPrice) > 0.001) return false;
      if (!validDate(candidate.tradeDate)) return false;
      if (Number.isFinite(optionDate) && candidate.tradeDate) {
        const stockDate = Date.parse(normalizeDate(candidate.tradeDate));
        if (Number.isFinite(stockDate)) {
          const diffDays = Math.abs(stockDate - optionDate) / 86_400_000;
          if (diffDays > 5) return false;
        }
      }
      return true;
    });
  return matches.length === 1 ? matches[0] : undefined;
}

export function isSaxoHistoryMatchingOptionLeg(
  simulation: TradeSimulation,
  leg: OptionLeg,
  item: SaxoHistoryDiscoveryItem,
  target: SaxoHistoryCandidateTarget = getSaxoHistoryCandidateTarget(item),
): boolean {
  return getSaxoHistoryOptionLegMatchDiagnostics(simulation, leg, item, target).matched;
}

export type SaxoHistoryOptionLegMatchDiagnostics = {
  matched: boolean;
  mismatches: string[];
  accountMismatches: string[];
  nonAccountMismatches: string[];
  history: {
    target: SaxoHistoryCandidateTarget;
    accountCode?: SaxoAccountCode;
    accountKey?: string;
    symbol?: string;
    instrumentCode?: string;
    optionType?: "call" | "put";
    strike?: number;
    expiry?: string;
    quantity?: number;
    buySell?: SaxoHistoryDiscoveryItem["buySell"];
    openClose?: SaxoHistoryDiscoveryItem["openClose"];
  };
  app: {
    simulationId: string;
    accountCode?: SaxoAccountCode;
    accountKey?: string;
    ticker: string;
    legId: string;
    optionType: OptionLeg["type"];
    strike: number;
    expiry: string;
    quantity: number;
    side: OptionLeg["side"];
  };
};

export function getSaxoHistoryOptionLegMatchDiagnostics(
  simulation: TradeSimulation,
  leg: OptionLeg,
  item: SaxoHistoryDiscoveryItem,
  target: SaxoHistoryCandidateTarget = getSaxoHistoryCandidateTarget(item),
): SaxoHistoryOptionLegMatchDiagnostics {
  const accountMismatches: string[] = [];
  const nonAccountMismatches: string[] = [];
  const inferredHistoryTarget = getSaxoHistoryCandidateTarget(item);
  // A C-buy leg is ambiguous without Saxo OpenClose. The parent-level resolver has
  // already selected its leg direction, so retain that direction for diagnostics.
  const resolvedHistoryTarget =
    target === "entry" && leg.side === "buy" && item.buySell === "buy"
      ? "entry"
      : target === "close" && leg.side === "buy" && item.buySell === "sell"
        ? "close"
        : inferredHistoryTarget;
  if (target === "unknown") nonAccountMismatches.push("履歴候補の移動先を判定できません。");
  if (item.accountCode && simulation.accountCode && item.accountCode !== simulation.accountCode) {
    accountMismatches.push(`P/N口座が不一致です（履歴: ${item.accountCode} / 建玉: ${simulation.accountCode}）。`);
  }
  if (
    item.accountKey &&
    (leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey) &&
    item.accountKey !== (leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey) &&
    item.accountKey !== maskSaxoIdentifier(leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey ?? "")
  ) {
    accountMismatches.push("Saxo accountKeyが不一致です。");
  }
  const itemOptionType = resolveSaxoHistoryOptionType(item);
  const itemStrike = resolveSaxoHistoryStrike(item);
  const itemExpiry = resolveSaxoHistoryExpiry(item);
  if (itemOptionType === undefined) {
    nonAccountMismatches.push("履歴からPut/Callを取得できません。");
  } else if (itemOptionType !== leg.type) {
    nonAccountMismatches.push(`Put/Callが不一致です（履歴: ${itemOptionType} / 建玉: ${leg.type}）。`);
  }
  if (itemStrike === undefined) {
    nonAccountMismatches.push("履歴から権利行使価格を取得できません。");
  } else if (Math.abs(itemStrike - leg.strikeUSD) > 0.001) {
    nonAccountMismatches.push(`権利行使価格が不一致です（履歴: ${itemStrike} / 建玉: ${leg.strikeUSD}）。`);
  }
  if (!itemExpiry) {
    nonAccountMismatches.push("履歴から満期を取得できません。");
  } else if (normalizeDate(itemExpiry) !== normalizeDate(leg.expiryDate)) {
    nonAccountMismatches.push(`満期が不一致です（履歴: ${normalizeDate(itemExpiry)} / 建玉: ${normalizeDate(leg.expiryDate)}）。`);
  }
  const itemSymbol = resolveSaxoHistoryUnderlyingSymbol(item) ?? normalizeSymbol(item.symbol ?? "");
  if (itemSymbol && normalizeSymbol(simulation.ticker) !== itemSymbol) {
    nonAccountMismatches.push(`原資産が不一致です（履歴: ${itemSymbol} / 建玉: ${normalizeSymbol(simulation.ticker)}）。`);
  }
  if (item.quantity !== undefined && Math.abs(Math.abs(item.quantity) - leg.quantity) > 0.0001) {
    nonAccountMismatches.push(`数量が不一致です（履歴: ${Math.abs(item.quantity)} / 建玉: ${leg.quantity}）。`);
  }

  if (target === "entry") {
    if (leg.side === "sell" && item.buySell !== "sell") nonAccountMismatches.push("建玉開始候補ですが、売り建て脚に対応する履歴の売買区分が売ではありません。");
    if (leg.side === "buy" && item.buySell !== "buy") nonAccountMismatches.push("建玉開始候補ですが、買い建て脚に対応する履歴の売買区分が買ではありません。");
    if (item.kind === "closed_position" || item.openClose === "close") {
      nonAccountMismatches.push(`履歴候補の判定が建玉開始ではありません（判定: ${resolvedHistoryTarget}）。`);
    }
  } else if (target !== "unknown") {
    if (leg.side === "sell" && item.buySell !== "buy") nonAccountMismatches.push("決済候補ですが、売り建て脚に対する反対売買の買履歴ではありません。");
    if (leg.side === "buy" && item.buySell !== "sell") nonAccountMismatches.push("決済候補ですが、買い建て脚に対する反対売買の売履歴ではありません。");
    if (!["close", "assignment"].includes(resolvedHistoryTarget)) {
      nonAccountMismatches.push(`履歴候補の判定が決済または権利行使ではありません（判定: ${resolvedHistoryTarget}）。`);
    }
  }
  const mismatches = [...accountMismatches, ...nonAccountMismatches];

  return {
    matched: mismatches.length === 0,
    mismatches,
    accountMismatches,
    nonAccountMismatches,
    history: {
      target: resolvedHistoryTarget,
      accountCode: item.accountCode,
      accountKey: item.accountKey,
      symbol: item.symbol,
      instrumentCode: item.instrumentCode,
      optionType: itemOptionType,
      strike: itemStrike,
      expiry: itemExpiry ? normalizeDate(itemExpiry) : undefined,
      quantity: item.quantity !== undefined ? Math.abs(item.quantity) : undefined,
      buySell: item.buySell,
      openClose: item.openClose,
    },
    app: {
      simulationId: simulation.id,
      accountCode: simulation.accountCode,
      accountKey: leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey,
      ticker: simulation.ticker,
      legId: leg.id,
      optionType: leg.type,
      strike: leg.strikeUSD,
      expiry: normalizeDate(leg.expiryDate),
      quantity: leg.quantity,
      side: leg.side,
    },
  };
}

export type SaxoHistoryResolvedOptionLegMatch = {
  simulation: TradeSimulation;
  leg: OptionLeg;
  diagnostics: SaxoHistoryOptionLegMatchDiagnostics;
  accountConfirmationWarning?: string;
};

export function findSaxoHistoryOptionLegMatches(
  simulations: TradeSimulation[],
  item: SaxoHistoryDiscoveryItem,
  target: SaxoHistoryCandidateTarget = getSaxoHistoryCandidateTarget(item),
  options: { allowCloseAccountMismatch?: boolean } = {},
): SaxoHistoryResolvedOptionLegMatch[] {
  if (target === "unknown") return [];
  const allMatches = simulations.flatMap((simulation) =>
    simulation.optionLegs.map((leg) => ({
      simulation,
      leg,
      diagnostics: getSaxoHistoryOptionLegMatchDiagnostics(simulation, leg, item, target),
    })),
  );
  const strictMatches = allMatches
    .filter((match) => match.diagnostics.matched)
    .map((match) => ({ ...match, accountConfirmationWarning: undefined }));
  if (!options.allowCloseAccountMismatch || target !== "close" || getSaxoHistoryCandidateTarget(item) !== "close") {
    return strictMatches;
  }
  return allMatches
    .filter((match) => match.diagnostics.nonAccountMismatches.length === 0)
    .map((match) => ({
      ...match,
      accountConfirmationWarning:
        match.diagnostics.accountMismatches.length > 0 ? SAXO_CLOSE_ACCOUNT_CONFIRMATION_WARNING : undefined,
    }));
}

export function resolveSaxoHistoryOptionLegMatch(
  simulations: TradeSimulation[],
  item: SaxoHistoryDiscoveryItem,
  target: SaxoHistoryCandidateTarget = getSaxoHistoryCandidateTarget(item),
  selectedSimulationId?: string,
  options: { allowCloseAccountMismatch?: boolean } = {},
): SaxoHistoryResolvedOptionLegMatch | undefined {
  const matches = findSaxoHistoryOptionLegMatches(simulations, item, target, options);
  const selectedMatch = selectedSimulationId ? matches.find((match) => match.simulation.id === selectedSimulationId) : undefined;
  if (selectedMatch) return selectedMatch;
  return matches.length === 1 ? matches[0] : undefined;
}

export function describeBestSaxoHistoryOptionLegMismatch(
  simulations: TradeSimulation[],
  item: SaxoHistoryDiscoveryItem,
  target: SaxoHistoryCandidateTarget = getSaxoHistoryCandidateTarget(item),
): string | undefined {
  const diagnostics = simulations
    .flatMap((simulation) =>
      simulation.optionLegs.map((leg) => getSaxoHistoryOptionLegMatchDiagnostics(simulation, leg, item, target)),
    )
    .sort((a, b) => a.mismatches.length - b.mismatches.length);
  const best = diagnostics[0];
  if (!best || best.mismatches.length === 0) return undefined;
  const historyShape = [
    best.history.accountCode ? `履歴口座 ${best.history.accountCode}` : "履歴口座 未取得",
    best.history.symbol ?? best.history.instrumentCode ? `履歴銘柄 ${best.history.symbol ?? best.history.instrumentCode}` : "履歴銘柄 未取得",
    best.history.optionType ? `履歴種別 ${best.history.optionType}` : "履歴種別 未取得",
    best.history.strike !== undefined ? `履歴権利行使価格 ${best.history.strike}` : "履歴権利行使価格 未取得",
    best.history.expiry ? `履歴満期 ${best.history.expiry}` : "履歴満期 未取得",
    best.history.quantity !== undefined ? `履歴数量 ${best.history.quantity}` : "履歴数量 未取得",
    best.history.buySell ? `履歴売買 ${best.history.buySell}` : "履歴売買 未取得",
  ].join(" / ");
  const appShape = [
    best.app.accountCode ? `建玉口座 ${best.app.accountCode}` : "建玉口座 未取得",
    `建玉銘柄 ${best.app.ticker}`,
    `建玉種別 ${best.app.optionType}`,
    `建玉権利行使価格 ${best.app.strike}`,
    `建玉満期 ${best.app.expiry}`,
    `建玉数量 ${best.app.quantity}`,
    `建玉売買 ${best.app.side}`,
  ].join(" / ");
  return `${historyShape}。${appShape}。不一致: ${best.mismatches.join(" ")}`;
}

export function getSaxoHistoryContractsForLeg(item: SaxoHistoryDiscoveryItem, leg: OptionLeg): number {
  return item.quantity !== undefined ? Math.max(1, Math.abs(item.quantity)) : leg.quantity;
}

export function isSaxoHistoryMatchingEntryExecution(
  simulation: TradeSimulation,
  leg: OptionLeg,
  execution: OptionEntryExecution,
  item: SaxoHistoryDiscoveryItem,
): boolean {
  if (!isSaxoHistoryMatchingOptionLeg(simulation, leg, item, "entry")) return false;
  if (execution.legId !== leg.id) return false;
  if (!numberMatches(execution.fillPriceUSD, item.price, 0.0001)) return false;
  if (!numberMatches(execution.contracts, getSaxoHistoryContractsForLeg(item, leg), 0.0001)) return false;
  // A matching contract shape and calendar date are not sufficient to collapse
  // two executions. Keep same-day fills separate unless the account identity
  // and a stable Saxo/source identity make this the same economic execution.
  const expectedAccountKey = leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey;
  const accountMatches = Boolean(
    (item.accountCode && simulation.accountCode && item.accountCode === simulation.accountCode) ||
      (item.accountKey && expectedAccountKey && (
        item.accountKey === expectedAccountKey ||
        item.accountKey === maskSaxoIdentifier(expectedAccountKey)
      )),
  );
  if (!accountMatches) return false;
  const candidateKeys = new Set(execution.historyCandidateIds ?? []);
  if (getSaxoHistoryCandidateKeys(item).some((key) => candidateKeys.has(key))) return true;
  if (leg.saxoPositionId && item.positionId && leg.saxoPositionId === item.positionId) return true;
  if (leg.saxoUic !== undefined && item.uic !== undefined && leg.saxoUic === item.uic) return true;
  if (execution.saxoPositionId && item.positionId && execution.saxoPositionId === item.positionId) return true;
  if (execution.saxoOrderId && item.orderId && execution.saxoOrderId === item.orderId) return true;
  if (execution.saxoTicketId && item.ticketId && execution.saxoTicketId === item.ticketId) return true;
  if (execution.saxoUic !== undefined && item.uic !== undefined && execution.saxoUic === item.uic) return true;
  return Boolean(
    dateMatches(execution.tradeDate, item.tradeDate) &&
    execution.executionTimeUtc && item.activityTime &&
    Number.isFinite(Date.parse(execution.executionTimeUtc)) &&
    Date.parse(execution.executionTimeUtc) === Date.parse(item.activityTime),
  );
}

export function isSaxoHistoryMatchingCloseExecution(
  simulation: TradeSimulation,
  leg: OptionLeg,
  execution: OptionCloseExecution,
  item: SaxoHistoryDiscoveryItem,
): boolean {
  if (!isSaxoHistoryMatchingOptionLeg(simulation, leg, item, "close")) return false;
  if (execution.legId !== leg.id) return false;
  if (!dateMatches(execution.closeDate, item.tradeDate)) return false;
  if (!numberMatches(execution.closePriceUSD, item.price, 0.0001)) return false;
  if (!numberMatches(execution.contracts, getSaxoHistoryContractsForLeg(item, leg), 0.0001)) return false;
  return true;
}

export function isSaxoHistoryMatchingStockAcquisition(
  simulation: TradeSimulation,
  acquisition: StockAcquisition | undefined,
  item: SaxoHistoryDiscoveryItem,
): boolean {
  if (!acquisition?.enabled) return false;
  const leg = simulation.optionLegs.find((candidate) => isSaxoHistoryMatchingOptionLeg(simulation, candidate, item, "assignment"));
  if (!leg) return false;
  const expectedShares = getSaxoHistoryContractsForLeg(item, leg) * 100;
  const expectedPriceUSD = resolveSaxoHistoryStrike(item) ?? leg.strikeUSD;
  if (!numberMatches(acquisition.shares, expectedShares, 0.0001)) return false;
  if (!numberMatches(acquisition.priceUSD, expectedPriceUSD, 0.001)) return false;
  return true;
}

export function findEntryHistoryMatches(
  position: SaxoApiPositionSnapshot,
  historyItems: SaxoHistoryDiscoveryItem[],
): SaxoEntryHistoryMatch[] {
  if (position.kind !== "option") return [];
  const matches = historyItems
    .filter((item) => isStrictEntryHistoryCandidate(position, item))
    .map((item) => scoreEntryHistoryMatch(position, item))
    .filter((match) => match.score >= 5)
    .sort((a, b) => b.score - a.score);
  const bestScore = matches[0]?.score;
  return bestScore === undefined ? [] : matches.filter((match) => match.score >= Math.max(5, bestScore - 2)).slice(0, 5);
}

function isStrictEntryHistoryCandidate(position: SaxoApiPositionSnapshot, item: SaxoHistoryDiscoveryItem): boolean {
  if (item.kind === "closed_position" || item.openClose === "close") return false;
  if (item.accountCode && position.accountAssignment !== "unassigned" && position.accountAssignment !== item.accountCode) return false;
  if (item.accountKey && position.accountKey && item.accountKey !== position.accountKey && item.accountKey !== maskSaxoIdentifier(position.accountKey)) return false;
  const itemOptionType = resolveSaxoHistoryOptionType(item);
  const itemStrike = resolveSaxoHistoryStrike(item);
  const itemExpiry = resolveSaxoHistoryExpiry(item);
  if (position.optionType && position.optionType !== "unknown" && itemOptionType !== position.optionType) return false;
  if (position.strike !== undefined && (itemStrike === undefined || Math.abs(itemStrike - position.strike) > 0.001)) return false;
  if (position.expiry && (!itemExpiry || normalizeDate(itemExpiry) !== normalizeDate(position.expiry))) return false;
  if (position.side === "short" && item.buySell !== "sell") return false;
  if (position.side === "long" && item.buySell !== "buy") return false;
  if (position.quantity !== undefined && item.quantity !== undefined && Math.abs(Math.abs(item.quantity) - Math.abs(position.quantity)) > 0.0001) return false;
  const positionSymbol = resolveSaxoPositionSymbol(position) ?? normalizeSymbol(position.symbol ?? "");
  const itemSymbol = resolveSaxoHistoryUnderlyingSymbol(item) ?? normalizeSymbol(item.symbol ?? "");
  if (positionSymbol && itemSymbol && positionSymbol !== itemSymbol) return false;
  if (position.uic !== undefined && item.uic !== undefined && position.uic !== item.uic) return false;
  if (position.instrumentCode && item.instrumentCode && position.instrumentCode !== item.instrumentCode) return false;
  return true;
}

function scoreEntryHistoryMatch(position: SaxoApiPositionSnapshot, item: SaxoHistoryDiscoveryItem): SaxoEntryHistoryMatch {
  let score = 0;
  const reasons: string[] = [];
  const itemSymbol = resolveSaxoHistoryUnderlyingSymbol(item) ?? normalizeSymbol(item.symbol ?? "");
  const itemOptionType = resolveSaxoHistoryOptionType(item);
  const itemStrike = resolveSaxoHistoryStrike(item);
  const itemExpiry = resolveSaxoHistoryExpiry(item);
  const positionSymbol = resolveSaxoPositionSymbol(position) ?? normalizeSymbol(position.symbol ?? "");
  if (itemSymbol && positionSymbol === itemSymbol) {
    score += 4;
    reasons.push("銘柄一致");
  }
  if (itemOptionType && position.optionType && position.optionType !== "unknown" && itemOptionType === position.optionType) {
    score += 3;
    reasons.push("Put/Call一致");
  }
  if (itemStrike !== undefined && position.strike !== undefined && Math.abs(itemStrike - position.strike) < 0.001) {
    score += 3;
    reasons.push("権利行使価格一致");
  }
  if (itemExpiry && position.expiry && normalizeDate(itemExpiry) === normalizeDate(position.expiry)) {
    score += 3;
    reasons.push("満期一致");
  }
  if (item.quantity !== undefined && position.quantity !== undefined && Math.abs(Math.abs(item.quantity) - Math.abs(position.quantity)) < 0.0001) {
    score += 2;
    reasons.push("数量一致");
  }
  if (item.price !== undefined && position.premiumOpenPrice !== undefined && Math.abs(item.price - position.premiumOpenPrice) < 0.01) {
    score += 2;
    reasons.push("約定価格一致");
  }
  if (item.instrumentCode && position.instrumentCode && item.instrumentCode === position.instrumentCode) {
    score += 4;
    reasons.push("Instrument一致");
  }
  if (item.uic !== undefined && position.uic !== undefined && item.uic === position.uic) {
    score += 4;
    reasons.push("UIC一致");
  }
  if (item.tradeDate && position.fetchedAt && Date.parse(item.tradeDate) <= Date.parse(position.fetchedAt)) {
    score += 1;
    reasons.push("取引日確認");
  }
  return { item, score, reasons };
}

function findMatchingOptionLegs(
  simulations: TradeSimulation[],
  position: SaxoApiPositionSnapshot,
): Array<{ simulation: TradeSimulation; leg: OptionLeg }> {
  const resolvedSymbol = resolveSaxoPositionSymbol(position, simulations);
  return simulations.flatMap((simulation) =>
    simulation.optionLegs
      .filter((leg) => isMatchingOptionLeg(simulation, leg, position, resolvedSymbol))
      .map((leg) => ({ simulation, leg })),
  );
}

function isMatchingOptionLeg(simulation: TradeSimulation, leg: OptionLeg, position: SaxoApiPositionSnapshot, resolvedSymbol?: string): boolean {
  if (simulation.accountCode !== position.accountAssignment) return false;
  if (resolvedSymbol && normalizeSymbol(simulation.ticker) !== resolvedSymbol) return false;
  if (position.optionType && position.optionType !== "unknown" && leg.type !== position.optionType) return false;
  if (position.side !== "unknown" && leg.side !== (position.side === "short" ? "sell" : "buy")) return false;
  if (position.strike !== undefined && Math.abs(leg.strikeUSD - position.strike) > 0.001) return false;
  if (position.expiry && normalizeDate(leg.expiryDate) !== normalizeDate(position.expiry)) return false;
  return true;
}

function simulationOptionShapeMatchesPosition(simulation: TradeSimulation, position: SaxoApiPositionSnapshot): boolean {
  if (simulation.accountCode !== position.accountAssignment) return false;
  if (position.kind !== "option") return false;
  return simulation.optionLegs.some((leg) => {
    if (position.optionType && position.optionType !== "unknown" && leg.type !== position.optionType) return false;
    if (position.side !== "unknown" && leg.side !== (position.side === "short" ? "sell" : "buy")) return false;
    if (position.strike !== undefined && Math.abs(leg.strikeUSD - position.strike) > 0.001) return false;
    if (position.expiry && normalizeDate(leg.expiryDate) !== normalizeDate(position.expiry)) return false;
    if (position.quantity !== undefined && Math.abs(Math.abs(position.quantity) - leg.quantity) > 0.0001) return false;
    return true;
  });
}

function getQuantityDiff(position: SaxoApiPositionSnapshot, leg: OptionLeg): number | undefined {
  if (position.quantity === undefined) return undefined;
  if (leg.quantity <= 0) return undefined;
  return Math.abs(position.quantity) - leg.quantity;
}

function getPriceDiff(position: SaxoApiPositionSnapshot, leg: OptionLeg): number | undefined {
  const saxoPrice = position.premiumOpenPrice ?? position.currentOptionPrice;
  if (saxoPrice === undefined) return undefined;
  return saxoPrice - leg.premiumUSD;
}

function resolveSaxoHistoryOptionType(item: SaxoHistoryDiscoveryItem): "call" | "put" | undefined {
  if (item.optionType === "call" || item.optionType === "put") return item.optionType;
  return resolveSaxoHistoryOptionContract(item)?.optionType;
}

function resolveSaxoHistoryStrike(item: SaxoHistoryDiscoveryItem): number | undefined {
  return item.strike ?? resolveSaxoHistoryOptionContract(item)?.strike;
}

function resolveSaxoHistoryExpiry(item: SaxoHistoryDiscoveryItem): string | undefined {
  return item.expiry ?? resolveSaxoHistoryOptionContract(item)?.expiry;
}

function resolveSaxoHistoryOptionContract(
  item: SaxoHistoryDiscoveryItem,
): { optionType: "call" | "put"; strike: number; expiry?: string } | undefined {
  return parseSaxoOptionContract(item.symbol ?? "") ?? parseSaxoOptionContract(item.instrumentCode ?? "");
}

export function parseSaxoOptionContract(value: string): { optionType: "call" | "put"; strike: number; expiry?: string } | undefined {
  const text = value.trim().toUpperCase();
  const match = text.match(/(?:^|[/:\s_-])(\d{1,2})([FGHJKMNQUVXZ])(\d{2})([CP])(\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const [, dayRaw, monthCode, yearRaw, optionCode, strikeRaw] = match;
  const strike = Number(strikeRaw);
  if (!Number.isFinite(strike)) return undefined;
  const month = SAXO_OPTION_MONTH_CODES[monthCode];
  const day = Number(dayRaw);
  const year = Number(yearRaw);
  const expiry = month && Number.isFinite(day) && day >= 1 && day <= 31 && Number.isFinite(year)
    ? `20${yearRaw.padStart(2, "0")}-${month}-${String(day).padStart(2, "0")}`
    : undefined;
  return {
    optionType: optionCode === "P" ? "put" : "call",
    strike,
    expiry,
  };
}

const SAXO_OPTION_MONTH_CODES: Record<string, string> = {
  F: "01",
  G: "02",
  H: "03",
  J: "04",
  K: "05",
  M: "06",
  N: "07",
  Q: "08",
  U: "09",
  V: "10",
  X: "11",
  Z: "12",
};

function normalizeSymbol(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9.]/g, "");
}

function parseLikelyTicker(value: string): string | undefined {
  const text = value.trim();
  const knownNames: Array<[RegExp, string]> = [
    [/NVIDIA|NVIDIA CORP/i, "NVDA"],
    [/AMAZON|AMAZON\.COM/i, "AMZN"],
    [/NETFLIX/i, "NFLX"],
    [/APPLE/i, "AAPL"],
    [/TESLA/i, "TSLA"],
    [/MICROSOFT/i, "MSFT"],
    [/VISA(?:\s+INC|\s+CLASS|\b)/i, "V"],
  ];
  const known = knownNames.find(([pattern]) => pattern.test(text))?.[1];
  if (known) return known;

  const firstToken = text.match(/^([A-Z][A-Z0-9.]{0,9})(?:[\s/:_-]|$)/i)?.[1];
  const normalized = firstToken ? normalizeSymbol(firstToken) : "";
  if (normalized && !["PUT", "CALL", "STOCKOPTION", "OVERSEAS", "LISTED", "EQUITIES", "OPTION"].includes(normalized)) {
    return normalized;
  }
  return undefined;
}

function normalizeDate(value: string): string {
  return value.replace(/\//g, "-").slice(0, 10);
}

function toTokyoDate(value: string): string | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function dateMatches(left: string | undefined, right: string | undefined): boolean {
  return Boolean(left && right && normalizeDate(left) === normalizeDate(right));
}

function numberMatches(left: number | undefined, right: number | undefined, tolerance: number): boolean {
  return left !== undefined && right !== undefined && Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= tolerance;
}

function formatComparableNumber(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? "未取得" : value.toLocaleString("ja-JP", { maximumFractionDigits: 4 });
}

export type SaxoSetupGuidance = {
  code: "local_api_down" | "missing_client_id" | "missing_environment" | "ready" | "connected" | "reconnect_required";
  tone: "danger" | "warning" | "info" | "success";
  title: string;
  detail: string;
  command?: string;
};

export function createSaxoSetupGuidance(status: SaxoApiStatus | null, apiErrorMessage?: string): SaxoSetupGuidance {
  if (!status) {
    return {
      code: "local_api_down",
      tone: "danger",
      title: "SaxoローカルAPIへ接続できません",
      detail: apiErrorMessage ?? "helperの起動状態、ブラウザーのloopback許可、ローカル通信を確認してください。",
      command: "node scripts/start-saxo-readonly-local.mjs --public",
    };
  }
  if (!status.oauthConfigured) {
    return {
      code: "missing_client_id",
      tone: "danger",
      title: "LIVE AppKey（Client ID）が未設定です",
      detail: "Saxo Developer Portalで作成したLIVE AppKeyを、設定・診断内の接続セットアップからこの端末内に保存してください。SaxoTraderGOのログインIDやP/N口座番号ではありません。",
      command: "node scripts/start-saxo-readonly-local.mjs --public",
    };
  }
  if (status.environmentConfigured === false) {
    return {
      code: "missing_environment",
      tone: "warning",
      title: "SAXO_ENVIRONMENT が未設定です",
      detail: "現在はsim扱いですが、実検証では sim / live を明示してください。",
      command: "node scripts/start-saxo-readonly-local.mjs --public",
    };
  }
  if (status.connectionState === "reconnect_required") {
    return {
      code: "reconnect_required",
      tone: "warning",
      title: "Saxo再接続が必要です",
      detail: status.connectionError ?? "Saxo接続の期限が切れました。Saxo公式ログイン画面で再接続してください。",
    };
  }
  if (status.connected) {
    return {
      code: "connected",
      tone: "success",
      title: "Saxo接続中です",
      detail: "口座一覧、残高・証拠金の取得へ進めます。発注機能はありません。",
    };
  }
  return {
    code: "ready",
    tone: "info",
    title: "Saxo接続準備は完了しています",
    detail: "Saxo接続を押すとOAuth認証を開始します。Saxo側ログインと同意はユーザー本人が行ってください。",
  };
}

function getDiffStatus(currentValue?: number, saxoValue?: number): SaxoAccountDiffRow["status"] {
  if (saxoValue === undefined || !Number.isFinite(saxoValue)) return "missing";
  if (currentValue === undefined || !Number.isFinite(currentValue)) return "changed";
  return Math.abs(currentValue - saxoValue) < 0.000001 ? "same" : "changed";
}
