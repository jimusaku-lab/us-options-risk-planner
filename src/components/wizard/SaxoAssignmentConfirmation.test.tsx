import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SimulationEditor } from "./SimulationEditor";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import type { TradeSimulation } from "@/types/domain";
import { getWorkflowTasks } from "@/domain/workflowTasks";
import { getSaxoHistoryCandidateKeys, type SaxoHistoryDiscoveryItem } from "@/features/saxo/saxoAccountSync";
import { canConfirmOwnerAssignment } from "@/domain/ownerAssignment";
import { exportWorkspaceJson, parseWorkspaceJson } from "@/lib/export";

const option={id:"fixture-option",kind:"trade",accountCode:"N",symbol:"TEST",assetType:"StockOption",optionType:"put",strike:50,expiry:"2026-12-18",quantity:1,contractSize:100,contractSizeSource:"InstrumentDetails.ContractSize",buySell:"buy",openClose:"close",price:0,tradeDate:"2026-12-18"} as SaxoHistoryDiscoveryItem;
const stock={id:"fixture-stock",kind:"trade",accountCode:"N",symbol:"TEST",assetType:"Stock",currency:"USD",quantity:100,buySell:"buy",price:50,tradeDate:"2026-12-19"} as SaxoHistoryDiscoveryItem;
const evidence=[option,stock];

afterEach(cleanup);
function fixture():TradeSimulation {
  return {...sampleAmznSimulation,id:"test",ticker:"TEST",name:"TEST",status:"open",strategyType:"short_put",accountCode:"N",accountEnvironment:"PROD_N_USD_SETTLEMENT",accountCurrency:"USD",stockPosition:null,optionLegs:[{id:"p",type:"put",side:"sell",strikeUSD:50,premiumUSD:2,quantity:1,contractSize:100,expiryDate:"2026-12-18"}],stockAcquisition:{enabled:true,source:"saxo_history",sourceCandidateId:getSaxoHistoryCandidateKeys(option)[0],sourceStockCandidateId:getSaxoHistoryCandidateKeys(stock)[0],confirmationStatus:"pending",acquisitionDate:"2026-12-19",shares:100,priceUSD:50,accountEnvironment:"PROD_N_USD_SETTLEMENT"}};
}
it("closing the pending candidate does not confirm or alter the position",()=>{
  const onChange=vi.fn(),onClose=vi.fn();
  render(<SimulationEditor simulation={fixture()} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={onChange} onCloseEditor={onClose}/>);
  fireEvent.click(screen.getByRole("button",{name:"入力欄を閉じて俯瞰へ戻る"}));
  expect(onChange).not.toHaveBeenCalled();expect(onClose).toHaveBeenCalledOnce();
});
it("explicit confirmation saves status, holding and confirmed state atomically",()=>{
  const onChange=vi.fn(), save=vi.fn((_expected:TradeSimulation, _next:TradeSimulation)=>({ok:true}));
  render(<SimulationEditor simulation={fixture()} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={onChange} onConfirmSaxoAcquisition={save} saxoHistoryCandidates={evidence}/>);
  fireEvent.click(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"}));
  expect(onChange).not.toHaveBeenCalled();
  expect(save.mock.calls[0][1]).toMatchObject({status:"assigned",stockPosition:{shares:100,averageCostUSD:50},stockAcquisition:{confirmationStatus:"confirmed"}});
});
it("blocks formal saving when the existing stock holding conflicts",()=>{
  const sim=fixture();sim.stockPosition={shares:50,averageCostUSD:50,denominatorPriceMode:"current_price"};
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()}/>);
  expect(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"})).toBeDisabled();
});
it("shows failed save and leaves the candidate pending",()=>{
  const onChange=vi.fn();
  render(<SimulationEditor simulation={fixture()} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={onChange} onConfirmSaxoAcquisition={()=>({ok:false,reason:"保存に失敗しました。確認待ちのままです。"})} saxoHistoryCandidates={evidence}/>);
  fireEvent.click(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"}));
  expect(screen.getByRole("alert")).toHaveTextContent("保存に失敗");
  expect(onChange).not.toHaveBeenCalled();
});
it("keeps a legacy assigned pending record unconfirmed until explicit review",()=>{
  const sim=fixture();sim.status="assigned";sim.stockPosition={shares:100,averageCostUSD:50,denominatorPriceMode:"current_price"};
  expect(getWorkflowTasks(sim)[0]).toMatchObject({label:"権利行使・取得の正式確認待ち",targetAnchor:"stock-acquisition"});
  const onChange=vi.fn(), onClose=vi.fn(), save=vi.fn((_expected:TradeSimulation, _next:TradeSimulation)=>({ok:true}));
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={onChange} onCloseEditor={onClose} onConfirmSaxoAcquisition={save} saxoHistoryCandidates={evidence}/>);
  fireEvent.click(screen.getByRole("button",{name:"入力欄を閉じて俯瞰へ戻る"}));expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"}));
  expect(save.mock.calls[0][1]).toMatchObject({status:"assigned",stockAcquisition:{confirmationStatus:"confirmed",historyRelationshipSource:"user_confirmed"}});
});
it("does not confirm legacy pending without matching direct stock evidence",()=>{
  const sim=fixture();sim.status="assigned";sim.stockPosition={shares:100,averageCostUSD:50,denominatorPriceMode:"current_price"};
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()} saxoHistoryCandidates={[option]}/>);
  expect(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"})).toBeDisabled();
  expect(screen.getByText(/直接の取得履歴を再確認できません/)).toBeInTheDocument();
});
it("allows explicit owner confirmation without API history while keeping the API gate closed",()=>{
  const sim=fixture();sim.status="assigned";sim.stockPosition={shares:100,averageCostUSD:50,denominatorPriceMode:"current_price"};sim.stockAcquisition!.commissionUSD=1;
  const save=vi.fn((_expected:TradeSimulation,_next:TradeSimulation)=>({ok:true}));
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()} onConfirmOwnerAcquisition={save}/>);
  expect(screen.getByRole("button",{name:"内容を確認して権利行使・株式取得を正式保存"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"本人確認で取得済みにする"}));
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][1].stockAcquisition).toEqual({...sim.stockAcquisition,confirmationStatus:"confirmed",historyRelationshipSource:"user_confirmed"});
  expect(save.mock.calls[0][1].stockPosition).toEqual(sim.stockPosition);
});
it("blocks owner confirmation for contradictory quantities",()=>{
  const sim=fixture();sim.status="assigned";sim.stockPosition={shares:99,averageCostUSD:50,denominatorPriceMode:"current_price"};
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()} onConfirmOwnerAcquisition={()=>({ok:true})}/>);
  expect(screen.getByRole("button",{name:"本人確認で取得済みにする"})).toBeDisabled();
});
it("keeps missing fee missing and rejects inconsistent contract values without guessing",()=>{
  const sim=fixture();expect(canConfirmOwnerAssignment(sim)).toBe(true);
  sim.stockAcquisition!.commissionUSD=1;expect(canConfirmOwnerAssignment(sim)).toBe(true);
  sim.stockAcquisition!.commissionUSD=-1;expect(canConfirmOwnerAssignment(sim)).toBe(false);
  sim.stockAcquisition!.commissionUSD=1;
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],strikeUSD:49}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],quantity:2}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],contractSize:undefined}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[sim.optionLegs[0],{...sim.optionLegs[0],id:"c",type:"call"}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,strategyType:"synthetic_forward"})).toBe(false);
});
it("confirms an assigned legacy holding with no stored multiplier without filling it",()=>{
  const sim=fixture();sim.status="assigned";sim.optionLegs[0].contractSize=undefined;sim.stockPosition={shares:100,averageCostUSD:50,denominatorPriceMode:"current_price"};
  const save=vi.fn((_expected:TradeSimulation,_next:TradeSimulation)=>({ok:true}));
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()} onConfirmOwnerAcquisition={save}/>);
  fireEvent.click(screen.getByRole("button",{name:"本人確認で取得済みにする"}));
  expect(save).toHaveBeenCalledOnce();expect(save.mock.calls[0][1].optionLegs[0].contractSize).toBeUndefined();
  expect(save.mock.calls[0][1].stockAcquisition).toEqual({...sim.stockAcquisition,confirmationStatus:"confirmed",historyRelationshipSource:"user_confirmed"});
});
it("rejects invalid explicit multipliers and missing multiplier without a saved holding",()=>{
  const sim=fixture();sim.status="assigned";sim.stockPosition={shares:100,averageCostUSD:50,denominatorPriceMode:"current_price"};
  for(const size of [0,-1,50,NaN])expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],contractSize:size}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,stockPosition:null,optionLegs:[{...sim.optionLegs[0],contractSize:undefined}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],contractSize:undefined,quantity:1.5}]})).toBe(false);
  expect(canConfirmOwnerAssignment({...sim,optionLegs:[{...sim.optionLegs[0],contractSize:undefined,quantity:3}]})).toBe(false);
});
it("shows the specific conflicting holding reason",()=>{
  const sim=fixture();sim.status="assigned";sim.optionLegs[0].contractSize=undefined;sim.stockPosition={shares:99,averageCostUSD:50,denominatorPriceMode:"current_price"};
  render(<SimulationEditor simulation={sim} workspace="live" canUseExternalQuotes={false} externalQuoteModeLabel="" onChange={vi.fn()} onConfirmOwnerAcquisition={()=>({ok:true})}/>);
  expect(screen.getByRole("button",{name:"本人確認で取得済みにする"})).toBeDisabled();
  expect(screen.getByText("保存済み株式の株数または平均単価が取得記録と一致しません。")).toBeInTheDocument();
});
it("preserves confirmed owner provenance through formal JSON",()=>{
  const sim=fixture();sim.stockAcquisition={...sim.stockAcquisition!,confirmationStatus:"confirmed",historyRelationshipSource:"user_confirmed"};
  const text=exportWorkspaceJson({workspace:"live",simulations:[sim],exportedAt:"2026-12-08T00:00:00Z"});
  expect(parseWorkspaceJson(text).simulations[0].stockAcquisition).toEqual(sim.stockAcquisition);
});
