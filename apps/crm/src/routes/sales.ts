/** Pipeline board, work requests (and the public form), enhancements in bulk, renewals, and seasonal offers. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, plainPage, w, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt, renewalSuggestion, parseDollars } from "../lib/money";
import { seattleToday, daysBetween, MONTHS } from "../lib/plans";
import { actualMinutes } from "../lib/visits";
import { customerToken } from "../lib/links";
import { queueMessage } from "../lib/messages";
import { firstName } from "../lib/invoicing";
import { createCustomer } from "./customers";
import { sendQuote } from "./quotes";
import { niceDate, on, base, x } from "./core";

/** Seattle-year seasonal offers. The CRM drafts each to customers who don't already have it; he approves the send. */
export const OFFERS = [
  { key: "moss_spring", months: [2, 3], name: "Moss treatment + spring cleanup", body: "spring is the time to knock back moss and clean up winter mess. We can do both in one visit.", match: /moss|spring cleanup/i },
  { key: "mulch", months: [4, 5], name: "Mulch and bed refresh", body: "fresh bark mulch keeps weeds down and holds water all summer.", match: /mulch/i },
  { key: "summer", months: [7, 8], name: "Summer watering and dry-lawn care", body: "July and August are dry here. We can help your lawn come back strong in fall.", match: /water|irrigation/i },
  { key: "aerate", months: [9], name: "Aeration + overseed", body: "September is the best month to aerate and overseed in Seattle.", match: /aerat|overseed/i },
  { key: "leaves", months: [10, 11, 12], name: "Leaf cleanup and winter pruning", body: "we'll clear the leaves and prune before winter.", match: /leaf|prun/i },
];

export function salesRoutes(app: Hono<AppEnv>) {
  // --- Pipeline
  app.get("/pipeline", async (c) => {
    const db = c.env.DB;
    const stages = await all<any>(db, "SELECT * FROM pipeline_stages ORDER BY position");
    const cards = await all<any>(db, "SELECT q.id, q.title, q.status, q.stage_key, q.stage_changed_at, c.name, c.id AS cid, (SELECT MAX(s) FROM (SELECT SUM(ql.qty*ql.price_cents) s FROM quote_lines ql JOIN quote_options o ON o.id = ql.option_id WHERE o.quote_id = q.id GROUP BY o.id)) AS top FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.status NOT IN ('declined','expired') AND q.kind != 'renewal' AND q.stage_changed_at > datetime('now','-120 days')");
    const reqs = on(c, "requests") ? await all<any>(db, "SELECT * FROM requests WHERE status = 'new'") : [];
    const today = seattleToday();
    return page(c, w(c, "Pipeline"), html`<h1>${w(c, "Pipeline")}</h1><p class="muted">For new customers and bigger jobs. Drag a card to move it. Cards that sit too long turn amber. Rename stages in <a href="/settings/customize#stages">Customize</a>.</p>
<div class="board" data-drop-url="/pipeline/move">${stages.map((st) => {
      const here = cards.filter((q) => q.stage_key === st.key);
      const rq = st.key === "new_request" ? reqs : [];
      return html`<section class="col" data-drop="${st.key}"><h3><span>${st.name}</span><span class="pill gray">${here.length + rq.length}</span></h3>
${rq.map((r) => html`<div class="kcard ${daysBetween(r.created_at.slice(0, 10), today) > st.stale_days ? "stale" : ""}"><a href="/requests#r${r.id}"><strong>${r.name}</strong><br><small>${r.need.slice(0, 60)}</small></a></div>`)}
${here.map((q) => { const age = daysBetween(q.stage_changed_at.slice(0, 10), today); return html`<div class="kcard ${age > st.stale_days && !["paid", "done"].includes(st.key) ? "stale" : ""}" data-drag-id="${q.id}"><a href="/quotes/${q.id}"><strong>${q.name}</strong><br><small>${q.title}<br>${fmt(q.top ?? 0, { whole: true })} · ${age}d here</small></a></div>`; })}</section>`;
    })}</div>`, { active: "pipeline", wide: true });
  });
  app.post("/pipeline/move", async (c) => {
    const f = await c.req.parseBody();
    const ok = await val<number>(c.env.DB, "SELECT COUNT(*) FROM pipeline_stages WHERE key = ?", String(f.to));
    if (!ok) return c.json({ ok: false }, 400);
    await run(c.env.DB, "UPDATE quotes SET stage_key = ?, stage_changed_at = datetime('now') WHERE id = ?", String(f.to), Number(f.id));
    const q = await first<any>(c.env.DB, "SELECT customer_id FROM quotes WHERE id = ?", Number(f.id));
    await audit(c.env.DB, "pipeline_moved", { customerId: q?.customer_id, entity: "quote", entityId: Number(f.id), detail: String(f.to) });
    return c.json({ ok: true });
  });

  // --- Work requests
  app.get("/requests", async (c) => {
    const rows = await all<any>(c.env.DB, "SELECT r.*, c.name AS cname FROM requests r LEFT JOIN customers c ON c.id = r.customer_id ORDER BY r.status = 'new' DESC, r.created_at DESC LIMIT 200");
    return page(c, "Work requests", html`<div class="spread"><h1>Work requests</h1><a class="btn" href="/request" target="_blank" rel="noopener">Public form ↗</a></div>
<p class="muted">From customer pages and the form on your website (link it as <code>${base(c)}/request</code>).</p>
<div class="card list">${rows.map((r) => html`<div class="item" id="r${r.id}"><div class="spread"><span class="t">${r.name}${r.customer_id ? html` <small>(customer)</small>` : ""}</span>${statusPill(r.status)}</div>
<p style="margin:.3rem 0">${r.need}</p><small class="muted">${[r.address, r.phone, r.email].filter(Boolean).join(" · ")} · ${niceDate(r.created_at.slice(0, 10))}</small>
${JSON.parse(r.photo_keys ?? "[]").length ? html`<div class="photos" style="margin-top:.4rem">${JSON.parse(r.photo_keys).map((k: string) => html`<img src="/requests/photo?key=${encodeURIComponent(k)}" alt="Photo from request">`)}</div>` : ""}
${r.status === "new" ? html`<div class="row" style="margin-top:.5rem"><form method="post" action="/requests/${r.id}/convert"><button class="btn small primary">→ ${r.customer_id ? "Make a quote" : "Make customer + quote"}</button></form><form method="post" action="/requests/${r.id}/close"><button class="btn small">Close</button></form></div>` : r.quote_id ? html`<p><a href="/quotes/${r.quote_id}">Open quote</a></p>` : ""}</div>`)}${rows.length ? "" : html`<p class="empty">No requests yet.</p>`}</div>`, { active: "requests" });
  });
  app.get("/requests/photo", async (c) => {
    const key = c.req.query("key") ?? "";
    if (!key.startsWith("requests/")) return c.notFound();
    const o = await c.env.FILES.get(key);
    return o ? c.body(o.body, 200, { "content-type": o.httpMetadata?.contentType ?? "image/jpeg" }) : c.notFound();
  });
  app.post("/requests/:id/convert", async (c) => {
    const db = c.env.DB;
    const r = await first<any>(db, "SELECT * FROM requests WHERE id = ?", Number(c.req.param("id")));
    if (!r) return c.notFound();
    let cid = r.customer_id, pid: number | null = null;
    if (!cid) {
      const made = await createCustomer(c, { name: r.name, phone: r.phone, email: r.email, address: r.address ?? "Address needed", source: "Work request" });
      cid = made.customerId; pid = made.propertyId;
    } else pid = (await first<any>(db, "SELECT id FROM properties WHERE customer_id = ? ORDER BY id LIMIT 1", cid))?.id ?? null;
    if (!pid) return c.redirect(`/customers/${cid}?tab=properties`);
    const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
    const q = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id, notes) VALUES (?,?,?, 'draft', 'visit_booked', ?, ?, ?)", cid, pid, r.need.slice(0, 60), c.get("settings").business.depositPct, terms?.id ?? null, null);
    const p = await first<any>(db, "SELECT * FROM properties WHERE id = ?", pid);
    const { starterOptions } = await import("../lib/quotes");
    await starterOptions(db, q.id, p);
    await run(db, "UPDATE requests SET status = 'quoted', customer_id = ?, quote_id = ? WHERE id = ?", cid, q.id, r.id);
    await audit(db, "request_converted", { customerId: cid, entity: "quote", entityId: q.id, detail: r.need.slice(0, 80) });
    return c.redirect(`/quotes/${q.id}?ok=${encodeURIComponent("Customer and draft quote made from the request.")}`);
  });
  app.post("/requests/:id/close", async (c) => { await run(c.env.DB, "UPDATE requests SET status = 'closed' WHERE id = ?", Number(c.req.param("id"))); return c.redirect("/requests?ok=Closed"); });

  // Public form for his website
  app.get("/request", (c) => plainPage(c, "Request work", html`<h1>Tell us what you need</h1><form class="card" method="post" action="/request" enctype="multipart/form-data">
<label for="n">Your name</label><input id="n" name="name" required autocomplete="name"><div class="form-row"><div><label for="p">Phone</label><input id="p" name="phone" type="tel" autocomplete="tel"></div><div><label for="e">Email</label><input id="e" name="email" type="email" autocomplete="email"></div></div>
<label for="a">Address</label><input id="a" name="address" required autocomplete="street-address"><label for="nd">What do you need?</label><textarea id="nd" name="need" required placeholder="e.g. Weekly mowing starting in March, small front and back lawn"></textarea>
<label for="ph">Photos (optional)</label><input id="ph" type="file" name="photo" accept="image/*" multiple><input type="text" name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
<p><button class="btn primary big">Send</button></p></form>`));
  app.post("/request", async (c) => {
    const f = await c.req.parseBody({ all: true });
    if (f.website) return c.redirect("/request?ok=Thanks"); // bots fill hidden fields
    const name = String(f.name ?? "").trim().slice(0, 100), need = String(f.need ?? "").trim().slice(0, 2000);
    if (!name || !need) return c.redirect("/request?err=" + encodeURIComponent("Please add your name and what you need."));
    const recent = await val<number>(c.env.DB, "SELECT COUNT(*) FROM requests WHERE source = 'form' AND created_at > datetime('now','-10 minutes')");
    if (recent > 20) return c.redirect("/request?err=" + encodeURIComponent("Too many requests right now. Please call us."));
    const keys: string[] = [];
    for (const file of ([] as unknown[]).concat(f.photo ?? []).slice(0, 4)) {
      if (file && typeof file === "object" && (file as File).size && (file as File).size < 12_000_000) { const k = `requests/form-${Date.now()}-${keys.length}`; await c.env.FILES.put(k, await (file as File).arrayBuffer(), { httpMetadata: { contentType: (file as File).type || "image/jpeg" } }); keys.push(k); }
    }
    await run(c.env.DB, "INSERT INTO requests (name, phone, email, address, need, photo_keys, source) VALUES (?,?,?,?,?,?, 'form')", name, String(f.phone ?? "") || null, String(f.email ?? "") || null, String(f.address ?? "") || null, need, JSON.stringify(keys));
    return plainPage(c, "Thanks", html`<div class="card" style="text-align:center"><div style="font-size:3rem">🌿</div><h1>Thanks, ${firstName(name)}!</h1><p>We got your request and will get back to you within a day.</p></div>`);
  });

  // --- Enhancements in bulk: one add-on to many maintenance customers at once (drafts he reviews)
  app.get("/enhancements", async (c) => {
    const items = await all<any>(c.env.DB, "SELECT * FROM price_book_items WHERE active = 1 AND recurring_default IS NULL ORDER BY name");
    const custs = await all<any>(c.env.DB, "SELECT DISTINCT c.id, c.name, p.address FROM customers c JOIN service_plans sp ON sp.customer_id = c.id AND sp.status = 'active' JOIN properties p ON p.id = sp.property_id ORDER BY c.name");
    return page(c, "Enhancements", html`<h1>Add-ons for maintenance customers</h1><p class="muted">Pick a service and who should get it. Each gets a draft add-on quote with quantities from their measured property. Nothing is sent until you press Send on each, or Send all below.</p>
<form class="card" method="post" action="/enhancements"><label>Service</label><select name="item_id">${items.map((i) => html`<option value="${i.id}">${i.name} (${i.unit})</option>`)}</select>
<h3>Customers</h3>${custs.map((cu) => html`<label class="check"><input type="checkbox" name="ids" value="${cu.id}" checked> ${cu.name} <small class="muted">· ${cu.address.split(",")[0]}</small></label>`)}
<p><button class="btn primary">Make draft add-ons</button> <button class="btn" name="send" value="1">Make and send all</button></p></form>`, { active: "quotes" });
  });
  app.post("/enhancements", async (c) => {
    const db = c.env.DB;
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number);
    const item = await first<any>(db, "SELECT * FROM price_book_items WHERE id = ?", Number(f.item_id));
    const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
    const { addItem } = await import("../lib/quotes");
    let n = 0;
    for (const cid of ids) {
      const p = await first<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id LIMIT 1", cid);
      if (!p || !item) continue;
      const q = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id, kind) VALUES (?,?,?, 'draft', 'visit_booked', 0, ?, 'addon')", cid, p.id, item.name, terms?.id ?? null);
      const o = await run(db, "INSERT INTO quote_options (quote_id, tier, name, position) VALUES (?, 'addon', 'Add-on', 0)", q.id);
      await addItem(db, o.id, item.id, p, null, null);
      if (f.send === "1") await sendQuote(c, q.id, "email");
      n++;
    }
    return c.redirect(`/quotes?ok=${encodeURIComponent(`${n} add-on quote${n === 1 ? "" : "s"} ${f.send === "1" ? "sent to the outbox" : "drafted"}`)}`);
  });

  // --- Renewals: real minutes vs quoted, profit per hour, a suggested price. He approves each.
  app.get("/renewals", async (c) => {
    const s = c.get("settings");
    const plans = await all<any>(c.env.DB, "SELECT sp.*, c.name, p.address FROM service_plans sp JOIN customers c ON c.id = sp.customer_id JOIN properties p ON p.id = sp.property_id WHERE sp.status IN ('active','paused') ORDER BY c.name");
    const rows = [];
    for (const p of plans) {
      const vs = await all<any>(c.env.DB, "SELECT started_at, finished_at FROM visits WHERE plan_id = ? AND status = 'done' AND finished_at IS NOT NULL", p.id);
      const mins = vs.map(actualMinutes).filter((m) => m > 0);
      const avg = mins.length >= 3 ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null;
      rows.push({ p, avg, n: mins.length, sug: renewalSuggestion({ priceCents: p.price_cents, quotedMinutes: p.planned_minutes, actualMinutes: avg, crewHourCents: s.business.crewHourCents, targetMarginPct: s.business.marginFloorPct }) });
    }
    const year = Number(seattleToday().slice(0, 4)) + 1;
    return page(c, "Renewals", html`<h1>Renewals for ${year}</h1><p class="muted">Real time on site vs what you quoted, profit per hour, and a suggested price. Change any price, tick the ones to send, and approve them in one pass. Customers accept on their page with the built-in signing.</p>
<form method="post" action="/renewals/send" class="card"><table class="stack"><thead><tr><th></th><th>Customer</th><th class="num hide-phone">Quoted</th><th class="num hide-phone">Real</th><th class="num">$/hour now</th><th class="num">Next season</th></tr></thead><tbody>
${rows.map(({ p, avg, n, sug }) => html`<tr><td><input type="checkbox" name="ids" value="${p.id}" ${p.renewal_status === "none" ? "checked" : ""} aria-label="Renew ${p.name}"></td><td><strong>${p.name}</strong><br><small>${p.address.split(",")[0]} · ${fmt(p.price_cents)}/visit${p.renewal_status !== "none" ? html` · ${statusPill(p.renewal_status)}` : ""}</small><br><small class="muted">${sug.reason}</small></td>
<td class="num hide-phone">${p.planned_minutes} min</td><td class="num hide-phone" style="color:${avg && avg > p.planned_minutes * 1.1 ? "#a33b25" : "inherit"}">${avg ? `${avg} min` : html`<small class="muted">${n} timed</small>`}</td><td class="num">${fmt(sug.profitPerHourCents, { whole: true })}</td>
<td class="num"><input name="price_${p.id}" value="${(sug.suggestedCents / 100).toFixed(2)}" inputmode="decimal" style="width:6.5rem;text-align:right" aria-label="Next season price for ${p.name}"></td></tr>`)}</tbody></table>
${rows.length ? html`<p><button class="btn primary big">✓ Approve and send checked renewals</button></p>` : html`<p class="empty">No plans to renew.</p>`}</form>`, { active: "renewals" });
  });
  app.post("/renewals/send", async (c) => {
    const db = c.env.DB;
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number);
    const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
    const year = Number(seattleToday().slice(0, 4)) + 1;
    let n = 0;
    for (const id of ids) {
      const p = await first<any>(db, "SELECT * FROM service_plans WHERE id = ?", id);
      const price = parseDollars(String(f[`price_${id}`] ?? ""));
      if (!p || !price) continue;
      const q = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id, kind, plan_id) VALUES (?,?,?, 'draft', 'signed', 0, ?, 'renewal', ?)", p.customer_id, p.property_id, `${year} season: ${p.name}`, terms?.id ?? null, id);
      const o = await run(db, "INSERT INTO quote_options (quote_id, tier, name, position) VALUES (?, 'renewal', ?, 0)", q.id, `${year} plan`);
      await run(db, "INSERT INTO quote_lines (option_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable, recurring, weather_sensitive) VALUES (?,?, 'per visit', 1, ?, 0, ?, 1, NULL, ?)", o.id, `${p.name}, per visit`, price, p.planned_minutes, p.weather_sensitive);
      await run(db, "UPDATE service_plans SET renewal_status = 'sent', renewal_price_cents = ? WHERE id = ?", price, id);
      const cu = await first<any>(db, "SELECT name FROM customers WHERE id = ?", p.customer_id);
      await run(db, "UPDATE quotes SET status = 'sent', sent_at = ? WHERE id = ?", seattleToday(), q.id);
      await queueMessage(x(c), { customerId: p.customer_id, template: "renewal", vars: { first: firstName(cu?.name), year, link: `${base(c)}/c/${await customerToken(db, p.customer_id)}/renew` } });
      await audit(db, "renewal_sent", { customerId: p.customer_id, entity: "plan", entityId: id, detail: `${fmt(p.price_cents)} → ${fmt(price)}` });
      n++;
    }
    return c.redirect(`/renewals?ok=${encodeURIComponent(`${n} renewal${n === 1 ? "" : "s"} sent${c.get("demo") ? " to the outbox (demo)" : ""}`)}`);
  });

  // --- Seasonal offers (off at launch)
  app.get("/offers", async (c) => {
    const month = Number(seattleToday().slice(5, 7));
    const custs = await all<any>(c.env.DB, "SELECT c.id, c.name FROM customers c WHERE c.status = 'active' ORDER BY c.name");
    const blocks = [];
    for (const o of OFFERS) {
      const already = new Set((await all<any>(c.env.DB, "SELECT customer_id FROM offer_sends WHERE offer_key = ? AND year = ?", o.key, Number(seattleToday().slice(0, 4)))).map((r) => r.customer_id));
      const lines = await all<any>(c.env.DB, "SELECT DISTINCT q.customer_id, ql.name FROM quote_lines ql JOIN quote_options op ON op.id = ql.option_id JOIN quotes q ON q.id = op.quote_id WHERE q.status = 'signed'");
      const haveIt = new Set(lines.filter((l) => o.match.test(l.name)).map((l) => l.customer_id));
      const who = custs.filter((cu) => !haveIt.has(cu.id) && !already.has(cu.id));
      blocks.push(html`<div class="card"><div class="spread"><h2 class="mt0">${o.name}</h2><span class="pill ${o.months.includes(month) ? "green" : "gray"}">${o.months.map((m) => MONTHS[m - 1].slice(0, 3)).join("-")}${o.months.includes(month) ? " · now" : ""}</span></div>
<p class="muted">"Hi {name}, ${o.body}"</p><p>${who.length} customers don't have it yet${already.size ? `; ${already.size} already got it this year` : ""}.</p>
<form method="post" action="/offers/${o.key}/send"><button class="btn ${o.months.includes(month) ? "primary" : ""}" ${who.length ? "" : "disabled"}>Approve and send to ${who.length}</button></form></div>`);
    }
    return page(c, "Seasonal offers", html`<h1>Seasonal offers</h1><p class="muted">The Seattle year. Each offer goes only to customers who don't already have that service. Nothing goes out until you approve.</p>${blocks}`, { active: "offers" });
  });
  app.post("/offers/:key/send", async (c) => {
    const o = OFFERS.find((x) => x.key === c.req.param("key"));
    if (!o) return c.notFound();
    const year = Number(seattleToday().slice(0, 4));
    const custs = await all<any>(c.env.DB, "SELECT c.id, c.name FROM customers c WHERE c.status = 'active' AND c.id NOT IN (SELECT customer_id FROM offer_sends WHERE offer_key = ? AND year = ?)", o.key, year);
    const lines = await all<any>(c.env.DB, "SELECT DISTINCT q.customer_id, ql.name FROM quote_lines ql JOIN quote_options op ON op.id = ql.option_id JOIN quotes q ON q.id = op.quote_id WHERE q.status = 'signed'");
    const haveIt = new Set(lines.filter((l) => o.match.test(l.name)).map((l) => l.customer_id));
    let n = 0;
    for (const cu of custs.filter((cu) => !haveIt.has(cu.id))) {
      await queueMessage(x(c), { customerId: cu.id, template: "offer", vars: { first: firstName(cu.name), offer: o.name, offer_body: o.body, link: `${base(c)}/c/${await customerToken(c.env.DB, cu.id)}` } });
      await run(c.env.DB, "INSERT INTO offer_sends (offer_key, year, customer_id, status) VALUES (?,?,?, 'sent')", o.key, year, cu.id);
      n++;
    }
    await audit(c.env.DB, "offer_sent", { detail: `${o.name} to ${n}` });
    return c.redirect(`/offers?ok=${encodeURIComponent(`${o.name}: ${n} queued`)}`);
  });
}

export { type C };
