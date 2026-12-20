/** Gathers the numbers behind the Reports page, the insights and Ask Claude in one place. Reads only. */
import { all, first, val } from "./db";
import type { Snapshot } from "./insights";
import type { AllSettings } from "./settings";
import { computeBudget, judgePrice } from "./budget";
import { activeBudget, parseBudget, unitBudgetPrice } from "./budget-store";
import { learnedList } from "./costing";
import { seattleToday, addDays } from "./plans";
import { dayMinutes } from "./settings";
import { actualMinutes } from "./visits";

const n = async (db: D1Database, sql: string, ...p: unknown[]) => (await val<number>(db, sql, ...p)) ?? 0;

/**
 * How much of the budget year there is data for: from January 1, or from the first payment the CRM recorded that year
 * if it started part-way through. Keeps a new CRM from being told it's 98% behind budget.
 */
export async function yearFractionWithData(db: D1Database, year: number, today: string): Promise<number> {
  const t = Number(today.slice(0, 4));
  if (t < year) return 0;
  const end = t > year ? `${year}-12-31` : today;
  const firstPay = await val<string>(db, "SELECT MIN(substr(created_at,1,10)) FROM payments WHERE status = 'succeeded' AND created_at LIKE ?", `${year}%`);
  const start = firstPay && firstPay > `${year}-01-01` ? firstPay : `${year}-01-01`;
  return Math.max(0, Math.min(1, (Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / (365 * 86400000)));
}

export async function takeSnapshot(db: D1Database, s: AllSettings, feats: { budget: boolean; costing: boolean; receipts?: boolean }): Promise<Snapshot> {
  const today = seattleToday(), year = today.slice(0, 4);
  // Revenue for the last 12 months, including months with nothing.
  const rev = await all<{ m: string; v: number }>(db, "SELECT substr(created_at,1,7) m, SUM(amount_cents - refunded_cents) v FROM payments WHERE status = 'succeeded' AND created_at > date('now','-13 months') GROUP BY m");
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(`${today.slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - i); months.push(d.toISOString().slice(0, 7)); }
  const plans = await all<any>(db, "SELECT season_total_cents FROM service_plans WHERE status = 'active'");
  const open = await all<any>(db, "SELECT total_cents - paid_cents - deposit_applied_cents AS bal, due_date FROM invoices WHERE status = 'sent'");
  const aging = { currentCents: 0, late30Cents: 0, olderCents: 0, overdueCount: 0 };
  const d30 = addDays(today, -30);
  for (const i of open) { const b = Math.max(0, i.bal); if (!b) continue; if (!i.due_date || i.due_date >= today) aging.currentCents += b; else { aging.overdueCount++; if (i.due_date >= d30) aging.late30Cents += b; else aging.olderCents += b; } }
  const q = await first<any>(db, "SELECT SUM(CASE WHEN status != 'draft' THEN 1 ELSE 0 END) sent, SUM(CASE WHEN status = 'signed' THEN 1 ELSE 0 END) signed, SUM(CASE WHEN status = 'declined' THEN 1 ELSE 0 END) declined FROM quotes WHERE created_at > datetime('now','-90 days')");
  const visits = await all<any>(db, "SELECT title, planned_minutes, started_at, finished_at, date FROM visits WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND date > date('now','-6 months')");
  const by = new Map<string, { planned: number; actual: number; n: number }>();
  const weeks = new Map<string, number>();
  const monday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  for (const v of visits) {
    const a = actualMinutes(v);
    if (!a) continue;
    const k = v.title.replace(/\s*\(day \d+ of \d+\)/, "");
    const r = by.get(k) ?? { planned: 0, actual: 0, n: 0 };
    r.planned += v.planned_minutes; r.actual += a; r.n++; by.set(k, r);
    weeks.set(monday(v.date), (weeks.get(monday(v.date)) ?? 0) + a / 60);
  }
  const weekly: { week: string; hours: number }[] = [];
  for (let i = 8; i >= 1; i--) { const w = monday(addDays(today, -7 * i)); weekly.push({ week: w, hours: Math.round((weeks.get(w) ?? 0) * 10) / 10 }); }

  let budget: Snapshot["budget"] = null;
  const priceBook = { belowBreakEven: 0, underGoal: 0, guesses: await n(db, "SELECT COUNT(*) FROM price_book_items WHERE active = 1 AND is_guess = 1") };
  const ab = feats.budget ? await activeBudget(db) : null;
  if (ab) {
    const k = computeBudget(parseBudget(ab));
    const frac = await yearFractionWithData(db, ab.year, today);
    const ytd = await n(db, "SELECT COALESCE(SUM(amount_cents - refunded_cents),0) FROM payments WHERE status = 'succeeded' AND created_at LIKE ?", `${ab.year}%`);
    const onSite = await n(db, "SELECT COALESCE(SUM((julianday(finished_at) - julianday(started_at)) * 1440),0) FROM visits WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND date LIKE ?", `${ab.year}%`);
    const hours = (onSite / 60) * s.business.crewSize;
    budget = { salesGoalCents: k.budget.salesGoalCents, salesToDateBudgetCents: Math.round(k.budget.salesGoalCents * Math.min(1, frac)), salesYtdCents: ytd, sellHourCents: k.rates.sellHourCents, breakEvenHourCents: k.rates.breakEvenHourCents, salesPerBillableHourCents: hours > 20 ? Math.round(ytd / hours) : 0, profitPct: k.budget.profitPct };
    for (const i of await all<any>(db, "SELECT * FROM price_book_items WHERE active = 1")) {
      const u = unitBudgetPrice(k.rates, i, s.business.crewSize), v = judgePrice(i.price_cents, u.breakEvenCents, u.priceCents).verdict;
      if (v === "loss") priceBook.belowBreakEven++; else if (v === "thin") priceBook.underGoal++;
    }
  }
  const costed = feats.costing ? await all<any>(db, "SELECT v.id, v.job_id, v.price_cents, j.price_cents AS job_price, j.dump_fees_cents, j.other_costs_cents, (SELECT COALESCE(SUM(minutes),0) FROM time_entries te WHERE te.visit_id = v.id) AS mins, (SELECT COALESCE(SUM(qty * cost_cents),0) FROM visit_materials vm WHERE vm.visit_id = v.id) AS mat FROM visits v LEFT JOIN jobs j ON j.id = v.job_id WHERE v.costed_at > datetime('now','-30 days') AND (v.job_id IS NOT NULL OR v.price_cents > 0)") : [];
  const hourCost = budget ? budget.breakEvenHourCents * s.business.crewSize : s.business.crewHourCents;
  const losses = costed.filter((v) => (v.job_id ? v.job_price : v.price_cents) < (v.mins / 60) * hourCost + v.mat + (v.dump_fees_cents ?? 0) + (v.other_costs_cents ?? 0)).length;

  return {
    today,
    revenueByMonth: months.map((m) => ({ month: m, cents: rev.find((r) => r.m === m)?.v ?? 0 })),
    mrrCents: plans.reduce((a, p) => a + Math.round(p.season_total_cents / 12), 0), activePlans: plans.length,
    unpaidCents: aging.currentCents + aging.late30Cents + aging.olderCents, aging,
    quotes: { sent90: q?.sent ?? 0, signed90: q?.signed ?? 0, declined90: q?.declined ?? 0, waitingOver7: await n(db, "SELECT COUNT(*) FROM quotes WHERE status IN ('sent','opened') AND kind != 'renewal' AND sent_at < datetime('now','-7 days')") },
    services: [...by.entries()].map(([name, r]) => ({ name, visits: r.n, plannedMin: Math.round(r.planned / r.n), actualMin: Math.round(r.actual / r.n), ratioPct: r.planned > 0 ? Math.round((r.actual / r.planned) * 100) : 100 })).sort((a, b) => b.ratioPct - a.ratioPct),
    weeklyHours: weekly, capacityHoursWeek: Math.round((dayMinutes(s.business) / 60) * s.business.workDays.length * s.business.crews * 10) / 10,
    customers: { active: await n(db, "SELECT COUNT(*) FROM customers WHERE status = 'active'"), withPlan: await n(db, "SELECT COUNT(DISTINCT customer_id) FROM service_plans WHERE status = 'active'"), onAutopay: await n(db, "SELECT COUNT(DISTINCT sp.customer_id) FROM service_plans sp JOIN customers c ON c.id = sp.customer_id WHERE sp.status = 'active' AND c.autopay = 1") },
    failedPayments30: await n(db, "SELECT COUNT(*) FROM payments WHERE status = 'failed' AND created_at > datetime('now','-30 days')"),
    requestsNew: await n(db, "SELECT COUNT(*) FROM requests WHERE status = 'new'"), requestsOlderThan2Days: await n(db, "SELECT COUNT(*) FROM requests WHERE status = 'new' AND created_at < datetime('now','-2 days')"),
    asksWaiting: await n(db, "SELECT COUNT(*) FROM skip_requests WHERE status = 'waiting'"),
    thumbsUp30: await n(db, "SELECT COUNT(*) FROM visits WHERE rating = 1 AND date > date('now','-30 days')"), thumbsDown30: await n(db, "SELECT COUNT(*) FROM visits WHERE rating = -1 AND date > date('now','-30 days')"),
    costing: { waiting: feats.costing ? await n(db, "SELECT COUNT(*) FROM visits v WHERE v.status = 'done' AND v.costed_at IS NULL AND v.finished_at > datetime('now','-30 days') AND (v.job_id IS NOT NULL OR EXISTS (SELECT 1 FROM time_entries te WHERE te.visit_id = v.id))") : 0, costed30: costed.length, losses30: losses },
    learnedOpen: feats.costing ? (await learnedList(db)).filter((l) => l.suggest && !l.dismissed).length : 0,
    receipts: feats.receipts ? {
      toSort: await n(db, "SELECT COUNT(*) FROM receipts WHERE status = 'new'"),
      oldestDays: Math.floor(await n(db, "SELECT COALESCE(MAX(julianday('now') - julianday(created_at)),0) FROM receipts WHERE status = 'new'")),
      spentThisMonthCents: await n(db, "SELECT COALESCE(SUM(amount_cents),0) FROM receipts WHERE status = 'filed' AND spent_on LIKE ?", `${today.slice(0, 7)}%`),
      byCategoryThisYear: (await all<any>(db, "SELECT category, bucket, SUM(amount_cents) v FROM receipts WHERE status = 'filed' AND spent_on LIKE ? GROUP BY category, bucket ORDER BY v DESC LIMIT 25", `${year}%`)).map((r) => ({ category: r.category, type: r.bucket === "job" ? "job cost" : "overhead", dollars: Math.round(r.v / 100) })),
    } : { toSort: 0, oldestDays: 0, spentThisMonthCents: 0, byCategoryThisYear: [] },
    budget, priceBook,
  };
}
