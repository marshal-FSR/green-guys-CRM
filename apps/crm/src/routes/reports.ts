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
    return page(c, "Reports", html`<h1>Reports</h1><div class="stats">
<a class="card" href="/payments"><div class="stat">${fmt(revThis, { whole: true })}</div><div class="stat-label">Collected this month</div><small class="muted">${fmt(revLast, { whole: true })} last month ${pct(revThis, revLast)}</small></a>
<a class="card" href="/quotes?status=signed"><div class="stat">${quotes?.signed ?? 0} of ${quotes?.sent ?? 0}</div><div class="stat-label">Quotes signed (90 days)</div><small class="muted">${quotes?.sent ? Math.round(((quotes.signed ?? 0) / quotes.sent) * 100) : 0}% close rate</small></a>
<a class="card" href="/plans"><div class="stat">${fmt(mrr, { whole: true })}</div><div class="stat-label">Monthly recurring revenue</div><small class="muted">${plans.length} active plans, season ÷ 12</small></a>
<a class="card" href="/invoices?status=due"><div class="stat">${fmt(unpaid?.v, { whole: true })}</div><div class="stat-label">Unpaid total</div></a></div>
<div class="card"><h2 class="mt0">Where you under-quote</h2><p class="muted">Planned vs real minutes by service, last 6 months. Over 100% means it takes longer than you planned.</p>
<table><thead><tr><th>Service</th><th class="num">Visits</th><th class="num">Planned</th><th class="num">Real</th><th class="num">Real ÷ planned</th></tr></thead><tbody>${services.map(([k, r]) => { const ratio = Math.round((r.actual / r.planned) * 100); return html`<tr><td><a href="/visits?q=${encodeURIComponent(k)}&when=past">${k}</a></td><td class="num">${r.n}</td><td class="num">${Math.round(r.planned / r.n)} min</td><td class="num">${Math.round(r.actual / r.n)} min</td><td class="num" style="color:${ratio > 110 ? "#a33b25" : ratio < 90 ? "#25652f" : "inherit"}">${ratio}%</td></tr>`; })}</tbody></table>${services.length ? "" : html`<p class="empty">Not enough timed visits yet.</p>`}</div>
${on(c, "jobs") ? html`<a class="card" href="/jobs?status=done" style="display:block;text-decoration:none;color:inherit"><div class="stat">${avgMargin != null ? `${avgMargin}%` : "-"}</div><div class="stat-label">Average job margin (${jobs.length} finished jobs)</div></a>` : ""}`, { active: "reports" });
  });
}
