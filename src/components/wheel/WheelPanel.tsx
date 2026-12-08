import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { StockTransferEvent, TradeSimulation, WheelCycle, WheelEvent, WheelPhase } from "@/types/domain";
import type { StockHoldingEvaluation } from "@/domain/stockHoldingEvaluation";
import { StockHoldingEvaluationCard } from "@/components/results/StockHoldingEvaluationCard";
import { formatJPY, formatUSD } from "@/lib/format";
import { projectHoldings, stockObservationIdentity, type HoldingsCoverage } from "@/domain/holdingsProjection";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { PendingAcquisitionCard } from "./PendingAcquisitionCard";
import { resolveCurrentStockWheel } from "@/domain/currentStockWheel";
import { findRegisteredHolding } from "./registeredHoldingView";

function formatObservationTime(value?: string): string {
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) return "未確認";
  return `${new Intl.DateTimeFormat("ja-JP", {timeZone: "Asia/Tokyo", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23"}).format(new Date(value))}（日本時間）`;
}

const phaseLabels: Record<WheelPhase, string> = {
  n_cash: "N現金待機",
  n_short_put: "Nプット売り",
  n_stock_holding: "N株式保有",
  n_covered_call: "Nカバードコール",
  n_called_away: "N株式売却",
  p_short_put: "Pプット売り",
  p_assigned_stock: "P株式取得",
  p_to_n_transfer_pending: "P→N移管待ち",
  cycle_closed: "サイクル終了",
};

const nRoute: WheelPhase[] = ["n_cash", "n_short_put", "n_stock_holding", "n_covered_call", "n_called_away"];
const pRoute: WheelPhase[] = ["p_short_put", "p_assigned_stock", "p_to_n_transfer_pending", "n_stock_holding", "n_covered_call"];
const observedValue = (value: number | undefined, unit: string | undefined) => typeof value === "number" && Number.isFinite(value) ? `${value.toLocaleString("en-US")} ${unit ?? "通貨未確認"}` : "未取得";

export function WheelPanel({
  cycles,
  events = [],
  stockTransfers = [],
  simulations = [],
  stockEvaluationsByCycleId = {},
  focusRequest,
  onCreateFromSelected,
  onCreateTransferFromSelected,
  onCreateCoveredCallFromCycle,
  selectedTransferRecorded,
  observation,
  onReviewAcquisition,
  selectedPendingAcquisition,
  onRegisterCurrentStock,
  onOpenWheelCycle,
}: {
  cycles: WheelCycle[];
  events?: WheelEvent[];
  stockTransfers?: StockTransferEvent[];
  simulations?: TradeSimulation[];
  stockEvaluationsByCycleId?: Record<string, StockHoldingEvaluation>;
  focusRequest?: { ticker?: string; stockIdentity?: string; cycleId?: string; requestId: number } | null;
  onCreateFromSelected?: () => void;
  onCreateTransferFromSelected?: () => void;
  onCreateCoveredCallFromCycle?: (cycle: WheelCycle) => void;
  selectedTransferRecorded?: boolean;
  observation?: { positions: SaxoApiPositionSnapshot[]; coverage: HoldingsCoverage; connected: boolean; revision?:number };
  onReviewAcquisition?: (id:string)=>void;
  selectedPendingAcquisition?: boolean;
  onRegisterCurrentStock?: (position: SaxoApiPositionSnapshot, revision:number) => {ok:boolean;cycleId?:string;reason?:string;existing?:boolean};
  onOpenWheelCycle?: (cycleId:string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedTicker, setHighlightedTicker] = useState("");
  const sectionRef = useRef<HTMLElement | null>(null);
  const observationRefs = useRef(new Map<string, HTMLElement>());
  const cycleRefs = useRef(new Map<string, HTMLElement>());
  const [reviewStock, setReviewStock] = useState<{position:SaxoApiPositionSnapshot;revision:number} | null>(null);
  const [registerMessage, setRegisterMessage] = useState("");
  const hasCycles = cycles.length > 0;
  const currentCycles = cycles.filter(cycle => !cycle.closedAt && (cycle.currentShares > 0 || cycle.currentPhase === "n_short_put" || cycle.currentPhase === "n_covered_call"));
  const historicalCycleCount = cycles.length - currentCycles.length;
  const holdings = projectHoldings(simulations,observation?.positions ?? [],observation?.coverage ?? "unknown",observation?.connected ?? false);
  useEffect(() => {
    if (!focusRequest) return;
    setIsOpen(true);
    const ticker = focusRequest.ticker?.toUpperCase() ?? "";
    setHighlightedTicker(ticker);
    window.setTimeout(() => {
      if (focusRequest.cycleId) {
        const target=cycleRefs.current.get(focusRequest.cycleId);target?.scrollIntoView({behavior:"auto",block:"center"});target?.focus({preventScroll:true});
      } else if (focusRequest.stockIdentity) {
        const target=observationRefs.current.get(focusRequest.stockIdentity);target?.scrollIntoView({behavior:"auto",block:"center"});target?.focus({preventScroll:true});
      } else sectionRef.current?.scrollIntoView({behavior:"smooth",block:"start"});
    }, 0);
    const timer = window.setTimeout(() => setHighlightedTicker(""), 5000);
    return () => window.clearTimeout(timer);
  }, [focusRequest]);
  return (
    <section id="wheel-management" ref={sectionRef} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-950">株式保有・ホイール管理</h2>
          <p className="mt-1 text-xs text-slate-600">現在保有の観測: {holdings.coverage === "unknown" || (!holdings.observed.length && !holdings.emptyConfirmed) ? "未照合" : `${holdings.observed.length}件${holdings.coverage === "partial" ? "（部分取得）" : "（取得時点）"}`} / 取得確認待ち: {holdings.pending.length}件 / 現在管理台帳: {currentCycles.length}件 / ホイール履歴: {historicalCycleCount}件</p>
          {isOpen ? (
            <p className="mt-1 text-sm leading-6 text-slate-600">
              P口座段階はN口座ホイールへの合流準備として表示し、P→N移管後またはN口座建玉開始後だけN口座ホイール管理として扱います。
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedTransferRecorded ? (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
              P→N株式移管は記録済み
              <span className="ml-2 text-xs font-bold text-emerald-700">{selectedPendingAcquisition ? "取得記録は別途確認待ち" : "次: C売り候補を確認"}</span>
            </div>
          ) : onCreateTransferFromSelected ? (
            <button
              className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
              onClick={onCreateTransferFromSelected}
            >
              P→N株式移管を記録
            </button>
          ) : null}
          {onCreateFromSelected ? (
            <button
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              onClick={onCreateFromSelected}
            >
              選択建玉からサイクル作成
            </button>
          ) : null}
          <button
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            onClick={() => setIsOpen((current) => !current)}
          >
            {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            {isOpen ? "畳む" : "開く"}
          </button>
        </div>
      </div>
      {isOpen ? <div className="mt-4 grid gap-3">
        <section aria-label="現在保有の照合" className="rounded border border-slate-200 p-3"><h3 className="font-bold">現在保有の照合</h3>
          {focusRequest?.stockIdentity && !holdings.observed.some(p=>stockObservationIdentity(p)===focusRequest.stockIdentity) ? <p role="status">対象の現在保有を確認できません。接続と取得情報を再確認してください。</p> : null}
          {holdings.coverage === "unknown" ? <p className="mt-1 text-sm">現在保有は未照合です。Saxoへ接続し、現在建玉を取得して確認してください。</p> : holdings.observed.length === 0 ? <p className="mt-1 text-sm">{holdings.emptyConfirmed ? "取得範囲内に現物株はありません。" : "現在保有を一意に確認できません。口座と銘柄を確認してください。"}</p> : <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{holdings.observed.map(p=>{const id=stockObservationIdentity(p)!, candidate=resolveCurrentStockWheel(p,observation?.positions ?? [],observation?.coverage ?? "unknown",Boolean(observation?.connected),cycles), registered=findRegisteredHolding(p,observation?.positions ?? [],observation?.coverage ?? "unknown",Boolean(observation?.connected),cycles);return <div key={id} className={`min-w-0 rounded p-3 text-sm ${focusRequest?.stockIdentity===id ? "bg-teal-50 ring-2 ring-teal-500" : "bg-slate-50"}`}><strong tabIndex={-1} ref={node=>{if(node)observationRefs.current.set(id,node);else observationRefs.current.delete(id)}}>{p.symbol} / {p.accountAssignment}口座</strong>{registered ? <><p className="font-semibold text-teal-800">ホイール管理に登録済み・追加の登録操作は不要です</p><p>現在保有と登録済みの管理台帳を照合しています。</p></> : <p>取得時点のSaxo観測・出自未確認</p>}<p>株数: {observedValue(p.quantity,"株")}</p><p>平均単価（Saxo現在建玉の観測）: {observedValue(p.averageOpenPrice,p.currency)}</p><p>現在価格: {observedValue(p.currentPrice,p.currency)}</p><p>評価損益: {observedValue(p.unrealizedPnl,p.unrealizedPnlCurrency)}</p><p>Saxo取得日時: {formatObservationTime(p.fetchedAt)}</p>{registered ? <details className="text-xs"><summary>過去の取得経緯（未照合）</summary><p>過去の取得経緯・費用は未照合です。移管や過去取引への紐づけは確定していません。</p></details> : <p>取得経緯の確認は保留できます。移管や過去取引への紐づけは確定していません。</p>}{registered ? <button type="button" className="mt-2 rounded bg-teal-700 px-3 py-2 font-bold text-white" onClick={()=>onOpenWheelCycle?.(registered.id)}>登録済みの管理を開く</button> : candidate.kind === "blocked" ? <p className="mt-2 text-amber-800">{candidate.reason}</p> : candidate.kind === "existing" ? <p className="mt-2 text-amber-800">登録記録と現在保有の対応を確認してください。</p> : <button type="button" className="mt-2 rounded bg-teal-700 px-3 py-2 font-bold text-white" onClick={()=>{setRegisterMessage("");setReviewStock({position:p,revision:observation?.revision ?? 0});}}>現在保有をホイール管理に登録</button>}</div>})}</div>}
        </section>
        {reviewStock ? <section aria-label="現在保有の管理登録確認" className="rounded border border-teal-300 bg-teal-50 p-3 text-sm">
          <h3 className="font-bold">現在保有をホイール管理に登録</h3>
          <p>{reviewStock.position.symbol} / N口座 / {reviewStock.position.quantity}株 / Saxo現在建玉の平均単価 {observedValue(reviewStock.position.averageOpenPrice,"USD")}</p>
          <p>これは管理開始時の記録のみです。取引・移管・現金は変更しません。取得前の履歴・費用は未照合のままです。</p>
          {registerMessage ? <p role="alert" className="text-red-700">{registerMessage}</p> : null}
          <div className="mt-2 flex gap-2"><button type="button" className="rounded bg-teal-700 px-3 py-2 font-bold text-white" onClick={()=>{const result=onRegisterCurrentStock?.(reviewStock.position,reviewStock.revision);if(!result?.ok){setRegisterMessage(result?.reason ?? "登録できません。再確認してください。");return;}setReviewStock(null);setRegisterMessage(result.existing?"登録済みの管理を開きました。":"管理開始残高を登録しました。");}}>内容を確認して管理登録</button><button type="button" className="rounded border bg-white px-3 py-2" onClick={()=>{setReviewStock(null);setRegisterMessage("");}}>閉じる</button></div>
        </section> : null}
        {!reviewStock && registerMessage ? <p role="status">{registerMessage}</p> : null}
        {holdings.pending.length ? <section aria-label="取得記録の確認待ち"><h3 className="mb-2 font-bold">取得記録の確認待ち</h3><div className="grid gap-2 sm:grid-cols-2">{holdings.pending.map(s=><PendingAcquisitionCard key={s.id} simulation={s} onReview={onReviewAcquisition}/>)}</div></section> : null}
      </div> : null}
      {isOpen && !hasCycles ? (
        <p className="mt-3 text-sm leading-6 text-slate-600">
          ホイールサイクルは未登録です。必要な場合だけ「選択建玉からサイクル作成」を押して登録します。
        </p>
      ) : null}
      {isOpen && hasCycles ? (
        <div className="mt-4 grid gap-3">
          <h3 className="text-sm font-bold text-slate-900">ホイール台帳と過去のホイール成績（現在保有の観測とは別）</h3>
          {cycles.map((cycle) => (
            <details key={cycle.id} open={cycle.currentShares > 0 ? true : undefined} className="min-w-0"><summary tabIndex={-1} ref={node=>{if(node)cycleRefs.current.set(cycle.id,node);else cycleRefs.current.delete(cycle.id)}} className="cursor-pointer font-semibold">{cycle.currentShares > 0 ? `${cycle.ticker} アプリ台帳上のサイクル` : `${cycle.ticker} 過去のホイール成績（このサイクルの累計）`}</summary><WheelCycleCard
              key={cycle.id}
              cycle={cycle}
              events={events.filter((event) => event.wheelCycleId === cycle.id)}
              stockTransfers={stockTransfers.filter((transfer) => transfer.destinationWheelCycleId === cycle.id)}
              simulations={simulations}
              stockEvaluation={stockEvaluationsByCycleId[cycle.id]}
              onCreateCoveredCallFromCycle={onCreateCoveredCallFromCycle}
              highlighted={Boolean(highlightedTicker) && cycle.ticker.toUpperCase() === highlightedTicker}
            /></details>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function WheelCycleCard({
  cycle,
  events,
  stockTransfers,
  simulations,
  stockEvaluation,
  onCreateCoveredCallFromCycle,
  highlighted,
}: {
  cycle: WheelCycle;
  events: WheelEvent[];
  stockTransfers: StockTransferEvent[];
  simulations: TradeSimulation[];
  stockEvaluation?: StockHoldingEvaluation;
  onCreateCoveredCallFromCycle?: (cycle: WheelCycle) => void;
  highlighted?: boolean;
}) {
  const fx = cycle.referenceFxRateJPY ?? 0;
  const displayPhase: WheelPhase = cycle.currentPhase;
  const displayShares = cycle.currentShares;
  const isNWheelActive = displayPhase.startsWith("n_");
  const hasCurrentShares = displayShares > 0;
  const route = isNWheelActive ? cycle.openingStockBalance ? [...nRoute.slice(2), ...(["n_cash", "n_short_put"].includes(displayPhase) ? [displayPhase] : [])] : nRoute : pRoute;
  const existingCoveredCall = simulations.find(
    (simulation) =>
      simulation.strategyType === "covered_call" &&
      simulation.accountEnvironment === "PROD_N_USD_SETTLEMENT" &&
      simulation.ticker.toUpperCase() === cycle.ticker.toUpperCase() &&
      ["planned", "open"].includes(simulation.status) &&
      (cycle.linkedSimulationIds.includes(simulation.id) ||
        (simulation.stockPosition?.shares ?? 0) <= displayShares),
  );
  const coveredCallContracts = Math.floor(displayShares / 100);
  const canStartCoveredCall = displayPhase === "n_stock_holding" && hasCurrentShares;
  const effectiveStockEvaluation = hasCurrentShares ? stockEvaluation : undefined;
  return (
    <div className={`rounded-md border p-3 text-sm ${highlighted ? "border-teal-500 bg-teal-50 ring-2 ring-teal-200" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-bold text-slate-950">
            {cycle.ticker} / {isNWheelActive ? "N口座ホイール管理" : "ホイール準備中（P口座）"}
          </div>
          <div className="mt-1 text-slate-600">現在: {phaseLabels[displayPhase]}</div>
        </div>
        <div className="rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">
          {currentAccountStatusLabel(displayPhase)}
        </div>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-4">
        <Metric label="累積プレミアム" value={formatUSD(cycle.cumulativePremiumUSD)} />
        <Metric label="株式売買損益" value={formatUSD(cycle.cumulativeStockRealizedPnlUSD)} />
        <Metric label="累積手数料" value={formatUSD(cycle.cumulativeFeesUSD)} />
        <Metric
          label="累積実現損益"
          value={`${formatUSD(cycle.cumulativeTotalPnlUSD)}${fx > 0 ? ` / 参考 ${formatJPY(cycle.cumulativeTotalPnlUSD * fx)}` : ""}`}
        />
        <Metric label="現在株数" value={`${displayShares}株`} />
        <Metric label="平均取得単価" value={formatUSD(cycle.averageCostUSD)} />
        <Metric
          label="未実現株式評価"
          value={effectiveStockEvaluation?.unrealizedPnlUSD === undefined ? "未計算" : `${effectiveStockEvaluation.unrealizedPnlUSD >= 0 ? "+" : ""}${formatUSD(effectiveStockEvaluation.unrealizedPnlUSD)}`}
        />
        <Metric label="次の候補" value={nextActionLabel(displayPhase)} />
      </div>
      {cycle.openingStockBalance ? <p className="mt-2 text-xs text-slate-700">登録済み・管理開始日 {cycle.openedAt}。株数・平均単価はSaxo現在建玉の観測値で、税務取得費や過去の取得経緯を確定しません。上記累計は管理開始後の記録で、開始前の成績は未照合です。</p> : null}
      {effectiveStockEvaluation ? (
        <div className="mt-3">
          <StockHoldingEvaluationCard evaluation={effectiveStockEvaluation} compact />
        </div>
      ) : null}
      <PhaseStepper route={route} currentPhase={displayPhase} />
      {canStartCoveredCall ? (
        <div className="mt-3 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-950">
          <div className="font-bold">次の工程: N口座カバードコール</div>
          {cycle.currentShares >= 100 ? (
            <>
              <p className="mt-1">
                N口座で{displayShares}株保有中です。保有100株につき1枚まで、最大{coveredCallContracts}枚のC売り下書きを作成できます。
              </p>
              <button
                className="mt-2 rounded-md bg-slate-950 px-3 py-2 text-sm font-bold text-white hover:bg-slate-800"
                onClick={() => onCreateCoveredCallFromCycle?.(cycle)}
              >
                {existingCoveredCall ? "作成済みC売り入力を開く" : "Nカバードコール建玉を作成"}
              </button>
            </>
          ) : (
            <div className="mt-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-slate-600">
              100株未満のためカバードコールを作成できません。
            </div>
          )}
        </div>
      ) : null}
      {stockTransfers.length > 0 ? (
        <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-2 text-xs leading-5 text-emerald-950">
          {stockTransfers.map((transfer) => (
            <div key={transfer.id}>
              {transfer.transferDate}: P口座からN口座へ {transfer.shares}株を移管。取得単価 {formatUSD(transfer.costBasisUSD)}。売却損益には含めません。
            </div>
          ))}
        </div>
      ) : null}
      {events.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-1 pr-2">日付</th>
                <th className="py-1 pr-2">イベント</th>
                <th className="py-1 pr-2">口座</th>
                <th className="py-1 pr-2">内容</th>
                <th className="py-1 pr-2 text-right">USD損益</th>
                <th className="py-1 pr-2 text-right">株数変化</th>
                <th className="py-1 pr-2">フェーズ</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} className="border-b border-slate-100">
                  <td className="py-1 pr-2">{event.occurredAt}</td>
                  <td className="py-1 pr-2">{event.type}</td>
                  <td className="py-1 pr-2">{event.accountCode}</td>
                  <td className="py-1 pr-2">{event.description}</td>
                  <td className="numeric-input py-1 pr-2 text-right">{event.usdPnl === undefined ? "-" : formatUSD(event.usdPnl)}</td>
                  <td className="numeric-input py-1 pr-2 text-right">{event.sharesChange ?? "-"}</td>
                  <td className="py-1 pr-2">{phaseLabels[event.phaseAfter]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function PhaseStepper({ route, currentPhase }: { route: WheelPhase[]; currentPhase: WheelPhase }) {
  const currentIndex = route.indexOf(currentPhase);
  return (
    <div className="mt-3 grid gap-2 sm:grid-cols-5">
      {route.map((phase, index) => {
        const state = index < currentIndex ? "済" : index === currentIndex ? "現在" : "未";
        const className =
          index < currentIndex
            ? "border-emerald-300 bg-emerald-50 text-emerald-800"
            : index === currentIndex
              ? phase.startsWith("p_")
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-sky-300 bg-sky-50 text-sky-800"
              : "border-slate-200 bg-slate-50 text-slate-500";
        return (
          <div key={phase} className={`rounded-md border px-2 py-2 text-center ${className}`}>
            <div className="text-xs font-bold">{phaseLabels[phase]}</div>
            <div className="mt-1 text-[11px] font-semibold">{state}</div>
          </div>
        );
      })}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="numeric-input font-bold text-slate-950">{value}</div>
    </div>
  );
}

function nextActionLabel(phase: WheelPhase): string {
  if (phase === "p_assigned_stock" || phase === "p_to_n_transfer_pending") return "P→N移管を確認";
  if (phase === "n_stock_holding") return "C売り候補を確認";
  if (phase === "n_covered_call") return "満期保有か買戻し";
  if (phase === "n_short_put") return "満期保有、買戻し、または権利行使時の株式取得";
  if (phase === "p_short_put") return "権利行使時の資金確認";
  if (phase === "n_called_away") return "N現金待機へ戻す";
  return "次のP売り候補を確認";
}

function currentAccountStatusLabel(phase: WheelPhase): string {
  if (phase === "p_short_put") return "現在: P口座でプット売り中 / N口座合流前";
  if (phase === "p_assigned_stock") return "現在: P口座で株式取得済み / N口座合流前";
  if (phase === "p_to_n_transfer_pending") return "現在: P口座 / N口座へ移管待ち";
  if (phase === "n_short_put") return "現在: N口座プット売り中 / 満期・買戻し・権利行使確認";
  if (phase === "n_called_away") return "現在: N口座株式売却済み / N現金待機へ";
  if (phase === "n_cash") return "現在: N現金待機";
  if (phase.startsWith("n_")) return "現在: N口座ホイール";
  return "現在: サイクル終了";
}
