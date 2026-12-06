import { describe, expect, it } from "vitest";
import { findSaxoAssignmentStockAcquisitionItem, type SaxoHistoryDiscoveryItem } from "./saxoAccountSync";

const option: SaxoHistoryDiscoveryItem = { id: "option", kind: "trade", accountCode: "P", accountKey: "account", brokerAccountKey: "canonical", brokerAccountIdentityStatus: "direct", symbol: "TEST", assetType: "StockOption", optionType: "put", strike: 50, expiry: "2026-12-18", quantity: 1, contractSize: 100, contractSizeSource: "InstrumentDetails.ContractSize", buySell: "buy", openClose: "close", price: 0, tradeDate: "2026-12-18" };
const stock: SaxoHistoryDiscoveryItem = { id: "stock", kind: "trade", accountCode: "P", accountKey: "account", brokerAccountKey: "canonical", brokerAccountIdentityStatus: "resolved", symbol: "TEST", assetType: "Stock", currency: "USD", accountCurrency: "JPY", quantity: 100, buySell: "buy", price: 50, tradeDate: "2026-12-19" };

describe("stock acquisition evidence", () => {
  it("accepts a unique direct USD instrument even when the account is in JPY", () => {
    expect(findSaxoAssignmentStockAcquisitionItem(option, [stock])).toEqual(stock);
    expect(findSaxoAssignmentStockAcquisitionItem(option, [stock, { ...stock, id: "other" }])).toBeUndefined();
  });
  it("rejects missing, conflicting or inferred evidence", () => {
    for (const item of [{ ...stock, currency: undefined }, { ...stock, currency: "JPY" }, { ...stock, currencyConflict: true }, { ...stock, brokerAccountKey: "other" }, { ...stock, brokerAccountIdentityStatus: "ambiguous" as const }, { ...stock, quantity: undefined }, { ...stock, price: undefined }, { ...stock, tradeDate: "2026-99-99" }]) {
      expect(findSaxoAssignmentStockAcquisitionItem(option, [item])).toBeUndefined();
    }
    expect(findSaxoAssignmentStockAcquisitionItem({ ...option, contractSizeSource: undefined }, [stock])).toBeUndefined();
  });
});
