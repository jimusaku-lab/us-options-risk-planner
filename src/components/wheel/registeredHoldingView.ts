import type { WheelCycle } from "@/types/domain";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { stockObservationIdentity } from "@/domain/holdingsProjection";
import { validOpeningStockBalance } from "@/domain/currentStockWheel";

/** View-only reconciliation. It never changes the registration resolver or saved data. */
export function findRegisteredHolding(position:SaxoApiPositionSnapshot, positions:SaxoApiPositionSnapshot[], coverage:string, connected:boolean, cycles:WheelCycle[]): WheelCycle | undefined {
  const identity=stockObservationIdentity(position);
  if (!connected || coverage!=="complete" || !identity || position.assetType!=="Stock" || position.side!=="long" || position.accountAssignment!=="N" || position.currency!=="USD" || position.specificationConflicts?.includes("currency") || !position.symbol?.trim() || !position.fetchedAt || !Number.isFinite(Date.parse(position.fetchedAt)) || !Number.isFinite(position.quantity) || position.quantity!<=0 || !Number.isFinite(position.averageOpenPrice) || position.averageOpenPrice!<=0) return undefined;
  if (positions.filter(item=>stockObservationIdentity(item)===identity).length!==1 || positions.filter(item=>item.kind==="stock" && item.accountAssignment==="N" && item.symbol?.trim().toUpperCase()===position.symbol!.trim().toUpperCase()).length!==1) return undefined;
  const matches=cycles.filter(cycle=>{const b=cycle.openingStockBalance;return b?.environment===position.environment && b?.accountKey===position.accountKey && b?.uic===position.uic && b?.positionId===position.positionId;});
  if(matches.length!==1) return undefined;
  const cycle=matches[0],b=cycle.openingStockBalance!;
  if(!validOpeningStockBalance(b)) return undefined;
  if(cycle.closedAt || cycle.currentAccountCode!=="N" || !["n_stock_holding","n_covered_call"].includes(cycle.currentPhase) || cycle.ticker.trim().toUpperCase()!==position.symbol.trim().toUpperCase() || cycle.currentShares!==position.quantity || cycle.averageCostUSD!==position.averageOpenPrice || b.shares!==position.quantity || b.averageCostUSD!==position.averageOpenPrice) return undefined;
  if(cycles.some(other=>other!==cycle && !other.closedAt && other.currentAccountCode==="N" && other.ticker.trim().toUpperCase()===cycle.ticker.trim().toUpperCase() && (other.currentShares>0 || ["n_short_put","n_stock_holding","n_covered_call"].includes(other.currentPhase)))) return undefined;
  return cycle;
}
