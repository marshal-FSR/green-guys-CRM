/**
 * Production time and job costing. The crew clocks in to a line item on a visit; when the work is finished the CRM asks
 * a couple of questions (time per task, what the materials really cost) and compares the job with its estimate and with
 * the budget. Every finished job becomes a sample the CRM learns from: after three, it suggests new times for the price book.
 */
import { all, first, run } from "./db";
import { priceWork, judgePrice, type Rates } from "./budget";
import { actualMinutes } from "./visits";

// ------------------------------------------------------------------ pure

/** Shares a visit's total minutes across its tasks in proportion to their estimates. Whole minutes that add back up. */
export function splitMinutes(total: number, estimates: number[]): number[] {
  const t = Math.max(0, Math.round(total));
  if (!estimates.length) return [];
  const sum = estimates.reduce((a, b) => a + Math.max(0, b), 0);
  const raw = estimates.map((e) => (sum > 0 ? (Math.max(0, e) / sum) * t : t / estimates.length));
  const out = raw.map(Math.floor);
  let left = t - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length][1]]++;
  return out;
}

/** Ask the owner only when there's something he knows that the CRM doesn't. A timed one-task mowing visit costs itself. */
export function needsPrompt(x: { isJob: boolean; taskCount: number; clockedTasks: number; expectedMaterialCents: number }): boolean {
  if (x.isJob) return true;
  if (x.expectedMaterialCents > 0) return true;
  return x.taskCount > 1 && x.clockedTasks < x.taskCount;
}

export type CostInput = { priceCents: number; estMinutes: number; actualMinutes: number; estMaterialCents: number; actualMaterialCents: number; otherCents?: number; crewSize?: number };
/** How a finished piece of work came out against its estimate and against the budget. */
export function costResult(r: Rates | null | undefined, crewHourCents: number, x: CostInput) {
  const other = x.otherCents ?? 0, people = Math.max(1, x.crewSize ?? 1);
  const hoursDiffPct = x.estMinutes > 0 ? Math.round(((x.actualMinutes - x.estMinutes) / x.estMinutes) * 1000) / 10 : 0;
  const materialDiffCents = x.actualMaterialCents - x.estMaterialCents;
  let costCents: number, breakEvenCents: number, budgetPriceCents: number;
  if (r) {
    const p = priceWork(r, { crewMinutes: x.actualMinutes, materialCents: x.actualMaterialCents + other, crewSize: people });
    costCents = p.laborCents + p.equipmentCents + p.materialCents; breakEvenCents = p.breakEvenCents; budgetPriceCents = p.priceCents;
  } else {
    costCents = Math.round((x.actualMinutes / 60) * crewHourCents) + x.actualMaterialCents + other; breakEvenCents = costCents; budgetPriceCents = costCents;
  }
  const j = judgePrice(x.priceCents, breakEvenCents, budgetPriceCents);
  const time = Math.abs(hoursDiffPct) < 10 ? "Time was on the estimate" : hoursDiffPct > 0 ? `Took ${hoursDiffPct}% longer than estimated` : `Done ${-hoursDiffPct}% faster than estimated`;
  const headline = x.priceCents <= 0 ? time : j.verdict === "loss" ? `${time}. This one lost money.` : j.verdict === "thin" ? `${time}. It made money, but less than your profit goal.` : `${time}. It hit your profit goal.`;
  return { hoursDiffPct, materialDiffCents, costCents, breakEvenCents, budgetPriceCents, netCents: j.netCents, netPct: j.netPct, verdict: x.priceCents > 0 ? j.verdict : ("good" as const), headline };
}

export type Sample = { qty: number; minutes: number };
/**
 * What the price book should say for a service, learned from finished work. Weighted by quantity, so one big job counts
 * for more than one small one. Needs three samples; suggests a change only when the book is off by 15% or more.
 */
export function learnItem(samples: Sample[], bookMinutesPerUnit: number) {
  const good = samples.filter((s) => s.qty > 0 && s.minutes > 0);
  const qty = good.reduce((a, s) => a + s.qty, 0), minutes = good.reduce((a, s) => a + s.minutes, 0);
  if (good.length < 3 || qty <= 0) return { n: good.length, learned: null as number | null, diffPct: 0, suggest: false };
  const per = minutes / qty;
  const learned = per >= 10 ? Math.round(per) : per >= 1 ? Math.round(per * 10) / 10 : Math.round(per * 10000) / 10000;
  const diffPct = bookMinutesPerUnit > 0 ? Math.round(((learned - bookMinutesPerUnit) / bookMinutesPerUnit) * 1000) / 10 : 100;
  return { n: good.length, learned, diffPct, suggest: Math.abs(diffPct) >= 15 };
}

// ------------------------------------------------------------------ database

export type Task = { lineId: number; itemId: number | null; name: string; qty: number; estMinutes: number; materialCents: number; priceCents: number };

/** The line items a visit is doing: the signed quote's lines for a job or a plan, or just the visit itself. */
export async function visitTasks(db: D1Database, v: any): Promise<Task[]> {
  const src = v.job_id ? await first<any>(db, "SELECT quote_id FROM jobs WHERE id = ?", v.job_id) : v.plan_id ? await first<any>(db, "SELECT quote_id FROM service_plans WHERE id = ?", v.plan_id) : null;
  const q = src?.quote_id ? await first<any>(db, "SELECT chosen_option_id FROM quotes WHERE id = ?", src.quote_id) : null;
  const lines = q?.chosen_option_id ? await all<any>(db, `SELECT * FROM quote_lines WHERE option_id = ? AND recurring IS ${v.job_id ? "NULL" : "NOT NULL"} ORDER BY position, id`, q.chosen_option_id) : [];
  if (!lines.length) return [{ lineId: 0, itemId: null, name: String(v.title).replace(/\s*\(day \d+ of \d+\)/, ""), qty: 1, estMinutes: v.planned_minutes ?? 0, materialCents: 0, priceCents: v.price_cents ?? 0 }];
  return lines.map((l) => ({ lineId: l.id, itemId: l.item_id, name: l.name, qty: l.qty, estMinutes: Math.round(l.qty * l.minutes_per_unit), materialCents: Math.round(l.qty * l.cost_cents), priceCents: Math.round(l.qty * l.price_cents) }));
}

export const entriesFor = (db: D1Database, visitId: number) => all<any>(db, "SELECT * FROM time_entries WHERE visit_id = ? ORDER BY id", visitId);
const stopRunning = (db: D1Database, visitId: number) => run(db, "UPDATE time_entries SET ended_at = datetime('now'), minutes = ROUND((julianday('now') - julianday(started_at)) * 1440, 1) WHERE visit_id = ? AND ended_at IS NULL AND started_at IS NOT NULL", visitId);

/** Clock in to a task. Whatever was running stops first; tapping the running task just stops it. */
export async function clockTask(db: D1Database, v: any, task: Task, people: number, staffId: number | null) {
  const running = await first<any>(db, "SELECT * FROM time_entries WHERE visit_id = ? AND ended_at IS NULL AND started_at IS NOT NULL", v.id);
  await stopRunning(db, v.id);
  if (running && running.quote_line_id === task.lineId) return "stopped" as const;
  await run(db, "INSERT INTO time_entries (visit_id, job_id, plan_id, item_id, quote_line_id, name, qty, est_minutes, people, staff_id, started_at, source) VALUES (?,?,?,?,?,?,?,?,?,?, datetime('now'), 'clock')",
    v.id, v.job_id ?? null, v.plan_id ?? null, task.itemId, task.lineId, task.name, task.qty, task.estMinutes, people, staffId);
  return "started" as const;
}

/**
 * When a visit finishes: stop the clock, and if nobody clocked in to anything on a one-task visit, the visit's own
 * timer is the time for that task. Marks the visit costed when there is nothing to ask the owner.
 */
export async function closeTime(db: D1Database, visitId: number, people: number) {
  const v = await first<any>(db, "SELECT * FROM visits WHERE id = ?", visitId);
  if (!v) return false;
  await stopRunning(db, visitId);
  const tasks = await visitTasks(db, v), entries = await entriesFor(db, visitId);
  if (!entries.length && tasks.length === 1 && actualMinutes(v) > 0) {
    const t = tasks[0];
    await run(db, "INSERT INTO time_entries (visit_id, job_id, plan_id, item_id, quote_line_id, name, qty, est_minutes, people, minutes, source) VALUES (?,?,?,?,?,?,?,?,?,?, 'visit_timer')", v.id, v.job_id ?? null, v.plan_id ?? null, t.itemId, t.lineId, t.name, t.qty, t.estMinutes, people, actualMinutes(v));
  }
  const clocked = new Set((await entriesFor(db, visitId)).map((e) => e.quote_line_id)).size;
  const ask = needsPrompt({ isJob: !!v.job_id, taskCount: tasks.length, clockedTasks: clocked, expectedMaterialCents: v.job_id ? tasks.reduce((a, t) => a + t.materialCents, 0) : 0 });
  if (!ask) await run(db, "UPDATE visits SET costed_at = datetime('now') WHERE id = ? AND costed_at IS NULL", visitId);
  return ask;
}

/** Every finished, costed piece of work per price-book item: the samples the CRM learns from. */
export async function itemSamples(db: D1Database): Promise<Map<number, Sample[]>> {
  const rows = await all<any>(db, `SELECT te.item_id, COALESCE(te.job_id, -te.visit_id) AS grp, SUM(te.minutes) AS minutes, MAX(te.qty) AS qty
    FROM time_entries te JOIN visits v ON v.id = te.visit_id LEFT JOIN jobs j ON j.id = te.job_id
    WHERE te.item_id IS NOT NULL AND te.minutes > 0 AND v.costed_at IS NOT NULL AND (te.job_id IS NULL OR j.status IN ('done','paid'))
    GROUP BY te.item_id, grp`);
  const out = new Map<number, Sample[]>();
  for (const r of rows) out.set(r.item_id, [...(out.get(r.item_id) ?? []), { qty: r.qty, minutes: r.minutes }]);
  return out;
}

export async function learnedList(db: D1Database) {
  const samples = await itemSamples(db);
  if (!samples.size) return [];
  const items = await all<any>(db, `SELECT * FROM price_book_items WHERE active = 1 AND id IN (${[...samples.keys()].join(",")})`);
  const dismissed = new Set((await all<{ key: string }>(db, "SELECT key FROM learned_dismissed")).map((d) => d.key));
  return items.map((i) => { const l = learnItem(samples.get(i.id) ?? [], i.minutes_per_unit); return { item: i, ...l, key: `item:${i.id}:${l.learned}` }; })
    .map((x) => ({ ...x, dismissed: dismissed.has(x.key) })).sort((a, b) => Math.abs(b.diffPct) - Math.abs(a.diffPct));
}
