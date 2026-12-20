/** Customers: list, new customer (one short form), the customer record with tabs and timeline, CSV import, saved views. */
import type { Hono } from "hono";
import { isOn } from "../lib/features";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, statusPill, back, fl, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt } from "../lib/money";
import { seattleToday, WEEKDAYS } from "../lib/plans";
import { customerToken } from "../lib/links";
import { lookupTax } from "../lib/tax";
import { suggestWeekday } from "../lib/schedule";
import { guessColumns, normAddress, normEmail, normPhone, parseCsv } from "../lib/csv";
import { toolbar, orderBy } from "../ui/list";
import { customInputs, customDisplay, saveCustom } from "../ui/custom";
import { niceDate, on, base, x } from "./core";
import { displayStatus, firstName } from "../lib/invoicing";
import { queueMessage } from "../lib/messages";
import { randomToken } from "../lib/crypto";

export async function timeline(c: C, customerId: number, limit = 40) {
  const rows = await all<any>(c.env.DB, "SELECT * FROM audit_log WHERE customer_id = ? ORDER BY at DESC, id DESC LIMIT ?", customerId, limit);
  return rows.length ? html`<ul class="timeline">${rows.map((r) => html`<li><strong>${r.action.replace(/_/g, " ")}</strong>${r.detail ? html`: ${r.detail}` : ""}<br><small>${new Date(r.at.replace(" ", "T") + "Z").toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ${r.who}</small></li>`)}</ul>` : html`<p class="empty">Nothing yet.</p>`;
}

export async function findDuplicates(db: D1Database, phone: string, email: string, address: string) {
  const out: { id: number; name: string; why: string }[] = [];
  const rows = await all<any>(db, "SELECT c.id, c.name, ct.phone, ct.email, p.address FROM customers c LEFT JOIN contacts ct ON ct.customer_id = c.id LEFT JOIN properties p ON p.customer_id = c.id");
  for (const r of rows) {
    const why = phone && normPhone(r.phone) && normPhone(r.phone) === normPhone(phone) ? "same phone" : email && normEmail(r.email) === normEmail(email) ? "same email" : address && r.address && normAddress(r.address) === normAddress(address) ? "same address" : null;
    if (why && !out.some((o) => o.id === r.id)) out.push({ id: r.id, name: r.name, why });
  }
  return out;
}

/** Create customer + contact + first property. Looks up the WA tax rate and suggests a route day. */
export async function createCustomer(c: C, f: { name: string; phone?: string; email?: string; address: string; lat?: number | null; lng?: number | null; neighborhood?: string | null; source?: string | null }) {
  const db = c.env.DB;
  const r = await run(db, "INSERT INTO customers (name, source) VALUES (?, ?)", f.name.trim(), f.source ?? null);
  await run(db, "INSERT INTO contacts (customer_id, name, phone, email, is_primary) VALUES (?,?,?,?,1)", r.id, f.name.trim(), f.phone || null, f.email || null);
  let tax = on(c, "wa_tax") ? await lookupTax(f.address) : null;
  let weekday: number | null = null;
  if (f.lat && f.lng && on(c, "route_days")) {
    const regs = await all<any>(db, "SELECT p.lat, p.lng, sp.home_weekday AS weekday FROM service_plans sp JOIN properties p ON p.id = sp.property_id WHERE sp.status = 'active' AND p.lat IS NOT NULL AND sp.home_weekday IS NOT NULL");
    weekday = suggestWeekday({ lat: f.lat, lng: f.lng }, regs)?.weekday ?? null;
  }
  const p = await run(db, "INSERT INTO properties (customer_id, address, neighborhood, lat, lng, tax_rate, tax_code, home_weekday) VALUES (?,?,?,?,?,?,?,?)",
    r.id, f.address.trim(), f.neighborhood ?? null, f.lat ?? null, f.lng ?? null, tax?.pct ?? c.get("settings").business.taxFallbackPct, tax?.code ?? null, weekday);
  await audit(db, "customer_added", { customerId: r.id, entity: "customer", entityId: r.id, detail: f.address });
  if (!tax && on(c, "wa_tax")) await audit(db, "tax_rate_guessed", { customerId: r.id, entity: "property", entityId: p.id, detail: `State lookup didn't answer; using ${c.get("settings").business.taxFallbackPct}% until checked`, who: "system" });
  return { customerId: r.id, propertyId: p.id };
}

export function customerRoutes(app: Hono<AppEnv>) {
  app.post("/views/save", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO saved_views (page, name, query) VALUES (?,?,?)", String(f.page), String(f.name).slice(0, 60), String(f.query));
    return c.redirect(`${String(f.back)}?${String(f.query)}`);
  });
  app.post("/views/:id/delete", async (c) => {
    const v = await first<any>(c.env.DB, "SELECT * FROM saved_views WHERE id = ?", Number(c.req.param("id")));
    await run(c.env.DB, "DELETE FROM saved_views WHERE id = ?", Number(c.req.param("id")));
    return c.redirect(c.req.header("referer") ?? `/${v?.page ?? ""}`);
  });

  app.get("/customers", async (c) => {
    const q = c.req.query("q") ?? "", plan = c.req.query("plan") ?? "", hood = c.req.query("hood") ?? "";
    const today = seattleToday();
    const sort = orderBy(c, { name: "c.name", balance: "balance DESC", next: "next_visit IS NULL, next_visit", newest: "c.created_at DESC" }, "name");
    const rows = await all<any>(c.env.DB, `SELECT c.id, c.name, c.autopay,
      (SELECT address FROM properties WHERE customer_id = c.id ORDER BY id LIMIT 1) AS address,
      (SELECT neighborhood FROM properties WHERE customer_id = c.id ORDER BY id LIMIT 1) AS hood,
      (SELECT phone FROM contacts WHERE customer_id = c.id ORDER BY is_primary DESC LIMIT 1) AS phone,
      (SELECT COALESCE(SUM(total_cents - paid_cents - deposit_applied_cents),0) FROM invoices WHERE customer_id = c.id AND status = 'sent') AS balance,
      (SELECT MIN(date) FROM visits WHERE customer_id = c.id AND date >= ? AND status = 'scheduled') AS next_visit,
      (SELECT status FROM service_plans WHERE customer_id = c.id ORDER BY status = 'active' DESC LIMIT 1) AS plan_status
      FROM customers c WHERE (? = '' OR c.name LIKE ? OR EXISTS (SELECT 1 FROM properties p WHERE p.customer_id = c.id AND p.address LIKE ?) OR EXISTS (SELECT 1 FROM contacts ct WHERE ct.customer_id = c.id AND (ct.phone LIKE ? OR ct.email LIKE ?)))
      ORDER BY ${sort} LIMIT 500`, today, q, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    const hoods = [...new Set(rows.map((r) => r.hood).filter(Boolean))].sort();
    const list = rows.filter((r) => (!plan || (plan === "none" ? !r.plan_status : r.plan_status === plan)) && (!hood || r.hood === hood) && (c.req.query("owes") !== "yes" || r.balance > 0));
    return page(c, w(c, "Customers"), html`<div class="spread"><h1>${w(c, "Customers")} <small class="muted">(${list.length})</small></h1><div class="row"><a class="btn" href="/customers/import">Import CSV</a><a class="btn primary" href="/customers/new">+ New ${w(c, "Customer").toLowerCase()}</a></div></div>
${await toolbar(c, { page: "customers", placeholder: "Name, address, phone, email", sorts: [["name", "Name"], ["balance", "Balance owed"], ["next", "Next visit"], ["newest", "Newest"]],
      filters: [{ name: "plan", label: "Plan", options: [["active", "Active plan"], ["paused", "Paused"], ["none", "No plan"]] }, { name: "hood", label: "Area", options: hoods.map((h) => [h, h]) }, { name: "owes", label: "Owes money", options: [["yes", "Owes money"]] }] })}
<div class="card"><table><thead><tr><th>Name</th><th class="hide-phone">Address</th><th class="num">Balance</th><th class="hide-phone">Next visit</th><th class="hide-phone">Plan</th></tr></thead><tbody>
${list.map((r) => html`<tr><td><a href="/customers/${r.id}"><strong>${r.name}</strong></a>${r.autopay ? html` <span class="pill green">autopay</span>` : ""}<div class="hide-wide"><small>${r.address?.split(",")[0] ?? ""}${r.next_visit ? ` · next ${niceDate(r.next_visit)}` : ""}</small></div></td>
<td class="hide-phone">${r.address?.split(",")[0] ?? ""}<br><small>${r.hood ?? ""}</small></td><td class="num">${r.balance > 0 ? fmt(r.balance) : html`<span class="muted">$0</span>`}</td>
<td class="hide-phone">${r.next_visit ? niceDate(r.next_visit) : "-"}</td><td class="hide-phone">${r.plan_status ? statusPill(r.plan_status) : html`<span class="muted">none</span>`}</td></tr>`)}
</tbody></table>${list.length ? "" : html`<p class="empty">No ${w(c, "Customers").toLowerCase()} match.</p>`}</div>`, { active: "customers" });
  });

  app.get("/customers/new", async (c) => {
    return page(c, `New ${w(c, "Customer").toLowerCase()}`, html`${back("/customers", w(c, "Customers"))}<h1>New ${w(c, "Customer").toLowerCase()}</h1>
<form class="card" method="post" action="/customers/new" autocomplete="off">
<label for="name">${fl(c, "customer", "name", "Name")}</label><input id="name" name="name" required autofocus>
<div class="form-row"><div><label for="phone">${fl(c, "customer", "phone", "Phone")}</label><input id="phone" name="phone" type="tel" inputmode="tel"></div>
<div><label for="email">${fl(c, "customer", "email", "Email")}</label><input id="email" name="email" type="email"></div></div>
<label for="addr">${fl(c, "property", "address", "Address")}</label><input id="addr" name="address" required placeholder="Start typing: 5512 22nd Ave NW" list="addrList">
<datalist id="addrList"></datalist><input type="hidden" name="lat" id="lat"><input type="hidden" name="lng" id="lng"><input type="hidden" name="neighborhood" id="hood">
<small class="muted" id="addrNote">Suggestions come from OpenStreetMap. Pick one to place it on the map.</small>
${await customInputs(c, "customer", null)}
<p style="margin-top:1rem"><button class="btn primary big">Save ${w(c, "Customer").toLowerCase()}</button></p></form>`,
      { active: "customers", scripts: html`<script>
(function(){var a=document.getElementById('addr'),dl=document.getElementById('addrList'),hits=[],t;
a.addEventListener('input',function(){clearTimeout(t);var v=a.value.trim();var h=hits.find(function(x){return x.label===v});if(h){pick(h);return}
 if(v.length<5)return;t=setTimeout(function(){fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=us&limit=5&viewbox=-122.46,47.75,-122.22,47.48&q='+encodeURIComponent(v)).then(function(r){return r.json()}).then(function(js){
 hits=js.map(function(j){var ad=j.address||{};var label=[(ad.house_number?ad.house_number+' ':'')+(ad.road||''),ad.city||ad.town||'Seattle','WA '+(ad.postcode||'')].join(', ');return{label:label,lat:j.lat,lng:j.lon,hood:ad.neighbourhood||ad.suburb||''}});
 dl.innerHTML='';hits.forEach(function(h){var o=document.createElement('option');o.value=h.label;dl.appendChild(o)})}).catch(function(){})},600)});
function pick(h){document.getElementById('lat').value=h.lat;document.getElementById('lng').value=h.lng;document.getElementById('hood').value=h.hood;document.getElementById('addrNote').textContent='✓ Found on the map'+(h.hood?' ('+h.hood+')':'')}})();</script>` });
  });

  app.post("/customers/new", async (c) => {
    const f = await c.req.parseBody();
    const name = String(f.name ?? "").trim(), address = String(f.address ?? "").trim();
    if (!name || !address) return c.redirect("/customers/new?err=" + encodeURIComponent("Name and address are needed."));
    if (f.force !== "1") {
      const d = await findDuplicates(c.env.DB, String(f.phone ?? ""), String(f.email ?? ""), address);
      if (d.length) {
        return page(c, "Possible duplicate", html`<h1>This might already be a ${w(c, "Customer").toLowerCase()}</h1><div class="card"><p>We found:</p><div class="list">${d.map((x) => html`<a class="item" href="/customers/${x.id}"><span class="t">${x.name}</span> <small>(${x.why})</small></a>`)}</div>
<form method="post" action="/customers/new">${Object.entries(f).filter(([, v]) => typeof v === "string").map(([k, v]) => html`<input type="hidden" name="${k}" value="${String(v)}">`)}<input type="hidden" name="force" value="1"><p><button class="btn">Not the same: create anyway</button></p></form></div>`);
      }
    }
    const lat = Number(f.lat) || null, lng = Number(f.lng) || null;
    const { customerId, propertyId } = await createCustomer(c, { name, phone: String(f.phone ?? ""), email: String(f.email ?? ""), address, lat, lng, neighborhood: String(f.neighborhood ?? "") || null });
    await saveCustom(c, "customer", customerId, f);
    return c.redirect(on(c, "map_measuring") && lat ? `/properties/${propertyId}/map?ok=${encodeURIComponent("Saved. Now draw the lawn and beds.")}` : `/customers/${customerId}?ok=Saved`);
  });

  // --- CSV import: upload, match columns, import with duplicate check
  app.get("/customers/import", (c) => page(c, "Import customers", html`${back("/customers", w(c, "Customers"))}<h1>Import ${w(c, "Customers").toLowerCase()} from a spreadsheet</h1>
<form class="card" method="post" action="/customers/import" enctype="multipart/form-data"><p>Save your list as a CSV file (Excel: File, Save As, CSV). One row per customer, with a header row.</p>
<input type="file" name="file" accept=".csv,text/csv" required><p><button class="btn primary">Next: match columns</button></p></form>`, { active: "customers" }));
  app.post("/customers/import", async (c) => {
    const f = await c.req.parseBody();
    const text = f.csv ? String(f.csv) : f.file && typeof f.file === "object" ? await (f.file as File).text() : "";
    const rows = parseCsv(text);
    if (rows.length < 2) return c.redirect("/customers/import?err=" + encodeURIComponent("That file had no rows."));
    const header = rows[0];
    if (!f.map) {
      const g = guessColumns(header);
      const sel = (field: string, idx: number) => html`<label>${field}</label><select name="col_${field.toLowerCase()}"><option value="-1">(none)</option>${header.map((h, i) => html`<option value="${i}" ${i === idx ? "selected" : ""}>${h}</option>`)}</select>`;
      return page(c, "Match columns", html`<h1>Match columns</h1><form class="card" method="post" action="/customers/import"><input type="hidden" name="map" value="1"><textarea name="csv" hidden>${text}</textarea>
<p>${rows.length - 1} rows found. Tell us which column is which:</p><div class="form-row">${sel("Name", g.name)}${sel("Phone", g.phone)}${sel("Email", g.email)}${sel("Address", g.address)}</div>
<p class="muted">Rows that match an existing customer by phone, email or address are skipped.</p><p><button class="btn primary">Import</button></p></form>`, { active: "customers" });
    }
    const col = (k: string) => Number(f[`col_${k}`] ?? -1);
    let added = 0, skipped = 0;
    for (const r of rows.slice(1)) {
      const get = (k: string) => (col(k) >= 0 ? (r[col(k)] ?? "").trim() : "");
      const name = get("name"), address = get("address");
      if (!name || !address) { skipped++; continue; }
      if ((await findDuplicates(c.env.DB, get("phone"), get("email"), address)).length) { skipped++; continue; }
      await createCustomer(c, { name, phone: get("phone"), email: get("email"), address, source: "CSV import" });
      added++;
    }
    return c.redirect(`/customers?ok=${encodeURIComponent(`Imported ${added}. Skipped ${skipped} (duplicates or missing name/address).`)}`);
  });

  app.get("/customers/file", async (c) => {
    const key = c.req.query("key") ?? "";
    if (!key.startsWith("custom/")) return c.notFound();
    const o = await c.env.FILES.get(key);
    return o ? c.body(o.body, 200, { "content-type": o.httpMetadata?.contentType ?? "application/octet-stream" }) : c.notFound();
  });

  app.get("/customers/:id", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const cust = await first<any>(db, "SELECT * FROM customers WHERE id = ?", id);
    if (!cust) return c.notFound();
    const tab = c.req.query("tab") ?? "overview";
    const today = seattleToday();
    const contacts = await all<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC, id", id);
    const props = await all<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id", id);
    const balance = (await val<number>(db, "SELECT COALESCE(SUM(total_cents - paid_cents - deposit_applied_cents),0) FROM invoices WHERE customer_id = ? AND status = 'sent'", id)) ?? 0;
    const nextVisit = await first<any>(db, "SELECT * FROM visits WHERE customer_id = ? AND date >= ? AND status = 'scheduled' ORDER BY date LIMIT 1", id, today);
    const plans = on(c, "service_plans") ? await all<any>(db, "SELECT * FROM service_plans WHERE customer_id = ? ORDER BY id DESC", id) : [];
    const token = await customerToken(db, id);
    const link = `${base(c)}/c/${token}`;
    const tabs: [string, string][] = [["overview", "Overview"], ["properties", w(c, "Properties")], ...(on(c, "quotes") ? [["quotes", w(c, "Quotes")] as [string, string]] : []), ["visits", w(c, "Visits")], ...(on(c, "invoices") ? [["invoices", w(c, "Invoices")] as [string, string]] : []), ...(on(c, "signing") ? [["documents", "Documents"] as [string, string]] : []), ["messages", w(c, "Messages")], ["notes", "Notes"]];
    let body: unknown = "";
    if (tab === "overview") {
      body = html`<div class="grid two"><div class="card"><h2>Contact</h2><dl class="kv">${contacts.map((ct) => html`<dt>${fl(c, "customer", "phone", "Phone")}</dt><dd>${ct.phone ? html`<a href="tel:${ct.phone}">${ct.phone}</a> · <a href="sms:${ct.phone}">text</a>` : "-"}</dd><dt>${fl(c, "customer", "email", "Email")}</dt><dd>${ct.email ? html`<a href="mailto:${ct.email}">${ct.email}</a>` : "-"}</dd>`)}
<dt>Since</dt><dd>${niceDate(cust.created_at.slice(0, 10), { month: "short", year: "numeric" })}</dd>${cust.source ? html`<dt>Came from</dt><dd>${cust.source}</dd>` : ""}${await customDisplay(c, "customer", id)}</dl>
<details style="margin-top:.8rem"><summary>Edit contact</summary><form method="post" action="/customers/${id}/edit" enctype="multipart/form-data"><label>Name</label><input name="name" value="${cust.name}"><label>Phone</label><input name="phone" value="${contacts[0]?.phone ?? ""}"><label>Email</label><input name="email" type="email" value="${contacts[0]?.email ?? ""}">${isOn("spanish", c.get("features")) ? html`<label>Customer page language</label><select name="language"><option value="en">English</option><option value="es" ${cust.language === "es" ? "selected" : ""}>Español</option></select>` : ""}${await customInputs(c, "customer", id)}<p><button class="btn primary">Save</button></p></form></details></div>
<div class="card"><h2>At a glance</h2><div class="stats"><div><div class="stat">${fmt(balance)}</div><div class="stat-label">Balance</div></div><div><div class="stat" style="font-size:1.2rem">${nextVisit ? niceDate(nextVisit.date) : "None"}</div><div class="stat-label">Next ${w(c, "Visit").toLowerCase()}</div></div></div>
${plans.map((p) => html`<p><a href="/plans/${p.id}">${p.name}</a> ${statusPill(p.status)} <small>${fmt(p.price_cents)} ${p.billing_mode === "flat_monthly" ? "per visit, billed evenly each month" : "per visit"}</small></p>`)}
${cust.autopay ? html`<p class="pill green">Autopay on</p>` : ""}
<div class="row">${on(c, "quotes") ? html`<a class="btn primary" href="/quotes/new?customer=${id}">+ ${w(c, "Quote")}</a>` : ""}${on(c, "service_plans") ? html`<a class="btn" href="/plans/new?customer=${id}">+ Plan</a>` : ""}</div></div></div>
<div class="card"><h2>${w(c, "Customer")} link</h2><p class="muted">Their private page: see visits and photos, sign, pay, set up autopay, request work. No password.</p>
<div class="row"><a class="btn" href="#" data-copy="${link}">Copy link</a><form method="post" action="/customers/${id}/send-link" class="row"><button class="btn" name="via" value="sms">Text it</button><button class="btn" name="via" value="email">Email it</button></form><a class="btn" href="${link}" target="_blank" rel="noopener">Open</a>
<form method="post" action="/customers/${id}/new-link"><button class="btn small danger">Make a new link (old one stops working)</button></form></div></div>
<div class="card"><h2>Timeline</h2>${await timeline(c, id)}</div>`;
    } else if (tab === "properties") {
      body = html`<div class="list card">${props.map((p) => html`<a class="item" href="/properties/${p.id}"><div class="t">${p.address}</div><small>${p.neighborhood ?? ""} · lawn ${p.lawn_sqft.toLocaleString()} sq ft · beds ${p.beds_sqft.toLocaleString()} sq ft${p.home_weekday != null ? ` · ${WEEKDAYS[p.home_weekday]}s` : ""}</small></a>`)}</div>
<form class="card" method="post" action="/properties/new"><h2>Add a ${w(c, "Property").toLowerCase()}</h2><input type="hidden" name="customer_id" value="${id}"><label>Address</label><input name="address" required><p><button class="btn">Add</button></p></form>`;
    } else if (tab === "quotes") {
      const rows = await all<any>(db, "SELECT * FROM quotes WHERE customer_id = ? ORDER BY created_at DESC", id);
      body = html`<div class="card list">${rows.length ? rows.map((q) => html`<a class="item" href="/quotes/${q.id}"><div class="spread"><span class="t">${q.title}</span>${statusPill(q.status)}</div><small>${niceDate(q.created_at.slice(0, 10))}${q.kind === "change_order" ? " · change order" : ""}</small></a>`) : html`<p class="empty">No ${w(c, "Quotes").toLowerCase()} yet.</p>`}<p><a class="btn primary" href="/quotes/new?customer=${id}">+ ${w(c, "Quote")}</a></p></div>`;
    } else if (tab === "visits") {
      const rows = await all<any>(db, "SELECT v.*, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.customer_id = ? ORDER BY v.date DESC LIMIT 100", id);
      body = html`<div class="card list">${rows.length ? rows.map((v) => html`<a class="item" href="/visits/${v.id}"><div class="spread"><span class="t">${niceDate(v.date)} · ${v.title}</span>${statusPill(v.proposed ? "proposed" : v.status)}</div><small>${v.address.split(",")[0]} · ${v.planned_minutes} min planned</small></a>`) : html`<p class="empty">No ${w(c, "Visits").toLowerCase()} yet.</p>`}</div>`;
    } else if (tab === "invoices") {
      const rows = await all<any>(db, "SELECT * FROM invoices WHERE customer_id = ? ORDER BY id DESC", id);
      body = html`<div class="card"><table><thead><tr><th>Invoice</th><th>Status</th><th class="num">Total</th><th class="num">Owed</th></tr></thead><tbody>${rows.map((i) => html`<tr><td><a href="/invoices/${i.id}">${i.number}</a><br><small>${i.kind.replace("_", " ")} ${i.period ?? ""}</small></td><td>${statusPill(displayStatus(i, today))}</td><td class="num">${fmt(i.total_cents)}</td><td class="num">${fmt(Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents))}</td></tr>`)}</tbody></table>${rows.length ? "" : html`<p class="empty">No invoices yet.</p>`}</div>`;
    } else if (tab === "documents") {
      const rows = await all<any>(db, "SELECT * FROM documents WHERE customer_id = ? ORDER BY id DESC", id);
      const sigs = await all<any>(db, "SELECT s.*, q.title FROM signatures s JOIN quotes q ON q.id = s.quote_id WHERE s.customer_id = ? AND s.status = 'signed' ORDER BY s.signed_at DESC", id);
      body = html`<div class="card list">${rows.map((d) => html`<a class="item" href="/docs/${d.id}"><div class="t">📄 ${d.name}</div><small>${niceDate(d.created_at.slice(0, 10))} · fingerprint ${String(d.sha256 ?? "").slice(0, 12)}…</small></a>`)}
${sigs.filter((s) => !s.pdf_key).map((s) => html`<div class="item"><div class="t">✍️ ${s.title} (signed ${niceDate(s.signed_at.slice(0, 10))})</div><small>Signed before this system kept PDFs (sample data)</small></div>`)}
${rows.length || sigs.length ? "" : html`<p class="empty">No signed documents yet.</p>`}</div>`;
    } else if (tab === "messages") {
      const rows = await all<any>(db, "SELECT * FROM messages WHERE customer_id = ? ORDER BY created_at DESC LIMIT 60", id);
      body = html`<div class="card list">${rows.length ? rows.map((m) => html`<div class="item"><div class="spread"><span class="t">${m.direction === "in" ? "⬅ From customer" : "➡ To customer"} · ${m.channel}</span>${statusPill(m.status)}</div>${m.subject ? html`<strong>${m.subject}</strong><br>` : ""}<span style="white-space:pre-wrap">${m.body}</span>${m.hold_reason ? html`<br><small class="muted">${m.hold_reason}</small>` : ""}</div>`) : html`<p class="empty">No messages yet.</p>`}</div>`;
    } else if (tab === "notes") {
      body = html`<form class="card" method="post" action="/customers/${id}/notes"><label for="notes">Notes (only you see these)</label><textarea id="notes" name="notes" rows="8">${cust.notes ?? ""}</textarea><p><button class="btn primary">Save notes</button></p></form>`;
    }
    return page(c, cust.name, html`${back("/customers", w(c, "Customers"))}<div class="spread"><h1>${cust.name}</h1>${balance > 0 ? html`<span class="pill amber">owes ${fmt(balance)}</span>` : ""}</div>
<p class="muted mt0">${props[0]?.address ?? ""}</p>
<nav class="tabs">${tabs.map(([k, l]) => html`<a href="?tab=${k}" class="${k === tab ? "on" : ""}">${l}</a>`)}</nav>${body}`, { active: "customers" });
  });

  app.post("/customers/:id/edit", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE customers SET name = ? WHERE id = ?", String(f.name).trim(), id);
    if (f.language === "es" || f.language === "en") await run(c.env.DB, "UPDATE customers SET language = ? WHERE id = ?", f.language, id);
    const ct = await first<any>(c.env.DB, "SELECT id FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC LIMIT 1", id);
    if (ct) await run(c.env.DB, "UPDATE contacts SET name = ?, phone = ?, email = ? WHERE id = ?", String(f.name).trim(), String(f.phone ?? "") || null, String(f.email ?? "") || null, ct.id);
    await saveCustom(c, "customer", id, f);
    await audit(c.env.DB, "contact_updated", { customerId: id });
    return c.redirect(`/customers/${id}?ok=Saved`);
  });
  app.post("/customers/:id/notes", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE customers SET notes = ? WHERE id = ?", String(f.notes ?? ""), id);
    return c.redirect(`/customers/${id}?tab=notes&ok=Saved`);
  });
  app.post("/customers/:id/send-link", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const cust = await first<any>(c.env.DB, "SELECT name FROM customers WHERE id = ?", id);
    const link = `${base(c)}/c/${await customerToken(c.env.DB, id)}`;
    await queueMessage(x(c), { customerId: id, template: "quote_sent", channel: f.via === "sms" ? "sms" : "email", vars: { first: firstName(cust?.name), link, address: "your property" } });
    await audit(c.env.DB, "customer_link_sent", { customerId: id, detail: String(f.via) });
    return c.redirect(`/customers/${id}?ok=${encodeURIComponent(c.get("demo") ? "Link queued in the outbox (demo: not sent)" : "Link sent")}`);
  });
  app.post("/customers/:id/new-link", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE customer_links SET revoked = 1 WHERE customer_id = ?", id);
    await run(c.env.DB, "INSERT INTO customer_links (token, customer_id) VALUES (?,?)", randomToken(24), id);
    await audit(c.env.DB, "customer_link_replaced", { customerId: id });
    return c.redirect(`/customers/${id}?ok=${encodeURIComponent("New link made. The old one no longer works.")}`);
  });
}
