import { describe, expect, it } from "vitest";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import type { WheelCycle } from "@/types/domain";
import { resolveCurrentStockWheel } from "./currentStockWheel";

const stock={id:"anon-stock",positionId:"anon-position",accountKey:"anon-account",accountAssignment:"N",environment:"live",kind:"stock",assetType:"Stock",side:"long",symbol:"TEST",stockIdentityStatus:"verified",uic:123,currency:"USD",quantity:100,averageOpenPrice:42,fetchedAt:"2026-12-07T08:00:00Z",missingFields:[]} as SaxoApiPositionSnapshot;
describe("current stock wheel registration safety",()=>{
  it("accepts only complete, uniquely identified N/USD stock with an observed cost",()=>{
    expect(resolveCurrentStockWheel(stock,[stock],"complete",true,[]).kind).toBe("new");
    for(const patch of [{side:"short"},{accountAssignment:"P"},{assetType:"StockOption"},{stockIdentityStatus:"conflict"},{currency:"JPY"},{specificationConflicts:["currency"]},{quantity:0},{averageOpenPrice:undefined},{fetchedAt:"bad"}]){
      const p={...stock,...patch} as SaxoApiPositionSnapshot; expect(resolveCurrentStockWheel(p,[p],"complete",true,[]).kind).toBe("blocked");
    }
    expect(resolveCurrentStockWheel(stock,[stock,stock],"complete",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[{...stock,quantity:90}],"complete",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[{...stock,averageOpenPrice:43}],"complete",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[{...stock,fetchedAt:"2026-12-07T08:01:00Z"}],"complete",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[stock,{...stock,uic:124,positionId:"other"}],"complete",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[stock,{...stock,uic:124,positionId:"other",accountAssignment:"P"}],"complete",true,[]).kind).toBe("new");
    expect(resolveCurrentStockWheel(stock,[stock],"partial",true,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[stock],"complete",false,[]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[stock],"complete",true,[{ticker:"TEST",currentAccountCode:"N",currentShares:0,currentPhase:"n_short_put"} as WheelCycle]).kind).toBe("blocked");
    expect(resolveCurrentStockWheel(stock,[stock],"complete",true,[{ticker:"TEST",currentAccountCode:"N",currentShares:0,currentPhase:"n_called_away"} as WheelCycle]).kind).toBe("new");
  });
});
