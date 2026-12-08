import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { reconcileWheelDerivedState } from "@/domain/wheelReconciliation";
import { exportWorkspaceJson, parseWorkspaceJson } from "@/lib/export";

const stock={id:"anon-stock",positionId:"anon-position",accountKey:"anon-account",accountAssignment:"N",environment:"live",kind:"stock",assetType:"Stock",side:"long",symbol:"TEST",stockIdentityStatus:"verified",uic:123,currency:"USD",quantity:100,averageOpenPrice:42,fetchedAt:"2026-12-07T08:00:00Z",missingFields:[]} as SaxoApiPositionSnapshot;
const wheelKey="us-options-wheel-cycles-v2", checkpoint="us-options-wheel-opening-checkpoint-v1";
beforeEach(()=>{localStorage.clear();vi.resetModules();});
describe("current stock registration",()=>{
  it("checkpoints then commits once; reconciliation and JSON preserve its opening evidence",async()=>{
    const {useOptionsStore}=await import("./useOptionsStore");useOptionsStore.getState().switchWorkspace("live");
    const result=useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true);
    expect(result.ok).toBe(true);const c=useOptionsStore.getState().wheelCycles.find(c=>c.id===result.cycleId)!;
    expect(c).toMatchObject({ticker:"TEST",currentPhase:"n_stock_holding",currentShares:100,averageCostUSD:42,openingStockBalance:{source:"saxo_current_position",priorHistory:"unreconciled"}});
    expect(JSON.parse(localStorage.getItem(checkpoint)!).length).toBe(1);
    expect(JSON.parse(localStorage.getItem(checkpoint)!)[0]).toMatchObject({wheelPresent:false,wheelRaw:null});
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true)).toMatchObject({ok:true,existing:true,cycleId:c.id});
    const reconciled=reconcileWheelDerivedState({cycles:[c],events:[],simulations:[],workspace:"live"});expect(reconciled.cycles).toHaveLength(1);expect(reconciled.cycles[0].openingStockBalance).toEqual(c.openingStockBalance);
    const exported=exportWorkspaceJson({workspace:"live",simulations:[],wheelCycles:[c],exportedAt:"2026-12-07T08:00:00Z"});expect(parseWorkspaceJson(exported).wheelCycles?.[0].openingStockBalance).toEqual(c.openingStockBalance);
    useOptionsStore.getState().switchWorkspace("demo");useOptionsStore.getState().replaceWorkspaceData(parseWorkspaceJson(exported));
    expect(useOptionsStore.getState().wheelCycles[0].openingStockBalance).toEqual(c.openingStockBalance);
    vi.resetModules();const reloaded=await import("./useOptionsStore");reloaded.useOptionsStore.getState().switchWorkspace("demo");
    expect(reloaded.useOptionsStore.getState().wheelCycles[0].openingStockBalance).toEqual(c.openingStockBalance);
    expect(reloaded.useOptionsStore.getState().wheelCyclesByWorkspace.live.find(x=>x.id===c.id)?.openingStockBalance).toEqual(c.openingStockBalance);
  });
  it("does not mutate the wheel when checkpoint or final commit fails",async()=>{
    const {useOptionsStore}=await import("./useOptionsStore");useOptionsStore.getState().switchWorkspace("live");const before=JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace), persistedBefore=localStorage.getItem(wheelKey);
    const original=Storage.prototype.setItem;const spy=vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){if(k===checkpoint)throw new Error("quota");return original.call(this,k,v);});
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true).ok).toBe(false);expect(JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace)).toBe(before);expect(localStorage.getItem(wheelKey)).toBe(persistedBefore);spy.mockRestore();
    const spy2=vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(this:Storage,k,v){if(k===wheelKey)throw new Error("quota");return original.call(this,k,v);});
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true).ok).toBe(false);expect(JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace)).toBe(before);expect(localStorage.getItem(wheelKey)).toBe(persistedBefore);spy2.mockRestore();
  });
  it("rejects external envelope drift without changing it",async()=>{
    const {useOptionsStore}=await import("./useOptionsStore");useOptionsStore.getState().switchWorkspace("live");localStorage.setItem(wheelKey,JSON.stringify({demo:[],live:[{id:"external"}]}));const before=localStorage.getItem(wheelKey);
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true).ok).toBe(false);expect(localStorage.getItem(wheelKey)).toBe(before);
  });
  it("does not register while DEMO is active",async()=>{
    const {useOptionsStore}=await import("./useOptionsStore");useOptionsStore.getState().switchWorkspace("demo");const before=JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace);
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true).ok).toBe(false);expect(JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace)).toBe(before);expect(localStorage.getItem(checkpoint)).toBeNull();
  });
  it("rejects an externally changed active workspace",async()=>{
    const {useOptionsStore}=await import("./useOptionsStore");useOptionsStore.getState().switchWorkspace("live");localStorage.setItem("us-options-active-workspace",JSON.stringify("demo"));const before=JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace);
    expect(useOptionsStore.getState().registerCurrentStockWheel(stock,[stock],"complete",true).ok).toBe(false);expect(JSON.stringify(useOptionsStore.getState().wheelCyclesByWorkspace)).toBe(before);expect(localStorage.getItem(checkpoint)).toBeNull();
  });
});
