/** Service plans (the core: recurring work) and skip / pause requests. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, back, statusPill, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { fmt, monthlySplit, parseDollars } from "../lib/money";
import { PRESETS, presetByCode, describeMonths, freqLabel, MONTHS, WEEKDAYS, seattleToday, addDays, type Freq } from "../lib/plans";
import { schedulePlanVisits, learnedMinutes } from "../lib/visits";
import { suggestWeekday } from "../lib/schedule";
import { toolbar, orderBy } from "../ui/list";
import { niceDate, on } from "./core";

export function planRoutes(app: Hono<AppEnv>) {
  app.get("/plans", async (c) => {
    const st = c.req.query("status") ?? "", qs = c.req.query("q") ?? "";
    const sort = orderBy(c, { customer: "c.name", price: "sp.price_cents DESC", day: "sp.home_weekday" }, "customer");
    const rows = await all<any>(c.env.DB, `SELECT sp.*, c.name AS customer_name, p.address, p.neighborhood FROM service_plans sp JOIN customers c ON c.id = sp.customer_id JOIN properties p ON p.id = sp.property_id WHERE (? = '' OR sp.status = ?) AND (? = '' OR c.name LIKE ? OR p.address LIKE ?) ORDER BY ${sort}`, st, st, qs, `%${qs}%`, `%${qs}%`);
    const active = rows.filter((r) => r.status === "active");
    const mrr = active.reduce((a, p) => a + Math.round(p.season_total_cents / 12), 0);
    return page(c, "Service plans", html`<div class="spread"><h1>Service plans</h1><a class="btn primary" href="/plans/new">+ New plan</a></div>
<div class="card stats"><div><div class="stat">${active.length}</div><div class="stat-label">Active plans</div></div><div><div class="stat">${fmt(mrr, { whole: true })}</div><div class="stat-label">Per month, averaged</div></div></div>
${await toolbar(c, { page: "plans", placeholder: "Customer or address", sorts: [["customer", "Customer"], ["price", "Price"], ["day", "Route day"]], filters: [{ name: "status", label: "Status", options: [["active", "Active"], ["paused", "Paused"], ["cancelled", "Cancelled"]] }] })}
<div class="card list">${rows.map((p) => html`<a class="item" href="/plans/${p.id}"><div class="spread"><span class="t">${p.name}</span>${statusPill(p.status)}</div><small>${p.customer_name} · ${p.address.split(",")[0]} · ${p.neighborhood ?? ""} · ${fmt(p.price_cents)}/visit · ${p.billing_mode === "flat_monthly" ? `${fmt(Math.round(p.season_total_cents / 12))}/month flat` : "billed per visit"}${p.home_weekday != null ? ` · ${WEEKDAYS[p.home_weekday]}s` : ""}</small></a>`)}${rows.length ? "" : html`<p class="empty">No plans yet. Plans are made automatically when a customer signs a quote with repeating work, or add one here.</p>`}</div>`, { active: "plans" });
  });

  app.get("/plans/new", async (c) => {
    const cid = Number(c.req.query("customer") ?? 0);
    const props = await all<any>(c.env.DB, cid ? "SELECT p.*, c.name FROM properties p JOIN customers c ON c.id = p.customer_id WHERE p.customer_id = ?" : "SELECT p.*, c.name FROM properties p JOIN customers c ON c.id = p.customer_id ORDER BY c.name LIMIT 500", ...(cid ? [cid] : []));
    let hint = "";
    if (props.length === 1 && props[0].lat && on(c, "route_days")) {
      const regs = await all<any>(c.env.DB, "SELECT p.lat, p.lng, sp.home_weekday AS weekday FROM service_plans sp JOIN properties p ON p.id = sp.property_id WHERE sp.status = 'active' AND p.lat IS NOT NULL AND sp.home_weekday IS NOT NULL AND p.id != ?", props[0].id);
      const sg = suggestWeekday(props[0], regs);
      if (sg) hint = `${WEEKDAYS[sg.weekday]}s: you're ${sg.blocks <= 1 ? "1 block" : `${sg.blocks} blocks`} away already.`;
    }
    return page(c, "New plan", html`${back("/plans", "Service plans")}<h1>New service plan</h1><form class="card" method="post" action="/plans/new">
<label>Property</label><select name="property_id">${props.map((p) => html`<option value="${p.id}">${p.name}: ${p.address}</option>`)}</select>
<label>What</label><input name="name" value="Weekly mowing" required>
<label>How often</label><select name="preset">${PRESETS.map((p) => html`<option value="${p.code}">${p.name}: ${p.note}</option>`)}</select>
<div class="form-row three"><div><label>Price per visit ($)</label><input name="price" inputmode="decimal" required placeholder="55"></div><div><label>Minutes on site</label><input name="minutes" type="number" value="40"></div>
<div><label>Route day</label><select name="home_weekday">${WEEKDAYS.map((d, i) => html`<option value="${i}" ${hint.startsWith(d) ? "selected" : i === 2 && !hint ? "selected" : ""}>${d}</option>`)}</select>${hint ? html`<small class="muted">Suggested: ${hint}</small>` : ""}</div></div>
<label>Billing</label><select name="billing_mode"><option value="per_visit">Per visit (finished visits go on the monthly invoice)</option><option value="flat_monthly">Flat monthly (season total ÷ 12, same amount every month)</option></select>
<p><button class="btn primary big">Create plan and schedule it</button></p></form>`, { active: "plans" });
  });
  app.post("/plans/new", async (c) => {
    const f = await c.req.parseBody();
    const p = await first<any>(c.env.DB, "SELECT * FROM properties WHERE id = ?", Number(f.property_id));
    const preset = presetByCode(String(f.preset)) ?? PRESETS[0];
    const price = parseDollars(String(f.price));
    if (!p || !price) return c.redirect("/plans/new?err=Price+needed");
    const today = seattleToday();
    const { visitsPerSeason } = await import("../lib/plans");
    const season = price * visitsPerSeason(preset.code);
    let start = `${today.slice(0, 4)}-${preset.seasonStart}`;
    if (start < addDays(today, -180)) start = `${Number(today.slice(0, 4)) + 1}-${preset.seasonStart}`;
    const startDate = start < today ? today : start;
    const r = await run(c.env.DB, "INSERT INTO service_plans (customer_id, property_id, name, frequency_by_month, season_start, season_end, home_weekday, billing_mode, price_cents, season_total_cents, planned_minutes, weather_sensitive, status, year) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'active', ?)",
      p.customer_id, p.id, String(f.name), JSON.stringify(preset.months), startDate, addDays(`${Number(start.slice(0, 4)) + 1}-${preset.seasonStart}`, -1), Number(f.home_weekday), String(f.billing_mode) === "flat_monthly" ? "flat_monthly" : "per_visit", price, season, Number(f.minutes) || 40, /mow|lawn/i.test(String(f.name)) ? 1 : 0, Number(start.slice(0, 4)));
    await run(c.env.DB, "UPDATE properties SET home_weekday = ? WHERE id = ?", Number(f.home_weekday), p.id);
    const n = await schedulePlanVisits(c.env.DB, r.id, today, 6);
    await audit(c.env.DB, "plan_started", { customerId: p.customer_id, entity: "plan", entityId: r.id, detail: `${f.name}; ${n} visits scheduled` });
    return c.redirect(`/plans/${r.id}?ok=${encodeURIComponent(`Plan created. ${n} ${w(c, n === 1 ? "Visit" : "Visits").toLowerCase()} scheduled for the next 6 weeks.`)}`);
  });

  app.get("/plans/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const p = await first<any>(c.env.DB, "SELECT sp.*, c.name AS customer, pr.address FROM service_plans sp JOIN customers c ON c.id = sp.customer_id JOIN properties pr ON pr.id = sp.property_id WHERE sp.id = ?", id);
    if (!p) return c.notFound();
    const months = JSON.parse(p.frequency_by_month) as Freq[];
    const upcoming = await all<any>(c.env.DB, "SELECT * FROM visits WHERE plan_id = ? AND date >= ? ORDER BY date LIMIT 12", id, seattleToday());
    const learned = await learnedMinutes(c.env.DB, p.property_id, id, p.planned_minutes);
    const monthly = monthlySplit(p.season_total_cents);
    return page(c, p.name, html`${back(`/customers/${p.customer_id}`, p.customer)}<div class="spread"><h1 class="mb0">${p.name}</h1>${statusPill(p.status)}</div><p class="muted">${p.address} · ${describeMonths(months)}</p>
<div class="grid two"><div class="card"><h2 class="mt0">Money</h2><dl class="kv"><dt>Per visit</dt><dd>${fmt(p.price_cents)}</dd><dt>Season total</dt><dd>${fmt(p.season_total_cents)}</dd><dt>Billing</dt><dd>${p.billing_mode === "flat_monthly" ? `Flat ${fmt(monthly[0])}/month (12 even payments)` : "Per visit, on the monthly invoice"}</dd>
${on(c, "time_learning") ? html`<dt>Time on site</dt><dd>${learned.minutes} min ${learned.learned ? "(learned from real visits)" : "(estimate until 3 timed visits)"}</dd>` : ""}<dt>Renewal</dt><dd>${p.renewal_status}</dd></dl></div>
<div class="card"><h2 class="mt0">Pause or skip</h2>${p.status === "paused" ? html`<p>Paused until ${p.paused_until ? niceDate(p.paused_until) : "you resume"}.</p><form method="post" action="/plans/${id}/resume"><button class="btn primary">Resume now</button></form>`
      : html`<form method="post" action="/plans/${id}/pause" class="row"><label style="margin:0">Pause until</label><input type="date" name="until" required style="width:auto"><button class="btn">Pause</button></form><p class="muted">Paused plans aren't billed and their ${w(c, "Visits").toLowerCase()} come off the route. Good for a dry August.</p>`}</div></div>
<form class="card" method="post" action="/plans/${id}/edit"><h2 class="mt0">Edit</h2><div class="form-row three"><div><label>Name</label><input name="name" value="${p.name}"></div><div><label>Price per visit ($)</label><input name="price" value="${(p.price_cents / 100).toFixed(2)}" inputmode="decimal"></div><div><label>Route day</label><select name="home_weekday">${WEEKDAYS.map((d, i) => html`<option value="${i}" ${p.home_weekday === i ? "selected" : ""}>${d}</option>`)}</select></div></div>
<label>Billing</label><select name="billing_mode"><option value="per_visit" ${p.billing_mode === "per_visit" ? "selected" : ""}>Per visit</option><option value="flat_monthly" ${p.billing_mode === "flat_monthly" ? "selected" : ""}>Flat monthly (season ÷ 12)</option></select>
<h3>How often, month by month</h3><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:.5rem">${MONTHS.map((m, i) => html`<label style="margin:0">${m}<select name="m${i}">${(["weekly", "biweekly", "monthly", "none"] as Freq[]).map((f) => html`<option value="${f}" ${months[i] === f ? "selected" : ""}>${freqLabel(f)}</option>`)}</select></label>`)}</div>
<p><button class="btn primary">Save and update schedule</button> <button class="btn danger" formaction="/plans/${id}/cancel">Cancel plan</button></p></form>
<div class="card"><h2 class="mt0">Coming up</h2><div class="list">${upcoming.map((v) => html`<div class="item spread"><a href="/visits/${v.id}">${niceDate(v.date)} · ${v.title}</a>${v.status === "scheduled" ? html`<form method="post" action="/visits/${v.id}/skip"><button class="btn small">Skip</button></form>` : statusPill(v.status)}</div>`)}</div>${upcoming.length ? "" : html`<p class="empty">Nothing in the next weeks (off season or paused).</p>`}</div>`, { active: "plans" });
  });
  app.post("/plans/:id/edit", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const p = await first<any>(c.env.DB, "SELECT * FROM service_plans WHERE id = ?", id);
    const months = MONTHS.map((_, i) => (["weekly", "biweekly", "monthly", "none"].includes(String(f[`m${i}`])) ? String(f[`m${i}`]) : "none"));
    const price = parseDollars(String(f.price)) ?? p.price_cents;
    const visits = Math.max(1, Math.round(p.season_total_cents / Math.max(1, p.price_cents)));
    await run(c.env.DB, "UPDATE service_plans SET name = ?, price_cents = ?, season_total_cents = ?, home_weekday = ?, billing_mode = ?, frequency_by_month = ? WHERE id = ?", String(f.name), price, price * visits, Number(f.home_weekday), String(f.billing_mode), JSON.stringify(months), id);
    // Rebuild future scheduled visits from the new pattern
    await run(c.env.DB, "DELETE FROM visits WHERE plan_id = ? AND date > ? AND status = 'scheduled' AND invoice_id IS NULL", id, seattleToday());
    const n = await schedulePlanVisits(c.env.DB, id, addDays(seattleToday(), 1), 6);
    await audit(c.env.DB, "plan_changed", { customerId: p.customer_id, entity: "plan", entityId: id, detail: `${fmt(price)}/visit; ${n} visits rescheduled` });
    return c.redirect(`/plans/${id}?ok=Saved`);
  });
  app.post("/plans/:id/pause", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await pausePlan(c, id, seattleToday(), String(f.until));
    return c.redirect(`/plans/${id}?ok=Paused`);
  });
  app.post("/plans/:id/resume", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE service_plans SET status = 'active', paused_until = NULL WHERE id = ?", id);
    await schedulePlanVisits(c.env.DB, id, seattleToday(), 6);
    return c.redirect(`/plans/${id}?ok=Resumed`);
  });
  app.post("/plans/:id/cancel", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE service_plans SET status = 'cancelled' WHERE id = ?", id);
    await run(c.env.DB, "DELETE FROM visits WHERE plan_id = ? AND date > ? AND status = 'scheduled' AND invoice_id IS NULL", id, seattleToday());
    const p = await first<any>(c.env.DB, "SELECT customer_id FROM service_plans WHERE id = ?", id);
    await audit(c.env.DB, "plan_cancelled", { customerId: p?.customer_id, entity: "plan", entityId: id });
    return c.redirect(`/plans/${id}?ok=Cancelled`);
  });

  // --- Skip and pause requests from customers
  app.get("/skips", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT s.*, c.name FROM skip_requests s JOIN customers c ON c.id = s.customer_id ORDER BY s.status = 'waiting' DESC, s.id DESC LIMIT 100");
    return page(c, "Skip requests", html`<h1>Skip, move and pause requests</h1><div class="card list">${rows.map((r) => html`<div class="item"><div class="spread"><span class="t">${r.name}: ${r.kind} ${r.from_date ? niceDate(r.from_date) : ""}${r.to_date && r.to_date !== r.from_date ? ` to ${niceDate(r.to_date)}` : ""}</span>${statusPill(r.status)}</div>${r.note ? html`<small>${r.note}</small>` : ""}
${r.status === "waiting" ? html`<form method="post" action="/skips/${r.id}/approve" class="row" style="margin-top:.4rem"><button class="btn small primary">Approve</button><button class="btn small" formaction="/skips/${r.id}/decline">Decline</button></form>` : ""}</div>`)}${rows.length ? "" : html`<p class="empty">No requests.</p>`}</div>`, { active: "plans" });
  });
  app.post("/skips/:id/approve", async (c) => {
    const id = Number(c.req.param("id"));
    const r = await first<any>(c.env.DB, "SELECT * FROM skip_requests WHERE id = ?", id);
    if (!r) return c.notFound();
    if (r.kind === "move") {
      if (r.visit_id && r.to_date) await run(c.env.DB, "UPDATE visits SET date = ?, position = 99, skip_requested = 0 WHERE id = ? AND status = 'scheduled'", r.to_date, r.visit_id);
    } else if (r.kind === "skip") {
      if (r.visit_id) await run(c.env.DB, "UPDATE visits SET status = 'skipped' WHERE id = ? AND status = 'scheduled'", r.visit_id);
      else await run(c.env.DB, "UPDATE visits SET status = 'skipped' WHERE customer_id = ? AND date >= ? AND date <= ? AND status = 'scheduled' AND plan_id IS NOT NULL", r.customer_id, r.from_date, r.to_date ?? r.from_date);
    } else {
      const plans = await all<any>(c.env.DB, "SELECT id FROM service_plans WHERE customer_id = ? AND status = 'active'", r.customer_id);
      for (const p of plans) await pausePlan(c, p.id, r.from_date, r.to_date);
    }
    await run(c.env.DB, "UPDATE skip_requests SET status = 'approved' WHERE id = ?", id);
    await audit(c.env.DB, "skip_approved", { customerId: r.customer_id, detail: `${r.kind} ${r.from_date}${r.to_date && r.to_date !== r.from_date ? ` to ${r.to_date}` : ""}` });
    return c.redirect((c.req.header("referer") ?? "/skips").split("?")[0] + "?ok=Approved");
  });
  app.post("/skips/:id/decline", async (c) => {
    const id = Number(c.req.param("id"));
    const r = await first<any>(c.env.DB, "SELECT * FROM skip_requests WHERE id = ?", id);
    await run(c.env.DB, "UPDATE skip_requests SET status = 'declined' WHERE id = ?", id);
    if (r?.visit_id) await run(c.env.DB, "UPDATE visits SET skip_requested = 0 WHERE id = ?", r.visit_id);
    return c.redirect((c.req.header("referer") ?? "/skips").split("?")[0] + "?ok=Declined");
  });
}

/** Pause: visits in the window come off the route (skipped, so never billed); the plan restarts after. */
async function pausePlan(c: C, planId: number, from: string, until: string | null) {
  await run(c.env.DB, "UPDATE service_plans SET status = 'paused', paused_until = ? WHERE id = ?", until, planId);
  await run(c.env.DB, "UPDATE visits SET status = 'skipped' WHERE plan_id = ? AND date >= ? AND (? IS NULL OR date < ?) AND status = 'scheduled'", planId, from, until, until);
  const p = await first<any>(c.env.DB, "SELECT customer_id FROM service_plans WHERE id = ?", planId);
  await audit(c.env.DB, "plan_paused", { customerId: p?.customer_id, entity: "plan", entityId: planId, detail: `until ${until ?? "resumed"}` });
}
