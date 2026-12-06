import { afterEach, expect, it } from "vitest";
import { emptyStrategyLedger, prepareStrategyImport } from "@/domain/strategyLedger";
import { hydrateStrategyRecords, useOptionsStore } from "@/store/useOptionsStore";
import { calculateOptionCloseExecutionResults } from "@/domain/optionCloseExecutions";
import type { SaxoHistoryDiscoveryEndpoint, SaxoHistoryDiscoveryItem } from "./saxoAccountSync";
import { reconcileClosedSpreadCandidates } from "./closedSpreadImport";

const day = "2026-11-05";
function fixture(ticker: string, strike: number, uic: number, time: string) {
  const trades: SaxoHistoryDiscoveryItem[] = [], reports: SaxoHistoryDiscoveryItem[] = [];
  for (const index of [0, 1]) {
    const symbol = `${ticker}/24Z26C${strike + index * 20}:XCBF`, id = uic + index;
    const base = { brokerAccountKey: "fixture-account", brokerAccountIdentityStatus: "resolved", accountCode: "N", kind: "trade", symbol, assetType: "StockOption", optionType: "call", strike: strike + index * 20, expiry: "2026-12-24", uic: id, currency: "USD", accountCurrency: "USD", contractSize: 100, contractSizeSource: "InstrumentDetails.ContractSize", quantity: index ? -1 : 1, tradeDate: day, transactionCost: 2.24, transactionCostSource: "derived_same_currency_booked_difference" } as const;
    const opening = index ? 5 : 13, closing = index ? 4 : 11;
    trades.push({ ...base, id: `open-${id}`, tradeId: `open-${id}`, openClose: "open", buySell: index ? "sell" : "buy", price: opening, executionTime: `${day}T${time}:00.000Z` });
    trades.push({ ...base, id: `close-${id}`, tradeId: `close-${id}`, openClose: "close", buySell: index ? "buy" : "sell", quantity: -base.quantity, price: closing, executionTime: `${day}T20:00:00.000Z` });
    reports.push({ ...base, id: `report-${id}`, kind: "closed_position", openingPositionId: `open-position-${id}`, closingPositionId: `close-position-${id}`, openingTradeDate: day, closingTradeDate: day, openingPrice: opening, price: closing, quantity: -base.quantity });
  }
  return { trades, reports };
}
function input() {
  const data = [fixture("AAA", 100, 1001, "16:00"), fixture("AAA", 130, 1003, "16:30"), fixture("BBB", 200, 1005, "17:00")];
  const endpoint = (name: string, items: SaxoHistoryDiscoveryItem[]): SaxoHistoryDiscoveryEndpoint => ({ endpoint: name, label: name, classification: "available", itemCount: items.length, message: "", items, coverage: { status: "complete", completedPages: 1 } });
  return { environment: "live", revision: 1, simulations: [], ledger: emptyStrategyLedger(), coverage: [{ source: "trades", status: "complete" as const, completedPages: 1, asOf: day }], endpoints: [endpoint("reports/trades", data.flatMap(item => item.trades)), endpoint("reports/closedPositions", data.flatMap(item => item.reports))] };
}
const original = useOptionsStore.getState();
afterEach(() => { useOptionsStore.setState(original); localStorage.clear(); });
it("creates three distinct candidates from the same-day anonymous reports and rejects missing or conflicting evidence", () => {
  const value = input(); expect(reconcileClosedSpreadCandidates(value)).toHaveLength(3);
  value.endpoints[0].items![0].contractSize = undefined; expect(reconcileClosedSpreadCandidates(value)).toHaveLength(2);
  value.endpoints[0].items![4].transactionCost = undefined; expect(reconcileClosedSpreadCandidates(value)).toHaveLength(1);
  value.endpoints[1].coverage!.status = "partial"; expect(reconcileClosedSpreadCandidates(value)).toHaveLength(0);
});
it("blocks ambiguous fills, different accounts and mismatched report amounts", () => {
  const ambiguous = input();
  ambiguous.endpoints[0].items!.push({ ...ambiguous.endpoints[0].items![1], id: "extra-close", tradeId: "extra-close" });
  expect(reconcileClosedSpreadCandidates(ambiguous)).toHaveLength(2);
  const account = input(); account.endpoints[0].items![1].brokerAccountKey = "other";
  expect(reconcileClosedSpreadCandidates(account)).toHaveLength(2);
  const wrongReport = input(); wrongReport.endpoints[1].items![0].openingPrice = 999;
  expect(reconcileClosedSpreadCandidates(wrongReport)).toHaveLength(2);
});
it("stores both confirmed closes in one envelope, reloads and does not duplicate", async () => {
  const value = input(), candidate = reconcileClosedSpreadCandidates(value)[0], ledgers = { demo: emptyStrategyLedger(), live: emptyStrategyLedger() };
  localStorage.setItem("us-options-simulations-v2", JSON.stringify({ demo: [], live: [], strategyLedgers: ledgers }));
  useOptionsStore.setState({ activeWorkspace: "live", simulations: [], simulationsByWorkspace: { demo: [], live: [] }, strategyLedgersByWorkspace: ledgers });
  const accountBefore = JSON.stringify(useOptionsStore.getState().accountInputsByWorkspace);
  const prepared = prepareStrategyImport(candidate, ledgers.live, []); if (!("candidate" in prepared)) throw new Error(prepared.reasons.join());
  expect((await useOptionsStore.getState().commitSpreadImport(prepared, 1)).strategyId).toBe(candidate.id);
  const raw = JSON.parse(localStorage.getItem("us-options-simulations-v2")!);
  const parent = hydrateStrategyRecords(raw.live, raw.strategyLedgers.live)[0];
  expect(parent.status).toBe("closed"); expect(parent.optionCloseExecutions).toHaveLength(2);
  expect(calculateOptionCloseExecutionResults(parent).reduce((sum, result) => sum + result.realizedPnlUSD, 0)).toBeCloseTo(-108.96);
  expect(JSON.stringify(useOptionsStore.getState().accountInputsByWorkspace)).toBe(accountBefore);
  expect((await useOptionsStore.getState().commitSpreadImport(prepared, 1)).strategyId).toBe(candidate.id);
  expect(JSON.parse(localStorage.getItem("us-options-simulations-v2")!).live).toHaveLength(1);
  expect(reconcileClosedSpreadCandidates({ ...value, simulations: useOptionsStore.getState().simulations, ledger: useOptionsStore.getState().strategyLedgersByWorkspace.live })).toHaveLength(2);
});
it("saves all three distinct histories once while preserving the other workspace and cash", async () => {
  const value = input(), ledgers = { demo: emptyStrategyLedger(), live: emptyStrategyLedger() };
  localStorage.setItem("us-options-simulations-v2", JSON.stringify({ demo: [], live: [], strategyLedgers: ledgers }));
  useOptionsStore.setState({ activeWorkspace: "live", simulations: [], simulationsByWorkspace: { demo: [], live: [] }, strategyLedgersByWorkspace: ledgers });
  const accounts = JSON.stringify(useOptionsStore.getState().accountInputsByWorkspace);
  for (let remaining = 3; remaining > 0; remaining--) {
    const state = useOptionsStore.getState();
    const candidates = reconcileClosedSpreadCandidates({ ...value, simulations: state.simulations, ledger: state.strategyLedgersByWorkspace.live });
    expect(candidates).toHaveLength(remaining);
    const prepared = prepareStrategyImport(candidates[0], state.strategyLedgersByWorkspace.live, state.simulations);
    if (!("candidate" in prepared)) throw new Error(prepared.reasons.join());
    expect((await state.commitSpreadImport(prepared, 1)).strategyId).toBe(candidates[0].id);
  }
  const stored = JSON.parse(localStorage.getItem("us-options-simulations-v2")!);
  expect(stored.live).toHaveLength(3); expect(stored.demo).toEqual([]);
  expect(JSON.stringify(useOptionsStore.getState().accountInputsByWorkspace)).toBe(accounts);
  expect(reconcileClosedSpreadCandidates({ ...value, simulations: useOptionsStore.getState().simulations, ledger: useOptionsStore.getState().strategyLedgersByWorkspace.live })).toHaveLength(0);
});
