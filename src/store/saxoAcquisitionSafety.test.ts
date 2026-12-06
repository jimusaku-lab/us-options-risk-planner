import { afterEach, expect, it, vi } from "vitest";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import { packStrategyEnvelope, useOptionsStore } from "./useOptionsStore";

afterEach(() => { vi.restoreAllMocks(); });
it("keeps pending state and the persisted envelope when storage fails", () => {
  const sim = { ...sampleAmznSimulation, id: "fixture", ticker: "TEST", status: "open" as const, stockPosition: null, stockAcquisition: { enabled: true, source: "saxo_history" as const, confirmationStatus: "pending" as const, shares: 100, priceUSD: 50, acquisitionDate: "2026-12-18", accountEnvironment: "PROD_N_USD_SETTLEMENT" as const } };
  useOptionsStore.setState({ activeWorkspace: "live", simulations: [sim], simulationsByWorkspace: { demo: [], live: [sim] } });
  const state = useOptionsStore.getState();
  localStorage.setItem("us-options-simulations-v2", JSON.stringify(packStrategyEnvelope(state.simulationsByWorkspace, state.strategyLedgersByWorkspace)));
  const before = localStorage.getItem("us-options-simulations-v2");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("quota", "QuotaExceededError"); });
  expect(state.commitSaxoAcquisition("live", sim, { ...sim, status: "assigned" }).ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(before);
  expect(useOptionsStore.getState().simulations[0].status).toBe("open");
});
it("rejects a changed persisted envelope before writing", () => {
  const sim = { ...sampleAmznSimulation, id: "fixture-other", ticker: "TEST" };
  useOptionsStore.setState({ activeWorkspace: "live", simulations: [sim], simulationsByWorkspace: { demo: [], live: [sim] } });
  const state = useOptionsStore.getState();
  const external = JSON.stringify(packStrategyEnvelope({ demo: [sim], live: [sim] }, state.strategyLedgersByWorkspace));
  localStorage.setItem("us-options-simulations-v2", external);
  expect(state.commitSaxoAcquisition("live", sim, sim).ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(external);
});
it("writes an unconfirmed position observation atomically and rejects duplicate or failed writes", () => {
  const base = { ...sampleAmznSimulation, id: "observation", ticker: "TEST", strategyType: "synthetic_forward" as const, status: "open" as const, saxoSyntheticImport: { source: "Saxo.PositionView" as const, positionAsOf: "2026-12-01T00:00:00Z", accountingStatus: "unmatched" as const }, optionEntryExecutions: [], optionCloseExecutions: [] };
  useOptionsStore.setState({ activeWorkspace: "live", simulations: [], simulationsByWorkspace: { demo: [], live: [] } });
  const state = useOptionsStore.getState();
  localStorage.setItem("us-options-simulations-v2", JSON.stringify(packStrategyEnvelope(state.simulationsByWorkspace, state.strategyLedgersByWorkspace)));
  expect(state.commitSaxoSyntheticPosition("live", base).ok).toBe(true);
  const saved = localStorage.getItem("us-options-simulations-v2");
  expect(JSON.parse(saved!).live[0].saxoSyntheticImport.accountingStatus).toBe("unmatched");
  expect(useOptionsStore.getState().commitSaxoSyntheticPosition("live", base).ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(saved);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("quota", "QuotaExceededError"); });
  expect(useOptionsStore.getState().commitSaxoSyntheticPosition("live", { ...base, id: "another" }).ok).toBe(false);
  expect(localStorage.getItem("us-options-simulations-v2")).toBe(saved);
});
