import type { TradeSimulation } from "@/types/domain";
import { formatLocalDate } from "@/lib/date";

export type SyntheticPositionDateStatus = "ready" | "missing_entry_date" | "invalid_entry_date" | "invalid_expiry" | "expiry_conflict" | "entry_date_conflict" | "entry_after_expiry" | "expiry_reached";
export type SyntheticPositionDateResolution = { status: SyntheticPositionDateStatus; entryDateStatus?: "resolved" | "missing" | "invalid" | "conflict"; entryDate?: string; expiryDate?: string; dte?: number; remainingDays?: number };
export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}
function confirmedEntryDate(simulation: TradeSimulation): { date?: string; invalid: boolean } {
  if (simulation.optionLegs.length < 2) return { invalid: false };
  const byLeg = simulation.optionLegs.map(leg => (simulation.optionEntryExecutions ?? []).filter(e => e.legId === leg.id && e.confirmed === true).map(e => e.tradeDate));
  if (byLeg.some(dates => dates.length === 0)) return { invalid: false };
  if (byLeg.some(dates => dates.some(date => !isValidCalendarDate(date)))) return { invalid: true };
  return { date: byLeg.flat().sort()[0], invalid: false };
}
export function resolveSyntheticPositionDates(simulation: TradeSimulation, today = formatLocalDate()): SyntheticPositionDateResolution {
  const parent = simulation.expiryDate;
  const expiries = simulation.optionLegs.map(leg => leg.expiryDate).filter((value): value is string => Boolean(value));
  if ((parent && !isValidCalendarDate(parent)) || expiries.some(value => !isValidCalendarDate(value))) return { status: "invalid_expiry" };
  const distinct = [...new Set(expiries)];
  if (distinct.length > 1 || (parent && distinct.some(value => value !== parent))) return { status: "expiry_conflict" };
  const expiryDate = parent || distinct[0];
  if (!expiryDate || !isValidCalendarDate(today)) return { status: "invalid_expiry" };
  const remainingDays = (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  const reached = remainingDays <= 0;
  if (simulation.entryDate && !isValidCalendarDate(simulation.entryDate)) return { status: reached ? "expiry_reached" : "invalid_entry_date", entryDateStatus: "invalid", expiryDate, remainingDays };
  const parentEntry = isValidCalendarDate(simulation.entryDate) ? simulation.entryDate : undefined;
  const evidence = confirmedEntryDate(simulation);
  if (evidence.invalid) return { status: reached ? "expiry_reached" : "invalid_entry_date", entryDateStatus: "invalid", expiryDate, remainingDays };
  if (parentEntry && evidence.date && parentEntry !== evidence.date) return { status: reached ? "expiry_reached" : "entry_date_conflict", entryDateStatus: "conflict", entryDate: parentEntry, expiryDate, remainingDays };
  const entryDate = parentEntry ?? evidence.date;
  if (!entryDate) return { status: reached ? "expiry_reached" : "missing_entry_date", entryDateStatus: "missing", expiryDate, remainingDays };
  const dte = (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${entryDate}T00:00:00Z`)) / 86400000;
  return { status: dte <= 0 ? "entry_after_expiry" : reached ? "expiry_reached" : "ready", entryDateStatus: "resolved", entryDate, expiryDate, dte, remainingDays };
}
export function getConfirmedSyntheticEntryDate(simulation: TradeSimulation): string | undefined {
  return simulation.strategyType === "synthetic_forward" ? confirmedEntryDate(simulation).date : undefined;
}
