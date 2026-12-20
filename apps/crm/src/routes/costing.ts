/**
 * Production clock-ins (per line item, on the visit screen), the job costing questions after the work is done,
 * and the "what the CRM learned" list. The CRM suggests new times for the price book; the owner presses the button.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, type Html } from "../ui/html";
import { back, page, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt, parseDollars } from "../lib/money";
import { actualMinutes } from "../lib/visits";
import { clockTask, costResult, entriesFor, learnedList, splitMinutes, visitTasks, type Task } from "../lib/costing";
import { unitBudgetPrice } from "../lib/budget-store";
import { niceDate, on } from "./core";
import { jobReceiptCents } from "./receipts";

const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`);
const enc = (s: string) => encodeURIComponent(s);

/** The clock-in card on the visit screen: one big button per line item, with estimate and time so far. */
export async function clockCard(c: C, v: any): Promise<Html> {
  if (!on(c, "job_costing") || v.status !== "in_progress") return html``;
  const tasks = await visitTasks(c.env.DB, v), entries = await entriesFor(c.env.DB, v.id);
  const running = entries.find((e) => !e.ended_at && e.started_at);
  const sofar = (t: Task) => entries.filter((e) => e.quote_line_id === t.lineId).reduce((a, e) => a + (e.minutes ?? (e.started_at ? (Date.now() - Date.parse(e.started_at.replace(" ", "T") + "Z")) / 60000 : 0)), 0);
  if (tasks.length < 2 && !running) return html`<p class="muted">⏱ Time on site is being counted for ${tasks[0]?.name ?? "this visit"}.</p>`;
  return html`<div class="card"><h2 class="mt0">What are you working on?</h2><p class="muted mt0">Tap a task when you start it. The clock moves with you, so the numbers are real when the job is done.</p>
${tasks.map((t) => { const on_ = running?.quote_line_id === t.lineId, m = sofar(t); return html`<form method="post" action="/visits/${v.id}/clock" class="clock-row ${on_ ? "on" : ""}"><input type="hidden" name="line" value="${t.lineId}"><div><strong>${t.name}</strong><br><small>${t.estMinutes ? `Estimated ${mins(t.estMinutes)}` : "No estimate"}${m >= 1 ? ` · so far ${mins(m)}` : ""}${t.estMinutes && m > t.estMinutes ? " · over" : ""}</small></div><button class="btn ${on_ ? "danger" : "primary"}">${on_ ? "⏸ Stop" : "▶ Start"}</button></form>`; })}</div>`;
}

/** A card for the Today page: finished work still waiting for its two costing questions. */
export async function costingCard(c: C): Promise<Html> {
  const rows = await waiting(c.env.DB, 4);
  const learned = (await learnedList(c.env.DB)).filter((l) => l.suggest && !l.dismissed);
  if (!rows.length && !learned.length) return html``;
  return html`<div class="card"><h2>Job costing</h2>${rows.length ? html`<div class="list">${rows.map((v) => html`<a class="item" href="/visits/${v.id}/costing"><div class="t">${v.name}: ${v.title}</div><small>${niceDate(v.date)} · two quick questions</small></a>`)}</div>` : ""}
${learned.length ? html`<p class="mb0" style="margin-top:.6rem"><a href="/learned">💡 The CRM learned ${learned.length} new time${learned.length === 1 ? "" : "s"} from finished work</a></p>` : ""}</div>`;
}
const waiting = (db: D1Database, limit: number) => all<any>(db, `SELECT v.*, c.name FROM visits v JOIN customers c ON c.id = v.customer_id WHERE v.status = 'done' AND v.costed_at IS NULL AND v.finished_at > datetime('now','-30 days') AND (v.job_id IS NOT NULL OR EXISTS (SELECT 1 FROM time_entries te WHERE te.visit_id = v.id)) ORDER BY v.finished_at DESC LIMIT ${limit}`);

/** The numbers for one finished visit, or for its whole job when it belongs to one. */
async function result(c: C, v: any) {
  const db = c.env.DB, s = c.get("settings");
  const scope = v.job_id ? "job_id = ?" : "visit_id = ?", key = v.job_id ?? v.id;
  const tasks = await visitTasks(db, v);
  const entries = await all<any>(db, `SELECT * FROM time_entries WHERE ${scope} AND minutes > 0`, key);
  const mats = (await val<number>(db, `SELECT COALESCE(SUM(vm.cost_cents * vm.qty),0) FROM visit_materials vm JOIN visits v ON v.id = vm.visit_id WHERE v.${v.job_id ? "job_id" : "id"} = ?`, key)) ?? 0;
  const job = v.job_id ? await first<any>(db, "SELECT * FROM jobs WHERE id = ?", v.job_id) : null;
  const receiptCents = job && on(c, "receipts") ? await jobReceiptCents(db, job.id) : 0;
  const perTask = tasks.map((t) => ({ t, actual: entries.filter((e) => e.quote_line_id === t.lineId).reduce((a, e) => a + e.minutes, 0) }));
  const actual = entries.reduce((a, e) => a + e.minutes, 0);
  const r = costResult(s.rates, s.business.crewHourCents, { priceCents: job ? job.price_cents : v.price_cents, estMinutes: tasks.reduce((a, t) => a + t.estMinutes, 0), actualMinutes: actual, estMaterialCents: tasks.reduce((a, t) => a + t.materialCents, 0), actualMaterialCents: Math.round(mats), otherCents: (job ? job.dump_fees_cents + job.other_costs_cents : 0) + receiptCents, crewSize: s.business.crewSize });
  return { tasks, perTask, actual, mats: Math.round(mats), job, r, receiptCents, price: job ? job.price_cents : v.price_cents };
}

export function costingRoutes(app: Hono<AppEnv>) {
  app.post("/visits/:id/clock", async (c) => {
    const id = Number(c.req.param("id")), f = await c.req.parseBody();
    const v = await first<any>(c.env.DB, "SELECT * FROM visits WHERE id = ? AND status = 'in_progress'", id);
    if (!v) return c.redirect(`/visits/${id}`);
    const task = (await visitTasks(c.env.DB, v)).find((t) => t.lineId === Number(f.line));
    if (task) await clockTask(c.env.DB, v, task, c.get("settings").business.crewSize, c.get("staffId") ?? null);
    return c.redirect(`/visits/${id}`);
  });

  app.get("/visits/:id/costing", async (c) => {
    const id = Number(c.req.param("id")), db = c.env.DB;
    const v = await first<any>(db, "SELECT v.*, c.name FROM visits v JOIN customers c ON c.id = v.customer_id WHERE v.id = ?", id);
    if (!v) return c.notFound();
    if (v.status !== "done") return c.redirect(`/visits/${id}`);
    const x = await result(c, v);
    if (v.costed_at && !c.req.query("edit")) {
      const icon = x.r.verdict === "loss" ? "🚩" : x.r.verdict === "thin" ? "👀" : "✅";
      const learned = (await learnedList(db)).filter((l) => l.suggest && !l.dismissed);
      return page(c, "Job costing", html`${back(`/visits/${id}`, v.title)}<h1>${x.job ? x.job.name : v.title}</h1><p class="muted">${v.name} · ${niceDate(v.date)}${x.job ? " · the whole job so far" : ""}</p>
<div class="card ${x.r.verdict === "loss" ? "bad-edge" : "good-edge"}"><p style="font-size:1.15rem;margin:0"><span aria-hidden="true">${icon}</span> <strong>${x.r.headline}</strong></p></div>
<div class="tiles"><div class="tile"><small>Price</small><strong>${fmt(x.price)}</strong><span>what you charged</span></div><div class="tile"><small>Break-even</small><strong>${fmt(x.r.breakEvenCents)}</strong><span>${c.get("settings").rates ? "time, materials and overhead" : "time and materials"}</span></div>
<div class="tile ${x.r.netCents < 0 ? "" : "hero"}"><small>${x.r.netCents < 0 ? "Lost" : "Kept"}</small><strong>${fmt(Math.abs(x.r.netCents))}</strong><span>${x.r.netPct}% of the price</span></div><div class="tile"><small>Budget price for this work</small><strong>${fmt(x.r.budgetPriceCents)}</strong><span>what it should sell for</span></div></div>
<div class="card"><h2 class="mt0">Estimate against actual</h2><table><tr><th>Task</th><th class="num">Estimated</th><th class="num">Actual</th><th class="num"></th></tr>
${x.perTask.map(({ t, actual }) => { const d = t.estMinutes ? Math.round(((actual - t.estMinutes) / t.estMinutes) * 100) : 0; return html`<tr><td>${t.name}</td><td class="num">${mins(t.estMinutes)}</td><td class="num">${actual ? mins(actual) : "not timed"}</td><td class="num">${actual && t.estMinutes ? html`<span class="pill ${d > 10 ? "red" : d < -10 ? "green" : "gray"}">${d > 0 ? "+" : ""}${d}%</span>` : ""}</td></tr>`; })}
<tr><td>Materials and fees</td><td class="num">${fmt(x.tasks.reduce((a, t) => a + t.materialCents, 0))}</td><td class="num">${fmt(x.mats + (x.job ? x.job.dump_fees_cents + x.job.other_costs_cents : 0))}</td><td></td></tr></table></div>
${learned.length ? html`<p><a class="btn" href="/learned">💡 See what the CRM learned (${learned.length})</a></p>` : html`<p class="muted">Saved. After three finished jobs of the same kind, the CRM suggests a better time for your price book.</p>`}
<p><a href="/visits/${id}/costing?edit=1">Change these numbers</a></p>`, { active: "costing" });
    }
    const entries = await entriesFor(db, id);
    const clocked = x.tasks.map((t) => entries.filter((e) => e.quote_line_id === t.lineId).reduce((a, e) => a + (e.minutes ?? 0), 0));
    const total = actualMinutes(v);
    const fill = clocked.some((m) => m > 0) ? clocked.map((m) => Math.round(m)) : splitMinutes(total, x.tasks.map((t) => t.estMinutes));
    const logged = await all<any>(db, "SELECT * FROM visit_materials WHERE visit_id = ?", id);
    const expected = x.tasks.filter((t) => t.materialCents > 0);
    return page(c, "Job costing", html`${back(`/visits/${id}`, v.title)}<h1>Two quick questions</h1><p class="muted">${v.name} · ${v.title} · on site ${mins(total)}. Your answers make the next quote more accurate.</p>
<form method="post" action="/visits/${id}/costing"><div class="card"><h2 class="mt0">1. How long did each part take?</h2><p class="muted mt0">${clocked.some((m) => m > 0) ? "Filled in from the clock-ins." : x.tasks.length > 1 ? "Nobody clocked in to tasks, so the time on site is split by the estimates. Fix what's off." : "From the visit timer."}</p>
${x.tasks.map((t, i) => html`<div class="spread" style="padding:.5rem 0;border-top:1px solid #f0ebe2"><label for="m${i}" style="margin:0;flex:1">${t.name}<br><small class="muted">estimated ${mins(t.estMinutes)}</small></label><span class="row" style="flex-wrap:nowrap"><input id="m${i}" name="min_${t.lineId}" inputmode="numeric" value="${fill[i] || ""}" style="width:5.5rem;text-align:right"> min</span></div>`)}</div>
<div class="card"><h2 class="mt0">2. What did materials and fees really cost?</h2>
${x.receiptCents ? html`<div class="warn">Receipts filed to this job add up to ${fmt(x.receiptCents)} and are already counted. Only add below what you don't have a receipt for.</div>` : ""}
${logged.length ? html`<p class="muted mt0">Already logged on this visit: ${logged.map((m) => `${m.name} ${fmt(m.cost_cents * m.qty)}`).join(", ")}.</p>` : ""}
${expected.filter((t) => !logged.length).map((t) => html`<div class="spread" style="padding:.5rem 0;border-top:1px solid #f0ebe2"><label for="c${t.lineId}" style="margin:0;flex:1">${t.name}<br><small class="muted">estimated ${fmt(t.materialCents)}</small></label><span class="row" style="flex-wrap:nowrap">$ <input id="c${t.lineId}" name="mat_${t.lineId}" inputmode="decimal" value="${(t.materialCents / 100).toFixed(2)}" style="width:6.5rem;text-align:right"></span></div>`)}
<div class="form-row" style="margin-top:.5rem"><div><label for="ex">Anything extra (dump fee, rental, a run to the store)</label><input id="ex" name="extra" inputmode="decimal" placeholder="0.00"></div><div><label for="nt">Anything to remember next time?</label><input id="nt" name="note" value="${v.cost_note ?? ""}" placeholder="e.g. Steep back yard, add 20 minutes"></div></div></div>
<p><button class="btn primary big">Save and see how it came out</button></p></form>`, { active: "costing" });
  });

  app.post("/visits/:id/costing", async (c) => {
    const id = Number(c.req.param("id")), db = c.env.DB, f = await c.req.parseBody();
    const v = await first<any>(db, "SELECT * FROM visits WHERE id = ? AND status = 'done'", id);
    if (!v) return c.redirect(`/visits/${id}`);
    const tasks = await visitTasks(db, v), people = c.get("settings").business.crewSize;
    await run(db, "DELETE FROM time_entries WHERE visit_id = ?", id);
    for (const t of tasks) {
      const m = Math.min(6000, Math.max(0, Number(f[`min_${t.lineId}`]) || 0));
      if (m > 0) await run(db, "INSERT INTO time_entries (visit_id, job_id, plan_id, item_id, quote_line_id, name, qty, est_minutes, people, minutes, source) VALUES (?,?,?,?,?,?,?,?,?,?, 'costing')", id, v.job_id ?? null, v.plan_id ?? null, t.itemId, t.lineId, t.name, t.qty, t.estMinutes, people, m);
      const mat = f[`mat_${t.lineId}`] != null ? parseDollars(String(f[`mat_${t.lineId}`])) : null;
      if (mat != null && mat > 0) await run(db, "INSERT INTO visit_materials (visit_id, name, qty, unit, cost_cents) VALUES (?,?,1,'total',?)", id, t.name, mat);
    }
    const extra = parseDollars(String(f.extra ?? "")) ?? 0;
    if (extra > 0) {
      if (v.job_id) await run(db, "UPDATE jobs SET other_costs_cents = other_costs_cents + ? WHERE id = ?", extra, v.job_id);
      else await run(db, "INSERT INTO visit_materials (visit_id, name, qty, unit, cost_cents) VALUES (?, 'Extra costs', 1, 'total', ?)", id, extra);
    }
    await run(db, "UPDATE visits SET costed_at = datetime('now'), cost_note = ? WHERE id = ?", String(f.note ?? "").trim().slice(0, 300) || null, id);
    await audit(db, "job_costed", { customerId: v.customer_id, entity: "visit", entityId: id, detail: v.title });
    return c.redirect(`/visits/${id}/costing`);
  });

  app.get("/costing", async (c) => {
    const db = c.env.DB, wait = await waiting(db, 30);
    const done = await all<any>(db, "SELECT v.*, c.name FROM visits v JOIN customers c ON c.id = v.customer_id WHERE v.costed_at IS NOT NULL AND v.status = 'done' AND (v.job_id IS NOT NULL OR v.price_cents > 0) ORDER BY v.costed_at DESC LIMIT 25");
    const rows = [];
    for (const v of done) rows.push({ v, x: await result(c, v) });
    const learned = (await learnedList(db)).filter((l) => l.suggest && !l.dismissed);
    return page(c, "Job costing", html`<h1>Job costing</h1><p class="muted">Every finished job, estimate against actual. The crew clocks in to tasks on the visit screen; you answer two questions when it's done.</p>
${learned.length ? html`<p><a class="btn primary" href="/learned">💡 The CRM learned ${learned.length} new time${learned.length === 1 ? "" : "s"}</a></p>` : ""}
<div class="card"><h2 class="mt0">Waiting for you</h2><div class="list">${wait.map((v) => html`<a class="item" href="/visits/${v.id}/costing"><div class="t">${v.name}: ${v.title}</div><small>${niceDate(v.date)} · two quick questions</small></a>`)}</div>${wait.length ? "" : html`<p class="empty mb0">Nothing waiting. Nice.</p>`}</div>
<div class="card"><h2 class="mt0">Recently costed</h2><div class="list">${rows.map(({ v, x }) => html`<a class="item" href="/visits/${v.id}/costing"><div class="spread"><span class="t">${v.name}: ${x.job ? x.job.name : v.title}</span><span class="pill ${x.r.verdict === "loss" ? "red" : x.r.verdict === "thin" ? "amber" : "green"}">${x.r.netCents < 0 ? "lost" : "kept"} ${fmt(Math.abs(x.r.netCents))}</span></div><small>${niceDate(v.date)} · ${x.r.headline}</small></a>`)}</div>${rows.length ? "" : html`<p class="empty mb0">Nothing costed yet. Finish a visit to start.</p>`}</div>`, { active: "costing" });
  });

  // ---- What the CRM learned
  app.get("/learned", async (c) => {
    const list = await learnedList(c.env.DB), s = c.get("settings");
    const open = list.filter((l) => l.suggest && !l.dismissed), rest = list.filter((l) => !(l.suggest && !l.dismissed));
    const unit = (i: any) => i.unit.replace("per ", "");
    // Square-foot prices are fractions of a cent, so they're shown per 1,000 sq ft.
    const k = (i: any) => (i.unit === "per sq ft" ? 1000 : 1), per = (i: any) => (i.unit === "per sq ft" ? "1,000 sq ft" : unit(i));
    return page(c, "What the CRM learned", html`${back("/costing", "Job costing")}<h1>What the CRM learned</h1><p class="muted">From the real times on finished work. A suggestion appears after three finished jobs of the same kind, when your price book is off by 15% or more. Nothing changes until you press the button.</p>
${open.map((l) => { const now = s.rates ? unitBudgetPrice(s.rates, l.item, s.business.crewSize).priceCents : null, then = s.rates ? unitBudgetPrice(s.rates, { ...l.item, minutes_per_unit: l.learned! }, s.business.crewSize).priceCents : null;
      return html`<div class="card"><h2 class="mt0">${l.item.name}</h2><p>Your price book says <strong>${l.item.minutes_per_unit} min</strong> per ${unit(l.item)}. Over ${l.n} finished jobs it really took <strong>${l.learned} min</strong> (${l.diffPct > 0 ? "+" : ""}${l.diffPct}%).${now != null && then != null ? html`<br>Budget price per ${per(l.item)}: ${fmt(now * k(l.item))} now, ${fmt(then * k(l.item))} with the real time. You charge ${fmt(l.item.price_cents * k(l.item))}.` : ""}</p>
<div class="row"><form method="post" action="/learned/${l.item.id}/apply"><input type="hidden" name="minutes" value="${l.learned}"><button class="btn primary">Use ${l.learned} min from now on</button></form><form method="post" action="/learned/${l.item.id}/dismiss"><input type="hidden" name="key" value="${l.key}"><button class="btn">Not now</button></form></div></div>`; })}
${open.length ? "" : html`<div class="card"><p class="empty mb0">No suggestions right now. ${list.length ? "Your price book matches the real times." : "Finish and cost a few jobs and they'll show up here."}</p></div>`}
${rest.length ? html`<div class="card"><h2 class="mt0">Still learning</h2><table><tr><th>Service</th><th class="num">Book</th><th class="num">Real so far</th><th class="num">Jobs</th></tr>${rest.map((l) => html`<tr><td>${l.item.name}</td><td class="num">${l.item.minutes_per_unit} min</td><td class="num">${l.learned != null ? `${l.learned} min` : "needs 3"}</td><td class="num">${l.n}</td></tr>`)}</table></div>` : ""}`, { active: "costing" });
  });
  app.post("/learned/:id/apply", async (c) => {
    const id = Number(c.req.param("id")), f = await c.req.parseBody(), m = Number(f.minutes);
    const item = await first<any>(c.env.DB, "SELECT * FROM price_book_items WHERE id = ?", id);
    if (!item || !(m > 0)) return c.redirect("/learned");
    await run(c.env.DB, "UPDATE price_book_items SET minutes_per_unit = ? WHERE id = ?", m, id);
    await audit(c.env.DB, "time_learned", { entity: "price_book", entityId: id, detail: `${item.name}: ${item.minutes_per_unit} to ${m} min per unit (learned from finished work)` });
    return c.redirect(`/learned?ok=${enc(`${item.name} now uses ${m} minutes. New quotes pick it up; signed work keeps its price.`)}`);
  });
  app.post("/learned/:id/dismiss", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT OR IGNORE INTO learned_dismissed (key) VALUES (?)", String(f.key ?? "").slice(0, 80));
    return c.redirect("/learned");
  });
}
