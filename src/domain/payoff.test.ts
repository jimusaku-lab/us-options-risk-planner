import { describe, expect, it } from "vitest";
import { sampleAmznSimulation } from "@/data/sampleAmzn";
import type { TradeSimulation } from "@/types/domain";
import { calculatePayoffAtExpiryJPY, calculatePayoffSeries, calculatePayoffSummary } from "./payoff";

function createLongOptionSimulation(type: "call" | "put"): TradeSimulation {
  return {
    ...sampleAmznSimulation,
    strategyType: type === "call" ? "long_call" : "long_put",
    ticker: "NVDA",
    currentPriceUSD: 200,
    fxRateJPY: 1,
    brokerCommissionUSD: 0,
    brokerCommissionJPY: 0,
    exchangeFeesJPY: 0,
    fxConversionCostJPY: 0,
    carryingCostJPY: 0,
    stockPosition: null,
    optionEntryExecutions: [],
    optionLegs: [
      {
        id: `long-${type}`,
        type,
        side: "buy",
        strikeUSD: 200,
        premiumUSD: 11,
        quantity: 1,
        expiryDate: "2026-06-19",
        isCovered: false,
      },
    ],
  };
}

describe("payoff", () => {
  it("does not calculate a payoff after reloading a position-only synthetic with unknown opening premiums", () => {
    const simulation: TradeSimulation = { ...createLongOptionSimulation("call"), ticker: "TEST", strategyType: "synthetic_forward", saxoSyntheticImport: { source: "Saxo.PositionView", accountingStatus: "unmatched", positionAsOf: "2026-12-01T00:00:00Z" }, optionLegs: [{ ...createLongOptionSimulation("call").optionLegs[0], id: "c", premiumUSD: undefined as unknown as number }, { id: "p", type: "put", side: "sell", strikeUSD: 200, premiumUSD: undefined as unknown as number, quantity: 1, expiryDate: "2027-02-19" }] };
    const restored = JSON.parse(JSON.stringify(simulation)) as TradeSimulation;
    expect(calculatePayoffSeries(restored)).toEqual([]);
    expect(calculatePayoffSummary(restored)).toMatchObject({ breakevens: [], maxLossLabel: "未確認", maxProfitLabel: "未確認", formulas: [] });
  });
  it("calculates long call breakeven and maximum loss from paid premium", () => {
    const summary = calculatePayoffSummary(createLongOptionSimulation("call"));

    expect(summary.breakevens[0].priceUSD).toBe(211);
    expect(summary.maxLossLabel).toBe("-1,100円");
    expect(summary.maxProfitLabel).toContain("無制限");
    expect(calculatePayoffAtExpiryJPY(createLongOptionSimulation("call"), 211)).toBe(0);
  });

  it("calculates long put breakeven and maximum loss from paid premium", () => {
    const summary = calculatePayoffSummary(createLongOptionSimulation("put"));

    expect(summary.breakevens[0].priceUSD).toBe(189);
    expect(summary.maxLossLabel).toBe("-1,100円");
    expect(calculatePayoffAtExpiryJPY(createLongOptionSimulation("put"), 189)).toBe(0);
  });

  it("keeps short put payoff calculation usable", () => {
    const simulation: TradeSimulation = {
      ...sampleAmznSimulation,
      strategyType: "short_put",
      currentPriceUSD: 200,
      fxRateJPY: 1,
      brokerCommissionUSD: 0,
      brokerCommissionJPY: 0,
      exchangeFeesJPY: 0,
      fxConversionCostJPY: 0,
      carryingCostJPY: 0,
      stockPosition: null,
      optionEntryExecutions: [],
      optionLegs: [
        {
          id: "short-put",
          type: "put",
          side: "sell",
          strikeUSD: 200,
          premiumUSD: 11,
          quantity: 1,
          expiryDate: "2026-06-19",
        },
      ],
    };

    expect(calculatePayoffSummary(simulation).breakevens[0].priceUSD).toBe(189);
    expect(calculatePayoffAtExpiryJPY(simulation, 189)).toBe(0);
  });

  it("uses stock cost minus premium as the covered call breakeven", () => {
    const simulation: TradeSimulation = {
      ...sampleAmznSimulation,
      strategyType: "covered_call",
      currentPriceUSD: 220,
      fxRateJPY: 1,
      brokerCommissionUSD: 0,
      brokerCommissionJPY: 0,
      exchangeFeesJPY: 0,
      fxConversionCostJPY: 0,
      carryingCostJPY: 0,
      stockPosition: {
        shares: 100,
        averageCostUSD: 207.5,
        denominatorPriceMode: "average_cost",
      },
      optionEntryExecutions: [],
      optionLegs: [
        {
          id: "short-call",
          type: "call",
          side: "sell",
          strikeUSD: 230,
          premiumUSD: 1.4,
          quantity: 1,
          expiryDate: "2026-06-24",
          isCovered: true,
        },
      ],
    };

    const summary = calculatePayoffSummary(simulation, "practical");

    expect(summary.breakevens[0].label).toBe("保有株込みの損益分岐点");
    expect(summary.breakevens[0].priceUSD).toBeCloseTo(206.1, 8);
    expect(summary.secondaryBreakevens?.[0].label).toBe("コール売り単体の上側損益分岐点");
    expect(summary.secondaryBreakevens?.[0].priceUSD).toBeCloseTo(231.4, 8);
    expect(summary.displayModeLabel).toBe("実用レンジ");
    expect(summary.maxLossTitle).toBe("表示レンジ下限の評価損");
    expect(summary.maxLossNote).toContain("理論最大レンジで確認できます");
  });

  it("keeps covered call practical range away from zero and shows theoretical max only in theoretical mode", () => {
    const simulation: TradeSimulation = {
      ...sampleAmznSimulation,
      strategyType: "covered_call",
      currentPriceUSD: 220,
      fxRateJPY: 1,
      brokerCommissionUSD: 0,
      brokerCommissionJPY: 0,
      exchangeFeesJPY: 0,
      fxConversionCostJPY: 0,
      carryingCostJPY: 0,
      stockPosition: {
        shares: 100,
        averageCostUSD: 207.5,
        denominatorPriceMode: "average_cost",
      },
      optionEntryExecutions: [],
      optionLegs: [
        {
          id: "short-call",
          type: "call",
          side: "sell",
          strikeUSD: 230,
          premiumUSD: 1.4,
          quantity: 1,
          expiryDate: "2026-06-24",
          isCovered: true,
        },
      ],
    };

    const practicalSeries = calculatePayoffSeries(simulation, "practical");
    const theoreticalSeries = calculatePayoffSeries(simulation, "theoretical");
    const theoreticalSummary = calculatePayoffSummary(simulation, "theoretical");

    expect(practicalSeries[0].stockPriceUSD).toBeGreaterThan(170);
    expect(theoreticalSeries[0].stockPriceUSD).toBe(0);
    expect(theoreticalSummary.displayModeLabel).toBe("理論最大レンジ");
    expect(theoreticalSummary.maxLossTitle).toBe("理論上の最大評価損");
    expect(theoreticalSummary.maxLossNote).toContain("株価0ドル想定");
  });
});
