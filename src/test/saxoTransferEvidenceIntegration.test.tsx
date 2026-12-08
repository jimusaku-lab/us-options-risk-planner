import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { packStrategyEnvelope, useOptionsStore } from "@/store/useOptionsStore";
import App from "@/App";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import type { SaxoHistoryDiscoveryItem } from "@/features/saxo/saxoAccountSync";
import { ownerConfirmedAssignment } from "@/domain/ownerAssignment";

let onTransfer: ((position:SaxoApiPositionSnapshot, id?:string)=>boolean|void) | undefined;
let onAssignment: ((item:SaxoHistoryDiscoveryItem, stock:SaxoHistoryDiscoveryItem)=>unknown) | undefined;
let onHistory: ((items:SaxoHistoryDiscoveryItem[])=>void) | undefined;
vi.mock("@/features/saxo/SaxoReadOnlyPanel", () => ({
  SaxoReadOnlyPanel: (props: {onCreateStockTransferFromPosition?: typeof onTransfer; onCreateAssignmentDraft?:typeof onAssignment; onHistoryCandidatesChange?:typeof onHistory}) => {
    onTransfer = props.onCreateStockTransferFromPosition;
    onAssignment = props.onCreateAssignmentDraft;
    onHistory = props.onHistoryCandidatesChange;
    return null;
  },
}));
vi.mock("@/components/results/Charts", () => ({ DenominatorChart: () => null, PayoffChart: () => null }));
vi.mock("@/components/dashboard/YearlyPerformanceSummaryCard", () => ({ YearlyPerformanceSummaryCard: () => null }));
const original = useOptionsStore.getState();
afterEach(() => { cleanup(); useOptionsStore.setState(original); vi.restoreAllMocks(); vi.unstubAllGlobals(); onTransfer=undefined; onAssignment=undefined; onHistory=undefined; });

it("rejects every Saxo-derived transfer at the App save boundary, including selected IDs", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ok:false,status:503,json:async()=>({})})));
  render(<App />);
  await waitFor(() => expect(onTransfer).toBeDefined());
  const before=useOptionsStore.getState();
  const p={id:"stock",accountKey:"anonymous",uic:1234,kind:"stock",side:"long",accountAssignment:"N",symbol:"ABC",quantity:100,averageOpenPrice:50,stockIdentityStatus:"verified",fetchedAt:"2026-01-01T00:00:00Z",missingFields:[]} as SaxoApiPositionSnapshot;
  expect(onTransfer!(p,"selected-source")).toBe(false);
  expect(onTransfer!(p,"wrong-source")).toBe(false);
  const after=useOptionsStore.getState();
  expect(after.simulationsByWorkspace).toEqual(before.simulationsByWorkspace);
  expect(after.stockTransfersByWorkspace).toEqual(before.stockTransfersByWorkspace);
  expect(after.wheelCyclesByWorkspace).toEqual(before.wheelCyclesByWorkspace);
  expect(after.wheelEventsByWorkspace).toEqual(before.wheelEventsByWorkspace);
  expect(after.accountInputsByWorkspace).toEqual(before.accountInputsByWorkspace);
});

it("keeps parent open and stock absent when a Saxo assignment is only a pending draft", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ok:false,status:503,json:async()=>({})})));
  const sim = {...sampleAmznSimulation,id:"anonymous-put",name:"TEST",ticker:"TEST",status:"open" as const,strategyType:"short_put" as const,accountCode:"N" as const,accountCurrency:"USD" as const,accountEnvironment:"PROD_N_USD_SETTLEMENT" as const,stockPosition:null,optionLegs:[{id:"leg",type:"put" as const,side:"sell" as const,strikeUSD:50,premiumUSD:2,quantity:1,expiryDate:"2026-12-18"}]};
  useOptionsStore.setState({activeWorkspace:"live",simulations:[sim],simulationsByWorkspace:{demo:[],live:[sim]}});
  localStorage.setItem("us-options-simulations-v2",JSON.stringify(packStrategyEnvelope(useOptionsStore.getState().simulationsByWorkspace,useOptionsStore.getState().strategyLedgersByWorkspace)));
  render(<App />); await waitFor(()=>expect(onAssignment).toBeDefined());
  const option={id:"assignment",kind:"trade",accountCode:"N",symbol:"TEST",assetType:"StockOption",optionType:"put",strike:50,expiry:"2026-12-18",quantity:1,contractSize:100,contractSizeSource:"InstrumentDetails.ContractSize",buySell:"buy",openClose:"close",price:0,tradeDate:"2026-12-18"} as SaxoHistoryDiscoveryItem;
  const stock={id:"stock",kind:"trade",accountCode:"N",symbol:"TEST",assetType:"Stock",currency:"USD",quantity:100,buySell:"buy",price:50,tradeDate:"2026-12-18"} as SaxoHistoryDiscoveryItem;
  act(()=>{onHistory!([option,stock])});
  act(()=>{onAssignment!(option,stock)});
  const result=useOptionsStore.getState().simulations.find(s=>s.id==="anonymous-put")!;
  expect(result.stockAcquisition?.confirmationStatus).toBe("pending");
  expect(result.status).toBe("open");
  expect(result.stockPosition).toBeNull();
});

it("keeps both persisted and in-memory data unchanged when Saxo confirmation storage fails", () => {
  const sim = {...sampleAmznSimulation,id:"quota-test",status:"open" as const,stockPosition:null,stockAcquisition:{enabled:true,source:"saxo_history" as const,confirmationStatus:"pending" as const,shares:100,priceUSD:50,acquisitionDate:"2026-12-18",accountEnvironment:"PROD_N_USD_SETTLEMENT" as const}};
  useOptionsStore.setState({activeWorkspace:"live",simulations:[sim],simulationsByWorkspace:{demo:[],live:[sim]}});
  localStorage.setItem("us-options-simulations-v2",JSON.stringify(packStrategyEnvelope(useOptionsStore.getState().simulationsByWorkspace,useOptionsStore.getState().strategyLedgersByWorkspace)));
  const before=JSON.stringify(useOptionsStore.getState().simulationsByWorkspace);
  const persisted=JSON.stringify(localStorage);
  const spy=vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new DOMException("quota", "QuotaExceededError")});
  const result=useOptionsStore.getState().commitSaxoAcquisition("live",sim,{...sim,status:"assigned",stockAcquisition:{...sim.stockAcquisition,confirmationStatus:"confirmed"}});
  expect(result.ok).toBe(false);
  expect(JSON.stringify(useOptionsStore.getState().simulationsByWorkspace)).toBe(before);
  expect(JSON.stringify(localStorage)).toBe(persisted);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(useOptionsStore.getState().commitSaxoAcquisition("demo",sim,sim).ok).toBe(false);
  expect(spy).toHaveBeenCalledTimes(1);
});
it("rejects an external persisted update before making any assignment write",()=>{
  const sim={...sampleAmznSimulation,id:"external-test"};
  useOptionsStore.setState({activeWorkspace:"live",simulations:[sim],simulationsByWorkspace:{demo:[],live:[sim]}});
  const external=packStrategyEnvelope({demo:[sampleAmznSimulation],live:[sim]},useOptionsStore.getState().strategyLedgersByWorkspace);
  localStorage.setItem("us-options-simulations-v2",JSON.stringify(external));
  const before=localStorage.getItem("us-options-simulations-v2");
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,sim).ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);
});
it("checkpoints and confirms only the chosen owner-reviewed record",()=>{
  const sim={...sampleAmznSimulation,id:"owner",ticker:"TEST",status:"assigned" as const,strategyType:"short_put" as const,accountCode:"N" as const,accountCurrency:"USD" as const,accountEnvironment:"PROD_N_USD_SETTLEMENT" as const,stockPosition:{shares:100,averageCostUSD:50,denominatorPriceMode:"current_price" as const},optionLegs:[{id:"p",type:"put" as const,side:"sell" as const,strikeUSD:50,premiumUSD:2,quantity:1,contractSize:100,expiryDate:"2026-12-18"}],stockAcquisition:{enabled:true,source:"saxo_history" as const,confirmationStatus:"pending" as const,commissionUSD:1,shares:100,priceUSD:50,acquisitionDate:"2026-12-18",accountEnvironment:"PROD_N_USD_SETTLEMENT" as const,sourceCandidateId:"test-option",sourceStockCandidateId:"test-stock"}};
  const envelope={demo:[sampleAmznSimulation],live:[sim]};
  useOptionsStore.setState({activeWorkspace:"live",simulations:[sim],simulationsByWorkspace:envelope});
  const before=JSON.stringify(packStrategyEnvelope(envelope,useOptionsStore.getState().strategyLedgersByWorkspace));localStorage.setItem("us-options-simulations-v2",before);localStorage.setItem("us-options-active-workspace",JSON.stringify("live"));
  const next=ownerConfirmedAssignment(sim)!;
  localStorage.setItem("us-options-active-workspace",JSON.stringify("demo"));
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,next,"owner_confirmed").ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);
  localStorage.setItem("us-options-active-workspace",JSON.stringify("live"));
  const realSet=Storage.prototype.setItem;
  const race=vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){
    realSet.call(this,key,value);
    if(key==="us-options-owner-assignment-checkpoint-v1") realSet.call(this,"us-options-active-workspace",JSON.stringify("demo"));
  });
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,next,"owner_confirmed").ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);
  race.mockRestore();localStorage.setItem("us-options-active-workspace",JSON.stringify("live"));
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,next,"owner_confirmed").ok).toBe(true);
  const checkpoints=JSON.parse(localStorage.getItem("us-options-owner-assignment-checkpoint-v1")!);
  expect(checkpoints.at(-1).simulationsRaw).toBe(before);
  expect(useOptionsStore.getState().simulationsByWorkspace.demo).toEqual(envelope.demo);
  expect(useOptionsStore.getState().simulations[0].stockAcquisition).toEqual(next.stockAcquisition);
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,next,"owner_confirmed").ok).toBe(false);
});
it("does not change the simulation when owner checkpoint storage fails",()=>{
  const sim={...sampleAmznSimulation,id:"owner-fail",ticker:"TEST",status:"open" as const,strategyType:"short_put" as const,accountCode:"N" as const,accountCurrency:"USD" as const,accountEnvironment:"PROD_N_USD_SETTLEMENT" as const,stockPosition:null,optionLegs:[{id:"p",type:"put" as const,side:"sell" as const,strikeUSD:50,premiumUSD:2,quantity:1,contractSize:100,expiryDate:"2026-12-18"}],stockAcquisition:{enabled:true,source:"saxo_history" as const,confirmationStatus:"pending" as const,commissionUSD:1,shares:100,priceUSD:50,acquisitionDate:"2026-12-18",accountEnvironment:"PROD_N_USD_SETTLEMENT" as const}};
  const envelope={demo:[],live:[sim]};useOptionsStore.setState({activeWorkspace:"live",simulations:[sim],simulationsByWorkspace:envelope});const before=JSON.stringify(packStrategyEnvelope(envelope,useOptionsStore.getState().strategyLedgersByWorkspace));localStorage.setItem("us-options-simulations-v2",before);localStorage.setItem("us-options-active-workspace",JSON.stringify("live"));
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new DOMException("quota","QuotaExceededError")});
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,ownerConfirmedAssignment(sim)!,"owner_confirmed").ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);expect(useOptionsStore.getState().simulations[0]).toEqual(sim);
  vi.restoreAllMocks();
  const realSet=Storage.prototype.setItem;
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,key,value){if(key==="us-options-simulations-v2")throw new DOMException("quota","QuotaExceededError");return realSet.call(this,key,value)});
  expect(useOptionsStore.getState().commitSaxoAcquisition("live",sim,ownerConfirmedAssignment(sim)!,"owner_confirmed").ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);expect(useOptionsStore.getState().simulations[0]).toEqual(sim);
});
