import type { TradeSimulation } from "@/types/domain";
import { formatUSD } from "@/lib/format";

export function PendingAcquisitionCard({ simulation, onReview }: { simulation: TradeSimulation; onReview?: (id: string) => void }) {
  const acquisition = simulation.stockAcquisition!;
  const shares = Number.isFinite(acquisition.shares) && acquisition.shares > 0 ? `${acquisition.shares.toLocaleString("en-US")} 株` : "未確認";
  const price = Number.isFinite(acquisition.priceUSD) && acquisition.priceUSD > 0 ? formatUSD(acquisition.priceUSD) : "未確認";
  return <article aria-label={`${simulation.ticker} 過去の株式取得記録の確認待ち`} className="min-w-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
    <h3 className="break-words font-bold">{simulation.ticker}｜過去の株式取得記録の確認待ち</h3>
    <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><div>取得記録の口座: {acquisition.accountEnvironment === "PROD_N_USD_SETTLEMENT" ? "N" : acquisition.accountEnvironment === "PROD_P_JPY_SETTLEMENT" ? "P" : "未確認"}</div><div>取得記録: {shares}</div><div>取得日: {acquisition.acquisitionDate || "未確認"}</div><div>取得単価: {price}</div></div>
    <p className="mt-2">取得記録は未確認です。現在保有や移管の確定を意味しません。現在保有は別途照合してください。</p>
    <p className="mt-1">権利行使による取得を本人が確認済みなら、取得内容の画面で本人確認として確定できます。</p>
    {onReview ? <button type="button" className="mt-2 rounded bg-slate-900 px-3 py-2 font-bold text-white" onClick={() => onReview(simulation.id)}>取得内容を確認</button> : null}
    {onReview ? <button type="button" className="ml-2 mt-2 rounded border border-slate-500 bg-white px-3 py-2 font-bold text-slate-900" onClick={() => onReview(simulation.id)}>本人確認の手続きを開く</button> : null}
  </article>;
}
