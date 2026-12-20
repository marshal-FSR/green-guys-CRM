/** Quotes: list by status, and the builder with good / better / best side by side. Signed quotes are read-only. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, back, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { fmt, belowFloor, lineCents, depositCents } from "../lib/money";
import { addDays, seattleToday } from "../lib/plans";
import { loadQuote, starterOptions, addItem, RECURRING_CHOICES, recurringLabel, type LoadedQuote } from "../lib/quotes";
import { customerToken } from "../lib/links";
import { queueMessage } from "../lib/messages";
import { firstName } from "../lib/invoicing";
import { randomToken } from "../lib/crypto";
import { toolbar, orderBy } from "../ui/list";
import { customInputs, saveCustom } from "../ui/custom";
import { niceDate, on, base, x } from "./core";

const STATUSES = ["draft", "sent", "opened", "signed", "declined", "expired"];
const priceShow = (cents: number) => (cents < 100 && cents % 1 !== 0 ? `$${(cents / 100).toFixed(4).replace(/0+$/, "")}` : fmt(cents));

async function expireOld(db: D1Database) {
  await run(db, "UPDATE quotes SET status = 'expired' WHERE status IN ('sent','opened') AND expires_at IS NOT NULL AND expires_at < ?", seattleToday());
}

export async function sendQuote(c: C, id: number, via: "email" | "sms") {
  const db = c.env.DB;
  const q = await first<any>(db, "SELECT q.*, c.name, p.address FROM quotes q JOIN customers c ON c.id = q.customer_id JOIN properties p ON p.id = q.property_id WHERE q.id = ?", id);
  if (!q || q.status === "signed") return;
  const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
  await run(db, "UPDATE quotes SET status = CASE WHEN status IN ('draft','expired','declined') THEN 'sent' ELSE status END, sent_at = COALESCE(sent_at, ?), expires_at = ?, terms_version_id = ?, stage_key = CASE WHEN stage_key IN ('new_request','visit_booked') THEN 'quote_sent' ELSE stage_key END, stage_changed_at = datetime('now') WHERE id = ?",
    seattleToday(), addDays(seattleToday(), c.get("settings").business.quoteValidDays), terms?.id ?? null, id);
  await ensurePrimarySigner(db, q);
  const link = `${base(c)}/c/${await customerToken(db, q.customer_id)}/quote/${id}`;
  await queueMessage(x(c), { customerId: q.customer_id, template: "quote_sent", channel: via, vars: { first: firstName(q.name), address: q.address.split(",")[0], link } });
  await audit(db, "quote_sent", { customerId: q.customer_id, entity: "quote", entityId: id, detail: `${q.title} by ${via}` });
}

async function ensurePrimarySigner(db: D1Database, q: any) {
  if (await val<number>(db, "SELECT COUNT(*) FROM signatures WHERE quote_id = ?", q.id)) return;
  const ct = await first<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC LIMIT 1", q.customer_id);
  await run(db, "INSERT INTO signatures (id, quote_id, customer_id, signer_name, signer_email, signer_phone, link_token) VALUES (?,?,?,?,?,?,?)", `sig_${randomToken(14)}`, q.id, q.customer_id, ct?.name ?? q.name, ct?.email ?? null, ct?.phone ?? null, randomToken(20));
}

export function quoteRoutes(app: Hono<AppEnv>) {
  app.get("/quotes", async (c) => {
    await expireOld(c.env.DB);
    const status = c.req.query("status") ?? "", qs = c.req.query("q") ?? "";
    const sort = orderBy(c, { newest: "q.created_at DESC", oldest: "q.created_at", customer: "c.name" }, "newest");
    const rows = await all<any>(c.env.DB, `SELECT q.*, c.name, p.address, (SELECT MAX(sub) FROM (SELECT SUM(ql.qty * ql.price_cents) AS sub FROM quote_lines ql JOIN quote_options o ON o.id = ql.option_id WHERE o.quote_id = q.id GROUP BY o.id)) AS top
      FROM quotes q JOIN customers c ON c.id = q.customer_id JOIN properties p ON p.id = q.property_id WHERE (? = '' OR q.status = ?) AND (? = '' OR c.name LIKE ? OR q.title LIKE ? OR p.address LIKE ?) ORDER BY ${sort}`, status, status, qs, `%${qs}%`, `%${qs}%`, `%${qs}%`);
    const counts = Object.fromEntries((await all<any>(c.env.DB, "SELECT status, COUNT(*) n FROM quotes GROUP BY status")).map((r) => [r.status, r.n]));
    return page(c, w(c, "Quotes"), html`<div class="spread"><h1>${w(c, "Quotes")}</h1><a class="btn primary" href="/quotes/new">+ New ${w(c, "Quote").toLowerCase()}</a></div>
<nav class="tabs"><a href="/quotes" class="${!status ? "on" : ""}">All</a>${STATUSES.map((s) => html`<a href="?status=${s}" class="${status === s ? "on" : ""}">${s} ${counts[s] ? html`<span class="pill gray">${counts[s]}</span>` : ""}</a>`)}</nav>
${await toolbar(c, { page: "quotes", placeholder: "Customer, title or address", sorts: [["newest", "Newest"], ["oldest", "Oldest"], ["customer", "Customer"]] })}
<div class="card list">${rows.length ? rows.map((q) => html`<a class="item" href="/quotes/${q.id}"><div class="spread"><span class="t">${q.name} · ${q.title}</span>${statusPill(q.status)}</div><small>${q.address.split(",")[0]} · up to ${fmt(q.top ?? 0, { whole: true })} per visit/job · ${niceDate(q.created_at.slice(0, 10))}${q.kind === "change_order" ? " · change order" : q.kind === "addon" ? " · add-on" : ""}</small></a>`) : html`<p class="empty">No ${w(c, "Quotes").toLowerCase()} here.</p>`}</div>`, { active: "quotes" });
  });

  app.get("/quotes/new", async (c) => {
    const db = c.env.DB;
    const pid = Number(c.req.query("property") ?? 0), cid = Number(c.req.query("customer") ?? 0);
    if (pid) return createAndOpen(c, pid);
    const props = cid ? await all<any>(db, "SELECT * FROM properties WHERE customer_id = ?", cid) : [];
    if (props.length === 1) return createAndOpen(c, props[0].id);
    const all_ = cid ? props : await all<any>(db, "SELECT p.id, p.address, c.name FROM properties p JOIN customers c ON c.id = p.customer_id ORDER BY c.name LIMIT 500");
    return page(c, `New ${w(c, "Quote").toLowerCase()}`, html`${back("/quotes", w(c, "Quotes"))}<h1>Which ${w(c, "Property").toLowerCase()}?</h1>
<form class="card" method="get" action="/quotes/new"><label for="p">Pick the property</label><select id="p" name="property" required>${all_.map((p) => html`<option value="${p.id}">${p.name ? `${p.name}: ` : ""}${p.address}</option>`)}</select><p><button class="btn primary">Start ${w(c, "Quote").toLowerCase()}</button></p>
<p class="muted">New customer? <a href="/customers/new">Add them first</a> (takes 20 seconds).</p></form>`, { active: "quotes" });
  });

  app.get("/quotes/:id", async (c) => {
    const s = c.get("settings");
    const q = await loadQuote(c.env.DB, Number(c.req.param("id")), s.business.crewHourCents, s.business.taxFallbackPct);
    if (!q) return c.notFound();
    return builder(c, q);
  });

  app.post("/quotes/:id/save", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const q = await first<any>(db, "SELECT * FROM quotes WHERE id = ?", id);
    if (!q || q.status === "signed") return c.redirect(`/quotes/${id}?err=Signed+quotes+can't+change.+Make+a+change+order.`);
    const f = await c.req.parseBody();
    await run(db, "UPDATE quotes SET title = ?, deposit_pct = ?, notes = ? WHERE id = ?", String(f.title || q.title), Math.min(100, Math.max(0, Number(f.deposit_pct) || 0)), String(f.notes ?? "") || null, id);
    for (const [k, v] of Object.entries(f)) {
      const m = k.match(/^(qty|price|rec|oname)_(\d+)$/);
      if (!m) continue;
      const lid = Number(m[2]);
      if (m[1] === "qty") await run(db, "UPDATE quote_lines SET qty = ? WHERE id = ?", Math.max(0, Number(v) || 0), lid);
      if (m[1] === "price") { const p = Math.round(Number(String(v).replace(/[$,]/g, "")) * 10000) / 100; if (Number.isFinite(p)) await run(db, "UPDATE quote_lines SET price_cents = ? WHERE id = ?", p, lid); }
      if (m[1] === "rec") await run(db, "UPDATE quote_lines SET recurring = ? WHERE id = ?", String(v) || null, lid);
      if (m[1] === "oname") await run(db, "UPDATE quote_options SET name = ? WHERE id = ?", String(v).slice(0, 40), lid);
    }
    await saveCustom(c, "quote", id, f);
    return c.redirect(`/quotes/${id}?ok=Saved`);
  });
  app.post("/quotes/:id/add", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const q = await first<any>(db, "SELECT q.status, p.* FROM quotes q JOIN properties p ON p.id = q.property_id WHERE q.id = ?", id);
    if (!q || q.status === "signed") return c.redirect(`/quotes/${id}`);
    await addItem(db, Number(f.option_id), Number(f.item_id), q);
    return c.redirect(`/quotes/${id}#o${f.option_id}`);
  });
  app.post("/quotes/:id/line/:lid/remove", async (c) => {
    const id = Number(c.req.param("id"));
    const st = await val<string>(c.env.DB, "SELECT status FROM quotes WHERE id = ?", id);
    if (st !== "signed") await run(c.env.DB, "DELETE FROM quote_lines WHERE id = ? AND option_id IN (SELECT id FROM quote_options WHERE quote_id = ?)", Number(c.req.param("lid")), id);
    return c.redirect(`/quotes/${id}`);
  });
  app.post("/quotes/:id/send", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const s = c.get("settings");
    const q = await loadQuote(c.env.DB, id, s.business.crewHourCents, s.business.taxFallbackPct);
    if (!q) return c.notFound();
    const low = q.options.filter((o: any) => belowFloor(o.sum.marginPct, s.business.marginFloorPct) && o.lines.length);
    if (low.length && f.confirm_low !== "1") {
      return page(c, "Check margin", html`${back(`/quotes/${id}`, "Back to the quote")}<h1>Below your margin floor</h1><div class="warn">${low.map((o: any) => html`<p class="mb0"><strong>${o.name}</strong>: ${o.sum.marginPct}% margin (your floor is ${s.business.marginFloorPct}%).</p>`)}</div>
<form method="post" action="/quotes/${id}/send" class="row"><input type="hidden" name="via" value="${String(f.via ?? "email")}"><input type="hidden" name="confirm_low" value="1"><button class="btn danger">Send anyway</button><a class="btn primary" href="/quotes/${id}">Fix prices first</a></form>`, { active: "quotes" });
    }
    await sendQuote(c, id, f.via === "sms" ? "sms" : "email");
    return c.redirect(`/quotes/${id}?ok=${encodeURIComponent(c.get("demo") ? "Sent to the outbox (demo: nothing leaves the building)" : "Sent")}`);
  });
  app.post("/quotes/:id/signer", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const q = await first<any>(db, "SELECT q.*, c.name FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.id = ?", id);
    if (!q) return c.notFound();
    await ensurePrimarySigner(db, q);
    await run(db, "INSERT INTO signatures (id, quote_id, customer_id, signer_name, signer_email, signer_phone, link_token) VALUES (?,?,?,?,?,?,?)", `sig_${randomToken(14)}`, id, q.customer_id, String(f.name).trim(), String(f.email ?? "") || null, String(f.phone ?? "") || null, randomToken(20));
    await audit(db, "signer_added", { customerId: q.customer_id, entity: "quote", entityId: id, detail: String(f.name) });
    return c.redirect(`/quotes/${id}?ok=Signer+added`);
  });
  app.post("/quotes/:id/duplicate", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const nid = await copyQuote(db, id, "quote");
    return c.redirect(`/quotes/${nid}?ok=Copied`);
  });
  app.post("/quotes/:id/change-order", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const q = await first<any>(db, "SELECT * FROM quotes WHERE id = ?", id);
    if (!q || q.status !== "signed") return c.redirect(`/quotes/${id}`);
    const nid = await copyQuote(db, id, "change_order", q.chosen_option_id);
    return c.redirect(`/quotes/${nid}?ok=${encodeURIComponent("Change order started. Change what's needed, then send it to sign.")}`);
  });
  app.post("/quotes/:id/decline", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE quotes SET status = 'declined' WHERE id = ? AND status != 'signed'", id);
    const q = await first<any>(c.env.DB, "SELECT customer_id FROM quotes WHERE id = ?", id);
    await audit(c.env.DB, "quote_declined", { customerId: q?.customer_id, entity: "quote", entityId: id });
    return c.redirect(`/quotes/${id}?ok=Marked+declined`);
  });
  app.get("/sign-now/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const q = await first<any>(c.env.DB, "SELECT * FROM quotes WHERE id = ?", id);
    if (!q) return c.notFound();
    if (q.status === "draft") await sendQuote(c, id, "email");
    const token = await customerToken(c.env.DB, q.customer_id);
    return c.redirect(`/c/${token}/quote/${id}?inperson=1`);
  });
}

async function createAndOpen(c: C, propertyId: number) {
  const db = c.env.DB;
  const p = await first<any>(db, "SELECT * FROM properties WHERE id = ?", propertyId);
  if (!p) return c.notFound();
  const terms = await first<any>(db, "SELECT id FROM contract_terms ORDER BY id DESC LIMIT 1");
  const r = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id) VALUES (?,?,?, 'draft', 'visit_booked', ?, ?)", p.customer_id, propertyId, "Lawn and garden care", c.get("settings").business.depositPct, terms?.id ?? null);
  await starterOptions(db, r.id, p);
  await audit(db, "quote_started", { customerId: p.customer_id, entity: "quote", entityId: r.id });
  return c.redirect(`/quotes/${r.id}?ok=${encodeURIComponent(p.lawn_sqft ? "Three options filled in from the measured areas. Adjust and send." : "Started with three options. Measure the property to fill in quantities.")}`);
}

async function copyQuote(db: D1Database, id: number, kind: string, onlyOption?: number | null) {
  const q = await first<any>(db, "SELECT * FROM quotes WHERE id = ?", id);
  const r = await run(db, "INSERT INTO quotes (customer_id, property_id, title, status, stage_key, deposit_pct, terms_version_id, parent_quote_id, kind) VALUES (?,?,?, 'draft', ?, ?, ?, ?, ?)",
    q.customer_id, q.property_id, kind === "change_order" ? `Change order: ${q.title}` : `${q.title} (copy)`, kind === "change_order" ? "signed" : "visit_booked", kind === "change_order" ? 0 : q.deposit_pct, q.terms_version_id, kind === "change_order" ? id : null, kind);
  const opts = await all<any>(db, `SELECT * FROM quote_options WHERE quote_id = ? ${onlyOption ? "AND id = ?" : ""} ORDER BY position`, ...(onlyOption ? [id, onlyOption] : [id]));
  for (const o of opts) {
    const no = await run(db, "INSERT INTO quote_options (quote_id, tier, name, position) VALUES (?,?,?,?)", r.id, kind === "change_order" ? "change" : o.tier, kind === "change_order" ? "Changed work" : o.name, o.position);
    await db.prepare("INSERT INTO quote_lines (option_id, item_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable, recurring, weather_sensitive, position) SELECT ?, item_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable, recurring, weather_sensitive, position FROM quote_lines WHERE option_id = ?").bind(no.id, o.id).run();
  }
  await audit(db, kind === "change_order" ? "change_order_started" : "quote_copied", { customerId: q.customer_id, entity: "quote", entityId: r.id, detail: `from #${id}` });
  return r.id;
}

async function builder(c: C, q: LoadedQuote) {
  const s = c.get("settings");
  const locked = q.status === "signed";
  const items = await all<any>(c.env.DB, "SELECT id, name, unit, category FROM price_book_items WHERE active = 1 ORDER BY category, name");
  const signers = await all<any>(c.env.DB, "SELECT * FROM signatures WHERE quote_id = ? ORDER BY rowid", q.id);
  const token = await customerToken(c.env.DB, q.customer_id);
  const link = `${base(c)}/c/${token}/quote/${q.id}`;
  const children = await all<any>(c.env.DB, "SELECT id, title, status FROM quotes WHERE parent_quote_id = ?", q.id);
  const tierClass = (t: string) => (t === "best" ? "best" : "");
  const opt = (o: any) => {
    const low = belowFloor(o.sum.marginPct, s.business.marginFloorPct) && o.lines.length;
    const chosen = q.chosen_option_id === o.id;
    return html`<div class="option ${tierClass(o.tier)} ${chosen ? "chosen" : ""}" id="o${o.id}"><div class="tier">${o.tier}${chosen ? " · chosen" : ""}</div>
${locked ? html`<h3 class="mt0">${o.name}</h3>` : html`<input name="oname_${o.id}" value="${o.name}" aria-label="Option name" style="font-weight:700;margin:.2rem 0 .5rem">`}
${o.lines.map((l: any) => html`<div style="border-bottom:1px solid #f0ebe2;padding:.5rem 0"><div class="spread"><strong style="font-size:.92rem">${l.name}</strong>${locked ? "" : html`<button class="btn small" formaction="/quotes/${q.id}/line/${l.id}/remove" formmethod="post" aria-label="Remove ${l.name}" style="min-height:30px;padding:.1rem .5rem">✕</button>`}</div>
${locked ? html`<small>${l.qty} ${l.unit.replace("per ", "")} × ${priceShow(l.price_cents)} = ${fmt(lineCents(l.qty, l.price_cents))} · ${recurringLabel(l.recurring)}</small>`
      : html`<div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem;margin-top:.3rem"><label style="margin:0;font-weight:500;font-size:.78rem">Qty (${l.unit.replace("per ", "")})<input name="qty_${l.id}" value="${l.qty}" inputmode="decimal"></label><label style="margin:0;font-weight:500;font-size:.78rem">Price each<input name="price_${l.id}" value="${l.price_cents / 100}" inputmode="decimal"></label></div>
<select name="rec_${l.id}" aria-label="How often" style="margin-top:.4rem">${RECURRING_CHOICES.map(([v, t]) => html`<option value="${v}" ${(l.recurring ?? "") === v ? "selected" : ""}>${t}</option>`)}</select><small class="muted">= ${fmt(lineCents(l.qty, l.price_cents))}${l.recurring ? " per visit" : ""}</small>`}</div>`)}
<div style="margin-top:.7rem">${o.sum.perVisitCents ? html`<div class="price">${fmt(o.sum.perVisitCents)} <small style="font-size:.9rem;font-weight:600" class="muted">per visit</small></div>` : ""}
${o.sum.oneTimeCents ? html`<div class="${o.sum.perVisitCents ? "" : "price"}">${fmt(o.sum.oneTimeCents)} <small class="muted">one time</small></div>` : ""}
<dl class="kv" style="font-size:.85rem;margin-top:.4rem"><dt>Season total</dt><dd>${fmt(o.sum.seasonCents)} + ${fmt(o.sum.seasonTaxCents)} tax</dd><dt>Crew hours</dt><dd>${o.sum.crewHours} h / season</dd>
<dt>Margin <small>(only you see this)</small></dt><dd style="color:${low ? "#a33b25" : "#25652f"}">${o.sum.marginPct}%${low ? ` · below your ${s.business.marginFloorPct}% floor` : ""}</dd></dl></div>
${locked ? "" : html`<div style="margin-top:.6rem"><select form="add${o.id}" name="item_id" aria-label="Add a service">${groupedItems(items)}</select><button form="add${o.id}" class="btn small" style="margin-top:.4rem;width:100%">+ Add service</button></div>`}</div>`;
  };
  const deposit = q.options.find((o: any) => o.id === q.chosen_option_id) ?? q.options[1] ?? q.options[0];
  return page(c, q.title, html`${back(`/customers/${q.customer_id}?tab=quotes`, q.customer_name)}
<div class="spread"><h1 class="mb0">${q.kind === "change_order" ? "Change order" : q.kind === "addon" ? "Add-on" : w(c, "Quote")}: ${q.title}</h1>${statusPill(q.status)}</div>
<p class="muted">${q.address} · tax ${q.taxRate}% · lawn ${q.lawn_sqft.toLocaleString()} sq ft · beds ${q.beds_sqft.toLocaleString()} sq ft${on(c, "map_measuring") ? html` · <a href="/properties/${q.property_id}/map">re-measure</a>` : ""}</p>
${locked ? html`<div class="flash">Signed${q.signed_at ? ` on ${niceDate(q.signed_at.slice(0, 10))}` : ""}. Signed quotes can't be changed; changes become a signed change order.${on(c, "signing") ? html` <form method="post" action="/quotes/${q.id}/change-order" style="display:inline"><button class="btn small">Make a change order</button></form>` : ""}</div>` : ""}
${children.length ? html`<p>${children.map((ch) => html`<a href="/quotes/${ch.id}">${ch.title}</a> ${statusPill(ch.status)} `)}</p>` : ""}
<form method="post" action="/quotes/${q.id}/save" enctype="multipart/form-data">
${locked ? "" : html`<div class="card"><div class="form-row three"><div><label for="t">Title</label><input id="t" name="title" value="${q.title}"></div><div><label for="dp">Deposit on one-time work (%)</label><input id="dp" name="deposit_pct" type="number" min="0" max="100" value="${q.deposit_pct}"></div><div><label for="n">Note to customer</label><input id="n" name="notes" value="${q.notes ?? ""}" placeholder="Optional"></div></div>${await customInputs(c, "quote", q.id)}</div>`}
<div class="options">${q.options.map(opt)}</div>
${on(c, "budget") ? html`<p><a class="btn" href="${s.rates ? `/quotes/${q.id}/pricing` : "/budget"}">🎯 ${s.rates ? "Check these prices against your budget, step by step" : "Make a budget to check these prices"}</a></p>` : ""}
${locked ? "" : html`<p><button class="btn primary big">Save changes</button></p>`}</form>
${q.options.map((o: any) => html`<form id="add${o.id}" method="post" action="/quotes/${q.id}/add"><input type="hidden" name="option_id" value="${o.id}"></form>`)}
${locked ? "" : html`<div class="card"><h2>Send it</h2><p class="muted">Deposit if they pick ${deposit?.name ?? "an option"}: ${fmt(depositCents(deposit?.sum.oneTimeCents ?? 0, q.deposit_pct))}${deposit?.sum.oneTimeCents ? "" : " (no one-time work, so no deposit)"}.</p>
<div class="row"><form method="post" action="/quotes/${q.id}/send"><button class="btn primary" name="via" value="sms">📱 Send by text</button> <button class="btn primary" name="via" value="email">✉️ Send by email</button></form>
${on(c, "signing") ? html`<a class="btn leaf" href="/sign-now/${q.id}">✍️ Sign now in person</a>` : ""}
<form method="post" action="/quotes/${q.id}/duplicate"><button class="btn">Duplicate</button></form>
${q.status !== "draft" ? html`<form method="post" action="/quotes/${q.id}/decline"><button class="btn danger">Mark declined</button></form>` : ""}
<a class="btn" href="#" data-copy="${link}">Copy link</a></div></div>`}
${on(c, "signing") ? html`<div class="card"><h2>Signers</h2>${signers.length ? html`<div class="list">${signers.map((sg) => html`<div class="item"><div class="spread"><span class="t">${sg.signer_name}</span>${statusPill(sg.status === "signed" ? "signed" : "waiting")}</div><small>${sg.signer_email ?? ""} ${sg.signer_phone ?? ""}${sg.status === "signed" ? ` · signed ${sg.signed_at}` : ""}</small>
${sg.status !== "signed" ? html`<br><a href="#" data-copy="${link}/sign?s=${sg.link_token}">Copy this signer's link</a>` : sg.pdf_key ? html`<br><a href="/docs/sig/${sg.id}">Signed PDF</a> · <a href="/verify/${sg.id}">Certificate check</a>` : ""}</div>`)}</div>` : html`<p class="muted">The customer is added as the signer when you send.</p>`}
${locked ? "" : html`<details><summary>Add another signer (spouse, co-owner)</summary><form method="post" action="/quotes/${q.id}/signer" class="form-row three"><input name="name" placeholder="Name" required><input name="email" type="email" placeholder="Email"><input name="phone" placeholder="Phone"><button class="btn">Add signer</button></form></details>`}</div>` : ""}
<div class="card"><h2>History</h2>${await (await import("./customers")).timeline(c, q.customer_id, 15)}</div>`, { active: "quotes" });
}

function groupedItems(items: any[]) {
  const cats = [...new Set(items.map((i) => i.category ?? "Other"))];
  return html`${cats.map((cat) => html`<optgroup label="${cat}">${items.filter((i) => (i.category ?? "Other") === cat).map((i) => html`<option value="${i.id}">${i.name} (${i.unit})</option>`)}</optgroup>`)}`;
}
