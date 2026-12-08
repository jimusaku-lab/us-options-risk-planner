import type { TradeSimulation } from "@/types/domain";
import { isValidCalendarDate } from "@/domain/syntheticPositionDates";

/** Validate only persisted acquisition evidence; never derive values from the current holding. */
export function ownerAssignmentBlockReason(simulation: TradeSimulation): string | undefined {
  const a = simulation.stockAcquisition;
  const accountMatches = (simulation.accountCode === "P" && simulation.accountEnvironment === "PROD_P_JPY_SETTLEMENT" && simulation.accountCurrency === "JPY") ||
    (simulation.accountCode === "N" && simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" && simulation.accountCurrency === "USD");
  const put = simulation.optionLegs.filter(leg => leg.type === "put" && leg.side === "sell");
  if (!a?.enabled || a.source !== "saxo_history" || a.confirmationStatus !== "pending" || !simulation.id || !simulation.ticker?.trim())
    return "確認待ちのSaxo取得記録または銘柄を確認できません。";
  if (!accountMatches || a.accountEnvironment !== simulation.accountEnvironment) return "取得記録と建玉の口座が一致しません。";
  if (!["open", "assigned"].includes(simulation.status) || simulation.strategyType !== "short_put" ||
      simulation.optionLegs.length !== 1 || put.length !== 1) return "単独プット売りの取得記録を確認できません。";
  if (!isValidCalendarDate(a.acquisitionDate) || !Number.isSafeInteger(a.shares) || a.shares <= 0 ||
      !Number.isFinite(a.priceUSD) || a.priceUSD <= 0) return "取得日・株数・取得単価を確認してください。";
  if (!Number.isSafeInteger(put[0].quantity) || put[0].quantity <= 0 ||
      !Number.isFinite(put[0].strikeUSD) || put[0].strikeUSD <= 0 || put[0].strikeUSD !== a.priceUSD)
    return "プット契約の枚数または行使価格と取得記録が一致しません。";
  if (a.commissionUSD !== undefined && (!Number.isFinite(a.commissionUSD) || a.commissionUSD < 0)) return "入力済みの米ドル費用が不正です。";
  if (a.commissionJPY !== undefined && (!Number.isFinite(a.commissionJPY) || a.commissionJPY < 0)) return "入力済みの円費用が不正です。";
  if (simulation.stockPosition && (simulation.status !== "assigned" ||
      simulation.stockPosition.shares !== a.shares || simulation.stockPosition.averageCostUSD !== a.priceUSD))
    return "保存済み株式の株数または平均単価が取得記録と一致しません。";
  const size = put[0].contractSize;
  if (size !== undefined) {
    if (!Number.isSafeInteger(size) || size <= 0 || put[0].quantity * size !== a.shares)
      return "保存済みの契約倍率・枚数と取得株数が一致しません。";
  } else if (simulation.status !== "assigned" || !simulation.stockPosition || a.shares % put[0].quantity !== 0) {
    return "契約倍率が未確認です。旧取得済み株式との整合も確認できません。";
  }
  return undefined;
}

export function canConfirmOwnerAssignment(simulation: TradeSimulation): boolean {
  return ownerAssignmentBlockReason(simulation) === undefined;
}

export function ownerConfirmedAssignment(simulation: TradeSimulation): TradeSimulation | undefined {
  if (!canConfirmOwnerAssignment(simulation)) return undefined;
  const a = simulation.stockAcquisition!;
  return {
    ...simulation,
    status: "assigned",
    stockPosition: simulation.stockPosition ?? { shares: a.shares, averageCostUSD: a.priceUSD, denominatorPriceMode: "current_price" },
    stockAcquisition: { ...a, confirmationStatus: "confirmed", historyRelationshipSource: "user_confirmed" },
  };
}
