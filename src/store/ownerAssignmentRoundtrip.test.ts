import { beforeEach, expect, it, vi } from "vitest";
import { exportWorkspaceJson, parseWorkspaceJson } from "@/lib/export";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import type { TradeSimulation } from "@/types/domain";

beforeEach(()=>{ localStorage.clear();vi.resetModules(); });
it("retains owner confirmation and unknown costs across formal import and reload",async()=>{
  const sim:TradeSimulation={...sampleAmznSimulation,id:"anonymous-owner",status:"assigned",stockAcquisition:{enabled:true,source:"saxo_history",confirmationStatus:"confirmed",historyRelationshipSource:"user_confirmed",acquisitionDate:"2026-12-01",shares:100,priceUSD:50,accountEnvironment:"PROD_N_USD_SETTLEMENT"}};
  const json=exportWorkspaceJson({workspace:"live",simulations:[sim],exportedAt:"2026-12-08T00:00:00Z"});
  const first=await import("./useOptionsStore");first.useOptionsStore.getState().switchWorkspace("demo");
  first.useOptionsStore.getState().replaceWorkspaceData(parseWorkspaceJson(json));
  expect(first.useOptionsStore.getState().simulations[0].stockAcquisition).toEqual(sim.stockAcquisition);
  vi.resetModules();const reload=await import("./useOptionsStore");reload.useOptionsStore.getState().switchWorkspace("demo");
  expect(reload.useOptionsStore.getState().simulations[0].stockAcquisition).toEqual(sim.stockAcquisition);
});
