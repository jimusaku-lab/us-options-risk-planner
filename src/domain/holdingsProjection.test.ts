import { expect, it } from "vitest";
import { projectHoldings, stockObservationIdentity } from "./holdingsProjection";
import type { SaxoApiPositionSnapshot } from "@/features/saxo/saxoAccountSync";

it("distinguishes exact stock identities and never infers an empty account from disconnection", () => {
  const first = { id: "shared", positionId: "one", environment: "live", kind: "stock", symbol: "TEST", accountAssignment: "N", accountKey: "account-a", uic: 1001, stockIdentityStatus: "verified" } as SaxoApiPositionSnapshot;
  const second = { ...first, accountKey: "account-b", uic: 1002 };
  expect(stockObservationIdentity(first)).not.toBe(stockObservationIdentity(second));
  expect(projectHoldings([], [second, first], "partial", true).observed).toEqual([second, first]);
  expect(projectHoldings([], [], "complete", false, true).emptyConfirmed).toBe(false);
  expect(projectHoldings([], [first, first], "partial", true).observed).toEqual([]);
  expect(projectHoldings([], [{ ...first, stockIdentityStatus: "conflict" }], "partial", true).observed).toEqual([]);
});
