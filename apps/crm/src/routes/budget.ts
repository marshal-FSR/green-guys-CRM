/**
 * The Budget: what the business costs to run this year, and the prices that follow from it.
 * /budget is the budget itself, /budget/prices checks the price book against it, and /quotes/:id/pricing walks a quote
 * line by line from crew time to price. The budget suggests; the owner presses the button that changes a price.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, type Html } from "../ui/html";
import { back, page, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { fmt, lineCents, parseDollars } from "../lib/money";
import { seattleToday } from "../lib/plans";
import { STARTER_BUDGET, budgetVsActual, cleanBudget, computeBudget, expressBudget, healthChecks, judgePrice, priceWork, type Budget, type Computed, type PriceStep, type Rates } from "../lib/budget";
import { activate, listBudgets, parseBudget, saveBudget, unitBudgetPrice } from "../lib/budget-store";
import { loadQuote, recurringLabel } from "../lib/quotes";
import { on } from "./core";
import { yearFractionWithData } from "../lib/snapshot";

const whole = (c: number) => fmt(Math.round(c / 100) * 100).replace(/\.00$/, "");
const dollars = (c: number) => (c / 100).toString();
const cents = (v: unknown) => parseDollars(String(v ?? "").trim() || "0") ?? 0;
const n = (v: unknown) => { const x = Number(String(v ?? "").replace(/[,%\s]/g, "")); return Number.isFinite(x) ? x : 0; };
const unitPrice = (c: number) => (c < 100 ? `$${(c / 100).toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}` : fmt(c));

/** The six slices of every sales dollar, in a fixed order with fixed colors (never re-ordered by size). */
const SLICES: [keyof Computed["share"], string, string][] = [["laborPct", "Field labor", "#257de0"], ["equipmentPct", "Equipment", "#f47230"], ["materialsPct", "Materials", "#00b894"], ["subsPct", "Subcontractors", "#f2a600"], ["overheadPct", "Overhead", "#ee7fac"], ["profitPct", "Profit", "#008a17"]];
function dollarBar(k: Computed): Html {
  const amount: Record<string, number> = { laborPct: k.laborCents, equipmentPct: k.equipmentCents, materialsPct: k.materialsCents, subsPct: k.subsCents, overheadPct: k.overheadCents, profitPct: k.neededSalesCents - k.totalCostCents };
  const shown = SLICES.filter(([key]) => k.share[key] > 0);
  return html`<div class="viz"><div class="stack" role="img" aria-label="Where each sales dollar goes: ${shown.map(([key, label]) => `${label} ${k.share[key]}%`).join(", ")}">${shown.map(([key, label, color]) => html`<span style="flex:${k.share[key]};background:${color}" title="${label}: ${whole(amount[key])} (${k.share[key]}%)"></span>`)}</div>
<table class="legend">${shown.map(([key, label, color]) => html`<tr><td><i style="background:${color}"></i>${label}</td><td class="num">${whole(amount[key])}</td><td class="num">${k.share[key]}%</td></tr>`)}<tr class="total"><td>Sales needed</td><td class="num">${whole(k.neededSalesCents)}</td><td class="num">100%</td></tr></table></div>`;
}

export function stepsTable(steps: PriceStep[]): Html {
  return html`<table class="steps">${steps.map((s, i) => html`<tr class="${s.key === "price" || s.key === "breakEven" ? "strong" : ""}"><td><span class="stepn">${i + 1}</span>${s.label}<br><small class="muted">${s.how}</small></td><td class="num">${s.key === "breakEven" || s.key === "price" ? "=" : "+"} ${fmt(s.cents)}</td></tr>`)}</table>`;
}

function budgetFromForm(f: Record<string, any>, prev: Budget): Budget {
  const rows = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => ({ name: String(f[`${prefix}name_${i}`] ?? "").trim(), yearCents: cents(f[`${prefix}cost_${i}`]) })).filter((l) => l.name);
  const staff = Array.from({ length: 12 }, (_, i) => ({ role: String(f[`role_${i}`] ?? "").trim(), count: n(f[`count_${i}`]), hoursPerYear: n(f[`hours_${i}`]), wageCents: cents(f[`wage_${i}`]), otHoursPerYear: n(f[`ot_${i}`]) })).filter((p) => p.role && p.count > 0);
  return cleanBudget({ ...prev, salesGoalCents: cents(f.sales_goal), profitPct: n(f.profit), burdenPct: n(f.burden), unbillablePct: n(f.unbillable), overtimeFactor: n(f.ot_factor) || 1.5,
    staff, equipment: rows("e", 20), overhead: rows("o", 24), materialsCents: cents(f.materials), subsCents: cents(f.subs),
    recovery: f.recovery, materialsMarkupPct: n(f.mat_mk), equipmentMarkupPct: n(f.equip_mk), subsMarkupPct: n(f.sub_mk) });
}

/** What really happened this year, from payments, visits and timesheets. */
async function actuals(c: C, year: number) {
  const db = c.env.DB, y = `${year}%`;
  const sales = (await first<{ v: number }>(db, "SELECT COALESCE(SUM(amount_cents - refunded_cents),0) v FROM payments WHERE status = 'succeeded' AND created_at LIKE ?", y))?.v ?? 0;
  const onSite = (await first<{ m: number }>(db, "SELECT COALESCE(SUM((julianday(finished_at) - julianday(started_at)) * 1440),0) m FROM visits WHERE status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND date LIKE ?", y))?.m ?? 0;
  const mats = (await first<{ v: number }>(db, "SELECT COALESCE(SUM(vm.cost_cents * vm.qty),0) v FROM visit_materials vm JOIN visits v ON v.id = vm.visit_id WHERE v.date LIKE ?", y))?.v ?? 0;
  const paid = on(c, "staff") ? (await first<{ m: number }>(db, "SELECT COALESCE(SUM((julianday(clock_out) - julianday(clock_in)) * 1440),0) m FROM timesheets WHERE clock_out IS NOT NULL AND date LIKE ?", y))?.m ?? 0 : 0;
  const crew = c.get("settings").business.crewSize;
  const billable = (onSite / 60) * crew;
  // Receipts: materials and plants bought for jobs count as materials; overhead receipts are compared line by line with the budget.
  const rc = on(c, "receipts") ? await all<{ bucket: string; category: string; v: number }>(db, "SELECT bucket, category, SUM(amount_cents) v FROM receipts WHERE status = 'filed' AND spent_on LIKE ? GROUP BY bucket, category", y) : null;
  const sumOf = (ok: (r: { bucket: string; category: string }) => boolean) => (rc ?? []).filter(ok).reduce((t, r) => t + r.v, 0);
  return { salesCents: sales, billableHours: Math.round(billable * 10) / 10, fieldHours: paid > 0 ? Math.round((paid / 60) * 10) / 10 : 0, materialsCents: Math.round(mats) + sumOf((r) => r.bucket === "job" && /materials|plants/i.test(r.category)),
    ...(rc ? { equipmentCents: sumOf((r) => r.bucket === "equipment"), overheadCents: sumOf((r) => r.bucket === "overhead") } : {}) };
}

export function budgetRoutes(app: Hono<AppEnv>) {
  app.get("/budget", async (c) => {
    const db = c.env.DB, all_ = await listBudgets(db), year = Number(seattleToday().slice(0, 4));
    if (!all_.length) {
      const s = STARTER_BUDGET, st = s.staff[0];
      return page(c, "Budget", html`<h1>Your budget</h1><p class="muted">Nine quick answers and the CRM works out what an hour of your crew has to sell for. Everything is prefilled with a guess for a one-truck Seattle crew. Change what you know, leave the rest, fix it later.</p>
<form class="card" method="post" action="/budget/quick"><div class="form-row">
<div><label for="q1">Sales you want this year</label><input id="q1" name="sales_goal" inputmode="decimal" value="${dollars(s.salesGoalCents)}"></div>
<div><label for="q9">Profit you want to keep (%)</label><input id="q9" name="profit" inputmode="decimal" value="${s.profitPct}"></div>
<div><label for="q2">People in the field (count yourself)</label><input id="q2" name="people" inputmode="numeric" value="${c.get("settings").business.crewSize}"></div>
<div><label for="q3">Average wage per hour</label><input id="q3" name="wage" inputmode="decimal" value="${dollars(st.wageCents)}"></div>
<div><label for="q4">Hours a week, each</label><input id="q4" name="hours" inputmode="decimal" value="40"></div>
<div><label for="q5">Weeks worked a year</label><input id="q5" name="weeks" inputmode="decimal" value="45"></div>
<div><label for="q6">Trucks, equipment, fuel and repairs, per year</label><input id="q6" name="equipment" inputmode="decimal" value="16500"></div>
<div><label for="q7">Materials you buy, per year</label><input id="q7" name="materials" inputmode="decimal" value="${dollars(s.materialsCents)}"></div>
<div><label for="q8">Overhead per year (insurance, phone, marketing, office, your office pay)</label><input id="q8" name="overhead" inputmode="decimal" value="22500"></div></div>
<p><button class="btn primary big">Work out my prices</button></p></form>`, { active: "budget" });
    }
    const row = all_.find((b) => String(b.id) === c.req.query("id")) ?? all_[0];
    const b = parseBudget(row), k = computeBudget(b), r = k.rates, checks = healthChecks(k), crew = c.get("settings").business.crewSize;
    const blanks = (have: number, extra: number) => Array.from({ length: have + extra }, (_, i) => i);
    const frac = await yearFractionWithData(db, row.year, seattleToday());
    const va = budgetVsActual(k, await actuals(c, row.year), frac);
    const icon = { good: "✅", watch: "👀", fix: "🚩" } as const;
    return page(c, "Budget", html`<div class="spread"><h1 class="mb0">Budget ${row.year}</h1>${row.status === "active" ? html`<span class="pill green">Sets your prices</span>` : html`<span class="pill amber">Draft: not used for prices</span>`}</div>
${all_.length > 1 ? html`<p class="row">${all_.map((x) => html`<a class="btn small ${x.id === row.id ? "primary" : ""}" href="/budget?id=${x.id}">${x.name}${x.status === "active" ? " ✓" : ""}</a>`)}</p>` : html`<p class="muted">${row.name}</p>`}
<div class="tiles"><div class="tile hero"><small>Charge per ${crew > 1 ? "person-" : ""}hour</small><strong>${fmt(r.sellHourCents)}</strong><span>${crew > 1 ? `${fmt(r.sellHourCents * crew)} for your crew of ${crew}` : "your budget price"}</span></div>
<div class="tile"><small>Break-even per hour</small><strong>${fmt(r.breakEvenHourCents)}</strong><span>below this you lose money</span></div>
<div class="tile"><small>Sales needed</small><strong>${whole(k.neededSalesCents)}</strong><span>to cover costs and keep ${b.profitPct}%</span></div>
<div class="tile"><small>Billable hours</small><strong>${Math.round(k.billableHours).toLocaleString()}</strong><span>of ${Math.round(k.fieldHours).toLocaleString()} paid field hours</span></div></div>
<div class="card"><h2 class="mt0">How your hourly price is built</h2>${stepsTable(priceWork(r, { crewMinutes: 60 }).steps)}
<p class="muted mb0">Materials are marked up ${r.materialsMarkupPct}% for overhead, then profit is added: $100.00 of mulch sells for ${fmt(priceWork({ ...r, laborCostHourCents: 0, equipmentCostHourCents: 0, overheadHourCents: 0 }, { crewMinutes: 0, materialCents: 10000 }).priceCents)}.</p></div>
<div class="card"><h2 class="mt0">Where each sales dollar goes</h2>${dollarBar(k)}</div>
<div class="card"><h2 class="mt0">Checks</h2>${checks.map((x) => html`<div class="check-row ${x.level}"><span aria-hidden="true">${icon[x.level]}</span><div><strong>${x.title}</strong><br><span class="muted">${x.text}</span></div></div>`)}</div>
<div class="card"><h2 class="mt0">Budget against this year so far</h2><table><tr><th></th><th class="num">Budget to date</th><th class="num">Actual</th><th class="num"></th></tr>${va.rows.map((x) => html`<tr><td>${x.label}</td><td class="num">${x.unit === "money" ? whole(x.budget) : `${x.budget.toLocaleString()} h`}</td><td class="num">${x.unit === "money" ? whole(x.actual) : `${x.actual.toLocaleString()} h`}</td><td class="num"><span class="pill ${x.good ? "green" : "amber"}">${x.diffPct > 0 ? "+" : ""}${x.diffPct}%</span></td></tr>`)}</table>
<p class="muted mb0">${va.salesPerBillableHourCents ? html`You're bringing in ${fmt(va.salesPerBillableHourCents)} per billable hour; the budget needs ${fmt(r.sellHourCents)} plus materials. ` : ""}Actuals come from payments received, timed visits, materials logged and receipts filed, counted from the first payment the CRM recorded this year. <a href="/reports">Full reports</a></p></div>
<div class="row" style="margin-bottom:1rem"><a class="btn primary" href="/budget/prices">Check my price book against this budget</a>${row.status !== "active" ? html`<form method="post" action="/budget/${row.id}/activate"><button class="btn leaf">Use this budget for prices</button></form>` : ""}<form method="post" action="/budget/${row.id}/copy"><button class="btn">Copy to ${row.year + 1}</button></form></div>

<form method="post" action="/budget/${row.id}/save"><h2>Change the budget</h2>
<div class="card"><h3 class="mt0">1. Goals</h3><div class="form-row three"><div><label>Name</label><input name="name" value="${row.name}"></div><div><label>Year</label><input name="year" inputmode="numeric" value="${row.year}"></div><div><label>Sales goal</label><input name="sales_goal" inputmode="decimal" value="${dollars(b.salesGoalCents)}"></div><div><label>Profit to keep (%)</label><input name="profit" inputmode="decimal" value="${b.profitPct}"></div></div></div>
<div class="card"><h3 class="mt0">2. People in the field</h3><p class="muted mt0">Count yourself for the hours you work on site. Totals: ${whole(k.wagesCents)} wages + ${whole(k.burdenCents)} burden = ${whole(k.laborCents)}.</p>
<div class="rows5">${blanks(b.staff.length, 2).map((i) => { const p = b.staff[i]; return html`<div class="r"><label>Role<input name="role_${i}" value="${p?.role ?? ""}" placeholder="${p ? "" : "Add a role"}"></label><label>How many<input name="count_${i}" inputmode="decimal" value="${p?.count ?? ""}"></label><label>Hours a year, each<input name="hours_${i}" inputmode="decimal" value="${p?.hoursPerYear ?? ""}"></label><label>Wage per hour<input name="wage_${i}" inputmode="decimal" value="${p ? dollars(p.wageCents) : ""}"></label><label>Overtime hours a year<input name="ot_${i}" inputmode="decimal" value="${p?.otHoursPerYear ?? ""}"></label></div>`; })}</div>
<div class="form-row three"><div><label>Burden on wages (%) <small class="muted">payroll tax, L&amp;I, paid time off</small></label><input name="burden" inputmode="decimal" value="${b.burdenPct}"></div><div><label>Unbillable time (%) <small class="muted">driving, loading, shop</small></label><input name="unbillable" inputmode="decimal" value="${b.unbillablePct}"></div><div><label>Overtime pays</label><select name="ot_factor"><option value="1.5" ${b.overtimeFactor === 1.5 ? "selected" : ""}>Time and a half</option><option value="2" ${b.overtimeFactor === 2 ? "selected" : ""}>Double time</option><option value="1" ${b.overtimeFactor === 1 ? "selected" : ""}>Straight time</option></select></div></div></div>
<div class="card"><h3 class="mt0">3. Trucks and equipment <small class="muted">${whole(k.equipmentCents)} a year</small></h3><div class="rows2">${blanks(b.equipment.length, 2).map((i) => html`<div class="r"><label>What<input name="ename_${i}" value="${b.equipment[i]?.name ?? ""}" placeholder="${b.equipment[i] ? "" : "Add a cost"}"></label><label>Per year<input name="ecost_${i}" inputmode="decimal" value="${b.equipment[i] ? dollars(b.equipment[i].yearCents) : ""}"></label></div>`)}</div></div>
<div class="card"><h3 class="mt0">4. Materials and subcontractors</h3><div class="form-row"><div><label>Materials you'll buy this year</label><input name="materials" inputmode="decimal" value="${dollars(b.materialsCents)}"></div><div><label>Subcontractors this year</label><input name="subs" inputmode="decimal" value="${dollars(b.subsCents)}"></div></div></div>
<div class="card"><h3 class="mt0">5. Overhead <small class="muted">${whole(k.overheadCents)} a year</small></h3><p class="muted mt0">Everything you pay whether or not a mower runs.</p><div class="rows2">${blanks(b.overhead.length, 3).map((i) => html`<div class="r"><label>What<input name="oname_${i}" value="${b.overhead[i]?.name ?? ""}" placeholder="${b.overhead[i] ? "" : "Add a cost"}"></label><label>Per year<input name="ocost_${i}" inputmode="decimal" value="${b.overhead[i] ? dollars(b.overhead[i].yearCents) : ""}"></label></div>`)}</div></div>
<div class="card"><h3 class="mt0">6. How overhead is spread onto the work</h3>
<label class="check"><input type="radio" name="recovery" value="mors" ${b.recovery === "mors" ? "checked" : ""}> <span><strong>Mixed (recommended)</strong>: materials, equipment and subs each carry a set markup; labor carries the rest. Keeps material-heavy jobs competitive.</span></label>
<label class="check"><input type="radio" name="recovery" value="flh" ${b.recovery === "flh" ? "checked" : ""}> <span><strong>All on labor hours</strong>: simple. Good when you sell mostly time.</span></label>
<label class="check"><input type="radio" name="recovery" value="sors" ${b.recovery === "sors" ? "checked" : ""}> <span><strong>One markup on everything</strong>: simplest, but overprices material-heavy jobs.</span></label>
<div class="form-row three" style="margin-top:.6rem"><div><label>Materials markup (%)</label><input name="mat_mk" inputmode="decimal" value="${b.materialsMarkupPct}"></div><div><label>Equipment markup (%)</label><input name="equip_mk" inputmode="decimal" value="${b.equipmentMarkupPct}"></div><div><label>Subcontractor markup (%)</label><input name="sub_mk" inputmode="decimal" value="${b.subsMarkupPct}"></div></div><p class="muted mb0">The three markups only apply to "Mixed". Labor's markup right now: ${r.laborMarkupPct}%.</p></div>
<p><button class="btn primary big">Save and re-work prices</button></p></form>`, { active: "budget" });
  });

  app.post("/budget/quick", async (c) => {
    const f = await c.req.parseBody(), year = Number(seattleToday().slice(0, 4));
    const b = expressBudget({ salesGoalCents: cents(f.sales_goal), people: n(f.people), wageCents: cents(f.wage), hoursPerWeek: n(f.hours), weeksPerYear: n(f.weeks), equipmentYearCents: cents(f.equipment), materialsYearCents: cents(f.materials), overheadYearCents: cents(f.overhead), profitPct: n(f.profit) });
    const id = await saveBudget(c.env.DB, null, year, `${year} budget`, b);
    await activate(c.env.DB, id);
    await audit(c.env.DB, "budget_created", { entity: "budget", entityId: id, detail: `${year} budget from the quick start` });
    return c.redirect(`/budget?ok=${encodeURIComponent("Budget made. It now sets your prices. Fill in the details below when you have them.")}`);
  });
  app.post("/budget/:id/save", async (c) => {
    const id = Number(c.req.param("id")), row = await first<any>(c.env.DB, "SELECT * FROM budgets WHERE id = ?", id);
    if (!row) return c.notFound();
    const f = await c.req.parseBody();
    const year = Math.round(n(f.year)) || row.year;
    await saveBudget(c.env.DB, id, year >= 2000 && year <= 2100 ? year : row.year, String(f.name ?? "").trim().slice(0, 60) || row.name, budgetFromForm(f, parseBudget(row)));
    await audit(c.env.DB, "budget_saved", { entity: "budget", entityId: id });
    return c.redirect(`/budget?id=${id}&ok=Saved`);
  });
  app.post("/budget/:id/activate", async (c) => {
    const id = Number(c.req.param("id"));
    await activate(c.env.DB, id);
    await audit(c.env.DB, "budget_activated", { entity: "budget", entityId: id });
    return c.redirect(`/budget?id=${id}&ok=${encodeURIComponent("This budget now sets your prices.")}`);
  });
  app.post("/budget/:id/copy", async (c) => {
    const row = await first<any>(c.env.DB, "SELECT * FROM budgets WHERE id = ?", Number(c.req.param("id")));
    if (!row) return c.notFound();
    const id = await saveBudget(c.env.DB, null, row.year + 1, `${row.year + 1} budget`, parseBudget(row));
    return c.redirect(`/budget?id=${id}&ok=${encodeURIComponent(`Copied to ${row.year + 1} as a draft. Your prices still come from the active budget.`)}`);
  });

  // ---- The price book against the budget
  app.get("/budget/prices", async (c) => {
    const r = c.get("settings").rates, crew = c.get("settings").business.crewSize;
    if (!r) return c.redirect(`/budget?err=${encodeURIComponent("Make a budget (or pick one to use for prices) first.")}`);
    const items = await all<any>(c.env.DB, "SELECT * FROM price_book_items WHERE active = 1 ORDER BY category, name");
    const rows = items.map((i) => { const u = unitBudgetPrice(r, i, crew); return { i, u, j: judgePrice(i.price_cents, u.breakEvenCents, u.priceCents) }; });
    const loss = rows.filter((x) => x.j.verdict === "loss").length, thin = rows.filter((x) => x.j.verdict === "thin").length;
    return page(c, "Prices from your budget", html`${back("/budget", "Budget")}<h1>Your price book against your budget</h1>
<p class="muted">For each service: the time and materials in your price book, priced the way your budget says. ${loss ? html`<strong>${loss} lose money</strong> at today's price. ` : ""}${thin ? `${thin} make less than your ${r.profitPct}% goal. ` : ""}${!loss && !thin ? "Every price clears your profit goal. " : ""}Tick the ones to change, then press the button. Nothing changes until you do.</p>
<form method="post" action="/budget/prices"><div class="card">${rows.map(({ i, u, j }) => html`<details class="pb ${j.verdict}"><summary><label class="check" style="display:inline-flex;margin:0" onclick="event.stopPropagation()"><input type="checkbox" name="ids" value="${i.id}" ${j.verdict !== "good" ? "checked" : ""} aria-label="Change ${i.name}"></label> <strong>${i.name}</strong> <span class="pill ${j.verdict === "loss" ? "red" : j.verdict === "thin" ? "amber" : "green"}">${j.verdict === "loss" ? "loses money" : j.verdict === "thin" ? "under goal" : "good"}</span>
<br><small class="muted">Now ${unitPrice(i.price_cents)} · budget ${unitPrice(u.priceCents)} · break-even ${unitPrice(u.breakEvenCents)} ${i.unit}</small></summary>
${stepsTable(priceWork(r, { crewMinutes: i.minutes_per_unit * (i.unit === "per sq ft" ? 1000 : 1), materialCents: i.cost_cents * (i.unit === "per sq ft" ? 1000 : 1), crewSize: crew }).steps)}<p class="muted">${i.unit === "per sq ft" ? "Shown for 1,000 sq ft. " : ""}Based on ${i.minutes_per_unit} crew minutes and ${unitPrice(i.cost_cents)} of materials ${i.unit}. Wrong? Fix them in the <a href="/price-book">price book</a>.</p></details>`)}</div>
<p><button class="btn primary big">Set ticked prices to the budget price</button></p></form>`, { active: "budget" });
  });
  app.post("/budget/prices", async (c) => {
    const r = c.get("settings").rates, crew = c.get("settings").business.crewSize;
    if (!r) return c.redirect("/budget");
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean);
    let changed = 0;
    for (const id of ids) {
      const i = await first<any>(c.env.DB, "SELECT * FROM price_book_items WHERE id = ? AND active = 1", id);
      if (!i) continue;
      const u = unitBudgetPrice(r, i, crew);
      if (u.priceCents === i.price_cents) continue;
      await run(c.env.DB, "UPDATE price_book_items SET price_cents = ?, is_guess = 0 WHERE id = ?", u.priceCents, id);
      await audit(c.env.DB, "price_changed", { entity: "price_book", entityId: id, detail: `${i.name}: ${unitPrice(i.price_cents)} to ${unitPrice(u.priceCents)} ${i.unit} (from the budget)` });
      changed++;
    }
    return c.redirect(`/budget/prices?ok=${encodeURIComponent(changed ? `${changed} price${changed === 1 ? "" : "s"} set from your budget. Existing quotes and plans keep their prices.` : "Nothing to change.")}`);
  });

  // ---- A quote, walked from crew time to price
  app.get("/quotes/:id/pricing", async (c) => {
    const s = c.get("settings"), r = s.rates, id = Number(c.req.param("id"));
    const q = await loadQuote(c.env.DB, id, s.business.crewHourCents, s.business.taxFallbackPct);
    if (!q) return c.notFound();
    if (!r) return c.redirect(`/budget?err=${encodeURIComponent("Make a budget first, then every quote can be checked against it.")}`);
    const locked = q.status === "signed";
    return page(c, "Pricing walkthrough", html`${back(`/quotes/${id}`, "Back to the quote")}<h1>Pricing, step by step</h1>
<p class="muted">${q.title} for ${q.customer_name}. Each line is built from your budget: crew time, equipment, materials, its share of overhead, then your ${r.profitPct}% profit. Only you see this.</p>
${q.options.map((o: any) => {
      const w = walkOption(r, o.lines, s.business.crewSize);
      return html`<div class="card"><div class="spread"><h2 class="mt0 mb0">${o.name}</h2>${verdictPill(w.total.verdict)}</div>
<p style="margin:.4rem 0 .8rem">Your price ${fmt(w.total.price)} · budget price ${fmt(w.total.budget)} · break-even ${fmt(w.total.breakEven)}${w.recurring ? " (recurring lines are per visit)" : ""}<br><strong>${w.total.net >= 0 ? `You keep ${fmt(w.total.net)} (${w.total.netPct}%) after every cost.` : `You lose ${fmt(-w.total.net)} at this price.`}</strong></p>
${w.lines.map((x) => html`<details class="pb ${x.j.verdict}"><summary><strong>${x.l.name}</strong> ${verdictPill(x.j.verdict)}<br><small class="muted">${x.l.qty} ${x.l.unit.replace("per ", "")} · ${recurringLabel(x.l.recurring)} · yours ${fmt(x.price)} · budget ${fmt(x.p.priceCents)}</small></summary>${stepsTable(x.p.steps)}
<p class="muted">${x.j.verdict === "loss" ? `At ${fmt(x.price)} this line is ${fmt(x.p.breakEvenCents - x.price)} under break-even.` : x.j.verdict === "thin" ? `At ${fmt(x.price)} you keep ${fmt(x.j.netCents)} (${x.j.netPct}%), under your ${r.profitPct}% goal.` : `At ${fmt(x.price)} you keep ${fmt(x.j.netCents)} (${x.j.netPct}%).`}</p></details>`)}
${o.lines.length ? "" : html`<p class="empty">No lines yet.</p>`}
${!locked && o.lines.length && w.total.verdict !== "good" ? html`<form method="post" action="/quotes/${id}/pricing/apply"><input type="hidden" name="option_id" value="${o.id}"><button class="btn primary">Set these lines to the budget price (${fmt(w.total.budget)})</button></form>` : ""}</div>`;
    })}`, { active: "quotes" });
  });
  app.post("/quotes/:id/pricing/apply", async (c) => {
    const s = c.get("settings"), r = s.rates, id = Number(c.req.param("id"));
    const q = await loadQuote(c.env.DB, id, s.business.crewHourCents, s.business.taxFallbackPct);
    const f = await c.req.parseBody();
    const o = q?.options.find((x: any) => x.id === Number(f.option_id));
    if (!q || !o || !r || q.status === "signed") return c.redirect(`/quotes/${id}`);
    for (const x of walkOption(r, o.lines, s.business.crewSize).lines) {
      if (x.j.verdict === "good" || !(x.l.qty > 0)) continue;
      const each = x.p.priceCents / x.l.qty;
      await run(c.env.DB, "UPDATE quote_lines SET price_cents = ? WHERE id = ?", each >= 100 ? Math.ceil(each) : Math.ceil(each * 100) / 100, x.l.id);
    }
    await audit(c.env.DB, "quote_priced_from_budget", { customerId: q.customer_id, entity: "quote", entityId: id, detail: o.name });
    return c.redirect(`/quotes/${id}/pricing?ok=${encodeURIComponent("Lines under your budget price were raised to it.")}`);
  });
}

const verdictPill = (v: "loss" | "thin" | "good") => html`<span class="pill ${v === "loss" ? "red" : v === "thin" ? "amber" : "green"}">${v === "loss" ? "loses money" : v === "thin" ? "under profit goal" : "good"}</span>`;

/** Every line of a quote option priced from the budget, with the option's totals. Recurring lines are per visit. */
export function walkOption(r: Rates, lines: any[], crewSize: number) {
  const out = lines.map((l) => {
    const p = priceWork(r, { crewMinutes: l.qty * l.minutes_per_unit, materialCents: l.qty * l.cost_cents, crewSize });
    const price = lineCents(l.qty, l.price_cents);
    return { l, p, price, j: judgePrice(price, p.breakEvenCents, p.priceCents) };
  });
  const sum = (f: (x: (typeof out)[number]) => number) => out.reduce((a, x) => a + f(x), 0);
  const price = sum((x) => x.price), budget = sum((x) => x.p.priceCents), breakEven = sum((x) => x.p.breakEvenCents);
  const j = judgePrice(price, breakEven, budget);
  return { lines: out, recurring: lines.some((l) => l.recurring), total: { price, budget, breakEven, net: j.netCents, netPct: j.netPct, verdict: j.verdict } };
}
