import type { TradeSimulation } from "@/types/domain";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { isPendingSaxoStockAcquisition } from "@/domain/saxoAssignmentState";

export type HoldingsCoverage = "complete" | "partial" | "unknown";

/** A view-only identity, never displayed or persisted. */
export function stockObservationIdentity(position: SaxoApiPositionSnapshot): string | undefined {
  if (position.kind !== "stock" || position.environment !== "live" || position.stockIdentityStatus !== "verified" || !position.symbol || !position.accountKey || !position.positionId || !Number.isFinite(position.uic) || !position.uic || (position.accountAssignment !== "P" && position.accountAssignment !== "N")) return undefined;
  return JSON.stringify([position.environment, position.accountKey, position.uic, position.positionId]);
}

/** Observations are kept separate from ledger cycles and do not mutate them. */
export function projectHoldings(simulations: TradeSimulation[], positions: SaxoApiPositionSnapshot[], coverage: HoldingsCoverage, connected: boolean, scopeVerified = false) {
  const pending = simulations.filter(isPendingSaxoStockAcquisition);
  const identities = positions.map(stockObservationIdentity);
  const observed = connected ? positions.filter((_, index) => Boolean(identities[index]) && identities.filter(id => id === identities[index]).length === 1) : [];
  return { pending, observed, coverage: connected ? coverage : "unknown" as HoldingsCoverage, emptyConfirmed: connected && coverage === "complete" && scopeVerified && positions.length === 0 };
}
