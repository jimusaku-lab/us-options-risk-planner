import type { WheelCycle } from "@/types/domain";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { stockObservationIdentity } from "@/domain/holdingsProjection";

export function validOpeningStockBalance(value: WheelCycle["openingStockBalance"]): boolean {
  return Boolean(value?.source === "saxo_current_position" && value.environment === "live" && value.accountKey && value.positionId && Number.isInteger(value.uic) && value.uic > 0 && value.observedAt && Number.isFinite(Date.parse(value.observedAt)) && value.registeredAt && Number.isFinite(Date.parse(value.registeredAt)) && Number.isFinite(value.shares) && value.shares > 0 && Number.isFinite(value.averageCostUSD) && value.averageCostUSD > 0 && value.priorHistory === "unreconciled");
}

export function resolveCurrentStockWheel(position: SaxoApiPositionSnapshot, positions: SaxoApiPositionSnapshot[], coverage: string, connected: boolean, cycles: WheelCycle[]): {kind:"new"; identity:string} | {kind:"existing"; cycleId:string} | {kind:"blocked"; reason:string} {
  const identity=stockObservationIdentity(position);
  if (!connected || coverage !== "complete") return {kind:"blocked",reason:"現在建玉の取得が未完了です。接続と取得結果を確認してください。"};
  if (!identity || position.assetType !== "Stock" || !position.symbol?.trim() || position.side !== "long" || position.accountAssignment !== "N" || position.currency !== "USD" || position.specificationConflicts?.includes("currency") || !Number.isFinite(position.quantity) || position.quantity! <= 0 || !Number.isFinite(position.averageOpenPrice) || position.averageOpenPrice! <= 0 || !position.fetchedAt || !Number.isFinite(Date.parse(position.fetchedAt))) return {kind:"blocked",reason:"N口座の銘柄・株数・USD平均単価・取得時刻を確認できません。"};
  if (positions.filter(p=>stockObservationIdentity(p)===identity).length !== 1) return {kind:"blocked",reason:"同じ現物の照合が一意ではありません。"};
  if (JSON.stringify(positions.find(p=>stockObservationIdentity(p)===identity)) !== JSON.stringify(position)) return {kind:"blocked",reason:"取得結果が更新されました。最新の現在保有を確認してください。"};
  if (positions.filter(p=>p.kind==="stock" && p.accountAssignment==="N" && p.symbol?.trim().toUpperCase()===position.symbol!.trim().toUpperCase()).length !== 1) return {kind:"blocked",reason:"同じ銘柄のN口座現物が複数あり、対応を一意に確認できません。"};
  const same = cycles.filter(c=>validOpeningStockBalance(c.openingStockBalance) && c.openingStockBalance!.accountKey===position.accountKey && c.openingStockBalance!.uic===position.uic && c.openingStockBalance!.positionId===position.positionId);
  if (same.length===1 && same[0].currentShares===position.quantity && same[0].currentPhase==="n_stock_holding" && same[0].averageCostUSD===position.averageOpenPrice) return {kind:"existing",cycleId:same[0].id};
  if (same.length) return {kind:"blocked",reason:"同じ現物の既存管理記録を確認してください。"};
  if (cycles.some(c=>c.ticker.trim().toUpperCase()===position.symbol!.trim().toUpperCase() && c.currentAccountCode==="N" && (c.currentShares>0 || ["n_short_put","n_stock_holding","n_covered_call"].includes(c.currentPhase)))) return {kind:"blocked",reason:"同じ銘柄の有効な既存サイクルとの対応が未確認です。"};
  return {kind:"new",identity};
}
