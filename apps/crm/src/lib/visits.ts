/** Putting plan visits on the schedule, and learning real time on site. */
import { all, first, run, val } from "./db";
import { visitDates, presetByCode, addDays, type FreqByMonth } from "./plans";
import { plannedMinutes } from "./schedule";

/** Minutes between start and finish of a done visit. */
export const actualMinutes = (v: { started_at: string | null; finished_at: string | null }) =>
  v.started_at && v.finished_at ? Math.round((Date.parse(v.finished_at.replace(" ", "T") + (v.finished_at.endsWith("Z") ? "" : "Z")) - Date.parse(v.started_at.replace(" ", "T") + (v.started_at.endsWith("Z") ? "" : "Z"))) / 60000) : 0;

/** The property's learned minutes for a plan's visits (real average after 3 timed visits). */
export async function learnedMinutes(db: D1Database, propertyId: number, planId: number | null, estimate: number) {
  const rows = await all<any>(db, `SELECT started_at, finished_at FROM visits WHERE property_id = ? AND status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL ${planId ? "AND plan_id = ?" : "AND plan_id IS NOT NULL"} ORDER BY date DESC LIMIT 8`, ...(planId ? [propertyId, planId] : [propertyId]));
  return plannedMinutes(estimate, rows.map(actualMinutes));
}

/**
 * Add a plan's visits for the coming weeks (default 6) without duplicating dates already there. proposed = true puts them
 * on the schedule as dashed "proposed" visits for the owner to accept (used right after a customer signs).
 */
export async function schedulePlanVisits(db: D1Database, planId: number, from: string, weeks = 6, proposed = false) {
  const p = await first<any>(db, "SELECT * FROM service_plans WHERE id = ?", planId);
  if (!p || p.status === "cancelled") return 0;
  const months: FreqByMonth = JSON.parse(p.frequency_by_month);
  const to = addDays(from, weeks * 7 - 1);
  const existing = new Set((await all<{ date: string }>(db, "SELECT date FROM visits WHERE plan_id = ?", planId)).map((r) => r.date));
  const start = p.season_start && p.season_start > from ? p.season_start : from;
  const end = p.season_end && p.season_end < to ? p.season_end : to;
  if (start > end) return 0;
  let dates = visitDates(months, p.home_weekday ?? 2, start, end);
  if (p.paused_until) dates = dates.filter((d) => d > p.paused_until);
  const learned = await learnedMinutes(db, p.property_id, p.id, p.planned_minutes);
  let n = 0;
  for (const d of dates) {
    if (existing.has(d)) continue;
    const pos = (await val<number>(db, "SELECT COALESCE(MAX(position),0)+1 FROM visits WHERE date = ?", d)) ?? 1;
    await run(db, "INSERT INTO visits (property_id, customer_id, plan_id, date, position, title, checklist, planned_minutes, price_cents, weather_sensitive, status, proposed) VALUES (?,?,?,?,?,?,?,?,?,?, 'scheduled', ?)",
      p.property_id, p.customer_id, p.id, d, pos, p.name, checklistFor(p.name), learned.minutes, p.billing_mode === "flat_monthly" ? 0 : p.price_cents, p.weather_sensitive, proposed ? 1 : 0);
    n++;
  }
  return n;
}

export function checklistFor(name: string): string {
  const n = name.toLowerCase();
  const items = n.includes("mow") ? ["Mow", "Edge walks and beds", "Trim around obstacles", "Blow off hard surfaces"]
    : n.includes("cleanup") ? ["Rake and haul leaves", "Cut back perennials", "Clean beds", "Blow off hard surfaces"]
    : n.includes("aerat") ? ["Flag sprinkler heads", "Core aerate", "Overseed", "Water-in instructions to customer"]
    : n.includes("mulch") ? ["Weed beds", "Edge beds", "Spread mulch 2-3 in", "Clean up"]
    : n.includes("bed") || n.includes("weed") ? ["Weed beds", "Deadhead", "Check irrigation", "Clean up"]
    : ["Do the work on the quote", "Clean up", "Take after photos"];
  return JSON.stringify(items.map((t) => ({ t, done: false })));
}

export { presetByCode };
