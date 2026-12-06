import { expect, it } from "vitest";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import { resolveSyntheticPositionDates } from "./syntheticPositionDates";

it("separates unknown opening dates from an invalid expiry and never falls back to stored dte", () => {
  const leg = sampleAmznSimulation.optionLegs[0];
  const simulation = { ...sampleAmznSimulation, ticker: "TEST", strategyType: "synthetic_forward" as const, entryDate: "", expiryDate: "2027-12-18", dte: 300, optionLegs: [{ ...leg, id: "one", expiryDate: "2027-12-18" }, { ...leg, id: "two", expiryDate: "2027-12-18" }], optionEntryExecutions: [] };
  expect(resolveSyntheticPositionDates(simulation, "2026-12-01").status).toBe("missing_entry_date");
  expect(resolveSyntheticPositionDates({ ...simulation, expiryDate: "2027-99-99" }, "2026-12-01").status).toBe("invalid_expiry");
  expect(resolveSyntheticPositionDates({ ...simulation, entryDate: "2026-12-01" }, "2026-12-01").dte).toBe(382);
});
