/**
 * More of the customer's private page: the full schedule (with a calendar file and "ask to move"), the upgrades menu,
 * billing history, their own details, thumbs up/down on a visit, and refer a friend.
 * Nothing here commits money or changes the route on its own: every ask lands with the owner to approve.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, type Html } from "../ui/html";
import { customerPage, plainPage, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { customerFromToken } from "../lib/links";
import { fmt } from "../lib/money";
import { seattleToday, addDays } from "../lib/plans";
import { displayStatus, firstName } from "../lib/invoicing";
import { blurbFor, icsFeed, monthGrid, moveProblem, seasonalPicks, upgradeEstimate } from "../lib/portal";
import { niceDate, on } from "./core";

async function cust(c: C) { return customerFromToken(c.env.DB, c.req.param("token") ?? ""); }
const gone = (c: C) => { c.status(404); return plainPage(c, "Link not found", html`<div class="card"><h1>This link doesn't work</h1><p>It may have been replaced. Ask ${c.get("settings").brand.name} for a new one.</p></div>`); };
const say = (s: string) => encodeURIComponent(s);
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** The customer page's menu: a row of tabs on a laptop, a thumb-reach bar at the bottom on a phone. Only shows what's switched on. */
export function portalNav(c: C, t: string, active: "home" | "schedule" | "services" | "billing" | "account"): Html {
  const tabs: [string, string, string, string, boolean][] = [
    ["home", "Home", "🏡", `/c/${t}`, true],
    ["schedule", "Schedule", "📅", `/c/${t}/schedule`, on(c, "portal_schedule")],
    ["services", "Upgrades", "🌱", `/c/${t}/services`, on(c, "portal_upgrades")],
    ["billing", "Billing", "💳", `/c/${t}/billing`, on(c, "invoices")],
    ["account", "Account", "👤", `/c/${t}/account`, on(c, "portal_account")],
  ];
  const shown = tabs.filter((x) => x[4]);
  if (shown.length < 2) return html``;
  return html`<nav class="ctabs" aria-label="Your page">${shown.map(([k, label, icon, href]) => html`<a href="${href}" class="${k === active ? "on" : ""}" ${k === active ? html`aria-current="page"` : ""}><span class="ci" aria-hidden="true">${icon}</span><span>${label}</span></a>`)}</nav>`;
}

export function portalMoreRoutes(app: Hono<AppEnv>) {
  // ---------------------------------------------------------------- Schedule
  app.get("/c/:token/schedule", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), today = seattleToday();
    const upcoming = await all<any>(db, "SELECT v.*, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.customer_id = ? AND v.date >= ? AND v.status IN ('scheduled','in_progress') AND v.proposed = 0 ORDER BY v.date, v.position LIMIT 80", cu.id, today);
    const waiting = await all<any>(db, "SELECT * FROM skip_requests WHERE customer_id = ? AND status = 'waiting'", cu.id);
    const showAll = c.req.query("all") === "1";
    const past = await all<any>(db, `SELECT v.*, (SELECT COUNT(*) FROM visit_photos vp WHERE vp.visit_id = v.id) AS photos FROM visits v WHERE v.customer_id = ? AND v.status = 'done' ORDER BY v.date DESC LIMIT ${showAll ? 200 : 6}`, cu.id);
    const pastCount = await val<number>(db, "SELECT COUNT(*) FROM visits WHERE customer_id = ? AND status = 'done'", cu.id);
    const canMove = on(c, "skips");
    const dates = new Set(upcoming.map((v) => v.date));
    const months = [...new Set([today.slice(0, 7), ...upcoming.map((v) => v.date.slice(0, 7))])].slice(0, 3);
    const byMonth = new Map<string, any[]>();
    for (const v of upcoming) byMonth.set(v.date.slice(0, 7), [...(byMonth.get(v.date.slice(0, 7)) ?? []), v]);
    const askFor = (v: any) => waiting.find((w) => w.visit_id === v.id);
    const row = (v: any) => {
      const w = askFor(v);
      return html`<div class="item" id="v${v.id}"><div class="spread"><span><span class="t">${niceDate(v.date, { weekday: "long", month: "short", day: "numeric" })}</span><br><small class="muted">${v.title} · ${v.address.split(",")[0]}</small></span>
${v.date === today ? html`<span class="pill green">${v.started_at ? "We're here" : "Today"}</span>` : w ? html`<span class="pill amber">${w.kind === "move" ? `Asked to move to ${niceDate(w.to_date)}` : "Asked to skip"}</span>` : ""}</div>
${canMove && !w && v.date > today ? html`<details style="margin-top:.4rem"><summary>Need a different day?</summary><form method="post" action="/c/${t}/move" class="row" style="margin-top:.5rem;align-items:flex-end"><input type="hidden" name="visit_id" value="${v.id}">
<div style="flex:1"><label for="d${v.id}">Day that works better</label><input id="d${v.id}" type="date" name="date" min="${addDays(today, 1)}" max="${addDays(today, 60)}" required></div><button class="btn primary">Ask to move</button></form>
${v.plan_id ? html`<form method="post" action="/c/${t}/skip" style="margin-top:.5rem"><input type="hidden" name="visit_id" value="${v.id}"><input type="hidden" name="back" value="schedule"><button class="btn small">Skip this one instead</button></form>` : ""}</details>` : ""}</div>`;
    };
    return customerPage(c, "Your schedule", html`${portalNav(c, t, "schedule")}<h1>Your schedule</h1>
${upcoming.length ? html`<div class="card"><div class="cal-wrap">${months.map((ym) => html`<table class="cal" aria-label="${niceDate(`${ym}-01`, { month: "long", year: "numeric" })}"><caption>${niceDate(`${ym}-01`, { month: "long", year: "numeric" })}</caption>
<tr>${["S", "M", "T", "W", "T", "F", "S"].map((d) => html`<th>${d}</th>`)}</tr>${monthGrid(ym).map((wk) => html`<tr>${wk.map((d) => html`<td class="${d && dates.has(d) ? "has" : ""} ${d === today ? "today" : ""}">${d ? Number(d.slice(8)) : ""}</td>`)}</tr>`)}</table>`)}</div>
<p class="mb0" style="margin-top:.6rem"><a class="btn small" href="/c/${t}/calendar.ics">📲 Add these to my phone calendar</a></p></div>` : ""}
${[...byMonth.entries()].map(([ym, vs]) => html`<div class="card"><h2 class="mt0">${niceDate(`${ym}-01`, { month: "long", year: "numeric" })}</h2><div class="list">${vs.map(row)}</div></div>`)}
${upcoming.length ? html`<p class="muted">We promise the day, not the hour. If rain moves a visit, this page updates and we let you know.${canMove ? " Moves and skips are confirmed by us first." : ""}</p>` : html`<div class="card"><p class="empty mb0">Nothing on the calendar right now.</p></div>`}
${on(c, "skips") ? html`<p><a href="/c/${t}/skip">Going away? Pause your visits</a></p>` : ""}
<div class="card"><h2 class="mt0">Past visits</h2><div class="list">${past.map((v) => html`<a class="item" href="/c/${t}/visit/${v.id}"><div class="t">${niceDate(v.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · ${v.title}</div><small>${v.photos ? `📷 ${v.photos} photos · ` : ""}See what we did</small></a>`)}</div>
${past.length ? "" : html`<p class="empty mb0">No visits yet.</p>`}${!showAll && pastCount > past.length ? html`<p class="mb0" style="margin-top:.6rem"><a href="/c/${t}/schedule?all=1">Show all ${pastCount} visits</a></p>` : ""}</div>`);
  });

  app.get("/c/:token/calendar.ics", async (c) => {
    const cu = await cust(c);
    if (!cu) return c.text("Not found", 404);
    const visits = await all<any>(c.env.DB, "SELECT v.id, v.date, v.title, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.customer_id = ? AND v.date >= ? AND v.status IN ('scheduled','in_progress') AND v.proposed = 0 ORDER BY v.date LIMIT 200", cu.id, addDays(seattleToday(), -30));
    return c.body(icsFeed(visits, c.get("settings").brand.name, new URL(c.req.url).host), 200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="visits.ics"', "cache-control": "private, max-age=900" });
  });

  app.post("/c/:token/move", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const t = c.req.param("token"), f = await c.req.parseBody();
    if (!on(c, "skips")) return c.redirect(`/c/${t}/schedule`);
    const v = await first<any>(c.env.DB, "SELECT * FROM visits WHERE id = ? AND customer_id = ? AND status = 'scheduled'", Number(f.visit_id), cu.id);
    if (!v) return c.redirect(`/c/${t}/schedule?err=${say("We couldn't find that visit.")}`);
    const wanted = clean(f.date, 10);
    const problem = moveProblem(seattleToday(), v.date, wanted);
    if (problem) return c.redirect(`/c/${t}/schedule?err=${say(problem)}`);
    if (await first(c.env.DB, "SELECT id FROM skip_requests WHERE visit_id = ? AND status = 'waiting'", v.id)) return c.redirect(`/c/${t}/schedule?err=${say("You already asked about this visit. We'll confirm shortly.")}`);
    await run(c.env.DB, "INSERT INTO skip_requests (customer_id, visit_id, plan_id, kind, from_date, to_date, note, status) VALUES (?,?,?, 'move', ?, ?, ?, 'waiting')", cu.id, v.id, v.plan_id, v.date, wanted, clean(f.note, 300) || null);
    await audit(c.env.DB, "move_requested", { customerId: cu.id, entity: "visit", entityId: v.id, who: "customer", detail: `${v.date} to ${wanted}` });
    return c.redirect(`/c/${t}/schedule?ok=${say("Request sent. We'll confirm the new day shortly.")}`);
  });

  // ---------------------------------------------------------------- Upgrades menu
  app.get("/c/:token/services", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token");
    const items = await all<any>(db, "SELECT * FROM price_book_items WHERE active = 1 AND show_on_portal = 1 ORDER BY category, name");
    const prop = await first<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id LIMIT 1", cu.id);
    const asked = await all<any>(db, "SELECT need FROM requests WHERE customer_id = ? AND status = 'new' AND source = 'upgrade'", cu.id);
    const isAsked = (i: any) => asked.some((a) => a.need.startsWith(`Upgrade: ${i.name}`));
    const picks = seasonalPicks(Number(seattleToday().slice(5, 7)), items);
    const cats = [...new Set(items.map((i) => i.category ?? "Other"))];
    const card = (i: any, featured = false) => {
      const e = upgradeEstimate(i, prop), b = blurbFor(i);
      return html`<div class="up ${featured ? "feat" : ""}"><div class="up-t">${i.name}</div>${b ? html`<p class="muted" style="margin:.2rem 0 .5rem">${b}</p>` : ""}
<div class="spread"><strong>${e.text}</strong>${isAsked(i) ? html`<span class="pill green">Asked ✓</span>` : html`<form method="post" action="/c/${t}/services/${i.id}"><button class="btn small ${featured ? "primary" : ""}">Ask for this</button></form>`}</div></div>`;
    };
    return customerPage(c, "Upgrades", html`${portalNav(c, t, "services")}<h1>Upgrades for your yard</h1>
<p class="muted">Tap "Ask for this" and we'll send you a firm price to approve. Nothing is charged until you say yes.</p>
${picks.length ? html`<div class="card"><h2 class="mt0">Good this time of year</h2>${picks.map((i) => card(i, true))}</div>` : ""}
${cats.map((cat) => html`<div class="card"><h2 class="mt0">${cat}</h2>${items.filter((i) => (i.category ?? "Other") === cat).map((i) => card(i))}</div>`)}
${items.length ? "" : html`<div class="card"><p class="empty mb0">Nothing to show yet.</p></div>`}
<p class="muted">Prices are estimates${prop && (prop.lawn_sqft || prop.beds_sqft) ? " worked out from the size of your yard" : ""}, before sales tax.</p>`);
  });
  app.post("/c/:token/services/:id", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token");
    const i = await first<any>(db, "SELECT * FROM price_book_items WHERE id = ? AND active = 1 AND show_on_portal = 1", Number(c.req.param("id")));
    if (!i) return c.redirect(`/c/${t}/services`);
    const prop = await first<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id LIMIT 1", cu.id);
    const ct = await first<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC LIMIT 1", cu.id);
    const need = `Upgrade: ${i.name} (${upgradeEstimate(i, prop).text.toLowerCase()})`;
    if (!(await first(db, "SELECT id FROM requests WHERE customer_id = ? AND status = 'new' AND source = 'upgrade' AND need = ?", cu.id, need)))
      await run(db, "INSERT INTO requests (customer_id, name, phone, email, address, need, photo_keys, source) VALUES (?,?,?,?,?,?, '[]', 'upgrade')", cu.id, cu.name, ct?.phone ?? null, ct?.email ?? null, prop?.address ?? null, need);
    await audit(db, "upgrade_requested", { customerId: cu.id, who: "customer", detail: i.name });
    return c.redirect(`/c/${t}/services?ok=${say(`Got it. We'll send you a price for ${i.name} to approve.`)}`);
  });

  // ---------------------------------------------------------------- Billing
  app.get("/c/:token/billing", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), today = seattleToday(), year = today.slice(0, 4);
    const invs = await all<any>(db, "SELECT * FROM invoices WHERE customer_id = ? AND status IN ('sent','paid') ORDER BY COALESCE(issue_date, created_at) DESC LIMIT 100", cu.id);
    const pays = await all<any>(db, "SELECT p.*, i.number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.customer_id = ? AND p.status = 'succeeded' ORDER BY p.id DESC LIMIT 100", cu.id);
    const bal = (i: any) => Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents);
    const open = invs.filter((i) => i.status === "sent" && bal(i) > 0);
    const balance = open.reduce((a, i) => a + bal(i), 0);
    const paidYear = pays.filter((p) => p.created_at.startsWith(year)).reduce((a, p) => a + p.amount_cents - p.refunded_cents, 0);
    const pm = on(c, "autopay") ? await first<any>(db, "SELECT * FROM payment_methods WHERE customer_id = ? AND active = 1 ORDER BY id DESC LIMIT 1", cu.id) : null;
    return customerPage(c, "Billing", html`${portalNav(c, t, "billing")}<h1>Billing</h1>
<div class="card"><div class="spread"><div><small class="muted">You owe</small><div class="big-num">${fmt(balance)}</div></div><div style="text-align:right"><small class="muted">Paid in ${year}</small><div style="font-size:1.3rem;font-weight:700">${fmt(paidYear)}</div></div></div>
${open.map((i) => html`<div class="spread" style="padding:.6rem 0;border-top:1px solid #f0ebe2"><span><a href="/c/${t}/invoice/${i.id}">${i.number}</a> ${statusPill(displayStatus(i, today))}<br><small class="muted">${i.due_date ? `due ${niceDate(i.due_date)}` : ""}</small></span>${on(c, "payments") ? html`<a class="btn primary" href="/c/${t}/invoice/${i.id}">Pay ${fmt(bal(i))}</a>` : html`<strong>${fmt(bal(i))}</strong>`}</div>`)}
${balance === 0 ? html`<p class="flash mb0" style="margin-top:.6rem">You're all paid up. Thank you!</p>` : ""}</div>
${on(c, "autopay") ? html`<div class="card"><h2 class="mt0">Autopay</h2>${cu.autopay && pm ? html`<p>✓ On, using ${pm.label}.</p><a class="btn small" href="/c/${t}/autopay">Change or turn off</a>` : html`<p>Save a card or bank account once and never think about invoices again.</p><a class="btn primary" href="/c/${t}/autopay">Set up autopay</a>`}</div>` : ""}
<div class="card"><h2 class="mt0">Invoices</h2><div class="list">${invs.map((i) => html`<a class="item" href="/c/${t}/invoice/${i.id}"><div class="spread"><span class="t">${i.number}${i.kind === "deposit" ? " (deposit)" : ""}</span><span>${fmt(i.total_cents)} ${statusPill(displayStatus(i, today))}</span></div><small class="muted">${i.issue_date ? niceDate(i.issue_date, { month: "short", day: "numeric", year: "numeric" }) : ""}</small></a>`)}</div>${invs.length ? "" : html`<p class="empty mb0">No invoices yet.</p>`}</div>
<div class="card"><h2 class="mt0">Payments and receipts</h2><div class="list">${pays.map((p) => html`<a class="item" href="/c/${t}/receipt/${p.id}"><div class="spread"><span class="t">${niceDate(p.created_at.slice(0, 10), { month: "short", day: "numeric", year: "numeric" })}</span><span>${fmt(p.amount_cents - p.refunded_cents)}</span></div><small class="muted">${p.method}${p.number ? ` · invoice ${p.number}` : ""}${p.is_test ? " · test payment" : ""} · receipt</small></a>`)}</div>${pays.length ? "" : html`<p class="empty mb0">No payments yet.</p>`}</div>`);
  });

  // ---------------------------------------------------------------- Account: their own details
  app.get("/c/:token/account", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), b = c.get("settings").brand;
    const ct = await first<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC, id LIMIT 1", cu.id);
    const props = await all<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id", cu.id);
    const refs = on(c, "reviews") ? await all<any>(db, "SELECT * FROM referrals WHERE customer_id = ? ORDER BY id DESC LIMIT 10", cu.id) : [];
    return customerPage(c, "Your details", html`${portalNav(c, t, "account")}<h1>Your details</h1>
<form class="card" method="post" action="/c/${t}/account/contact"><h2 class="mt0">How we reach you</h2><p class="muted mt0">${cu.name}</p>
<div class="form-row"><div><label for="ph">Mobile phone</label><input id="ph" name="phone" type="tel" autocomplete="tel" value="${ct?.phone ?? ""}"></div><div><label for="em">Email</label><input id="em" name="email" type="email" autocomplete="email" value="${ct?.email ?? ""}"></div></div>
${on(c, "spanish") ? html`<label for="lg">Language</label><select id="lg" name="language"><option value="en" ${cu.language !== "es" ? "selected" : ""}>English</option><option value="es" ${cu.language === "es" ? "selected" : ""}>Español</option></select>` : ""}
<p class="mb0"><button class="btn primary">Save</button></p></form>
${props.map((p) => html`<form class="card" method="post" action="/c/${t}/account/property/${p.id}"><h2 class="mt0">${p.address.split(",")[0]}</h2><p class="muted mt0">What the crew should know before they arrive.</p>
<label for="g${p.id}">Gate code</label><input id="g${p.id}" name="gate_code" autocomplete="off" placeholder="${p.gate_code ? "We have one on file. Type a new one to change it." : "None on file"}">
<label for="dg${p.id}">Pets</label><input id="dg${p.id}" name="dog" value="${p.dog ?? ""}" placeholder="e.g. Friendly lab, usually in the back yard">
<label for="pk${p.id}">Parking</label><input id="pk${p.id}" name="parking" value="${p.parking ?? ""}" placeholder="e.g. Driveway is fine">
<label for="pr${p.id}">Anything else we should know</label><textarea id="pr${p.id}" name="preferences" placeholder="e.g. Please don't blow leaves into the veggie bed">${p.preferences ?? ""}</textarea>
<p class="mb0"><button class="btn primary">Save</button></p></form>`)}
${on(c, "reviews") ? html`<form class="card" method="post" action="/c/${t}/refer"><h2 class="mt0">Know someone who'd like us?</h2><p class="muted mt0">Tell us who and we'll reach out. We'll say you sent us.</p>
<div class="form-row"><div><label for="rn">Their name</label><input id="rn" name="name" required></div><div><label for="rp">Their phone or email</label><input id="rp" name="phone" required></div></div><p class="mb0"><button class="btn primary">Send</button></p>
${refs.length ? html`<div style="margin-top:.8rem">${refs.map((r) => html`<p class="mb0">${r.referred_name} ${statusPill(r.status)}</p>`)}</div>` : ""}</form>` : ""}
<div class="card"><h2 class="mt0">Talk to us</h2><div class="row">${b.phone ? html`<a class="btn" href="tel:${b.phone}">📞 Call</a><a class="btn" href="sms:${b.phone}">💬 Text</a>` : ""}${b.email ? html`<a class="btn" href="mailto:${b.email}">✉️ Email</a>` : ""}</div></div>`);
  });
  app.post("/c/:token/account/contact", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), f = await c.req.parseBody();
    const phone = clean(f.phone, 40), email = clean(f.email, 200);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.redirect(`/c/${t}/account?err=${say("That email doesn't look right.")}`);
    if (!phone && !email) return c.redirect(`/c/${t}/account?err=${say("Please keep a phone number or an email so we can reach you.")}`);
    const ct = await first<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC, id LIMIT 1", cu.id);
    if (ct) await run(db, "UPDATE contacts SET phone = ?, email = ? WHERE id = ?", phone || null, email || null, ct.id);
    else await run(db, "INSERT INTO contacts (customer_id, name, phone, email, is_primary) VALUES (?,?,?,?,1)", cu.id, cu.name, phone || null, email || null);
    if (on(c, "spanish") && (f.language === "es" || f.language === "en")) await run(db, "UPDATE customers SET language = ? WHERE id = ?", f.language, cu.id);
    await audit(db, "contact_updated", { customerId: cu.id, who: "customer", detail: "Phone or email changed from their page" });
    return c.redirect(`/c/${t}/account?ok=Saved`);
  });
  app.post("/c/:token/account/property/:id", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), f = await c.req.parseBody();
    const p = await first<any>(db, "SELECT * FROM properties WHERE id = ? AND customer_id = ?", Number(c.req.param("id")), cu.id);
    if (!p) return c.redirect(`/c/${t}/account`);
    const gate = clean(f.gate_code, 40);
    await run(db, "UPDATE properties SET gate_code = ?, dog = ?, parking = ?, preferences = ? WHERE id = ?", gate || p.gate_code, clean(f.dog, 200) || null, clean(f.parking, 200) || null, clean(f.preferences, 1000) || null, p.id);
    await audit(db, "property_notes_updated", { customerId: cu.id, entity: "property", entityId: p.id, who: "customer", detail: `Updated from their page${gate ? " (new gate code)" : ""}` });
    return c.redirect(`/c/${t}/account?ok=${say("Saved. The crew will see this on their next visit.")}`);
  });

  // ---------------------------------------------------------------- Refer a friend
  app.post("/c/:token/refer", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), f = await c.req.parseBody();
    const name = clean(f.name, 80), reach = clean(f.phone, 120);
    if (!name || !reach) return c.redirect(`/c/${t}/account?err=${say("Please add their name and how to reach them.")}`);
    if ((await val<number>(db, "SELECT COUNT(*) FROM referrals WHERE customer_id = ? AND created_at > datetime('now','-1 day')", cu.id)) >= 5) return c.redirect(`/c/${t}/account?err=${say("That's a lot for one day. Please call us with the rest.")}`);
    await run(db, "INSERT INTO referrals (customer_id, referred_name, referred_phone, source) VALUES (?,?,?, 'customer')", cu.id, name, reach);
    await audit(db, "referral_added", { customerId: cu.id, who: "customer", detail: name });
    return c.redirect(`/c/${t}/account?ok=${say(`Thank you, ${firstName(cu.name)}! We'll reach out to ${name}.`)}`);
  });

  // ---------------------------------------------------------------- Thumbs up / down on a finished visit
  app.post("/c/:token/visit/:id/feedback", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), f = await c.req.parseBody();
    const v = await first<any>(db, "SELECT v.*, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.id = ? AND v.customer_id = ? AND v.status = 'done'", Number(c.req.param("id")), cu.id);
    if (!v) return c.redirect(`/c/${t}`);
    const up = f.r === "up", note = clean(f.note, 1000);
    if (!up && !note) return c.redirect(`/c/${t}/visit/${v.id}?err=${say("Please tell us what wasn't right so we can fix it.")}#fb`);
    await run(db, "UPDATE visits SET rating = ?, rating_note = ? WHERE id = ?", up ? 1 : -1, note || null, v.id);
    if (!up && on(c, "requests")) {
      const ct = await first<any>(db, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC LIMIT 1", cu.id);
      await run(db, "INSERT INTO requests (customer_id, name, phone, email, address, need, photo_keys, source) VALUES (?,?,?,?,?,?, '[]', 'problem')", cu.id, cu.name, ct?.phone ?? null, ct?.email ?? null, v.address, `Problem with ${v.title} on ${niceDate(v.date)}: ${note}`);
    }
    await audit(db, up ? "visit_thumbs_up" : "visit_problem", { customerId: cu.id, entity: "visit", entityId: v.id, who: "customer", detail: note.slice(0, 120) });
    return c.redirect(`/c/${t}/visit/${v.id}?ok=${say(up ? "Thanks! We'll tell the crew." : "Thank you for telling us. We'll be in touch to make it right.")}`);
  });
}
