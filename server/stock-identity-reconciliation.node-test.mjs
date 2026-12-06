import test from "node:test";
import assert from "node:assert/strict";
process.env.SAXO_READONLY_SERVER_TEST = "1";
const { enrichPositionUnderlyingIdentities, normalizeHistoryItem } = await import("./saxo-readonly-server.mjs");

const stock = { kind: "stock", uic: 123, assetType: "Stock", accountKey: "test-account", missingFields: ["symbol", "currency"] };

test("stock identity uses instrument details for the same account and instrument", async () => {
  let requests = 0;
  const result = await enrichPositionUnderlyingIdentities([stock, stock], "test-client", async query => {
    requests++;
    assert.deepEqual(query, { uic: 123, assetType: "Stock", accountKey: "test-account", clientKey: "test-client" });
    return { Uic: 123, AssetType: "Stock", Symbol: "AAA", CurrencyCode: "USD" };
  });
  assert.equal(requests, 1);
  assert.equal(result[0].stockIdentityStatus, "verified");
  assert.equal(result[0].symbol, "AAA");
  assert.deepEqual(result[0].missingFields, []);
});

test("conflicting, missing and inaccessible identities are not inferred", async () => {
  assert.equal((await enrichPositionUnderlyingIdentities([stock], "test-client", async () => ({ Uic: 124, Symbol: "AAA" })))[0].stockIdentityStatus, "conflict");
  assert.equal((await enrichPositionUnderlyingIdentities([stock], "test-client", async () => ({})))[0].stockIdentityStatus, "missing_symbol");
  assert.equal((await enrichPositionUnderlyingIdentities([stock], "test-client", async () => { throw Object.assign(new Error("unavailable"), { status: 403 }); }))[0].stockIdentityStatus, "unavailable");
  assert.equal((await enrichPositionUnderlyingIdentities([{ ...stock, accountKey: undefined }], "test-client", async () => { throw new Error("unexpected"); }))[0].stockIdentityStatus, "missing_identity");
});

test("closed history retains explicit timestamps and opening/closing links", () => {
  const raw = { TradeExecutionTime: "2026-12-01T15:00:00Z", TradeDateOpen: "2026-12-01", OpenPrice: 3.2, TradeDateClose: "2026-12-01", OpenPositionId: "fixture-open", ClosePositionId: "fixture-close" };
  const item = normalizeHistoryItem(raw, "closed_position", 0, {});
  assert.equal(item.executionTime, raw.TradeExecutionTime);
  assert.equal(item.openingTradeDate, raw.TradeDateOpen);
  assert.equal(item.openingPrice, raw.OpenPrice);
  assert.equal(item.closingTradeDate, raw.TradeDateClose);
  assert.equal(item.openingPositionId, raw.OpenPositionId);
  assert.equal(item.closingPositionId, raw.ClosePositionId);
});
