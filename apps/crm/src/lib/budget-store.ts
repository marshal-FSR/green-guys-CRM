/** Loading and saving budgets, and the rates the rest of the CRM prices with. */
import { all, first, run } from "./db";
import { cleanBudget, computeBudget, priceWork, type Budget, type Rates } from "./budget";

export type BudgetRow = { id: number; year: number; name: string; status: string; data: string; updated_at: string };
export const parseBudget = (row: { data: string } | null | undefined): Budget => { try { return cleanBudget(JSON.parse(row?.data ?? "{}")); } catch { return cleanBudget({}); } };

export const listBudgets = (db: D1Database) => all<BudgetRow>(db, "SELECT * FROM budgets ORDER BY status = 'active' DESC, year DESC, id DESC");
export const activeBudget = (db: D1Database) => first<BudgetRow>(db, "SELECT * FROM budgets WHERE status = 'active' ORDER BY year DESC, id DESC LIMIT 1");

export async function saveBudget(db: D1Database, id: number | null, year: number, name: string, b: Budget, status?: string) {
  const data = JSON.stringify(cleanBudget(b));
  if (id) { await run(db, "UPDATE budgets SET year = ?, name = ?, data = ?, updated_at = datetime('now') WHERE id = ?", year, name, data, id); return id; }
  await run(db, "INSERT INTO budgets (year, name, status, data) VALUES (?,?,?,?)", year, name, status ?? "draft", data);
  return (await first<{ id: number }>(db, "SELECT MAX(id) AS id FROM budgets"))!.id;
}
/** Only one budget prices the work at a time. */
export async function activate(db: D1Database, id: number) {
  await run(db, "UPDATE budgets SET status = 'draft' WHERE status = 'active'");
  await run(db, "UPDATE budgets SET status = 'active' WHERE id = ?", id);
}

/** What the whole crew costs for an hour on site (labor and equipment), from the active budget. */
export const crewCostHourCents = (r: Rates, crewSize: number) => (r.laborCostHourCents + r.equipmentCostHourCents) * Math.max(1, crewSize);
export const ratesOf = (row: { data: string }) => computeBudget(parseBudget(row)).rates;

/**
 * The budget price for one unit of a price-book item (one visit, one yard of mulch, one square foot).
 * Square-foot prices are fractions of a cent, so the math is done on 1,000 units and divided back.
 */
export function unitBudgetPrice(r: Rates, item: { cost_cents: number; minutes_per_unit: number }, crewSize: number) {
  const p = priceWork(r, { crewMinutes: item.minutes_per_unit * 1000, materialCents: item.cost_cents * 1000, crewSize });
  const round = (c: number) => (c / 1000 >= 100 ? Math.round(c / 1000) : Math.round(c / 10) / 100);
  return { priceCents: round(p.priceCents), breakEvenCents: round(p.breakEvenCents) };
}
