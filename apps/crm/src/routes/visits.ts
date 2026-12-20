/** The visit screen he uses in the field: access notes on top, one-tap directions, Start / Finish, photos, materials, notes. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, back, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt, lineCents } from "../lib/money";
import { seattleToday, addDays } from "../lib/plans";
import { closeTime } from "../lib/costing";
import { clockCard } from "./costing";
import { actualMinutes } from "../lib/visits";
import { billFinishedVisit, createInvoice, firstName, taxRateFor } from "../lib/invoicing";
import { queueMessage } from "../lib/messages";
import { customInputs, saveCustom } from "../ui/custom";
import { toolbar, orderBy } from "../ui/list";
import { niceDate, on, x } from "./core";
import { randomToken } from "../lib/crypto";

export const directionsUrl = (address: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;

export function visitRoutes(app: Hono<AppEnv>) {
  app.get("/visits", async (c) => {
    const today = seattleToday();
    const st = c.req.query("status") ?? "", qs = c.req.query("q") ?? "";
    const when = c.req.query("when") ?? "upcoming";
    const sort = orderBy(c, { date: "v.date, v.position", recent: "v.date DESC" }, when === "past" ? "recent" : "date");
    const rows = await all<any>(c.env.DB, `SELECT v.*, c.name, p.address FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id
      WHERE (? = '' OR v.status = ?) AND (? = '' OR c.name LIKE ? OR p.address LIKE ? OR v.title LIKE ?) AND (CASE ? WHEN 'past' THEN v.date < ? WHEN 'upcoming' THEN v.date >= ? ELSE 1 END) ORDER BY ${sort} LIMIT 300`,
      st, st, qs, `%${qs}%`, `%${qs}%`, `%${qs}%`, when, today, today);
    return page(c, w(c, "Visits"), html`<div class="spread"><h1>${w(c, "Visits")}</h1><a class="btn" href="/schedule">Schedule</a></div>
${await toolbar(c, { page: "visits", placeholder: "Customer, address or work", sorts: [["date", "Soonest"], ["recent", "Most recent"]], filters: [{ name: "when", label: "When", options: [["upcoming", "Upcoming"], ["past", "Past"]] }, { name: "status", label: "Status", options: [["scheduled", "Scheduled"], ["in_progress", "In progress"], ["done", "Done"], ["skipped", "Skipped"]] }] })}
<div class="card list">${rows.map((v) => html`<a class="item" href="/visits/${v.id}"><div class="spread"><span class="t">${niceDate(v.date)} · ${v.name}</span>${statusPill(v.proposed ? "proposed" : v.status)}</div><small>${v.address.split(",")[0]} · ${v.title} · ${v.planned_minutes} min</small></a>`)}${rows.length ? "" : html`<p class="empty">No ${w(c, "Visits").toLowerCase()} here.</p>`}</div>`, { active: "visits" });
  });

  app.get("/visits/:id", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const v = await first<any>(db, "SELECT v.*, c.name, p.address, p.gate_code, p.dog, p.access_notes, p.parking, p.no_mow, p.preferences, p.irrigation, p.lat, p.lng, sp.billing_mode FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id LEFT JOIN service_plans sp ON sp.id = v.plan_id WHERE v.id = ?", id);
    if (!v) return c.notFound();
    const photos = on(c, "photos") ? await all<any>(db, "SELECT * FROM visit_photos WHERE visit_id = ? ORDER BY id", id) : [];
    const mats = await all<any>(db, "SELECT * FROM visit_materials WHERE visit_id = ?", id);
    const chems = on(c, "chemical_log") ? await all<any>(db, "SELECT * FROM chemical_logs WHERE visit_id = ?", id) : [];
    const list = JSON.parse(v.checklist ?? "[]") as { t: string; done: boolean }[];
    const ct = await first<any>(db, "SELECT phone FROM contacts WHERE customer_id = ? LIMIT 1", v.customer_id);
    const next = await first<any>(db, "SELECT id FROM visits WHERE date = ? AND position > ? AND status = 'scheduled' AND proposed = 0 ORDER BY position LIMIT 1", v.date, v.position);
    const real = actualMinutes(v);
    return page(c, v.title, html`${back(v.date === seattleToday() ? "/" : `/schedule/day?date=${v.date}`, v.date === seattleToday() ? "Today" : niceDate(v.date))}
<div class="spread"><h1 class="mb0">${v.name}</h1>${statusPill(v.proposed ? "proposed" : v.status)}</div><p class="muted mt0">${niceDate(v.date, { weekday: "long", month: "short", day: "numeric" })} · ${v.title} · ${v.planned_minutes} min planned${real ? ` · ${real} min real` : ""}</p>
<div class="access"><div class="spread"><strong>${v.address.split(",")[0]}</strong><a class="btn small primary" href="${directionsUrl(v.address)}" target="_blank" rel="noopener">🧭 Directions</a></div>
<dl class="kv" style="margin-top:.5rem">${v.gate_code ? html`<dt>Gate code</dt><dd style="font-size:1.4rem">${v.gate_code}</dd>` : ""}${v.dog ? html`<dt>🐕 Dog</dt><dd>${v.dog}</dd>` : ""}${v.access_notes ? html`<dt>Access</dt><dd>${v.access_notes}</dd>` : ""}${v.parking ? html`<dt>Parking</dt><dd>${v.parking}</dd>` : ""}${v.no_mow ? html`<dt>Don't mow</dt><dd>${v.no_mow}</dd>` : ""}${v.preferences ? html`<dt>They want</dt><dd>${v.preferences}</dd>` : ""}${v.irrigation ? html`<dt>Irrigation</dt><dd>${v.irrigation}</dd>` : ""}</dl>
${ct?.phone ? html`<div class="row"><a class="btn small" href="tel:${ct.phone}">📞 Call</a><form method="post" action="/visits/${id}/on-my-way"><button class="btn small">🚚 Text "on my way"</button></form></div>` : ""}</div>
${v.proposed ? html`<div class="warn" style="margin-top:1rem">This ${w(c, "Visit").toLowerCase()} is proposed (from a newly signed plan or job). <form method="post" action="/visits/${id}/accept" style="display:inline"><button class="btn small primary">Accept</button></form></div>` : ""}
<div style="margin:1rem 0">${v.status === "scheduled" && !v.proposed ? html`<form method="post" action="/visits/${id}/start" data-gps data-offline><input type="hidden" name="lat"><input type="hidden" name="lng"><button class="btn primary big">▶ Start</button></form>`
      : v.status === "in_progress" ? html`<form method="post" action="/visits/${id}/finish" data-gps data-offline><input type="hidden" name="lat"><input type="hidden" name="lng"><button class="btn leaf big">✓ Finish${on(c, "invoices") && c.get("settings").autoInvoiceOnFinish && v.price_cents > 0 && !v.job_id && v.billing_mode !== "flat_monthly" ? " (adds to next invoice)" : ""}</button></form><p class="muted" style="text-align:center">Started ${timeOf(v.started_at)}</p>`
      : v.status === "done" ? html`<div class="flash">Finished ${timeOf(v.finished_at)}${real ? ` · ${real} minutes on site` : ""}${v.invoice_id ? html` · <a href="/invoices/${v.invoice_id}">on invoice</a>` : ""}</div>${v.rating === 1 ? html`<p class="flash">👍 The customer said it looked great.</p>` : v.rating === -1 ? html`<p class="warn">👎 The customer reported a problem${v.rating_note ? `: "${v.rating_note}"` : ""}</p>` : ""}${next ? html`<a class="btn primary big" href="/visits/${next.id}">Next stop →</a>` : ""}` : ""}</div>
${await clockCard(c, v)}${v.status === "done" && on(c, "job_costing") && (v.job_id || v.costed_at) ? html`<p><a class="btn ${v.costed_at ? "" : "primary"}" href="/visits/${id}/costing">${v.costed_at ? "⏱ Estimate against actual" : "⏱ Two quick job costing questions"}</a></p>` : ""}
<div class="card"><h2>Checklist</h2><form method="post" action="/visits/${id}/checklist" data-offline>${list.map((it, i) => html`<label class="check" style="padding:.35rem 0"><input type="checkbox" name="c${i}" value="1" ${it.done ? "checked" : ""}> ${it.t}</label>`)}<div class="row" style="margin-top:.4rem"><input name="add" placeholder="Add an item" style="flex:1"><button class="btn small">Save</button></div></form></div>
${on(c, "photos") ? html`<div class="card"><h2>Photos</h2>${photos.length ? html`<div class="photos">${photos.map((p) => html`<figure style="margin:0"><img src="/photo/${p.id}" alt="${p.kind}" loading="lazy"><figcaption><small>${p.kind}${p.note ? `: ${p.note}` : ""}</small></figcaption></figure>`)}</div>` : ""}
<form method="post" action="/visits/${id}/photo" enctype="multipart/form-data" class="row" style="margin-top:.6rem" id="photoForm"><select name="kind" style="width:auto"><option value="before">Before</option><option value="after" ${v.status !== "scheduled" ? "selected" : ""}>After</option></select><input type="file" name="photo" accept="image/*" capture="environment" required style="flex:1"><button class="btn">Upload</button></form></div>` : ""}
${on(c, "materials") || v.job_id ? html`<div class="card"><h2>Materials used</h2>${mats.length ? html`<table>${mats.map((m) => html`<tr><td>${m.name}</td><td class="num">${m.qty} ${m.unit}</td><td class="num">${fmt(m.cost_cents * m.qty)}</td></tr>`)}</table>` : html`<p class="muted">None logged.</p>`}
<form method="post" action="/visits/${id}/material" class="form-row three" data-offline><input name="name" placeholder="e.g. Bark mulch" required list="matList"><datalist id="matList"><option>Bark mulch</option><option>Compost</option><option>Yard waste haul-away</option><option>1-gal perennial</option><option>5-gal shrub</option><option>Fertilizer bag</option><option>Grass seed bag</option></datalist><div class="row"><input name="qty" type="number" step="any" placeholder="Qty" required style="flex:1"><select name="unit" style="width:auto"><option>yard</option><option>bag</option><option>plant</option><option>each</option></select></div><div class="row"><input name="cost" placeholder="$ each" inputmode="decimal" style="flex:1"><button class="btn small">Add</button></div></form></div>` : ""}
<form class="card" method="post" action="/visits/${id}/notes" data-offline enctype="multipart/form-data"><h2>Notes</h2><label for="cn">Crew notes (only you)</label><textarea id="cn" name="crew_notes">${v.crew_notes ?? ""}</textarea><label for="cun">Note for the customer (shows on their page)</label><textarea id="cun" name="customer_notes">${v.customer_notes ?? ""}</textarea>${await customInputs(c, "visit", id)}<p><button class="btn">Save notes</button></p></form>
${on(c, "enhancements") ? html`<form class="card" method="post" action="/visits/${id}/extra" enctype="multipart/form-data"><h2>Found extra work</h2><p class="muted mt0">Snap it and describe it. This makes a draft add-on quote for the customer.</p><input name="what" placeholder="e.g. Laurel hedge overgrown along driveway" required><div class="row" style="margin-top:.5rem"><input type="file" name="photo" accept="image/*" capture="environment" style="flex:1"><input name="price" placeholder="$ price (optional)" inputmode="decimal" style="width:9rem"></div><p><button class="btn">Create draft quote</button></p></form>` : ""}
${on(c, "chemical_log") ? html`<div class="card"><h2>Chemical application log</h2>${chems.map((ch) => html`<p><strong>${ch.product}</strong> · ${ch.rate ?? ""} · ${ch.area ?? ""} · wind ${ch.wind_mph ?? "?"} mph · ${ch.temp_f ?? "?"}°F · ${ch.applicator ?? ""} (WSDA ${ch.wsda_license ?? ""})</p>`)}
<form method="post" action="/visits/${id}/chemical" class="form-row three"><input name="product" placeholder="Product" required><input name="epa_reg" placeholder="EPA reg. #"><input name="rate" placeholder="Rate (e.g. 3 lb / 1,000 sq ft)"><input name="area" placeholder="Area treated"><input name="wind_mph" placeholder="Wind mph" inputmode="decimal"><input name="temp_f" placeholder="Temp °F" inputmode="decimal"><input name="applicator" placeholder="Applicator"><input name="wsda_license" placeholder="WSDA license #"><button class="btn">Log application</button></form></div>` : ""}
<details class="card"><summary>Move, skip or remove</summary><form method="post" action="/visits/${id}/move" class="row" style="margin-top:.6rem"><input type="date" name="date" value="${v.date}" style="width:auto"><button class="btn small">Move</button></form>
<div class="row" style="margin-top:.6rem">${v.status === "scheduled" ? html`<form method="post" action="/visits/${id}/skip"><button class="btn small">Skip this ${w(c, "Visit").toLowerCase()}</button></form>` : ""}<form method="post" action="/visits/${id}/delete"><button class="btn small danger">Remove</button></form></div>
<p class="muted">Skipped ${w(c, "Visits").toLowerCase()} are never billed on per-visit plans.</p></details>`,
      { active: "schedule", scripts: html`<script>(function(){var f=document.getElementById('photoForm');if(!f)return;f.addEventListener('submit',function(e){var inp=f.querySelector('input[type=file]');var file=inp.files[0];if(!file||file.size<1500000||!window.createImageBitmap)return;e.preventDefault();
createImageBitmap(file).then(function(bmp){var s=Math.min(1,1600/Math.max(bmp.width,bmp.height));var cv=document.createElement('canvas');cv.width=bmp.width*s;cv.height=bmp.height*s;cv.getContext('2d').drawImage(bmp,0,0,cv.width,cv.height);cv.toBlob(function(b){var fd=new FormData(f);fd.set('photo',b,'photo.jpg');fetch(f.action,{method:'POST',body:fd,credentials:'same-origin'}).then(function(){location.reload()})},'image/jpeg',.82)})})})();</script>` });
  });

  app.post("/visits/:id/start", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE visits SET status = 'in_progress', started_at = COALESCE(started_at, datetime('now')), start_lat = ?, start_lng = ? WHERE id = ? AND status = 'scheduled'", Number(f.lat) || null, Number(f.lng) || null, id);
    const v = await first<any>(c.env.DB, "SELECT customer_id, title FROM visits WHERE id = ?", id);
    await audit(c.env.DB, "visit_started", { customerId: v?.customer_id, entity: "visit", entityId: id, detail: `${v?.title}${f.lat ? " (GPS stamped)" : ""}` });
    return c.redirect(c.req.header("referer")?.includes("/route") ? "/route" : `/visits/${id}`);
  });
  app.post("/visits/:id/finish", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const msg = await finishVisit(c, id, Number(f.lat) || null, Number(f.lng) || null);
    if (msg.startsWith(ASK) && !c.req.header("referer")?.includes("/route")) return c.redirect(`/visits/${id}/costing?ok=${encodeURIComponent(msg.slice(ASK.length))}`);
    return c.redirect(c.req.header("referer")?.includes("/route") ? `/route?ok=${encodeURIComponent(msg.replace(ASK, ""))}` : `/visits/${id}?ok=${encodeURIComponent(msg.replace(ASK, ""))}`);
  });
  app.post("/visits/:id/accept", async (c) => { await run(c.env.DB, "UPDATE visits SET proposed = 0 WHERE id = ?", Number(c.req.param("id"))); return c.redirect(`/visits/${c.req.param("id")}?ok=Accepted`); });
  app.post("/visits/:id/on-my-way", async (c) => {
    const id = Number(c.req.param("id"));
    const v = await first<any>(c.env.DB, "SELECT v.customer_id, c.name, p.address FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id WHERE v.id = ?", id);
    await queueMessage(x(c), { customerId: v.customer_id, template: "on_my_way", channel: "sms", vars: { first: firstName(v.name), address: v.address.split(",")[0], minutes: 15 } });
    return c.redirect(`/visits/${id}?ok=${encodeURIComponent(c.get("demo") ? "On-my-way text queued (demo: not sent)" : "Texted")}`);
  });
  app.post("/visits/:id/checklist", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const v = await first<any>(c.env.DB, "SELECT checklist FROM visits WHERE id = ?", id);
    const list = (JSON.parse(v?.checklist ?? "[]") as { t: string; done: boolean }[]).map((it, i) => ({ t: it.t, done: f[`c${i}`] === "1" }));
    if (String(f.add ?? "").trim()) list.push({ t: String(f.add).trim(), done: false });
    await run(c.env.DB, "UPDATE visits SET checklist = ? WHERE id = ?", JSON.stringify(list), id);
    return c.redirect(`/visits/${id}`);
  });
  app.post("/visits/:id/photo", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const file = f.photo as File;
    if (file && typeof file === "object" && file.size) {
      const v = await first<any>(c.env.DB, "SELECT property_id, customer_id FROM visits WHERE id = ?", id);
      const key = `photos/visit-${id}/${Date.now()}-${randomToken(6)}`;
      await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || "image/jpeg" } });
      await run(c.env.DB, "INSERT INTO visit_photos (visit_id, property_id, kind, r2_key) VALUES (?,?,?,?)", id, v?.property_id, f.kind === "after" ? "after" : "before", key);
      await audit(c.env.DB, "photo_added", { customerId: v?.customer_id, entity: "visit", entityId: id, detail: String(f.kind) });
    }
    return c.redirect(`/visits/${id}?ok=Photo+saved`);
  });
  app.post("/visits/:id/material", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const cost = Math.round(Number(String(f.cost ?? "0").replace(/[$,]/g, "")) * 100) || 0;
    await run(c.env.DB, "INSERT INTO visit_materials (visit_id, name, qty, unit, cost_cents) VALUES (?,?,?,?,?)", id, String(f.name), Number(f.qty) || 0, String(f.unit), cost);
    return c.redirect(`/visits/${id}`);
  });
  app.post("/visits/:id/notes", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE visits SET crew_notes = ?, customer_notes = ? WHERE id = ?", String(f.crew_notes ?? "") || null, String(f.customer_notes ?? "") || null, id);
    await saveCustom(c, "visit", id, f);
    return c.redirect(`/visits/${id}?ok=Saved`);
  });
  app.post("/visits/:id/extra", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const v = await first<any>(db, "SELECT * FROM visits WHERE id = ?", id);
    const file = f.photo as File;
    if (file && typeof file === "object" && file.size) {
      const key = `photos/visit-${id}/extra-${Date.now()}`;
      await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || "image/jpeg" } });
      await run(db, "INSERT INTO visit_photos (visit_id, property_id, kind, r2_key, note) VALUES (?,?, 'extra work', ?, ?)", id, v.property_id, key, String(f.what));
    }
    const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
    const q = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id, kind, notes) VALUES (?,?,?, 'draft', 'visit_booked', 0, ?, 'addon', ?)", v.customer_id, v.property_id, String(f.what).slice(0, 80), terms?.id ?? null, `Noticed during the ${niceDate(v.date)} visit: ${String(f.what)}`);
    const o = await run(db, "INSERT INTO quote_options (quote_id, tier, name, position) VALUES (?, 'addon', 'Add-on', 0)", q.id);
    const price = Math.round(Number(String(f.price ?? "").replace(/[$,]/g, "")) * 100);
    await run(db, "INSERT INTO quote_lines (option_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable) VALUES (?,?, 'per visit', 1, ?, 0, 60, 1)", o.id, String(f.what).slice(0, 80), price > 0 ? price : 15000);
    await audit(db, "extra_work_found", { customerId: v.customer_id, entity: "quote", entityId: q.id, detail: String(f.what) });
    return c.redirect(`/quotes/${q.id}?ok=${encodeURIComponent("Draft add-on quote made. Check the price and send it.")}`);
  });
  app.post("/visits/:id/chemical", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "INSERT INTO chemical_logs (visit_id, product, epa_reg, rate, area, wind_mph, temp_f, applicator, wsda_license) VALUES (?,?,?,?,?,?,?,?,?)", id, String(f.product), String(f.epa_reg ?? "") || null, String(f.rate ?? ""), String(f.area ?? ""), Number(f.wind_mph) || null, Number(f.temp_f) || null, String(f.applicator ?? ""), String(f.wsda_license ?? ""));
    return c.redirect(`/visits/${id}?ok=Logged`);
  });
  app.post("/visits/:id/move", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const d = String(f.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return c.redirect(`/visits/${id}`);
    const pos = (await val<number>(c.env.DB, "SELECT COALESCE(MAX(position),0)+1 FROM visits WHERE date = ?", d)) ?? 1;
    await run(c.env.DB, "UPDATE visits SET date = ?, position = ? WHERE id = ?", d, pos, id);
    return c.redirect(`/visits/${id}?ok=Moved`);
  });
  app.post("/visits/:id/skip", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE visits SET status = 'skipped' WHERE id = ? AND status = 'scheduled'", id);
    const v = await first<any>(c.env.DB, "SELECT customer_id, date FROM visits WHERE id = ?", id);
    await audit(c.env.DB, "visit_skipped", { customerId: v?.customer_id, entity: "visit", entityId: id, detail: v?.date });
    return c.redirect(`/schedule/day?date=${v?.date}&ok=Skipped`);
  });
  app.post("/visits/:id/delete", async (c) => {
    const id = Number(c.req.param("id"));
    const v = await first<any>(c.env.DB, "SELECT * FROM visits WHERE id = ?", id);
    if (v?.invoice_id) return c.redirect(`/visits/${id}?err=${encodeURIComponent("This visit is on an invoice. Remove it from the invoice first.")}`);
    await run(c.env.DB, "DELETE FROM visits WHERE id = ?", id);
    await audit(c.env.DB, "visit_removed", { customerId: v?.customer_id, entity: "visit", entityId: id, detail: `${v?.title} ${v?.date}` });
    return c.redirect(`/schedule/day?date=${v?.date}&ok=Removed`);
  });
}

const timeOf = (s: string | null) => (s ? new Date(s.replace(" ", "T") + (s.endsWith("Z") ? "" : "Z")).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" }) : "");

/** Finish: time + GPS stamped; per-visit work goes on the next invoice; a job's last day drafts the final invoice. */
/** finishVisit's message starts with this when the owner has job costing questions to answer. */
export const ASK = "\u0001";
export async function finishVisit(c: C, id: number, lat: number | null, lng: number | null) {
  const db = c.env.DB;
  await run(db, "UPDATE visits SET status = 'done', started_at = COALESCE(started_at, datetime('now')), finished_at = datetime('now'), finish_lat = ?, finish_lng = ?, proposed = 0 WHERE id = ? AND status IN ('scheduled','in_progress')", lat, lng, id);
  const v = await first<any>(db, "SELECT * FROM visits WHERE id = ?", id);
  if (!v) return "Not found";
  await audit(db, "visit_finished", { customerId: v.customer_id, entity: "visit", entityId: id, detail: `${v.title}: ${actualMinutes(v)} min` });
  let msg = "Finished.";
  const ask = on(c, "job_costing") ? await closeTime(db, id, c.get("settings").business.crewSize) : false;
  if (on(c, "invoices") && c.get("settings").autoInvoiceOnFinish) {
    const inv = await billFinishedVisit(db, id, c.get("settings").business.taxFallbackPct);
    if (inv) msg = "Finished and added to this month's draft invoice.";
  }
  if (v.job_id) {
    const left = await val<number>(db, "SELECT COUNT(*) FROM visits WHERE job_id = ? AND status NOT IN ('done','skipped')", v.job_id);
    if (!left) {
      await run(db, "UPDATE jobs SET status = 'done' WHERE id = ?", v.job_id);
      if (on(c, "invoices")) {
        const job = await first<any>(db, "SELECT * FROM jobs WHERE id = ?", v.job_id);
        const exists = await val<number>(db, "SELECT COUNT(*) FROM invoices WHERE job_id = ? AND kind = 'final'", v.job_id);
        if (!exists) {
          const deposit = (await val<number>(db, "SELECT COALESCE(SUM(paid_cents),0) FROM invoices WHERE job_id = ? AND kind = 'deposit'", v.job_id)) ?? 0;
          const q = job.quote_id ? await first<any>(db, "SELECT chosen_option_id FROM quotes WHERE id = ?", job.quote_id) : null;
          const lines = q?.chosen_option_id ? (await all<any>(db, "SELECT * FROM quote_lines WHERE option_id = ? AND recurring IS NULL", q.chosen_option_id)).map((l) => ({ name: `${l.name} (${l.qty} ${l.unit.replace("per ", "")})`, qty: 1, unit_cents: lineCents(l.qty, l.price_cents), taxable: !!l.taxable }))
            : [{ name: job.name, qty: 1, unit_cents: job.price_cents, taxable: true }];
          await createInvoice(db, { customerId: job.customer_id, propertyId: job.property_id, quoteId: job.quote_id, jobId: job.id, kind: "final", lines, taxRate: await taxRateFor(db, job.property_id, c.get("settings").business.taxFallbackPct), depositApplied: deposit });
          if (job.quote_id) await run(db, "UPDATE quotes SET stage_key = 'done', stage_changed_at = datetime('now') WHERE id = ?", job.quote_id);
          msg = "Job finished. The final invoice is drafted for your OK.";
        }
      }
    }
  }
  return (ask && c.get("owner") ? ASK : "") + msg;
}

export { addDays };
