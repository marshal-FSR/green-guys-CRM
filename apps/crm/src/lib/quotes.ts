/** Loading a quote with its options, lines and totals; and starter options built from the property's measured areas. */
import { all, first, run } from "./db";
import { optionSummary } from "./money";
import { visitsPerSeason, presetByCode, describeMonths } from "./plans";

const memo = new Map<string, number>();
export const visitsFor = (code: string) => { if (!memo.has(code)) memo.set(code, visitsPerSeason(code)); return memo.get(code)!; };
export const recurringLabel = (code: string | null) => (code ? presetByCode(code)?.name ?? code : "One time");
export const RECURRING_CHOICES: [string, string][] = [["", "One time"], ["weekly_apr_oct", "Weekly, Apr to Oct"], ["biweekly_apr_oct", "Every 2 weeks, Apr to Oct"], ["seattle_mowing", "Seattle mowing year"], ["monthly", "Monthly, all year"], ["beds_monthly_season", "Monthly, Mar to Oct"], ["spring_fall", "Spring + fall"], ["annual_sep", "Once a year (Sep)"]];

export async function loadQuote(db: D1Database, id: number, crewHourCents: number, fallbackTax: number) {
  const q = await first<any>(db, "SELECT q.*, c.name AS customer_name, p.address, p.tax_rate, p.lawn_sqft, p.beds_sqft, p.hardscape_sqft, p.hedge_ft, p.lat, p.lng FROM quotes q JOIN customers c ON c.id = q.customer_id JOIN properties p ON p.id = q.property_id WHERE q.id = ?", id);
  if (!q) return null;
  const opts = await all<any>(db, "SELECT * FROM quote_options WHERE quote_id = ? ORDER BY position, id", id);
  const lines = opts.length ? await all<any>(db, `SELECT * FROM quote_lines WHERE option_id IN (${opts.map((o) => o.id).join(",")}) ORDER BY position, id`) : [];
  const tax = q.tax_rate ?? fallbackTax;
  const options = opts.map((o) => {
    const ls = lines.filter((l) => l.option_id === o.id);
    return { ...o, lines: ls, sum: optionSummary(ls, visitsFor, crewHourCents, tax) };
  });
  return { ...q, taxRate: tax, options };
}
export type LoadedQuote = NonNullable<Awaited<ReturnType<typeof loadQuote>>>;

/** Human schedule lines for what's signed ("Mow, edge and blow: Weekly Apr to Oct (30 visits)"). */
export function scheduleText(lines: { name: string; recurring: string | null }[]) {
  return lines.filter((l) => l.recurring).map((l) => { const p = presetByCode(l.recurring); return `${l.name}: ${p ? describeMonths(p.months) : l.recurring} (about ${visitsFor(l.recurring!)} visits a season)`; });
}

/** Add a price-book item to an option. Quantity comes from the measured areas when the item is measured that way. */
export async function addItem(db: D1Database, optionId: number, itemId: number, prop: { lawn_sqft: number; beds_sqft: number; hardscape_sqft: number; hedge_ft: number }, qty?: number | null, recurring?: string | null) {
  const it = await first<any>(db, "SELECT * FROM price_book_items WHERE id = ?", itemId);
  if (!it) return;
  const measured = it.measure === "lawn" ? prop.lawn_sqft : it.measure === "beds" ? prop.beds_sqft : it.measure === "hardscape" ? prop.hardscape_sqft : it.measure === "hedge" ? prop.hedge_ft : null;
  const q = qty ?? (measured && measured > 0 ? measured : 1);
  const pos = (await first<{ n: number }>(db, "SELECT COALESCE(MAX(position),0)+1 AS n FROM quote_lines WHERE option_id = ?", optionId))?.n ?? 1;
  await run(db, "INSERT INTO quote_lines (option_id, item_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable, recurring, weather_sensitive, position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    optionId, it.id, it.name, it.unit, q, it.price_cents, it.cost_cents, it.minutes_per_unit, it.taxable, recurring === undefined ? it.recurring_default : recurring || null, it.weather_sensitive, pos);
}

/** A new quote starts with three sensible options from the measured property, so most quotes need only a tweak. */
export async function starterOptions(db: D1Database, quoteId: number, prop: any) {
  const items = await all<any>(db, "SELECT id, name FROM price_book_items WHERE active = 1");
  const find = (n: string) => items.find((i) => i.name.startsWith(n))?.id;
  const mow = find("Mow, edge and blow"), beds = find("Bed weeding"), mulch = find("Bark mulch"), aerate = find("Core aeration"), seed = find("Overseeding"), hedge = find("Hedge trimming");
  const spec: [string, string, [number | undefined, string | null | undefined, number?][]][] = [
    ["good", "Basic", [[mow, "biweekly_apr_oct"]]],
    ["better", "Recommended", [[mow, "weekly_apr_oct"], [beds, "beds_monthly_season"]]],
    ["best", "Full care", [[mow, "weekly_apr_oct"], [beds, "beds_monthly_season"], [aerate, "annual_sep"], [seed, "annual_sep"], [mulch, null, Math.max(2, Math.round((prop.beds_sqft || 200) / 100))], ...(prop.hedge_ft ? [[hedge, null] as [number | undefined, null]] : [])]],
  ];
  for (const [pos, [tier, name, lines]] of spec.entries()) {
    const o = await run(db, "INSERT INTO quote_options (quote_id, tier, name, position) VALUES (?,?,?,?)", quoteId, tier, name, pos);
    for (const [itemId, rec, qty] of lines) if (itemId) await addItem(db, o.id, itemId, prop, qty ?? null, rec);
  }
}
