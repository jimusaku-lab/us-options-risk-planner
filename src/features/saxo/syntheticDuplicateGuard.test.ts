import { describe, expect, it } from "vitest";
import type { TradeSimulation } from "@/types/domain";
import type { SaxoSyntheticForwardPair } from "./saxoAccountSync";
import { findSyntheticOpeningConflicts } from "./syntheticDuplicateGuard";

const pair = { accountCode: "N", accountKey: "anon-account", ticker: "TEST", expiry: "2027-12-17", strike: 100, quantity: 1, callPosition: { id: "call-pos", positionId: "call-pos", environment: "live" }, putPosition: { id: "put-pos", positionId: "put-pos", environment: "live" } } as SaxoSyntheticForwardPair;
const leg = { id: "leg", type: "call", side: "buy", strikeUSD: 100, expiryDate: "2027-12-17", quantity: 1, saxoAccountKey: "anon-account", saxoPositionId: "call-pos" };
const record = { id: "old", ticker: "TEST", accountCode: "N", status: "open", strategyType: "long_call", fixtureMeta: { source: "live" }, optionLegs: [leg], optionEntryExecutions: [{ legId: "leg", confirmed: true, historyCandidateIds: ["anon-fill"] }] } as unknown as TradeSimulation;

describe("synthetic opening duplicate guard", () => {
  it("blocks legacy confirmed standalone legs and ambiguous duplicate parents", () => {
    const put = { ...record, id: "old-put", strategyType: "short_put", optionLegs: [{ ...leg, type: "put", side: "sell", saxoPositionId: "put-pos" }] } as TradeSimulation;
    expect(findSyntheticOpeningConflicts(pair, [], [record, put])).toEqual(["old", "old-put"]);
    expect(findSyntheticOpeningConflicts(pair, [], [{ ...record, strategyType: "synthetic_forward" }, { ...record, id: "second", strategyType: "synthetic_forward" }])).toEqual(["old", "second"]);
  });
  it("does not infer a new parent from a legacy formal record missing identifiers", () => {
    const legacy = { ...record, optionLegs: [{ ...leg, saxoPositionId: undefined, saxoAccountKey: undefined }] } as TradeSimulation;
    expect(findSyntheticOpeningConflicts(pair, [], [legacy])).toEqual(["old"]);
    expect(findSyntheticOpeningConflicts(pair, [], [{ ...legacy, ticker: "" }])).toEqual(["old"]);
  });
  it("allows an explicitly selected unconfirmed parent but blocks another owner", () => {
    const draft = { ...record, id: "draft", status: "entry_confirmation", strategyType: "synthetic_forward", optionEntryExecutions: [] } as TradeSimulation;
    expect(findSyntheticOpeningConflicts(pair, [], [draft], "draft")).toEqual([]);
    expect(findSyntheticOpeningConflicts(pair, [], [draft, record], "draft")).toEqual(["old"]);
  });
  it("does not combine another explicit account or workspace", () => {
    expect(findSyntheticOpeningConflicts(pair, [], [{ ...record, optionLegs: [{ ...leg, saxoAccountKey: "another-account" }] } as TradeSimulation])).toEqual([]);
    expect(findSyntheticOpeningConflicts(pair, [], [{ ...record, accountCode: "P" } as TradeSimulation])).toEqual([]);
    expect(findSyntheticOpeningConflicts(pair, [], [{ ...record, fixtureMeta: { source: "demo" } } as TradeSimulation])).toEqual([]);
  });
  it("blocks a confirmed fill identity even when its old contract fields are incomplete", () => {
    const item = { id: "anon-fill", kind: "trade" };
    const old = { ...record, optionLegs: [{ ...leg, strikeUSD: 0, saxoPositionId: undefined }], optionEntryExecutions: [{ legId: "leg", confirmed: true, historyCandidateIds: ["anon-fill"] }] } as unknown as TradeSimulation;
    expect(findSyntheticOpeningConflicts(pair, [item], [old])).toEqual(["old"]);
  });
});
