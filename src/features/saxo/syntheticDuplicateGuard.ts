import type { TradeSimulation } from "@/types/domain";
import { getSaxoHistoryCandidateKeys, type SaxoHistoryDiscoveryItem, type SaxoSyntheticForwardPair } from "./saxoAccountSync";

/** Conservative pre-save guard: unresolved legacy ownership is not a new economic position. */
export function findSyntheticOpeningConflicts(pair: SaxoSyntheticForwardPair, fills: SaxoHistoryDiscoveryItem[], simulations: TradeSimulation[], ignoreSimulationId?: string): string[] {
  const keys = new Set(fills.flatMap(item => [...getSaxoHistoryCandidateKeys(item), item.id, item.tradeId, item.brokerHistoryId, ...(item.relatedCandidateKeys ?? [])].filter((key): key is string => Boolean(key))));
  const result = new Set<string>();
  for (const simulation of simulations) {
    if (simulation.id === ignoreSimulationId) continue;
    if (simulation.accountCode && simulation.accountCode !== pair.accountCode) continue;
    const ticker = simulation.ticker.trim().toUpperCase();
    const environment = pair.callPosition.environment;
    if (environment && (simulation.fixtureMeta?.source === "demo" || simulation.fixtureMeta?.source === "live") && simulation.fixtureMeta.source !== (environment === "sim" ? "demo" : "live")) continue;
    for (const [position, type, side] of [[pair.callPosition, "call", "buy"], [pair.putPosition, "put", "sell"]] as const) {
      const positionId = position.positionId ?? position.id;
      for (const leg of simulation.optionLegs) {
        const accountKey = leg.saxoAccountKey ?? simulation.fixtureMeta?.saxoAccountKey;
        if (accountKey && accountKey !== pair.accountKey) continue;
        const executions = (simulation.optionEntryExecutions ?? []).filter(entry => entry.legId === leg.id && entry.confirmed);
        const samePosition = Boolean(positionId && (leg.saxoPositionId === positionId || executions.some(entry => entry.saxoPositionId === positionId)));
        const sameFill = executions.some(entry => (entry.historyCandidateIds ?? []).some(key => keys.has(key)));
        const sameContract = (!ticker || ticker === pair.ticker.trim().toUpperCase()) && leg.type === type && leg.side === side && leg.strikeUSD === pair.strike && leg.expiryDate === pair.expiry;
        const legacyFormal = !["planned", "entry_confirmation"].includes(simulation.status);
        if (samePosition || sameFill || (sameContract && (executions.length > 0 || legacyFormal || simulation.strategyType === "synthetic_forward"))) result.add(simulation.id);
      }
    }
  }
  return [...result];
}
