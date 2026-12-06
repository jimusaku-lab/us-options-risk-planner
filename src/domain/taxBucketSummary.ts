import type { TaxBucketSummary, TradeSimulation } from "@/types/domain";
import { calculateDenominators, getPrimaryDenominator } from "./denominators";
import { calculateNetInitialPremiumJPY } from "./calculations";
import {
  calculateOptionCloseExecutionResults,
  hasConfirmedBuybackCloseExecution,
  hasConfirmedExpiredCloseExecution,
} from "./optionCloseExecutions";
import { calculateStockSettlementTaxResult, calculateTaxResult, taxProfiles } from "./tax";
import { shouldIncludeCompositeCloseResultsInPerformance } from "./compositeOptionPosition";
import { isVerticalSpreadType } from "./verticalSpread";

const endedStatuses = new Set(["closed", "assigned", "expired"]);

function annualizeFromCapitalDays(profitJPY: number, capitalDaysJPY: number): number {
  if (capitalDaysJPY <= 0) return 0;
  return (profitJPY / capitalDaysJPY) * 365 * 100;
}

export function calculateTaxBucketSummary(simulations: TradeSimulation[]): TaxBucketSummary {
  simulations = simulations.filter(simulation => simulation.saxoSyntheticImport?.accountingStatus !== "unmatched");
  return simulations
    .reduce<TaxBucketSummary>(
      (summary, simulation) => {
        const isTerminal = endedStatuses.has(simulation.status);
        const closeExecutionResults = (isTerminal || simulation.strategyType === "synthetic_forward" || isVerticalSpreadType(simulation.strategyType)) && (isVerticalSpreadType(simulation.strategyType) || shouldIncludeCompositeCloseResultsInPerformance(simulation))
          ? calculateOptionCloseExecutionResults(simulation).filter((result) => result.execution.confirmed)
          : [];
        const hasCloseExecutions = closeExecutionResults.length > 0;
        const requiresExecutionRecord = simulation.status === "closed" || simulation.status === "expired";
        const hasRequiredExecution =
          shouldIncludeCompositeCloseResultsInPerformance(simulation) &&
          (simulation.status === "closed"
            ? hasConfirmedBuybackCloseExecution(simulation)
            : simulation.status === "expired"
              ? hasConfirmedExpiredCloseExecution(simulation)
              : hasCloseExecutions);
        const missingExecutionRecord = requiresExecutionRecord && !hasRequiredExecution;
        const premiumJPY = calculateNetInitialPremiumJPY(simulation);
        const primary = getPrimaryDenominator(calculateDenominators(simulation, premiumJPY));
        const taxResult =
          hasCloseExecutions
            ? null
            : !isTerminal || missingExecutionRecord
              ? null
              : calculateTaxResult({
                  simulation,
                  grossProfitJPY: premiumJPY,
                  denominatorJPY: primary.amountJPY,
                  taxProfile: taxProfiles[simulation.taxProfileId],
                });
        const closeRealizedPnlJPY = closeExecutionResults.reduce((sum, result) => sum + result.realizedPnlJPY, 0);
        const closeCapitalDaysJPY = closeExecutionResults.reduce((sum, result) =>
          result.holdingDays === undefined ? sum : sum + result.denominatorJPY * result.holdingDays / 365,
        0);
        const optionCapitalDaysJPY =
          hasCloseExecutions
            ? closeCapitalDaysJPY
            : taxResult
              ? primary.amountJPY * Math.max(0, simulation.dte) / 365
              : 0;
        const stockTax = calculateStockSettlementTaxResult(simulation);
        const stockCapitalDaysJPY = stockTax.costBasisJPY * Math.max(0, stockTax.holdingDays) / 365;

        const optionProfitJPY = summary.optionProfitJPY + (hasCloseExecutions ? closeRealizedPnlJPY : taxResult?.feeAdjustedProfitJPY ?? 0);
        const nextOptionCapitalDaysJPY = summary.optionCapitalDaysJPY + optionCapitalDaysJPY;
        const stockRealizedGainJPY = summary.stockRealizedGainJPY + stockTax.realizedGainJPY;
        const nextStockCapitalDaysJPY = summary.stockCapitalDaysJPY + stockCapitalDaysJPY;

        return {
          optionProfitJPY,
          optionCapitalDaysJPY: nextOptionCapitalDaysJPY,
          optionAnnualReturnPct: annualizeFromCapitalDays(optionProfitJPY, nextOptionCapitalDaysJPY),
          optionCloseMissingCount: summary.optionCloseMissingCount + (missingExecutionRecord ? 1 : 0),
          stockRealizedGainJPY,
          stockCapitalDaysJPY: nextStockCapitalDaysJPY,
          stockAnnualReturnPct: annualizeFromCapitalDays(stockRealizedGainJPY, nextStockCapitalDaysJPY),
          optionCount: summary.optionCount + (hasCloseExecutions || taxResult ? 1 : 0),
          stockSettlementCount: summary.stockSettlementCount + (stockTax.enabled ? 1 : 0),
        };
      },
      {
        optionProfitJPY: 0,
        optionCapitalDaysJPY: 0,
        optionAnnualReturnPct: 0,
        optionCloseMissingCount: 0,
        stockRealizedGainJPY: 0,
        stockCapitalDaysJPY: 0,
        stockAnnualReturnPct: 0,
        optionCount: 0,
        stockSettlementCount: 0,
      },
    );
}
