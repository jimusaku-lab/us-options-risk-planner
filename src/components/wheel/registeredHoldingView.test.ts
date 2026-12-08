import { describe, expect, it } from "vitest";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import type { WheelCycle } from "@/types/domain";
import { findRegisteredHolding } from "./registeredHoldingView";

const position={id:"a",positionId:"p",accountKey:"a",accountAssignment:"N",environment:"live",kind:"stock",assetType:"Stock",side:"long",symbol:"TEST",stockIdentityStatus:"verified",uic:1,currency:"USD",quantity:100,averageOpenPrice:50,fetchedAt:"2026-01-01T00:00:00Z",missingFields:[]} as SaxoApiPositionSnapshot;
const cycle={id:"cycle",ticker:"TEST",currentAccountCode:"N",currentPhase:"n_stock_holding",currentShares:100,averageCostUSD:50,openingStockBalance:{source:"saxo_current_position",environment:"live",accountKey:"a",uic:1,positionId:"p",observedAt:"2026-01-01T00:00:00Z",registeredAt:"2026-01-01T01:00:00Z",shares:100,averageCostUSD:50,priorHistory:"unreconciled"}} as WheelCycle;
describe("registered current holding view",()=>{
 it("requires a unique exact N stock observation and opening balance",()=>{
  expect(findRegisteredHolding(position,[position],"complete",true,[cycle])?.id).toBe("cycle");
  for(const patch of [{accountAssignment:"P"},{accountKey:"b"},{uic:2},{quantity:90},{averageOpenPrice:51},{symbol:"OTHER"},{side:"short"},{currency:"JPY"}]){const other={...position,...patch} as SaxoApiPositionSnapshot;expect(findRegisteredHolding(other,[other],"complete",true,[cycle])).toBeUndefined();}
  expect(findRegisteredHolding(position,[position],"partial",true,[cycle])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",false,[cycle])).toBeUndefined();
  expect(findRegisteredHolding(position,[position,position],"complete",true,[cycle])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[cycle,{...cycle,id:"duplicate"}])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[cycle,{...cycle,id:"invalid",openingStockBalance:{...cycle.openingStockBalance!,shares:0}}])).toBeUndefined();
  expect(findRegisteredHolding({...position,fetchedAt:""},[{...position,fetchedAt:""}],"complete",true,[cycle])).toBeUndefined();
  expect(findRegisteredHolding(position,[position,{...position,positionId:"other",uic:2}],"complete",true,[cycle])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[{...cycle,ticker:"OTHER"}])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[{...cycle,currentShares:99}])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[{...cycle,openingStockBalance:{...cycle.openingStockBalance!,averageCostUSD:51}}])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[cycle,{...cycle,id:"other-active",openingStockBalance:undefined}])).toBeUndefined();
  expect(findRegisteredHolding(position,[position],"complete",true,[])).toBeUndefined();
 });
});
