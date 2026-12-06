import type { TradeSimulation } from "@/types/domain";

/** Includes legacy Saxo drafts whose parent was already marked assigned. */
export function isPendingSaxoStockAcquisition(simulation: TradeSimulation): boolean {
  return simulation.stockAcquisition?.enabled === true &&
    simulation.stockAcquisition.source === "saxo_history" &&
    simulation.stockAcquisition.confirmationStatus === "pending";
}
