/** One-time jobs: cleanups, mulch, planting, small hardscape. Days on the schedule, shopping list, real materials, dump fees, profit. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { jobReceiptCents, jobReceiptsCard } from "./receipts";
import { html } from "../ui/html";
import { page, w, back, statusPill } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt, jobProfit, parseDollars } from "../lib/money";
import { actualMinutes, checklistFor } from "../lib/visits";
import { displayStatus } from "../lib/invoicing";
import { seattleToday } from "../lib/plans";
import { toolbar, orderBy } from "../ui/list";
import { niceDate, on } from "./core";

export function jobRoutes(app: Hono<AppEnv>) {
  app.get("/jobs", async (c) => {
    const st = c.req.query("status") ?? "", qs = c.req.query("q") ?? "";
    const sort = orderBy(c, { next: "next_day IS NULL, next_day", newest: "j.id DESC", price: "j.price_cents DESC" }, "next");
    const rows = await all<any>(c.env.DB, `SELECT j.*, c.name AS cname, p.address, (SELECT MIN(date) FROM visits WHERE job_id = j.id AND status = 'scheduled') AS next_day FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE (? = '' OR j.status = ?) AND (? = '' OR c.name LIKE ? OR j.name LIKE ?) ORDER BY ${sort}`, st, st, qs, `%${qs}%`, `%${qs}%`);
    return page(c, w(c, "Jobs"), html`<h1>${w(c, "Jobs")}</h1>${await toolbar(c, { page: "jobs", placeholder: "Customer or job", sorts: [["next", "Next day"], ["newest", "Newest"], ["price", "Price"]], filters: [{ name: "status", label: "Status", options: [["scheduled", "Scheduled"], ["done", "Done"]] }] })}
<div class="card list">${rows.map((j) => html`<a class="item" href="/jobs/${j.id}"><div class="spread"><span class="t">${j.name}</span>${statusPill(j.status)}</div><small>${j.cname} · ${j.address.split(",")[0]} · ${fmt(j.price_cents)}${j.next_day ? ` · next day ${niceDate(j.next_day)}` : ""}</small></a>`)}${rows.length ? "" : html`<p class="empty">No ${w(c, "Jobs").toLowerCase()} yet. Signing a quote with one-time work makes one.</p>`}</div>`, { active: "jobs" });
  });

  app.get("/jobs/:id", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const j = await first<any>(db, "SELECT j.*, c.name AS customer, p.address FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE j.id = ?", id);
    if (!j) return c.notFound();
    const days = await all<any>(db, "SELECT * FROM visits WHERE job_id = ? ORDER BY date", id);
    const used = await all<any>(db, "SELECT vm.* FROM visit_materials vm JOIN visits v ON v.id = vm.visit_id WHERE v.job_id = ?", id);
    const invs = await all<any>(db, "SELECT * FROM invoices WHERE job_id = ? ORDER BY id", id);
    const shopping = JSON.parse(j.materials_json ?? "[]") as { name: string; qty: number; unit: string; costCents: number }[];
    const mins = days.filter((d) => d.status === "done").reduce((a, d) => a + actualMinutes(d), 0);
    const planned = days.reduce((a, d) => a + d.planned_minutes, 0);
    const matCost = used.reduce((a, m) => a + m.qty * m.cost_cents, 0);
    const receiptCents = on(c, "receipts") ? await jobReceiptCents(db, id) : 0;
    const pr = jobProfit({ priceCents: j.price_cents, actualMinutes: mins || planned, crewHourCents: c.get("settings").business.crewHourCents, materialsCents: matCost || shopping.reduce((a, m) => a + m.qty * m.costCents, 0), dumpFeesCents: j.dump_fees_cents, otherCents: j.other_costs_cents + receiptCents });
    const today = seattleToday();
    return page(c, j.name, html`${back("/jobs", w(c, "Jobs"))}<div class="spread"><h1 class="mb0">${j.name}</h1>${statusPill(j.status)}</div><p class="muted"><a href="/customers/${j.customer_id}">${j.customer}</a> · ${j.address}${j.quote_id ? html` · <a href="/quotes/${j.quote_id}">quote</a>` : ""}</p>
<div class="grid two"><div class="card"><h2 class="mt0">Days on the schedule</h2><div class="list">${days.map((d) => html`<a class="item" href="/visits/${d.id}"><div class="spread"><span class="t">${niceDate(d.date)}</span>${statusPill(d.proposed ? "proposed" : d.status)}</div><small>${d.planned_minutes} min planned${d.status === "done" ? ` · ${actualMinutes(d)} min real` : ""}</small></a>`)}</div>
<form method="post" action="/jobs/${id}/day" class="row" style="margin-top:.6rem"><input type="date" name="date" required style="width:auto"><input name="minutes" type="number" value="240" style="width:6rem" aria-label="Minutes"><button class="btn small">Add a day</button></form></div>
${on(c, "job_profit") ? html`<div class="card"><h2 class="mt0">Profit</h2><dl class="kv"><dt>Price</dt><dd>${fmt(j.price_cents)}</dd><dt>Crew time</dt><dd>${Math.round((mins || planned) / 6) / 10} h${mins ? "" : " (planned)"} = ${fmt(pr.laborCents)}</dd><dt>Materials</dt><dd>${fmt(matCost || shopping.reduce((a, m) => a + m.qty * m.costCents, 0))}${matCost ? "" : " (from quote)"}</dd><dt>Dump fees</dt><dd>${fmt(j.dump_fees_cents)}</dd>${receiptCents ? html`<dt>Receipts</dt><dd>${fmt(receiptCents)}</dd>` : ""}
<dt><strong>Profit</strong></dt><dd><strong style="color:${pr.profitCents < 0 ? "#a33b25" : "#25652f"}">${fmt(pr.profitCents)} (${pr.marginPct}%)</strong></dd></dl>
<form method="post" action="/jobs/${id}/costs" class="row" style="margin-top:.6rem"><label style="margin:0">Dump fees $</label><input name="dump" value="${(j.dump_fees_cents / 100).toFixed(2)}" inputmode="decimal" style="width:7rem"><label style="margin:0">Other $</label><input name="other" value="${(j.other_costs_cents / 100).toFixed(2)}" inputmode="decimal" style="width:7rem"><button class="btn small">Save</button></form></div>` : ""}</div>
${on(c, "materials") ? html`<div class="grid two"><div class="card"><h2 class="mt0">Shopping list</h2>${shopping.length ? html`<ul>${shopping.map((m) => html`<li><label class="check"><input type="checkbox"> ${m.qty} ${m.unit} ${m.name}</label></li>`)}</ul>` : html`<p class="muted">No materials on the quote.</p>`}</div>
<div class="card"><h2 class="mt0">Actually used</h2>${used.length ? html`<table>${used.map((m) => html`<tr><td>${m.name}</td><td class="num">${m.qty} ${m.unit}</td><td class="num">${fmt(m.qty * m.cost_cents)}</td></tr>`)}</table>` : html`<p class="muted">Log materials on each day's ${w(c, "Visit").toLowerCase()} screen.</p>`}</div></div>` : ""}
${await jobReceiptsCard(c, id)}
<div class="card"><h2 class="mt0">Invoices</h2>${invs.length ? html`<div class="list">${invs.map((i) => html`<a class="item" href="/invoices/${i.id}"><div class="spread"><span class="t">${i.number} · ${i.kind}</span>${statusPill(displayStatus(i, today))}</div><small>${fmt(i.total_cents)}</small></a>`)}</div>` : html`<p class="muted">The final invoice is drafted when the last day is finished.</p>`}</div>`, { active: "jobs" });
  });
  app.post("/jobs/:id/day", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const j = await first<any>(c.env.DB, "SELECT * FROM jobs WHERE id = ?", id);
    const pos = (await val<number>(c.env.DB, "SELECT COALESCE(MAX(position),0)+1 FROM visits WHERE date = ?", String(f.date))) ?? 1;
    await run(c.env.DB, "INSERT INTO visits (property_id, customer_id, job_id, date, position, title, checklist, planned_minutes, price_cents, weather_sensitive, status) VALUES (?,?,?,?,?,?,?,?,0,0,'scheduled')", j.property_id, j.customer_id, id, String(f.date), pos, j.name, checklistFor(j.name), Number(f.minutes) || 240);
    await run(c.env.DB, "UPDATE jobs SET status = 'scheduled' WHERE id = ?", id);
    await audit(c.env.DB, "job_day_added", { customerId: j.customer_id, entity: "job", entityId: id, detail: String(f.date) });
    return c.redirect(`/jobs/${id}?ok=Day+added`);
  });
  app.post("/jobs/:id/costs", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE jobs SET dump_fees_cents = ?, other_costs_cents = ? WHERE id = ?", parseDollars(String(f.dump)) ?? 0, parseDollars(String(f.other)) ?? 0, id);
    return c.redirect(`/jobs/${id}?ok=Saved`);
  });
}
