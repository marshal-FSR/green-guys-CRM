/**
 * Money math. Everything is whole cents so a season of 30 visits never drifts by a penny.
 * Pure functions only: no database, no network. Tested in test/money.test.ts.
 */

export const fmt = (cents: number | null | undefined, opts: { whole?: boolean } = {}) => {
  const c = Math.round(Number(cents ?? 0));
  const neg = c < 0;
  const abs = Math.abs(c);
  const s = opts.whole
    ? Math.round(abs / 100).toLocaleString("en-US")
    : (abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${neg ? "-" : ""}$${s}`;
};

/** "$12.50" or "12.5" typed by a person into cents. Returns null for nonsense. */
export function parseDollars(input: string | null | undefined): number | null {
  const s = String(input ?? "").replace(/[$,\s]/g, "");
  if (!/^-?\d*(\.\d{0,2})?$/.test(s) || s === "" || s === "-" || s === ".") return null;
  return Math.round(Number(s) * 100);
}

export const lineCents = (qty: number, unitCents: number) => Math.round(qty * unitCents);

/** Washington sales tax on the taxable part, rounded half-up to the cent. Rate is a percent like 10.35. */
export const taxCents = (taxableCents: number, ratePct: number) => Math.round((taxableCents * ratePct) / 100 + 1e-9);

export type MoneyLine = { qty: number; unit_cents: number; taxable: boolean | number };

export function invoiceTotals(lines: MoneyLine[], ratePct: number, depositAppliedCents = 0, paidCents = 0) {
  let subtotal = 0, taxable = 0;
  for (const l of lines) {
    const t = lineCents(l.qty, l.unit_cents);
    subtotal += t;
    if (l.taxable) taxable += t;
  }
  const tax = taxCents(taxable, ratePct);
  const total = subtotal + tax;
  // A deposit is money already received for this work: it lowers what's owed, not what's taxed.
  const balance = Math.max(0, total - depositAppliedCents - paidCents);
  return { subtotal, taxable, tax, total, balance };
}

/** Split a season total into 12 even monthly bills that add back up exactly (the extra cents go on the first months). */
export function monthlySplit(totalCents: number, months = 12): number[] {
  const base = Math.floor(totalCents / months);
  const extra = totalCents - base * months;
  return Array.from({ length: months }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Deposit for a signed quote: percent of the one-time work (recurring work is billed as it happens). */
export const depositCents = (oneTimeTotalCents: number, pct: number) => Math.round((oneTimeTotalCents * pct) / 100);

export type QuoteLineLike = {
  qty: number; price_cents: number; cost_cents: number; minutes_per_unit: number; taxable: number | boolean; recurring: string | null;
};

/**
 * One option of a quote (good/better/best), summed up. visitsFor tells how many visits a recurring code makes in a season.
 * crewHourCents is what an hour of the crew costs him (for margin). Margin is shown to the owner only.
 */
export function optionSummary(lines: QuoteLineLike[], visitsFor: (code: string) => number, crewHourCents: number, taxRatePct: number) {
  let oneTime = 0, perVisit = 0, season = 0, minutes = 0, cost = 0, taxableSeason = 0, oneTimeTaxable = 0;
  for (const l of lines) {
    const each = lineCents(l.qty, l.price_cents);
    const eachCost = lineCents(l.qty, l.cost_cents);
    const eachMin = l.qty * l.minutes_per_unit;
    const n = l.recurring ? visitsFor(l.recurring) : 1;
    if (l.recurring) perVisit += each; else oneTime += each;
    if (l.recurring && !l.taxable) { /* nothing */ }
    season += each * n;
    if (l.taxable) taxableSeason += each * n;
    if (l.taxable && !l.recurring) oneTimeTaxable += each;
    minutes += eachMin * n;
    cost += eachCost * n;
  }
  const labor = Math.round((minutes / 60) * crewHourCents);
  const totalCost = cost + labor;
  const marginPct = season > 0 ? Math.round(((season - totalCost) / season) * 1000) / 10 : 0;
  return {
    oneTimeCents: oneTime,
    perVisitCents: perVisit,
    seasonCents: season,
    seasonTaxCents: taxCents(taxableSeason, taxRatePct),
    oneTimeTaxCents: taxCents(oneTimeTaxable, taxRatePct),
    crewHours: Math.round((minutes / 60) * 10) / 10,
    costCents: totalCost,
    marginPct,
  };
}

/** True when a quote is below the owner's margin floor (the builder warns before sending). */
export const belowFloor = (marginPct: number, floorPct: number) => marginPct < floorPct;

/** Job profit: price minus real crew time, materials and dump fees. */
export function jobProfit(p: { priceCents: number; actualMinutes: number; crewHourCents: number; materialsCents: number; dumpFeesCents: number; otherCents?: number }) {
  const labor = Math.round((p.actualMinutes / 60) * p.crewHourCents);
  const profit = p.priceCents - labor - p.materialsCents - p.dumpFeesCents - (p.otherCents ?? 0);
  return { laborCents: labor, profitCents: profit, marginPct: p.priceCents > 0 ? Math.round((profit / p.priceCents) * 1000) / 10 : 0 };
}

/**
 * Renewal suggestion for a service plan. If his real time on site is longer than quoted, the price should rise to keep his
 * profit per hour; always at least a small yearly bump (inflation guess, owner edits). Rounded to the nearest dollar.
 */
export function renewalSuggestion(p: { priceCents: number; quotedMinutes: number; actualMinutes: number | null; crewHourCents: number; targetMarginPct: number; yearlyBumpPct?: number }) {
  const bump = p.yearlyBumpPct ?? 4;
  const minutes = p.actualMinutes && p.actualMinutes > 0 ? p.actualMinutes : p.quotedMinutes;
  const labor = (minutes / 60) * p.crewHourCents;
  const needed = labor / (1 - p.targetMarginPct / 100);
  const bumped = p.priceCents * (1 + bump / 100);
  const suggested = Math.round(Math.max(bumped, needed) / 100) * 100;
  const profitPerHour = minutes > 0 ? Math.round((p.priceCents - labor) / (minutes / 60)) : 0;
  return { suggestedCents: suggested, profitPerHourCents: profitPerHour, minutesUsed: minutes, reason: needed > bumped ? "Takes longer than quoted" : `Yearly ${bump}% increase` };
}

/** Card fee pass-through (off by default). Card networks cap a surcharge at 3%; debit can't be surcharged. */
export const cardFeeCents = (amountCents: number, on: boolean, pct = 2.9, flatCents = 30) =>
  on ? Math.min(Math.round((amountCents * pct) / 100 + flatCents), Math.floor((amountCents * 3) / 100)) : 0;
