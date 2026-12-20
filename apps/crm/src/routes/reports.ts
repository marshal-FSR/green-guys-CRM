/** Reports: a handful of numbers that matter for a one-crew landscaper. Every number clicks through to its list. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page } from "../ui/layout";
import { all, first } from "../lib/db";
import { fmt, jobProfit } from "../lib/money";
import { seattleToday } from "../lib/plans";
import { actualMinutes } from "../lib/visits";
import { on } from "./core";
import { takeSnapshot } from "../lib/snapshot";
import { buildInsights, type Insight } from "../lib/insights";
import { barChart, rowBars, splitBar } from "../ui/charts";
import type { Html } from "../ui/html";
import type { C } from "../ui/layout";

const ICON = { fix: "🚩", watch: "👀", good: "✅" } as const;
/** A list of insights, each with the button that acts on it. */
export function insightList(items: Insight[]): Html {
  return html`${items.map((i) => html`<div class="check-row ${i.level}"><span aria-hidden="true">${ICON[i.level]}</span><div style="flex:1"><strong>${i.title}</strong><br><span class="muted">${i.text}</span>${i.action ? html`<br><a class="btn small" style="margin-top:.4rem" href="${i.action.href}">${i.action.label} →</a>` : ""}</div></div>`)}`;
}
export const snapshotFor = (c: C) => takeSnapshot(c.env.DB, c.get("settings"), { budget: on(c, "budget"), costing: on(c, "job_costing"), receipts: on(c, "receipts") });
/** The Today page card: the three things most worth doing. */
export async function insightsCard(c: C): Promise<Html> {
  const top = buildInsights(await snapshotFor(c)).filter((i) => i.level !== "good").slice(0, 3);
  if (!top.length) return html``;
  return html`<div class="card"><div class="spread"><h2 class="mb0">Worth your attention</h2><a href="/reports">All reports</a></div>${insightList(top)}${on(c, "ask_claude") ? html`<p class="mb0" style="margin-top:.6rem"><a href="/ask">✨ Ask Claude about your numbers</a></p>` : ""}</div>`;
}

export function reportRoutes(app: Hono<AppEnv>) {
  app.get("/reports", async (c) => {
    const db = c.env.DB;
    const today = seattleToday();
    const thisM = today.slice(0, 7);
    const d = new Date(`${thisM}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
    const lastM = d.toISOString().slice(0, 7);
    const rev = await all<any>(db, "SELECT substr(created_at,1,7) m, SUM(amount_cents - refunded_cents) v FROM payments WHERE status = 'succeeded' AND substr(created_at,1,7) IN (?,?) GROUP BY m", thisM, lastM);
    const revThis = rev.find((r) => r.m === thisM)?.v ?? 0, revLast = rev.find((r) => r.m === lastM)?.v ?? 0;
    const quotes = await first<any>(db, "SELECT SUM(CASE WHEN status != 'draft' THEN 1 ELSE 0 END) sent, SUM(CASE WHEN status = 'signed' THEN 1 ELSE 0 END) signed FROM quotes WHERE created_at > datetime('now','-90 days') AND kind = 'quote'");
    const plans = await all<any>(db, "SELECT * FROM service_plans WHERE status = 'active'");
    const mrr = plans.reduce((a, p) => a + Math.round(p.season_total_cents / 12), 0);
    const unpaid = await first<any>(db, "SELECT COALESCE(SUM(total_cents - paid_cents - deposit_applied_cents),0) v FROM invoices WHERE status = 'sent'");
    const visits = await all<any>(db, "SELECT title, planned_minutes, started_at, finished_at FROM visits WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND date > date('now','-180 days')");
    const byService = new Map<string, { planned: number; actual: number; n: number }>();
    for (const v of visits) {
      const a = actualMinutes(v);
      if (!a) continue;
      const k = v.title.replace(/\s*\(day \d+ of \d+\)/, "");
      const r = byService.get(k) ?? { planned: 0, actual: 0, n: 0 };
      r.planned += v.planned_minutes; r.actual += a; r.n++;
      byService.set(k, r);
    }
    const services = [...byService.entries()].sort((a, b) => b[1].actual / b[1].planned - a[1].actual / a[1].planned);
    const jobs = on(c, "jobs") ? await all<any>(db, "SELECT j.*, (SELECT COALESCE(SUM(CAST((julianday(finished_at) - julianday(started_at)) * 1440 AS INTEGER)),0) FROM visits WHERE job_id = j.id AND status = 'done') AS mins, (SELECT COALESCE(SUM(qty*cost_cents),0) FROM visit_materials vm JOIN visits v ON v.id = vm.visit_id WHERE v.job_id = j.id) AS mat FROM jobs j WHERE j.status = 'done'") : [];
    const margins = jobs.map((j) => jobProfit({ priceCents: j.price_cents, actualMinutes: j.mins, crewHourCents: c.get("settings").business.crewHourCents, materialsCents: j.mat, dumpFeesCents: j.dump_fees_cents, otherCents: j.other_costs_cents }).marginPct);
    const avgMargin = margins.length ? Math.round((margins.reduce((a, b) => a + b, 0) / margins.length) * 10) / 10 : null;
    const pct = (a: number, b: number) => (b ? `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%` : "");
    const snap = await snapshotFor(c), insights = buildInsights(snap);
    const usd = (v: number) => fmt(v, { whole: true });
    const mon = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    const wk = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" });
    return page(c, "Reports", html`<h1>Reports</h1>
<div class="card"><h2 class="mt0">What to do next</h2><p class="muted mt0">Worked out from everything the CRM has recorded. Most important first.</p>${insightList(insights)}</div>
<div class="stats">
<a class="card" href="/payments"><div class="stat">${fmt(revThis, { whole: true })}</div><div class="stat-label">Collected this month</div><small class="muted">${fmt(revLast, { whole: true })} last month ${pct(revThis, revLast)}</small></a>
<a class="card" href="/quotes?status=signed"><div class="stat">${quotes?.signed ?? 0} of ${quotes?.sent ?? 0}</div><div class="stat-label">Quotes signed (90 days)</div><small class="muted">${quotes?.sent ? Math.round(((quotes.signed ?? 0) / quotes.sent) * 100) : 0}% close rate</small></a>
<a class="card" href="/plans"><div class="stat">${fmt(mrr, { whole: true })}</div><div class="stat-label">Monthly recurring revenue</div><small class="muted">${plans.length} active plans, season ÷ 12</small></a>
<a class="card" href="/invoices?status=due"><div class="stat">${fmt(unpaid?.v, { whole: true })}</div><div class="stat-label">Unpaid total</div></a></div>
<div class="grid two" style="margin-top:1rem"><div class="card"><h2 class="mt0">Money collected, last 12 months</h2>${barChart({ title: "Money collected by month", bars: snap.revenueByMonth.map((m) => ({ label: mon(m.month), value: m.cents })), format: usd, target: snap.budget ? { value: Math.round(snap.budget.salesGoalCents / 12), label: "Budget per month" } : undefined })}</div>
<div class="card"><h2 class="mt0">Hours on site, last 8 weeks</h2>${barChart({ title: "Hours on site by week", bars: snap.weeklyHours.map((w) => ({ label: wk(w.week), value: w.hours })), format: (v) => `${Math.round(v * 10) / 10} h`, target: { value: snap.capacityHoursWeek, label: "Full week" } })}<p class="muted mb0">Timed visits only. The dashed line is a fully booked week from your working hours.</p></div>
<div class="card"><h2 class="mt0">Quotes, last 90 days</h2>${rowBars({ rows: [{ label: "Sent", value: snap.quotes.sent90 }, { label: "Signed", value: snap.quotes.signed90, note: snap.quotes.sent90 ? `${Math.round((snap.quotes.signed90 / snap.quotes.sent90) * 100)}% of sent` : "" }, { label: "Declined", value: snap.quotes.declined90 }, { label: "No answer after a week", value: snap.quotes.waitingOver7 }], format: (v) => String(v) })}</div>
<div class="card"><h2 class="mt0">Money you're owed</h2>${splitBar({ label: "Unpaid invoices by age", parts: [{ label: "Not due yet", value: snap.aging.currentCents, color: "#3d8b4f" }, { label: "Up to 30 days late", value: snap.aging.late30Cents, color: "#d28e05" }, { label: "More than 30 days late", value: snap.aging.olderCents, color: "#c0392b" }], format: usd })}</div></div>
<div class="card"><h2 class="mt0">Where you under-quote</h2><p class="muted">Planned vs real minutes by service, last 6 months. Over 100% means it takes longer than you planned.</p>
<table><thead><tr><th>Service</th><th class="num">Visits</th><th class="num">Planned</th><th class="num">Real</th><th class="num">Real ÷ planned</th></tr></thead><tbody>${services.map(([k, r]) => { const ratio = Math.round((r.actual / r.planned) * 100); return html`<tr><td><a href="/visits?q=${encodeURIComponent(k)}&when=past">${k}</a></td><td class="num">${r.n}</td><td class="num">${Math.round(r.planned / r.n)} min</td><td class="num">${Math.round(r.actual / r.n)} min</td><td class="num" style="color:${ratio > 110 ? "#a33b25" : ratio < 90 ? "#25652f" : "inherit"}">${ratio}%</td></tr>`; })}</tbody></table>${services.length ? "" : html`<p class="empty">Not enough timed visits yet.</p>`}</div>
${on(c, "jobs") ? html`<a class="card" href="/jobs?status=done" style="display:block;text-decoration:none;color:inherit"><div class="stat">${avgMargin != null ? `${avgMargin}%` : "-"}</div><div class="stat-label">Average job margin (${jobs.length} finished jobs)</div></a>` : ""}`, { active: "reports" });
  });
}
