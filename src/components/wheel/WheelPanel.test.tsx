import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import type { TradeSimulation, WheelCycle } from "@/types/domain";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";
import { WheelPanel } from "./WheelPanel";

afterEach(cleanup);
it("distinguishes current observation and pending acquisition from past cycle results", () => {
  const cycle = { id: "test-cycle", ticker: "TEST", primaryAccountCode: "N", currentPhase: "n_called_away", currentAccountCode: "N", currentShares: 0, averageCostUSD: 10, usdCashImpact: 0, cumulativePremiumUSD: 0, cumulativeStockRealizedPnlUSD: 5, cumulativeFeesUSD: 1, cumulativeTotalPnlUSD: 4, eventIds: [], linkedSimulationIds: [], openedAt: "2026-01-01" } as WheelCycle;
  const pending = { ...sampleAmznSimulation, id: "pending", ticker: "TEST", status: "assigned", stockAcquisition: { enabled: true, source: "saxo_history", confirmationStatus: "pending", shares: 10, priceUSD: 10, acquisitionDate: "2026-01-01", accountEnvironment: "PROD_P_JPY_SETTLEMENT" } } as TradeSimulation;
  const position = { id: "stock", positionId: "stock", kind: "stock", side: "long", accountKey: "test-account", accountAssignment: "N", symbol: "TEST", uic: 1, environment: "live", quantity: 10, currency: "USD", stockIdentityStatus: "verified", fetchedAt: "2026-01-02", missingFields: [] } as SaxoApiPositionSnapshot;
  const before = JSON.stringify({ cycle, pending, position });
  render(<WheelPanel cycles={[cycle]} simulations={[pending]} observation={{ positions: [position], coverage: "complete", connected: true }} />);
  fireEvent.click(screen.getByRole("button", { name: "開く" }));
  const observed = screen.getByRole("region", { name: "現在保有の照合" });
  const awaiting = screen.getByRole("article", { name: "TEST 過去の株式取得記録の確認待ち" });
  const heading = screen.getByRole("heading", { name: "ホイール台帳と過去のホイール成績（現在保有の観測とは別）" });
  expect(observed).toHaveTextContent("株数: 10 株");
  expect(awaiting).toHaveTextContent("現在保有や移管の確定を意味しません");
  expect(heading.compareDocumentPosition(observed) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(heading.compareDocumentPosition(awaiting) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(heading.nextElementSibling).toHaveTextContent("0株");
  expect(JSON.stringify({ cycle, pending, position })).toBe(before);
});
