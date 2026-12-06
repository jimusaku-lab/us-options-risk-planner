import type { TradeSimulation } from "@/types/domain";
import { classifyVerticalSpreadLegs } from "@/domain/verticalSpread";
import { strategyIdentityKey, strategyViewKey, type StrategyCandidate, type StrategyCoverage, type StrategyFill, type StrategyLedger } from "@/domain/strategyLedger";
import { resolveSaxoHistoryUnderlyingSymbol, type SaxoHistoryDiscoveryEndpoint, type SaxoHistoryDiscoveryItem } from "./saxoAccountSync";

/** Creates only a review candidate. Each leg requires unique direct opening,
 * closing and closed-position evidence; grouping requires user confirmation. */
export function reconcileClosedSpreadCandidates(input: { environment: string; revision: number; endpoints: SaxoHistoryDiscoveryEndpoint[]; coverage: StrategyCoverage[]; simulations: TradeSimulation[]; ledger: StrategyLedger }): StrategyCandidate[] {
  if (!input.coverage.length || input.coverage.some(c => c.status !== "complete" || c.completedPages < 1)) return [];
  const reports = input.endpoints.find(endpoint => /closedPositions/i.test(endpoint.endpoint));
  const tradeEndpoint = input.endpoints.find(endpoint => /reports\/trades/i.test(endpoint.endpoint));
  if (!reports || !tradeEndpoint || reports.coverage?.status !== "complete" || tradeEndpoint.coverage?.status !== "complete") return [];
  const trades = (tradeEndpoint.items ?? []).filter(item => item.kind === "trade");
  const valid = (item: SaxoHistoryDiscoveryItem) => item.accountCode === "N" && item.accountCurrency === "USD" && item.currency === "USD" && (item.brokerAccountIdentityStatus === "direct" || item.brokerAccountIdentityStatus === "resolved") && Boolean(item.brokerAccountKey && item.tradeId && item.uic && item.executionTime && Number.isFinite(Date.parse(item.executionTime)) && item.tradeDate && item.expiry) && item.optionType === "call" && Number.isFinite(item.strike) && Number.isInteger(item.quantity) && Math.abs(item.quantity!) > 0 && Number.isFinite(item.price) && item.price! >= 0 && Number.isFinite(item.transactionCost) && item.transactionCost! >= 0 && !item.transactionCostConflict && !item.currencyConflict && !item.duplicateResolution && item.contractSizeSource === "InstrumentDetails.ContractSize" && Number.isInteger(item.contractSize) && item.contractSize! > 0;
  const key = (item: SaxoHistoryDiscoveryItem) => strategyIdentityKey({ environment: input.environment, broker: "saxo", accountKey: item.brokerAccountKey!, kind: "fill", id: item.tradeId! });
  const uniqueTrade = (item: SaxoHistoryDiscoveryItem) => trades.filter(other => other.tradeId === item.tradeId && other.brokerAccountKey === item.brokerAccountKey).length === 1;
  const unused = (item: SaxoHistoryDiscoveryItem) => !input.ledger.fills.some(fill => fill.key === key(item) || fill.aliases.includes(key(item))) && !input.simulations.some(simulation => simulation.accountCode === "N" && simulation.optionLegs.some(leg => leg.saxoUic === item.uic || (resolveSaxoHistoryUnderlyingSymbol(item) === simulation.ticker.toUpperCase() && leg.type === item.optionType && leg.strikeUSD === item.strike && (leg.expiryDate || simulation.expiryDate) === item.expiry)));
  const openings = trades.filter(item => valid(item) && resolveSaxoHistoryUnderlyingSymbol(item) && item.openClose === "open" && (item.buySell === "buy" || item.buySell === "sell") && uniqueTrade(item) && unused(item));
  function closeFor(open: SaxoHistoryDiscoveryItem): SaxoHistoryDiscoveryItem | undefined {
    const matching = trades.filter(item => item.brokerAccountKey === open.brokerAccountKey && item.uic === open.uic && item.expiry === open.expiry && item.strike === open.strike && item.optionType === open.optionType && item.openClose === "close" && item.buySell !== open.buySell);
    if (matching.length !== 1) return undefined;
    const close = matching[0];
    if (!valid(close) || !uniqueTrade(close) || Math.abs(close.quantity!) !== Math.abs(open.quantity!) || Date.parse(close.executionTime!) <= Date.parse(open.executionTime!)) return undefined;
    const proof = (reports!.items ?? []).filter(item => item.kind === "closed_position" && item.brokerAccountKey === open.brokerAccountKey && item.symbol && open.symbol && item.symbol.toUpperCase() === open.symbol.toUpperCase() && item.openingTradeDate === open.tradeDate && item.closingTradeDate === close.tradeDate && item.openingPrice === open.price && item.price === close.price && Math.abs(item.quantity ?? 0) === Math.abs(close.quantity!));
    if (proof.length !== 1 || !proof[0].openingPositionId || !proof[0].closingPositionId || input.simulations.some(simulation => (simulation.optionCloseExecutions ?? []).some(execution => execution.sourceTradeId === close.tradeId || execution.positionId === proof[0].closingPositionId))) return undefined;
    return { ...close, openingPositionId: proof[0].openingPositionId, closingPositionId: proof[0].closingPositionId, openingTradeDate: proof[0].openingTradeDate, openingPrice: proof[0].openingPrice, closingTradeDate: proof[0].closingTradeDate };
  }
  function toFill(item: SaxoHistoryDiscoveryItem): StrategyFill {
    const identity = { environment: input.environment, broker: "saxo", accountKey: item.brokerAccountKey!, kind: "fill" as const, id: item.tradeId! }, fillKey = strategyIdentityKey(identity), ticker = resolveSaxoHistoryUnderlyingSymbol(item)!;
    return { key: fillKey, identity, revision: JSON.stringify([item.tradeDate, item.price, item.quantity, item.transactionCost, item.accountCurrency]), aliases: [], contract: { underlying: ticker, instrument: String(item.uic), ticker, optionType: "call", side: item.buySell as "buy" | "sell", strike: item.strike!, expiry: item.expiry!, multiplier: item.contractSize!, currency: "USD", settlement: "", deliverable: "", specificationSource: "InstrumentDetails.ContractSize" }, execution: { id: fillKey, legId: String(item.uic), saxoFillId: item.tradeId, historyCandidateIds: [item.tradeId!], tradeDate: item.tradeDate!, contracts: Math.abs(item.quantity!), fillPriceUSD: item.price!, commissionUSD: item.transactionCost!, commissionSource: item.transactionCostSource === "derived_same_currency_booked_difference" ? "saxo_derived_same_currency_booked_difference" : "saxo_actual", settlementCurrency: "USD", source: "broker_statement", confirmed: true } };
  }
  const results: StrategyCandidate[] = [];
  for (const buy of openings.filter(item => item.buySell === "buy")) {
    const sameGroup = trades.filter(item => item.openClose === "open" && item.brokerAccountKey === buy.brokerAccountKey && item.expiry === buy.expiry && item.executionTime === buy.executionTime && resolveSaxoHistoryUnderlyingSymbol(item) === resolveSaxoHistoryUnderlyingSymbol(buy));
    if (sameGroup.length !== 2 || sameGroup.some(item => !valid(item))) continue;
    const peers = openings.filter(item => item.buySell === "sell" && item.brokerAccountKey === buy.brokerAccountKey && item.expiry === buy.expiry && item.executionTime === buy.executionTime && resolveSaxoHistoryUnderlyingSymbol(item) === resolveSaxoHistoryUnderlyingSymbol(buy) && item.contractSize === buy.contractSize && Math.abs(item.quantity!) === Math.abs(buy.quantity!));
    if (peers.length !== 1) continue;
    const sell = peers[0];
    if (openings.filter(item => item.buySell === "buy" && item.brokerAccountKey === sell.brokerAccountKey && item.expiry === sell.expiry && item.executionTime === sell.executionTime && resolveSaxoHistoryUnderlyingSymbol(item) === resolveSaxoHistoryUnderlyingSymbol(sell)).length !== 1) continue;
    const buyClose = closeFor(buy), sellClose = closeFor(sell);
    if (!buyClose || !sellClose || buyClose.contractSize !== buy.contractSize || sellClose.contractSize !== sell.contractSize) continue;
    const fills: [StrategyFill, StrategyFill] = [toFill(buy), toFill(sell)];
    fills[0].brokerPositionId = buyClose.openingPositionId; fills[1].brokerPositionId = sellClose.openingPositionId;
    const strategyType = classifyVerticalSpreadLegs(fills.map(fill => ({ type: fill.contract.optionType, side: fill.contract.side, strikeUSD: fill.contract.strike, expiryDate: fill.contract.expiry, quantity: Math.abs(buy.quantity!), contractSize: fill.contract.multiplier })));
    if (strategyType !== "bull_call_spread") continue;
    const id = strategyViewKey(JSON.stringify([fills[0].key, fills[1].key, buyClose.tradeId, sellClose.tradeId]));
    if (!input.ledger.commits.includes(id)) results.push({ id, strategyType, fills, contracts: Math.abs(buy.quantity!), grouping: "user_confirmation", coverage: input.coverage, requestRevision: input.revision, historicalClose: [buyClose, sellClose] });
  }
  return results;
}
