export type StrategyType =
  | "covered_call"
  | "short_put"
  | "covered_call_plus_short_put"
  | "wheel"
  | "short_strangle"
  | "long_call"
  | "long_put"
  | "bull_call_spread"
  | "bear_call_spread"
  | "bull_put_spread"
  | "bear_put_spread"
  | "synthetic_forward"
  | "combo"
  | "custom";

export type DenominatorMode =
  | "broker_margin_only"
  | "stock_plus_ticket_margin"
  | "stock_plus_margin"
  | "cash_secured"
  | "conservative_common"
  | "custom";

export type PutIntent =
  | "accept_assignment"
  | "avoid_assignment"
  | "want_to_buy"
  | "can_buy"
  | "do_not_want_to_buy"
  | "cannot_buy";
export type OptionType = "call" | "put";
export type OptionSide = "sell" | "buy";
export type SimulationStatus = "planned" | "entry_confirmation" | "open" | "closed" | "assigned" | "expired";
export type DataSource = "manual" | "saxo_api" | "imported_csv" | "calculated" | "demo_fixture";
export type RiskSeverity = "info" | "warning" | "danger";
export type SaxoAccountCode = "P" | "N";
export type Currency = "JPY" | "USD";
export type AccountEnvironment =
  | "DEMO_JPY_BASE"
  | "PROD_P_JPY_SETTLEMENT"
  | "PROD_N_USD_SETTLEMENT";

export type JournalAccountCode = SaxoAccountCode | "DEMO" | "UNKNOWN";
export type EntryRationaleJournalStatus = "candidate" | "planned" | "entered" | "watching" | "closed";
export type ChartEvidenceSource = "moomoo" | "Saxo" | "TradingView" | "manual" | "other";
export type ChartEvidenceTimeframe = "daily" | "weekly" | "monthly" | "other";
export type EntryRationaleReviewOutcome = "not_reviewed" | "as_expected" | "partly_expected" | "unexpected";

export type ChartEvidence = {
  id: string;
  source: ChartEvidenceSource;
  timeframe: ChartEvidenceTimeframe;
  capturedAt: string;
  memo: string;
  imageRef: string;
  thumbnailRef?: string;
};

export type EntryRationaleJournal = {
  id: string;
  candidateId?: string;
  positionId?: string;
  symbol: string;
  underlyingName?: string;
  strategy: StrategyType;
  accountCode?: JournalAccountCode;
  status: EntryRationaleJournalStatus;
  entryDate?: string;
  createdAt: string;
  updatedAt: string;
  entryReason: string;
  technicalTags: string[];
  technicalMemo?: string;
  expectedScenario?: string;
  profitTakingPlan?: string;
  stopLossPlan?: string;
  invalidationCondition?: string;
  chartEvidence: ChartEvidence[];
  review?: {
    closedAt?: string;
    outcome: EntryRationaleReviewOutcome;
    resultMemo?: string;
    lesson?: string;
  };
};

export type WorkflowTaskType =
  | "confirm_entry_execution"
  | "enter_close_execution"
  | "confirm_expiry"
  | "enter_stock_acquisition"
  | "enter_stock_settlement"
  | "review_close_decision"
  | "complete";

export type WorkflowTask = {
  id: string;
  simulationId: string;
  type: WorkflowTaskType;
  severity: RiskSeverity;
  label: string;
  detail: string;
  actionLabel: string;
  targetAnchor:
    | "option-entry-executions"
    | "option-close-executions"
    | "stock-acquisition"
    | "stock-settlement"
    | "close-decision"
    | "simulation-editor";
  focusField?: string;
};

export type BrokerAccount = {
  id: string;
  broker: "SAXO_BANK_JP";
  accountCode: SaxoAccountCode;
  displayName: string;
  baseCurrency: Currency;
  settlementCurrency: Currency;
  productType: "FOREIGN_STOCK_INDEX_OPTIONS";
};

export type AccountState = {
  accountCode: SaxoAccountCode;
  accountEnvironment?: AccountEnvironment;
  currency: Currency;
  cashBalance: number;
  buyingPower?: number;
  marginAvailable: number;
  marginRequirement?: number;
  marginUsagePercent: number;
  accountValue?: number;
  saxoTotalValue?: number;
  updatedAt: string;
  cashAdjustments?: AccountCashAdjustment[];
  saxoSyncHistory?: SaxoAccountSyncHistory[];
};

export type SaxoAccountSyncHistory = {
  id: string;
  source: "saxo_api";
  accountKey: string;
  accountId?: string;
  displayName?: string;
  fetchedAt: string;
  appliedAt: string;
  appliedFields: string[];
};

export type AccountCashAdjustment = {
  id: string;
  sourceType: "option_close_execution";
  sourceSimulationId: string;
  sourceExecutionId: string;
  accountCode: SaxoAccountCode;
  currency: Currency;
  amount: number;
  label: string;
  appliedAt: string;
  memo?: string;
};

export type StockPosition = {
  shares: number;
  averageCostUSD: number;
  denominatorPriceMode: "current_price" | "average_cost" | "custom";
  customDenominatorPriceUSD?: number;
  canSellAtStrike?: boolean;
};

export type ClosePlan = {
  enabled: boolean;
  closePriceUSD?: number;
  profitTargetPriceUSD?: number;
  stopLossPriceUSD?: number;
  latestCloseDate?: string;
  orderType?: "limit" | "market" | "stop" | "stop_limit";
  commissionUSD?: number;
  /** Explicit total for these remaining contracts. Never prorate a scenario total. */
  commissionContracts?: number;
  /** Provenance of an explicitly confirmed future close-fee estimate. */
  commissionSource?: "user_confirmed_standard" | "manual" | "saxo_readonly_candidate";
  /** ISO timestamp recorded only when the user confirms a candidate or manual value. */
  commissionConfirmedAt?: string;
  /** Read-only quote evidence for a current close candidate; never a close execution. */
  priceSource?: "saxo" | "manual" | "moomoo";
  priceSelectedField?: "bid" | "ask" | "manual";
  priceFetchedAt?: string;
  priceQuoteStatus?: string;
  priceType?: string;
  /** True only when the user explicitly approves an OldIndicative quote in the current bulk dialog. */
  priceReferenceConfirmed?: boolean;
  priceReferenceConfirmedAt?: string;
};

export type OptionValueSnapshotSource = "manual" | "saxo" | "moomoo";

export type OptionValueSnapshot = {
  snapshotDate: string;
  /** ISO timestamp when available; older snapshots retain their date-only record. */
  capturedAt?: string;
  underlyingPrice: number;
  optionExitPrice: number;
  strike: number;
  expiry: string;
  dte: number;
  intrinsicValue: number;
  timeValue: number;
  timeValueRatio?: number;
  source: OptionValueSnapshotSource;
};

export type OptionValueObservation = {
  observationId: string;
  legId?: string;
  workspaceId?: string;
  batchId?: string;
  evidenceRevision?: string;
  snapshotDate: string;
  capturedAt?: string;
  sourceTimestamp?: string;
  underlyingSource?: string;
  underlyingSourceTimestamp?: string;
  side: OptionSide;
  optionType: OptionType;
  strikeUSD: number;
  expiryDate: string;
  quantity?: number;
  contractSize?: number;
  optionPriceUSD: number;
  underlyingPriceUSD?: number;
  intrinsicValueUSD?: number;
  rawTimeValueUSD?: number;
  timeValueUSD?: number;
  timeValueRatio?: number;
  decompositionState: "available" | "price_only" | "zero_price" | "inconsistent" | "missing";
  reason?: string;
  selectedField?: "bid" | "ask" | "manual";
  source: OptionValueSnapshotSource;
  quality?: "current" | "old_indicative" | "manual" | "unknown";
  feeUSD?: number;
  feeSource?: string;
  quantityChanged?: boolean;
  previousQuantity?: number;
  previousContractSize?: number;
  calculationVersion: "r14" | "legacy_adapter";
};

export type OptionValueParentObservation = {
  observationId: string;
  batchId: string;
  simulationId: string;
  snapshotDate: string;
  legs: OptionValueObservation[];
  evidenceRevision: string;
  positionValueUSD: number;
  intrinsicValueUSD?: number;
  timeValueUSD?: number;
  closeFeeUSD?: number;
  closeCashflowUSD?: number;
  estimatedPnlUSD?: number;
  periodReturnPct?: number;
  synchronized: boolean;
  quantityChanged?: boolean;
  evidenceChanged?: boolean;
  superseded?: OptionValueParentObservation[];
};

export type OptionLeg = {
  id: string;
  type: OptionType;
  side: OptionSide;
  strikeUSD: number;
  premiumUSD: number;
  quantity: number;
  /** Broker-confirmed option contract multiplier. Bear put spreads never assume 100. */
  contractSize?: number;
  contractSizeEvidence?: { source: "InstrumentDetails.ContractSize"; fetchedAt: string; batchId: string };
  expiryDate: string;
  isCovered?: boolean;
  putIntent?: PutIntent;
  closeCostUSD?: number;
  closePlan?: ClosePlan;
  assignmentPolicy?: "accept" | "avoid" | "unknown";
  callExitIntent?: "covered_can_sell" | "covered_keep_stock" | "naked_buyback";
  hedgeBuyStopUSD?: number;
  nakedCallRiskAcknowledged?: boolean;
  marketPriceUSD?: number;
  unrealizedPnlJPY?: number;
  theta?: number;
  brokerSymbol?: string;
  /** Saxo identifiers belong to each option leg. Older single-leg records keep using fixtureMeta. */
  saxoAccountKey?: string;
  saxoPositionId?: string;
  saxoUic?: number;
  saxoHistoryCandidateIds?: string[];
  valueSnapshots?: OptionValueSnapshot[];
  valueObservations?: OptionValueObservation[];
  saxoValuation?: SavedSaxoValuation;
  referenceQuote?: { priceTypeBid?: string; priceTypeAsk?: string; referenceConfirmedAt?: string; bidUSD?: number; askUSD?: number; midUSD?: number; spreadUSD?: number; spreadRate?: number; quality: "current" | "old_indicative" | "unknown"; fetchedAt: string; source: string; sourceTimestamp?: string; delayedByMinutes?: number; batchId?: string; basisVersion: "r15-midpoint-v1" };
};

export type ProfitTakeRule = {
  enabled: boolean;
  targetPremiumKeepPercent: 50 | 60 | 80 | number;
  latestCloseDaysBeforeExpiry?: number;
};

export type StopLossRule = {
  enabled: boolean;
  type: "option_buyback_price" | "stock_price_line" | "loss_amount_jpy";
  value: number;
};

export type ExitOrderPlanMode =
  | "manual_only"
  | "after_entry_closing_order"
  | "attached_entry_exit_order";

export type ExitBrokerOrderType =
  | "none"
  | "closing_limit"
  | "closing_stop"
  | "oco"
  | "ifd"
  | "ifd_oco";

export type ExitStopLossType = "buyback_price" | "stock_price_line" | "loss_amount";

export type ExitBrokerOrderLink = {
  source: "saxo_orders";
  status: "unlinked" | "suggested" | "confirmed";
  takeProfitOrderKey?: string;
  upperExitOrderKey?: string;
  takeProfitPriceUSD?: number;
  upperExitPriceUSD?: number;
  confirmedAt?: string;
};

export type ExitOrderPlan = {
  scope: "position" | "leg";
  legId?: string;
  mode: ExitOrderPlanMode;
  brokerOrderType?: ExitBrokerOrderType;
  profitTakeEnabled: boolean;
  profitTakePremiumKeepPercent?: number;
  profitTakeBuybackPriceUSD?: number;
  stopLossEnabled: boolean;
  stopLossType?: ExitStopLossType;
  stopLossBuybackPriceUSD?: number;
  stopLossStockPriceUSD?: number;
  stopLossAmountJPY?: number;
  stopLossAmountUSD?: number;
  stopLossAmountCurrency?: Currency;
  latestCloseDaysBeforeExpiry?: number;
  latestCloseDaysBeforeExpiryUserSet?: boolean;
  brokerOrderLink?: ExitBrokerOrderLink;
  memo?: string;
};

export type BrokerFixtureMeta = {
  source: "demo" | "live";
  isRealMoney: boolean;
  broker: "SaxoBank";
  purpose: "development-fixture";
  createdAt: string;
  notes: string;
  saxoAccountKey?: string;
  saxoPositionId?: string;
  saxoInstrumentCode?: string;
  saxoUic?: number;
};

export type StockSettlement = {
  enabled: boolean;
  kind: "manual_sale" | "covered_call_assignment" | "other";
  settlementDate: string;
  shares: number;
  sellPriceUSD: number;
  costBasisUSD: number;
  fxRateJPY?: number;
  commissionUSD?: number;
  commissionJPY?: number;
  source?: "manual" | "broker_statement" | "saxo_api_estimate" | "saxo_history";
  sourceCandidateId?: string;
  sourceTradeId?: string;
  confirmationStatus?: "pending" | "confirmed";
  completionStatus?: "complete" | "incomplete" | "conflict";
  confirmedAt?: string;
  invalidReason?: string;
  memo?: string;
};

export type StockAcquisition = {
  enabled: boolean;
  acquisitionDate: string;
  shares: number;
  priceUSD: number;
  accountEnvironment: AccountEnvironment;
  commissionUSD?: number;
  commissionJPY?: number;
  source: "manual" | "broker_statement" | "saxo_api_estimate" | "saxo_history" | "saxo_order_activity";
  sourceCandidateId?: string;
  sourceTradeId?: string;
  sourceStockCandidateId?: string;
  historyRelationshipSource?: "user_confirmed";
  confirmationStatus?: "pending" | "confirmed" | "ignored" | "invalid";
  memo?: string;
};

export type BrokerSettlement = {
  source: "manual" | "broker_statement" | "saxo_api_estimate";
  tradeCurrency: "USD";
  settlementCurrency: Currency;
  grossPremiumUSD: number;
  commissionUSD?: number;
  commissionJPY?: number;
  exchangeFeeUSD?: number;
  exchangeFeeJPY?: number;
  appliedFxRate?: number;
  netCashflowUSD?: number;
  netCashflowJPY?: number;
};

/** Parent-level values from a Saxo TraderGO synthetic-forward combo ticket. */
export type SyntheticForwardTicket = {
  ticketId?: string;
  orderId?: string;
  parentHistoryId?: string;
  parentTradeDate?: string;
  netOrderPriceUSD?: number;
  estimatedTotalCommissionUSD?: number;
  netFillPriceUSD?: number;
  actualTotalCommissionUSD?: number;
  /** Net debit/credit plus actual total commission for the opened parent position. */
  entryCostUSD?: number;
  netFillSource?: "saxo_parent" | "leg_aggregate" | "manual";
  actualTotalCommissionSource?: "saxo_parent" | "leg_aggregate" | "manual";
  entryCostSource?: "saxo_parent" | "leg_aggregate" | "manual";
  requiredMarginUSD?: number;
  requiredMarginSource?: "saxo_order_snapshot" | "user_confirmed";
  marginAvailableUSD?: number;
  marginAsOf?: string;
  assignmentAccepted?: boolean;
};

export type BearPutSpreadLinkage = {
  source: "saxo_multileg_order" | "user_confirmed";
  /** Local-only broker evidence. Never render or export these identifiers. */
  parentOrderId?: string;
  legOrderIds?: string[];
  confirmedAt?: string;
};

export type OptionCloseExecution = {
  id: string;
  supersedesId?: string;
  voided?: boolean;
  entryAllocations?: { entryExecutionId: string; contracts: number }[];
  realizedPnlEvidence?: { contracts: number; entryFeesIncluded: boolean; closeFeesIncluded: boolean; source: string };
  legId: string;
  closeKind?: "buyback" | "expired";
  confirmed: boolean;
  closeDate: string;
  closeTime?: string;
  orderId?: string;
  positionId?: string;
  contracts: number;
  closePriceUSD?: number;
  commissionUSD?: number;
  /** Provenance for a close-execution fee. Absence remains distinct from an explicit zero. */
  commissionSource?: "saxo_ticket_confirmed_standard" | "saxo_actual" | "manual" | "user_confirmed_standard";
  commissionConfirmedAt?: string;
  commissionJPY?: number;
  fxRateJPY?: number;
  settlementCurrency: Currency;
  brokerBookedAmountJPY?: number;
  brokerRealizedPnlJPY?: number;
  brokerTransactionCostJPY?: number;
  brokerPremiumJPY?: number;
  brokerFeeJPY?: number;
  brokerExchangeFeeJPY?: number;
  brokerExchangeRateJPY?: number;
  brokerExchangeTradeFeeJPY?: number;
  brokerTaxIncludedFeeJPY?: number;
  realizedPnlUSD?: number;
  realizedPnlSource?: "saxo_derived" | "user_override";
  realizedPnlAutofillMissingFields?: string[];
  realizedPnlDerivation?: {
    sourceTradeId?: string;
    targetPositionId?: string;
    entryPremiumUSD: number;
    closePriceUSD: number;
    contracts: number;
    openCommissionUSD: number;
    closeCommissionUSD: number;
    calculatedRealizedPnlUSD: number;
  };
  inputMode?: "P_JPY_BROKER_STATEMENT" | "USD_EXECUTION_CALC";
  source: "manual" | "broker_statement" | "saxo_api_estimate" | "saxo_history" | "saxo_order_activity";
  sourceCandidateId?: string;
  sourceTradeId?: string;
  targetPositionId?: string;
  confirmationStatus?: "pending" | "confirmed" | "ignored" | "invalid";
  /**
   * Read-only Order Activities evidence is intentionally distinct from the
   * accounting-confirmed close represented by `confirmed`.
   */
  executionEvidenceStatus?: "detected" | "user_confirmed_pending_accounting" | "accounting_arrived";
  accountingStatus?: "pending" | "arrived" | "conflict";
  activityIdentity?: string;
  activityTime?: string;
  invalidReason?: string;
  memo?: string;
};

export type OptionEntryOpeningFieldKey =
  | "tradeDate"
  | "brokerBookedAmountJPY"
  | "brokerPremiumJPY"
  | "brokerTransactionCostJPY"
  | "brokerCurrencyConversionCostJPY"
  | "brokerTotalTransactionCostJPY"
  | "brokerExchangeRateJPY";

export type OptionEntryOpeningFieldSource = "position" | "trade_history" | "manual";

export type OptionEntryOpeningFieldEvidence = {
  source: OptionEntryOpeningFieldSource;
  sourceField?: string;
  capturedAt?: string;
  completeness?: "direct" | "component_aggregate" | "partial" | "cross_validated_component_aggregate";
  components?: Record<string, number>;
};

export type OptionEntryExecution = {
  id: string;
  supersedesId?: string;
  voided?: boolean;
  legId: string;
  tradeDate: string;
  contracts: number;
  fillPriceUSD: number;
  settlementCurrency: Currency;
  brokerBookedAmountJPY?: number;
  brokerPremiumJPY?: number;
  /** 開始約定と同じ現金フローに含まれる開始現金費用。既存後方互換の正本。 */
  brokerTransactionCostJPY?: number;
  /** 為替変換により別建てで計上される費用。direct/manual以外で補完しない。 */
  brokerCurrencyConversionCostJPY?: number;
  /** Saxo画面が総額として示す取引費用。direct/manual以外で補完しない。 */
  brokerTotalTransactionCostJPY?: number;
  brokerFeeJPY?: number;
  brokerExchangeFeeJPY?: number;
  brokerOtherTransactionCostJPY?: number;
  brokerExchangeRateJPY?: number;
  brokerTaxIncludedFeeJPY?: number;
  commissionUSD?: number;
  /** Origin of the N-account USD option entry fee. */
  commissionSource?: "standard_default" | "saxo_ticket_confirmed_standard" | "saxo_actual" | "saxo_derived_same_currency_booked_difference" | "manual";
  commissionJPY?: number;
  referenceFxRateJPY?: number;
  inputMode?: "P_JPY_BROKER_STATEMENT" | "USD_EXECUTION_CALC";
  source: "manual" | "broker_statement" | "saxo_api_estimate";
  saxoSourceType?: "current_position" | "history";
  historyCompletionStatus?: "unmatched" | "matched" | "multiple" | "manual" | "history_not_fetched" | "history_fetch_failed" | "history_no_usable_match" | "history_match_missing_fields" | "history_match_complete" | "source_conflict" | "auto_filled_partial" | "auto_filled_complete";
  openingFieldSources?: Partial<Record<OptionEntryOpeningFieldKey, OptionEntryOpeningFieldSource>>;
  openingFieldEvidence?: Partial<Record<OptionEntryOpeningFieldKey, OptionEntryOpeningFieldEvidence>>;
  historyCandidateIds?: string[];
  /** The source report's business date; it is not necessarily the Tokyo date of ExecutionTimeOpen. */
  sourceTradeDate?: string;
  /** Direct Saxo opening timestamp, retained separately from calendar dates. */
  executionTimeUtc?: string;
  /** Asia/Tokyo date derived only from executionTimeUtc. */
  canonicalTradeDate?: string;
  /** Stable identifiers used only to reconcile the same Saxo opening event. */
  saxoPositionId?: string;
  saxoOrderId?: string;
  saxoFillId?: string;
  saxoTicketId?: string;
  saxoUic?: number;
  confirmed: boolean;
  memo?: string;
};

export type SaxoPositionValuation = {
  contractSize?: number;
  contractSizeSource?: "InstrumentDetails.ContractSize";
  currentPrice?: number;
  currentPriceType?: string;
  calculationReliability?: string;
  profitLossOnTrade?: number;
  tradeCostsTotal?: number;
  quoteCurrency?: string;
  quoteCurrencySource?: "InstrumentDetails.CurrencyCode";
  delayedByMinutes?: number;
  sourceTimestamp?: string;
  fetchedAt: string;
  source: "Saxo.PositionView";
};
export type SavedSaxoValuation = SaxoPositionValuation & {
  batchId: string; confirmedAt?: string;
  identity: { accountKey: string; environment: "live" | "sim"; positionId?: string; uic?: number; ticker: string; optionType: "call" | "put"; strike: number; expiry: string; side: "buy" | "sell"; quantity: number };
};
export type TradeSimulation = {
  currentValuationBasis?: { kind: "midpoint" | "saxo-position"; batchId: string; capturedAt: string };
  /** Parent view references; canonical entry fills live in the ledger envelope. */
  strategyGroupId?: string;
  strategyContractVerification?: { state: "verified" | "unknown" | "incompatible"; source?: string; confirmedAt?: string };
  id: string;
  status: SimulationStatus;
  name: string;
  ticker: string;
  underlyingName?: string;
  strategyType: StrategyType;
  currentPriceUSD: number;
  fxRateJPY: number;
  accountCode: SaxoAccountCode;
  accountEnvironment: AccountEnvironment;
  entryDate: string;
  expiryDate: string;
  dte: number;
  accountCurrency: Currency;
  referenceFxRateJPY?: number;
  brokerSettlement?: BrokerSettlement;
  syntheticForwardTicket?: SyntheticForwardTicket;
  /** A position observation is separate from confirmed opening accounting. */
  saxoSyntheticImport?: { source: "Saxo.PositionView"; positionAsOf: string; accountingStatus: "unmatched" | "matched" | "conflict"; reason?: string };
  bearPutSpreadLinkage?: BearPutSpreadLinkage;
  stockPosition: StockPosition | null;
  optionLegs: OptionLeg[];
  timeValueParentHistory?: OptionValueParentObservation[];
  timeValueParentUpdateReason?: string;
  brokerMarginJPY: number;
  brokerMarginUSD?: number;
  marginBufferMultiplier: number;
  marginUsagePercent?: number;
  availableCashJPY?: number;
  denominatorMode: DenominatorMode;
  customDenominatorJPY?: number;
  profitTakeRule?: ProfitTakeRule;
  stopLossRule?: StopLossRule;
  exitOrderPlans?: ExitOrderPlan[];
  exitOrderPlan?: ExitOrderPlan;
  optionEntryExecutions?: OptionEntryExecution[];
  optionCloseExecutions?: OptionCloseExecution[];
  taxProfileId: TaxProfileId;
  nisaExpectedAnnualReturnPct?: number;
  brokerCommissionUSD?: number;
  brokerCommissionJPY?: number;
  exchangeFeesJPY?: number;
  fxConversionCostJPY?: number;
  carryingCostJPY?: number;
  stockAcquisition?: StockAcquisition;
  stockSettlement?: StockSettlement;
  entryRationaleJournal?: EntryRationaleJournal;
  beginnerMode?: boolean;
  preOrderChecklist?: Record<string, boolean>;
  fixtureMeta?: BrokerFixtureMeta;
  notes?: string;
};

export type DenominatorResult = {
  mode: DenominatorMode;
  label: string;
  currency: Currency;
  amountJPY: number;
  amountUSD?: number;
  annualReturnPct: number;
  annualReturnApplicability?: "not_applicable_synthetic";
  netAnnualReturnPct?: number;
  isPrimary: boolean;
  explanation: string;
  components: Array<{ label: string; amountJPY: number; amountUSD?: number }>;
};

export type ScenarioResult = {
  id: string;
  title: string;
  stockPriceCondition: string;
  premiumJPY: number;
  stockChange: string;
  realizedPnlJPY?: number;
  nextAction: string;
  notes: string[];
};

export type PayoffPoint = {
  stockPriceUSD: number;
  pnlJPY: number;
  profitJPY?: number;
  lossJPY?: number;
};

export type PayoffBreakeven = {
  priceUSD: number;
  label: string;
};

export type PayoffSummary = {
  breakevens: PayoffBreakeven[];
  secondaryBreakevens?: PayoffBreakeven[];
  maxLossLabel: string;
  maxLossTitle?: string;
  maxLossNote?: string;
  maxProfitLabel: string;
  displayModeLabel?: string;
  displayModeOptions?: string[];
  hasLongOption: boolean;
  formulas: string[];
};

export type PayoffDisplayMode = "practical" | "theoretical" | "option_only" | "opportunity";

export type RiskWarning = {
  id: string;
  severity: RiskSeverity;
  title: string;
  message: string;
  blocking?: boolean;
  actionLabel?: string;
  actionSimulationId?: string;
  actionAnchorId?: string;
  actionWheelCycleId?: string;
  actionLegId?: string;
  actionLegType?: OptionType;
};

export type ChecklistItem = {
  id: string;
  label: string;
  passed: boolean;
  blocking?: boolean;
};

export type TaxProfileId =
  | "none_nisa_or_tax_free_comparison"
  | "japan_listed_stock_default_20_315"
  | "japan_derivative_separate_tax_user_confirm"
  | "custom";

export type TaxProfile = {
  id: TaxProfileId;
  name: string;
  description: string;
  enabled: boolean;
  taxRatePct: number;
  applyTo: Array<"option_premium" | "option_close" | "stock_capital_gain" | "dividend" | "fx_gain_loss">;
  allowLossOffset: boolean;
  allowCarryForward: boolean;
  carryForwardYears?: number;
  notes: string;
  requiresUserConfirmation: boolean;
};

export type TaxResult = {
  grossProfitJPY: number;
  feeAdjustedProfitJPY: number;
  taxableProfitJPY: number;
  taxJPY: number;
  netProfitJPY: number;
  grossAnnualReturnPct: number;
  netAnnualReturnPct: number;
  netMonthlyReturnPct: number;
  requiresUserConfirmation: boolean;
};

export type StockSettlementTaxResult = {
  enabled: boolean;
  grossProceedsJPY: number;
  costBasisJPY: number;
  feesJPY: number;
  realizedGainJPY: number;
  taxableProfitJPY: number;
  estimatedTaxJPY: number;
  afterTaxGainJPY: number;
  holdingDays: number;
  annualReturnPct: number;
  taxRatePct: number;
};

export type TaxBucketSummary = {
  optionProfitJPY: number;
  optionCapitalDaysJPY: number;
  optionAnnualReturnPct: number;
  optionCloseMissingCount: number;
  stockRealizedGainJPY: number;
  stockCapitalDaysJPY: number;
  stockAnnualReturnPct: number;
  optionCount: number;
  stockSettlementCount: number;
};

export type NisaComparison = {
  expectedAnnualReturnPct: number;
  comparisonProfitJPY: number;
  netAdvantageJPY: number;
  requiredGrossProfitToBeatJPY: number;
  requiredGrossAnnualReturnPct: number;
};

export type WheelCycle = {
  id: string;
  ticker: string;
  primaryAccountCode: "N";
  currentPhase: WheelPhase;
  currentAccountCode: SaxoAccountCode;
  currentShares: number;
  averageCostUSD: number;
  usdCashImpact: number;
  cumulativePremiumUSD: number;
  cumulativeStockRealizedPnlUSD: number;
  cumulativeFeesUSD: number;
  cumulativeTotalPnlUSD: number;
  referenceFxRateJPY?: number;
  eventIds: string[];
  linkedSimulationIds: string[];
  openedAt: string;
  closedAt?: string;
  memo?: string;
  reconciliationVersion?: number;
  openingStockBalance?: {
    source: "saxo_current_position";
    environment: "live";
    accountKey: string;
    uic: number;
    positionId: string;
    observedAt: string;
    registeredAt: string;
    shares: number;
    averageCostUSD: number;
    priorHistory: "unreconciled";
  };
};

export type WheelPhase =
  | "n_cash"
  | "n_short_put"
  | "n_stock_holding"
  | "n_covered_call"
  | "n_called_away"
  | "p_short_put"
  | "p_assigned_stock"
  | "p_to_n_transfer_pending"
  | "cycle_closed";

export type FxTransferEvent = {
  id: string;
  direction: "JPY_TO_USD" | "USD_TO_JPY";
  fromAccountCode: SaxoAccountCode | "OTHER_JPY" | "OTHER_USD";
  toAccountCode: SaxoAccountCode | "OTHER_JPY" | "OTHER_USD";
  fromCurrency: Currency;
  toCurrency: Currency;
  fromAmount: number;
  toAmount: number;
  appliedFxRate: number;
  fxCostRate?: number;
  occurredAt: string;
  source: "manual" | "broker_statement" | "app_estimate";
};

export type StockTransferEvent = {
  id: string;
  ticker: string;
  fromAccountCode: SaxoAccountCode;
  toAccountCode: SaxoAccountCode;
  shares: number;
  transferDate: string;
  costBasisUSD: number;
  sourceSimulationId?: string;
  destinationWheelCycleId?: string;
  memo?: string;
};

export type WheelEvent = {
  id: string;
  wheelCycleId: string;
  type:
    | "short_put_opened"
    | "short_put_closed"
    | "put_assigned"
    | "stock_transfer"
    | "stock_purchase"
    | "covered_call_opened"
    | "covered_call_closed"
    | "call_assigned"
    | "stock_sold"
    | "fx_transfer"
    | "manual_adjustment";
  occurredAt: string;
  accountCode: SaxoAccountCode;
  description: string;
  feeUSD?: number;
  usdPnl?: number;
  sharesChange?: number;
  phaseAfter: WheelPhase;
  linkedSimulationId?: string;
  /** Identifies the exact option leg when a composite parent participates in the wheel. */
  linkedOptionLegId?: string;
  /** Typed marker for events maintained by the pure wheel reconciliation. */
  derivationSource?: "wheel_reconciliation" | "history" | "manual";
  linkedTransferId?: string;
};
