/** The "off by default" features: chemical log, irrigation, referrals, equipment, inventory, snow, QuickBooks export. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page } from "../ui/layout";
import { all, audit, run } from "../lib/db";
import { toCsv } from "../lib/csv";
import { addDays, seattleToday, weekday } from "../lib/plans";
import { niceDate } from "./core";

const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) && String(v) !== "" ? Number(v) : d);
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

/** First working weekday on or after a date (Mon–Fri). */
function workdayOnOrAfter(d: string) {
  let x = d;
  while (weekday(x) === 0 || weekday(x) === 6) x = addDays(x, 1);
  return x;
}

export function extraRoutes(app: Hono<AppEnv>) {
  // --- Chemical application log (WSDA record keeping)
  app.get("/chemicals", async (c) => {
    const rows = await all<any>(c.env.DB, `SELECT l.*, v.date, p.address, cu.name FROM chemical_logs l JOIN visits v ON v.id = l.visit_id JOIN properties p ON p.id = v.property_id JOIN customers cu ON cu.id = v.customer_id ORDER BY l.applied_at DESC LIMIT 200`);
    const recent = await all<any>(c.env.DB, `SELECT v.id, v.date, v.title, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.date >= ? AND v.date <= ? ORDER BY v.date DESC, v.position LIMIT 60`, addDays(seattleToday(), -14), seattleToday());
    return page(c, "Chemical log", html`<h1>Chemical application log</h1><p class="muted">Washington (WSDA) requires a record of every commercial pesticide application: product, EPA reg #, rate, area, weather and the applicator's license. Keep these 7 years.</p>
<form class="card" method="post" action="/chemicals"><h2 class="mt0">Log an application</h2><label>Visit</label><select name="visit_id" required>${recent.map((v) => html`<option value="${v.id}">${niceDate(v.date)} · ${v.address.split(",")[0]} · ${v.title}</option>`)}</select>
<div class="form-row three"><div><label>Product</label><input name="product" required></div><div><label>EPA reg #</label><input name="epa_reg"></div><div><label>Rate</label><input name="rate" placeholder="e.g. 1 oz / gal"></div><div><label>Area treated</label><input name="area" placeholder="e.g. front beds, 400 sq ft"></div><div><label>Wind (mph)</label><input name="wind_mph" inputmode="decimal"></div><div><label>Temp (°F)</label><input name="temp_f" inputmode="decimal"></div><div><label>Applicator</label><input name="applicator"></div><div><label>WSDA license #</label><input name="wsda_license"></div></div>
<button class="btn primary">Save</button></form>
<div class="card"><h2 class="mt0">Records</h2>${rows.length ? html`<table><thead><tr><th>Date</th><th>Where</th><th>Product</th><th>Rate / area</th><th>Weather</th><th>License</th></tr></thead><tbody>${rows.map((r) => html`<tr><td>${r.date}</td><td>${r.name}<br><small>${r.address}</small></td><td>${r.product}${r.epa_reg ? html`<br><small>EPA ${r.epa_reg}</small>` : ""}</td><td>${r.rate ?? ""}<br><small>${r.area ?? ""}</small></td><td>${r.wind_mph ?? "?"} mph, ${r.temp_f ?? "?"}°F</td><td>${r.applicator ?? ""} ${r.wsda_license ?? ""}</td></tr>`)}</tbody></table><p><a class="btn small" href="/chemicals/export">Download as CSV</a></p>` : html`<p class="muted">No applications logged.</p>`}</div>`, { active: "chemicals" });
  });
  app.post("/chemicals", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO chemical_logs (visit_id, product, epa_reg, rate, area, wind_mph, temp_f, applicator, wsda_license) VALUES (?,?,?,?,?,?,?,?,?)",
      num(f.visit_id), str(f.product), str(f.epa_reg) || null, str(f.rate) || null, str(f.area) || null, f.wind_mph ? num(f.wind_mph) : null, f.temp_f ? num(f.temp_f) : null, str(f.applicator) || null, str(f.wsda_license) || null);
    await audit(c.env.DB, "chemical_logged", { detail: str(f.product) });
    return c.redirect("/chemicals?ok=Saved");
  });
  app.get("/chemicals/export", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT l.applied_at, v.date, p.address, l.product, l.epa_reg, l.rate, l.area, l.wind_mph, l.temp_f, l.applicator, l.wsda_license FROM chemical_logs l JOIN visits v ON v.id = l.visit_id JOIN properties p ON p.id = v.property_id ORDER BY l.applied_at");
    return c.body(toCsv(rows), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="chemical-log.csv"' });
  });

  // --- Irrigation start-up / blow-out
  app.get("/irrigation", async (c) => {
    const props = await all<any>(c.env.DB, `SELECT p.id, p.address, p.irrigation, cu.name, (SELECT MAX(date) FROM visits v WHERE v.property_id = p.id AND v.title LIKE 'Irrigation%') AS last FROM properties p JOIN customers cu ON cu.id = p.customer_id WHERE p.irrigation IS NOT NULL AND p.irrigation != '' AND cu.status = 'active' ORDER BY p.address`);
    const today = seattleToday();
    const y = Number(today.slice(0, 4));
    const startup = today <= `${y}-04-15` ? `${y}-04-15` : `${y + 1}-04-15`;
    const blowout = today <= `${y}-10-15` ? `${y}-10-15` : `${y + 1}-10-15`;
    return page(c, "Irrigation", html`<h1>Irrigation</h1><p class="muted">Twice a year: start-up in spring, blow-out before the first freeze. Pick the customers and a start date; the CRM spreads them over working days (6 a day) as proposed visits for you to accept on the schedule.</p>
<form method="post" action="/irrigation/schedule" class="card"><div class="form-row three"><div><label>Kind</label><select name="kind"><option value="startup">Spring start-up</option><option value="blowout">Fall blow-out</option></select></div><div><label>Starting</label><input type="date" name="start" value="${startup}"></div><div><label>Price each ($)</label><input name="price" value="95" inputmode="decimal"></div></div>
${props.length ? html`<table><thead><tr><th></th><th>Customer</th><th>Controller</th><th>Last done</th></tr></thead><tbody>${props.map((p) => html`<tr><td><input type="checkbox" name="p" value="${p.id}" checked aria-label="Include ${p.name}"></td><td>${p.name}<br><small>${p.address}</small></td><td>${p.irrigation}</td><td>${p.last ?? "Never"}</td></tr>`)}</tbody></table>` : html`<p class="muted">No properties have an irrigation controller noted yet. Add one on the property page.</p>`}
<p class="muted">Suggested fall date: ${blowout}.</p><button class="btn primary" ${props.length ? "" : "disabled"}>Propose visits</button></form>`, { active: "irrigation" });
  });
  app.post("/irrigation/schedule", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.p ?? []).map(Number).filter(Boolean);
    const kind = f.kind === "blowout" ? "Irrigation blow-out" : "Irrigation start-up";
    const price = Math.round(num(f.price, 95) * 100);
    let d = workdayOnOrAfter(/^\d{4}-\d{2}-\d{2}$/.test(String(f.start)) ? String(f.start) : seattleToday());
    let n = 0;
    for (const id of ids) {
      if (n && n % 6 === 0) d = workdayOnOrAfter(addDays(d, 1));
      await run(c.env.DB, "INSERT INTO visits (property_id, customer_id, date, position, title, planned_minutes, price_cents, weather_sensitive, proposed) SELECT id, customer_id, ?, ?, ?, 40, ?, 0, 1 FROM properties WHERE id = ?", d, 50 + n, kind, price, id);
      n++;
    }
    await audit(c.env.DB, "irrigation_proposed", { detail: `${n} ${kind}` });
    return c.redirect(`/schedule?ok=${encodeURIComponent(`${n} ${kind.toLowerCase()} visits proposed. Accept them on the schedule.`)}`);
  });

  // --- Referrals and review requests
  app.get("/referrals", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT r.*, cu.name FROM referrals r JOIN customers cu ON cu.id = r.customer_id ORDER BY r.id DESC");
    const custs = await all<any>(c.env.DB, "SELECT id, name FROM customers WHERE status = 'active' ORDER BY name");
    const counts = await all<any>(c.env.DB, "SELECT cu.name, COUNT(*) n FROM referrals r JOIN customers cu ON cu.id = r.customer_id GROUP BY r.customer_id ORDER BY n DESC LIMIT 5");
    return page(c, "Referrals", html`<h1>Referrals</h1>${counts.length ? html`<div class="card"><h2 class="mt0">Top referrers</h2><ul>${counts.map((x) => html`<li>${x.name}: ${x.n}</li>`)}</ul><p class="muted mb0">Worth a thank-you.</p></div>` : ""}
<form class="card" method="post" action="/referrals"><h2 class="mt0">Add a referral</h2><div class="form-row"><div><label>Referred by</label><select name="customer_id">${custs.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select></div><div><label>New person's name</label><input name="referred_name" required></div></div><button class="btn primary">Save</button></form>
<div class="card">${rows.length ? html`<table>${rows.map((r) => html`<tr><td>${r.referred_name}</td><td>from ${r.name}</td><td>${r.status}</td><td><form method="post" action="/referrals/${r.id}/status" class="row"><select name="status" onchange="this.form.submit()" aria-label="Status">${["new", "quoted", "won", "lost"].map((s) => html`<option ${s === r.status ? "selected" : ""}>${s}</option>`)}</select></form></td></tr>`)}</table>` : html`<p class="muted">No referrals yet.</p>`}</div>
<p class="muted">Review requests: after an invoice is paid, a review request is added to the outbox for you to approve (template "Thank you").</p>`, { active: "referrals" });
  });
  app.post("/referrals", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO referrals (customer_id, referred_name) VALUES (?,?)", num(f.customer_id), str(f.referred_name, 80));
    return c.redirect("/referrals?ok=Saved");
  });
  app.post("/referrals/:id/status", async (c) => {
    const f = await c.req.parseBody();
    const s = ["new", "quoted", "won", "lost"].includes(String(f.status)) ? String(f.status) : "new";
    await run(c.env.DB, "UPDATE referrals SET status = ? WHERE id = ?", s, Number(c.req.param("id")));
    return c.redirect("/referrals?ok=Saved");
  });

  // --- Equipment
  app.get("/equipment", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT * FROM equipment ORDER BY name");
    return page(c, "Equipment", html`<h1>Equipment</h1>${rows.map((e) => {
      const due = e.hours - e.last_service_hours >= e.service_every_hours;
      return html`<div class="card"><div class="spread"><h2 class="mt0">${e.name}</h2>${due ? html`<span class="pill amber">Service due</span>` : html`<span class="pill green">OK</span>`}</div><p>${e.hours} hours · service every ${e.service_every_hours} h · last at ${e.last_service_hours} h</p>${e.notes ? html`<p class="muted">${e.notes}</p>` : ""}
<div class="row"><form method="post" action="/equipment/${e.id}/hours" class="row"><input name="hours" inputmode="decimal" placeholder="Hours now" style="width:8rem" aria-label="Hours now"><button class="btn small">Update hours</button></form><form method="post" action="/equipment/${e.id}/serviced"><button class="btn small">Serviced today</button></form></div></div>`;
    })}<form class="card" method="post" action="/equipment"><h2 class="mt0">Add equipment</h2><div class="form-row three"><div><label>Name</label><input name="name" required placeholder="e.g. Mower, blades"></div><div><label>Hours now</label><input name="hours" inputmode="decimal" value="0"></div><div><label>Service every (hours)</label><input name="every" inputmode="decimal" value="50"></div></div><label>Notes</label><input name="notes"><button class="btn primary">Add</button></form>`, { active: "equipment" });
  });
  app.post("/equipment", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO equipment (name, hours, service_every_hours, last_service_hours, notes) VALUES (?,?,?,?,?)", str(f.name, 80), num(f.hours), num(f.every, 50), num(f.hours), str(f.notes) || null);
    return c.redirect("/equipment?ok=Added");
  });
  app.post("/equipment/:id/hours", async (c) => {
    const f = await c.req.parseBody();
    if (String(f.hours ?? "") !== "") await run(c.env.DB, "UPDATE equipment SET hours = ? WHERE id = ?", num(f.hours), Number(c.req.param("id")));
    return c.redirect("/equipment?ok=Saved");
  });
  app.post("/equipment/:id/serviced", async (c) => {
    await run(c.env.DB, "UPDATE equipment SET last_service_hours = hours WHERE id = ?", Number(c.req.param("id")));
    return c.redirect("/equipment?ok=Marked+serviced");
  });

  // --- Inventory
  app.get("/inventory", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT * FROM inventory ORDER BY name");
    return page(c, "Inventory", html`<h1>Materials inventory</h1><div class="card">${rows.length ? html`<table><thead><tr><th>Item</th><th>On hand</th><th>Reorder at</th><th></th></tr></thead><tbody>${rows.map((r) => html`<tr><td>${r.name}</td><td>${r.on_hand} ${r.unit}${r.on_hand <= r.reorder_at ? html` <span class="pill amber">Reorder</span>` : ""}</td><td>${r.reorder_at}</td><td><form method="post" action="/inventory/${r.id}" class="row"><input name="on_hand" inputmode="decimal" value="${r.on_hand}" style="width:6rem" aria-label="On hand"><button class="btn small">Save</button></form></td></tr>`)}</tbody></table>` : html`<p class="muted">Nothing tracked yet.</p>`}</div>
<form class="card" method="post" action="/inventory"><h2 class="mt0">Add an item</h2><div class="form-row three"><div><label>Item</label><input name="name" required placeholder="e.g. Dark hemlock mulch"></div><div><label>Unit</label><input name="unit" value="yd"></div><div><label>On hand</label><input name="on_hand" inputmode="decimal" value="0"></div><div><label>Reorder at</label><input name="reorder_at" inputmode="decimal" value="0"></div></div><button class="btn primary">Add</button></form>`, { active: "inventory" });
  });
  app.post("/inventory", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO inventory (name, unit, on_hand, reorder_at) VALUES (?,?,?,?)", str(f.name, 80), str(f.unit, 20) || "each", num(f.on_hand), num(f.reorder_at));
    return c.redirect("/inventory?ok=Added");
  });
  app.post("/inventory/:id", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE inventory SET on_hand = ? WHERE id = ?", num(f.on_hand), Number(c.req.param("id")));
    return c.redirect("/inventory?ok=Saved");
  });

  // --- Snow and ice: who gets salted
  app.get("/snow", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT p.id, p.address, p.lat, p.lng, cu.name FROM properties p JOIN customers cu ON cu.id = p.customer_id WHERE cu.status = 'active' ORDER BY p.neighborhood, p.address");
    return page(c, "Snow and ice", html`<h1>Snow and ice</h1><p class="muted">Rare in Seattle. When it happens: tick who wants sidewalks salted and propose visits for tomorrow, in route order on the schedule.</p>
<form class="card" method="post" action="/snow/propose"><div class="form-row"><div><label>Date</label><input type="date" name="date" value="${addDays(seattleToday(), 1)}"></div><div><label>Price each ($)</label><input name="price" value="45" inputmode="decimal"></div></div>
<table>${rows.map((r) => html`<tr><td><input type="checkbox" name="p" value="${r.id}" aria-label="Salt ${r.name}"></td><td>${r.name}</td><td><small>${r.address}</small></td></tr>`)}</table><button class="btn primary">Propose salting visits</button></form>`, { active: "snow" });
  });
  app.post("/snow/propose", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.p ?? []).map(Number).filter(Boolean);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(f.date)) ? String(f.date) : addDays(seattleToday(), 1);
    let i = 0;
    for (const id of ids) await run(c.env.DB, "INSERT INTO visits (property_id, customer_id, date, position, title, planned_minutes, price_cents, weather_sensitive, proposed) SELECT id, customer_id, ?, ?, 'Salt sidewalks', 15, ?, 0, 1 FROM properties WHERE id = ?", d, 80 + i++, Math.round(num(f.price, 45) * 100), id);
    return c.redirect(`/schedule/day?date=${d}&ok=${encodeURIComponent(`${ids.length} salting visits proposed`)}`);
  });

  // --- QuickBooks export
  app.get("/quickbooks", (c) => page(c, "QuickBooks export", html`<h1>QuickBooks export</h1><div class="card"><p>Download invoices and payments as files QuickBooks Online can import (Sales → Import invoices; Bank deposits from the payments file).</p>
<form method="get" action="/quickbooks/invoices.csv" class="form-row"><div><label>From</label><input type="date" name="from" value="${seattleToday().slice(0, 4)}-01-01"></div><div><label>To</label><input type="date" name="to" value="${seattleToday()}"></div><div style="align-self:end" class="row"><button class="btn primary">Invoices CSV</button><button class="btn" formaction="/quickbooks/payments.csv">Payments CSV</button></div></form></div>`, { active: "quickbooks" }));
  app.get("/quickbooks/invoices.csv", async (c) => {
    const from = c.req.query("from") ?? "2000-01-01", to = c.req.query("to") ?? "2100-01-01";
    const rows = await all<any>(c.env.DB, `SELECT i.number AS InvoiceNo, cu.name AS Customer, i.issue_date AS InvoiceDate, i.due_date AS DueDate, l.name AS "Item(Product/Service)", l.qty AS ItemQuantity, printf('%.2f', l.unit_cents / 100.0) AS ItemRate, printf('%.2f', l.qty * l.unit_cents / 100.0) AS ItemAmount, CASE WHEN l.taxable = 1 THEN 'Taxable' ELSE 'Non' END AS ItemTaxCode, printf('%.2f', i.tax_cents / 100.0) AS TaxAmount
      FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id JOIN customers cu ON cu.id = i.customer_id WHERE i.status NOT IN ('draft','void') AND i.issue_date BETWEEN ? AND ? ORDER BY i.id, l.id`, from, to);
    return c.body(toCsv(rows), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quickbooks-invoices-${from}-${to}.csv"` });
  });
  app.get("/quickbooks/payments.csv", async (c) => {
    const from = c.req.query("from") ?? "2000-01-01", to = c.req.query("to") ?? "2100-01-01";
    const rows = await all<any>(c.env.DB, `SELECT date(p.created_at) AS Date, cu.name AS Customer, i.number AS InvoiceNo, printf('%.2f', (p.amount_cents - p.refunded_cents) / 100.0) AS Amount, p.method AS Method, CASE WHEN p.is_test = 1 THEN 'TEST' ELSE '' END AS Note
      FROM payments p JOIN customers cu ON cu.id = p.customer_id LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.status = 'succeeded' AND date(p.created_at) BETWEEN ? AND ? ORDER BY p.id`, from, to);
    return c.body(toCsv(rows), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="quickbooks-payments-${from}-${to}.csv"` });
  });
}
