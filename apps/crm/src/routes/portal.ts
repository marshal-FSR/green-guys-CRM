/** The customer's private page (link, no password): next visit, quotes, balance + Pay, history with photos, documents, requests. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { customerPage, plainPage, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { customerFromToken } from "../lib/links";
import { fmt, invoiceTotals, cardFeeCents } from "../lib/money";
import { seattleToday, WEEKDAYS, addDays } from "../lib/plans";
import { displayStatus, recordPayment, firstName } from "../lib/invoicing";
import { checkout, ensureStripeCustomer, setupCheckout, stripeOn, stripeMode, getSetupIntent, getPaymentMethod } from "../lib/stripe";
import { forecast, weatherIcon } from "../lib/weather";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { niceDate, on, base, x } from "./core";
import { portalNav } from "./portal-more";
import { blurbFor, planProgress, seasonalPicks, todoList, upgradeEstimate } from "../lib/portal";
import { describeMonths } from "../lib/plans";

const AUTOPAY_CONSENT = (name: string) => `I authorize ${name} to charge the card or bank account I save here for each invoice when it is approved (per visit or monthly, as my plan says). I can turn autopay off anytime on this page. Bank payments follow Nacha rules.`;

async function cust(c: C) { return customerFromToken(c.env.DB, c.req.param("token") ?? ""); }
const gone = (c: C) => { c.status(404); return plainPage(c, "Link not found", html`<div class="card"><h1>This link doesn't work</h1><p>It may have been replaced. Ask ${c.get("settings").brand.name} for a new one.</p></div>`); };

export function portalRoutes(app: Hono<AppEnv>) {
  app.get("/c/:token", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const db = c.env.DB, t = c.req.param("token"), today = seattleToday(), s = c.get("settings");
    const next = await first<any>(db, "SELECT v.*, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.customer_id = ? AND v.date >= ? AND v.status = 'scheduled' AND v.proposed = 0 ORDER BY v.date, v.position LIMIT 1", cu.id, today);
    const moved = next ? await first<any>(db, "SELECT detail FROM audit_log WHERE entity = 'visit' AND entity_id = ? AND action = 'rain_delay' ORDER BY id DESC LIMIT 1", String(next.id)) : null;
    const wx = next && on(c, "rain_check") ? (await forecast(db, next.date, 1))[0] : null;
    const quotes = on(c, "quotes") ? await all<any>(db, "SELECT * FROM quotes WHERE customer_id = ? AND status IN ('sent','opened') ORDER BY id DESC", cu.id) : [];
    const invs = on(c, "invoices") ? await all<any>(db, "SELECT * FROM invoices WHERE customer_id = ? AND status = 'sent' ORDER BY due_date", cu.id) : [];
    const balance = invs.reduce((a, i) => a + Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents), 0);
    const history = await all<any>(db, "SELECT v.*, (SELECT COUNT(*) FROM visit_photos vp WHERE vp.visit_id = v.id) AS photos FROM visits v WHERE v.customer_id = ? AND v.status = 'done' ORDER BY v.date DESC LIMIT 10", cu.id);
    const photos = on(c, "photos") && history.length ? await all<any>(db, `SELECT * FROM visit_photos WHERE visit_id IN (${history.map((h) => h.id).join(",")}) ORDER BY visit_id DESC, kind DESC LIMIT 8`) : [];
    const docs = on(c, "signing") ? await all<any>(db, "SELECT * FROM documents WHERE customer_id = ? ORDER BY id DESC", cu.id) : [];
    const renewals = on(c, "renewals") ? await val<number>(db, "SELECT COUNT(*) FROM quotes WHERE customer_id = ? AND kind = 'renewal' AND status IN ('sent','opened')", cu.id) : 0;
    const addons = on(c, "enhancements") ? await all<any>(db, "SELECT q.* FROM quotes q WHERE q.customer_id = ? AND q.kind = 'addon' AND q.status IN ('sent','opened')", cu.id) : [];
    const plan = await first<any>(db, "SELECT * FROM service_plans WHERE customer_id = ? AND status IN ('active','paused') LIMIT 1", cu.id);
    const bal = (i: any) => Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents);
    const todos = todoList(t, { invoices: on(c, "payments") ? invs.map((i) => ({ id: i.id, number: i.number, balance: bal(i), overdue: displayStatus(i, today) === "overdue" })) : [], quotes: [...quotes.filter((q) => q.kind !== "addon"), ...addons] });
    const year = today.slice(0, 4);
    const doneYear = plan ? await val<number>(db, "SELECT COUNT(*) FROM visits WHERE plan_id = ? AND status = 'done' AND date LIKE ?", plan.id, `${year}%`) : 0;
    const leftYear = plan ? await val<number>(db, "SELECT COUNT(*) FROM visits WHERE plan_id = ? AND status = 'scheduled' AND proposed = 0 AND date >= ? AND date LIKE ?", plan.id, today, `${year}%`) : 0;
    const todayVisit = await first<any>(db, "SELECT * FROM visits WHERE customer_id = ? AND date = ? AND status IN ('in_progress','done') ORDER BY id DESC LIMIT 1", cu.id, today);
    const prop = on(c, "portal_upgrades") ? await first<any>(db, "SELECT * FROM properties WHERE customer_id = ? ORDER BY id LIMIT 1", cu.id) : null;
    const picks = on(c, "portal_upgrades") ? seasonalPicks(Number(today.slice(5, 7)), await all<any>(db, "SELECT * FROM price_book_items WHERE active = 1 AND show_on_portal = 1 ORDER BY category, name"), 2) : [];
    let freq = ""; try { freq = plan ? describeMonths(JSON.parse(plan.frequency_by_month)) : ""; } catch { /* older plans */ }
    return customerPage(c, "Your page", html`${portalNav(c, t, "home")}<h1>Hi ${firstName(cu.name)}</h1>
${todos.length ? html`<div class="card todo"><h2 class="mt0">${todos.length === 1 ? "One thing needs you" : `${todos.length} things need you`}</h2>${todos.map((d) => html`<a class="todo-row" href="${d.href}"><span>${d.kind === "pay" ? "💳" : d.kind === "renew" ? "🔁" : d.kind === "addon" ? "🌱" : "✍️"} ${d.label}</span><span class="btn small primary">${d.cta}</span></a>`)}</div>` : html`<p class="allset">✓ You're all set. Nothing needs you right now.</p>`}
${todayVisit ? html`<a class="card live" href="/c/${t}/visit/${todayVisit.id}"><strong>${todayVisit.status === "done" ? "✅ We finished at your place today" : "🌿 We're at your place right now"}</strong><br><small>${todayVisit.title}${todayVisit.status === "done" ? " · See what we did" : ""}</small></a>` : ""}
<div class="card"><h2 class="mt0">Next visit</h2>${next ? html`<div class="big-num" style="font-size:1.7rem">${niceDate(next.date, { weekday: "long", month: "long", day: "numeric" })}</div><p class="mb0">${next.title} at ${next.address.split(",")[0]}${wx ? html` · ${weatherIcon(wx.code, wx.precip_in)} ${wx.hi_f != null ? `${Math.round(wx.hi_f)}°` : ""}` : ""}</p>
${moved ? html`<p class="warn" style="margin:.6rem 0 0">🌧️ Moved for rain (${moved.detail}). Nothing for you to do.</p>` : ""}` : html`<p class="muted mb0">Nothing scheduled right now.</p>`}
<p class="mb0 row" style="margin-top:.6rem">${on(c, "portal_schedule") ? html`<a href="/c/${t}/schedule">See your full schedule</a>` : ""}${on(c, "skips") && plan ? html`<a href="/c/${t}/skip">Away? Ask to skip or pause</a>` : ""}</p></div>
${plan ? html`<div class="card"><div class="spread"><h2 class="mt0 mb0">Your plan</h2>${statusPill(plan.status)}</div><p style="margin:.4rem 0"><strong>${plan.name}</strong>${freq ? html`<br><span class="muted">${freq}</span>` : ""}</p>
<p class="mb0">${plan.billing_mode === "flat_monthly" ? html`${fmt(Math.round(plan.season_total_cents / 12))} a month, the same every month` : html`${fmt(plan.price_cents)} per visit`}<br><small class="muted">${plan.status === "paused" ? `Paused${plan.paused_until ? ` until ${niceDate(plan.paused_until)}` : ""}.` : planProgress(doneYear, leftYear)}</small></p></div>` : ""}
${addons.map((a) => html`<div class="card"><h2 class="mt0">Suggested: ${a.title}</h2><p>${a.notes ?? "We noticed this during your last visit."}</p><a class="btn" href="/c/${t}/quote/${a.id}">See price</a></div>`)}
${on(c, "invoices") ? html`<div class="card"><h2 class="mt0">Balance</h2><div class="big-num">${fmt(balance)}</div>
${invs.map((i) => html`<div class="spread" style="padding:.5rem 0;border-bottom:1px solid #f0ebe2"><span>${i.number} ${statusPill(displayStatus(i, today))}<br><small class="muted">${i.due_date ? `due ${niceDate(i.due_date)}` : ""}</small></span><a class="btn primary" href="/c/${t}/invoice/${i.id}">Pay ${fmt(Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents))}</a></div>`)}
${on(c, "autopay") ? html`<p class="mb0" style="margin-top:.6rem">${cu.autopay ? html`✓ Autopay is on. <a href="/c/${t}/autopay">Manage</a>` : html`<a href="/c/${t}/autopay">Set up autopay</a> so you never have to think about it.`}</p>` : ""}<p class="mb0" style="margin-top:.4rem"><a href="/c/${t}/billing">Invoices and receipts</a></p></div>` : ""}
${renewals ? html`<div class="card"><a href="/c/${t}/renew">Your plan for next season is ready →</a></div>` : ""}
${picks.length ? html`<div class="card"><div class="spread"><h2 class="mt0 mb0">Good this time of year</h2><a href="/c/${t}/services">See all</a></div>${picks.map((i) => html`<a class="up" href="/c/${t}/services" style="display:block;text-decoration:none;color:inherit"><div class="up-t">${i.name}</div><small class="muted">${blurbFor(i)}</small><br><strong>${upgradeEstimate(i, prop).text}</strong></a>`)}</div>` : ""}
<div class="card"><h2 class="mt0">Recent visits</h2>${photos.length ? html`<div class="photos" style="margin-bottom:.6rem">${photos.map((p) => html`<a href="/c/${t}/visit/${p.visit_id}"><img src="/photo/${p.id}?t=${t}" alt="${p.kind} photo" loading="lazy"></a>`)}</div>` : ""}
<div class="list">${history.map((v) => html`<a class="item" href="/c/${t}/visit/${v.id}"><div class="t">${niceDate(v.date)} · ${v.title}</div>${v.photos ? html`<small>📷 ${v.photos} photos</small>` : ""}</a>`)}</div>${history.length ? "" : html`<p class="empty">No visits yet.</p>`}</div>
${docs.length ? html`<div class="card"><h2 class="mt0">Your documents</h2>${docs.map((d) => html`<p><a href="/c/${t}/doc/${d.id}">📄 ${d.name}</a></p>`)}</div>` : ""}
${on(c, "requests") ? html`<form class="card" method="post" action="/c/${t}/request" enctype="multipart/form-data"><h2 class="mt0">Need something done?</h2><label for="need">What do you need?</label><textarea id="need" name="need" required placeholder="e.g. The hedge by the driveway needs a trim"></textarea>
<label for="ph">Photo (optional)</label><input id="ph" type="file" name="photo" accept="image/*"><p><button class="btn primary">Send request</button></p></form>` : ""}`);
  });

  app.get("/c/:token/visit/:id", async (c) => {
    const cu = await cust(c);
    const v = cu ? await first<any>(c.env.DB, "SELECT v.*, p.address FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.id = ? AND v.customer_id = ?", Number(c.req.param("id")), cu.id) : null;
    if (!v) return gone(c);
    const t = c.req.param("token");
    const photos = await all<any>(c.env.DB, "SELECT * FROM visit_photos WHERE visit_id = ? ORDER BY kind DESC, id", v.id);
    const list = JSON.parse(v.checklist ?? "[]") as { t: string; done: boolean }[];
    return customerPage(c, v.title, html`<p><a href="/c/${t}">← Back</a></p><h1>${v.title}</h1><p class="muted">${niceDate(v.date, { weekday: "long", month: "long", day: "numeric" })} · ${v.address.split(",")[0]}</p>
${v.status === "done" ? html`<div class="card"><h2 class="mt0">What we did</h2><ul>${list.filter((i) => i.done).map((i) => html`<li>${i.t}</li>`)}</ul>${v.customer_notes ? html`<p>${v.customer_notes}</p>` : ""}</div>` : html`<p>${statusPill(v.status)}</p>`}
${photos.length ? html`<div class="card"><h2 class="mt0">Photos</h2><div class="photos">${photos.map((p) => html`<figure style="margin:0"><img src="/photo/${p.id}?t=${t}" alt="${p.kind} photo"><figcaption><small>${p.kind}</small></figcaption></figure>`)}</div></div>` : ""}
${v.status === "done" && on(c, "portal_feedback") ? html`<div class="card" id="fb"><h2 class="mt0">How did we do?</h2>${v.rating === 1 ? html`<p class="flash mb0">👍 You said it looked great. Thank you!</p>` : v.rating === -1 ? html`<p class="warn mb0">You told us something wasn't right${v.rating_note ? `: "${v.rating_note}"` : ""}. We're on it.</p>`
        : html`<form method="post" action="/c/${t}/visit/${v.id}/feedback"><button class="btn primary big" name="r" value="up">👍 Looks great</button></form>
<details style="margin-top:.6rem"><summary>Something's not right</summary><form method="post" action="/c/${t}/visit/${v.id}/feedback" style="margin-top:.5rem"><input type="hidden" name="r" value="down"><label for="fbn">What should we fix?</label><textarea id="fbn" name="note" required placeholder="e.g. Missed the strip by the fence"></textarea><p class="mb0"><button class="btn">Send to ${c.get("settings").brand.name}</button></p></form></details>`}</div>` : ""}`);
  });

  app.post("/c/:token/request", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const f = await c.req.parseBody();
    const ct = await first<any>(c.env.DB, "SELECT * FROM contacts WHERE customer_id = ? LIMIT 1", cu.id);
    const p = await first<any>(c.env.DB, "SELECT address FROM properties WHERE customer_id = ? LIMIT 1", cu.id);
    const keys: string[] = [];
    const file = f.photo as File;
    if (file && typeof file === "object" && file.size) { const k = `requests/${cu.id}-${Date.now()}`; await c.env.FILES.put(k, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || "image/jpeg" } }); keys.push(k); }
    await run(c.env.DB, "INSERT INTO requests (customer_id, name, phone, email, address, need, photo_keys, source) VALUES (?,?,?,?,?,?,?, 'customer')", cu.id, cu.name, ct?.phone ?? null, ct?.email ?? null, p?.address ?? null, String(f.need).slice(0, 2000), JSON.stringify(keys));
    await audit(c.env.DB, "work_requested", { customerId: cu.id, who: "customer", detail: String(f.need).slice(0, 120) });
    return c.redirect(`/c/${c.req.param("token")}?ok=${encodeURIComponent("Thanks! We got your request and will get back to you soon.")}`);
  });

  // --- Invoice + pay
  app.get("/c/:token/invoice/:id", async (c) => {
    const cu = await cust(c);
    const inv = cu ? await first<any>(c.env.DB, "SELECT * FROM invoices WHERE id = ? AND customer_id = ? AND status != 'draft'", Number(c.req.param("id")), cu.id) : null;
    if (!inv) return gone(c);
    const t = c.req.param("token");
    const lines = await all<any>(c.env.DB, "SELECT * FROM invoice_lines WHERE invoice_id = ?", inv.id);
    const pays = await all<any>(c.env.DB, "SELECT * FROM payments WHERE invoice_id = ? AND status = 'succeeded' ORDER BY id", inv.id);
    const tt = invoiceTotals(lines, inv.tax_rate, inv.deposit_applied_cents, inv.paid_cents);
    const mode = stripeMode(c.env);
    return customerPage(c, `Invoice ${inv.number}`, html`<p><a href="/c/${t}">← Back</a></p><div class="spread"><h1 class="mb0">${inv.kind === "deposit" ? "Deposit" : "Invoice"} ${inv.number}</h1>${statusPill(displayStatus(inv, seattleToday()))}</div>
<p class="muted">${inv.issue_date ? `Issued ${niceDate(inv.issue_date)}` : ""}${inv.due_date ? ` · due ${niceDate(inv.due_date)}` : ""}</p>
${c.req.query("paid") ? html`<div class="flash">Thanks! Your payment is being recorded. ${mode !== "simulated" ? "Bank payments take a few days to clear." : ""}</div>` : ""}
<div class="card"><table>${lines.map((l) => html`<tr><td>${l.name}${l.qty !== 1 ? ` × ${l.qty}` : ""}</td><td class="num">${fmt(Math.round(l.qty * l.unit_cents))}</td></tr>`)}
<tr><td class="right">Subtotal</td><td class="num">${fmt(tt.subtotal)}</td></tr>${tt.tax ? html`<tr><td class="right">WA sales tax (${inv.tax_rate}%)</td><td class="num">${fmt(tt.tax)}</td></tr>` : ""}
<tr><td class="right"><strong>Total</strong></td><td class="num"><strong>${fmt(tt.total)}</strong></td></tr>
${inv.deposit_applied_cents ? html`<tr><td class="right">Deposit paid</td><td class="num">−${fmt(inv.deposit_applied_cents)}</td></tr>` : ""}
${pays.map((p) => html`<tr><td class="right">Paid ${niceDate(p.created_at.slice(0, 10))} (${p.method}) · <a href="/c/${t}/receipt/${p.id}">receipt</a></td><td class="num">−${fmt(p.amount_cents - p.refunded_cents)}</td></tr>`)}
<tr><td class="right"><strong>Balance</strong></td><td class="num"><strong>${fmt(tt.balance)}</strong></td></tr></table></div>
${tt.balance > 0 && on(c, "payments") ? html`<div class="card"><form method="get" action="/c/${t}/pay/${inv.id}"><button class="btn primary big" name="kind" value="card">💳 Pay ${fmt(tt.balance)} by card</button><p></p><button class="btn big" name="kind" value="bank">🏦 Pay by bank (no fee)</button></form>
${mode === "simulated" ? html`<p class="muted" style="text-align:center;margin-bottom:0">Demo: payments here are tests. No money moves.</p>` : html`<p class="muted" style="text-align:center;margin-bottom:0">You'll pay on Stripe's secure page. We never see your card number.</p>`}</div>` : tt.balance === 0 ? html`<div class="flash">Paid in full. Thank you!</div>` : ""}`);
  });

  app.get("/c/:token/pay/:id", async (c) => {
    const cu = await cust(c);
    const inv = cu ? await first<any>(c.env.DB, "SELECT * FROM invoices WHERE id = ? AND customer_id = ? AND status = 'sent'", Number(c.req.param("id")), cu.id) : null;
    const t = c.req.param("token");
    if (!inv) return c.redirect(`/c/${t}`);
    const balance = Math.max(0, inv.total_cents - inv.paid_cents - inv.deposit_applied_cents);
    const kind = c.req.query("kind") === "bank" ? "bank" : "card";
    const fee = kind === "card" ? cardFeeCents(balance, on(c, "card_fee")) : 0;
    if (stripeOn(c.env)) {
      const ct = await first<any>(c.env.DB, "SELECT email FROM contacts WHERE customer_id = ? LIMIT 1", cu.id);
      const sc = await ensureStripeCustomer(c.env, cu.stripe_customer_id, cu.name, ct?.email ?? null);
      if (sc !== cu.stripe_customer_id) await run(c.env.DB, "UPDATE customers SET stripe_customer_id = ? WHERE id = ?", sc, cu.id);
      const s = await checkout(c.env, { amountCents: balance + fee, label: `${c.get("settings").brand.name} ${inv.number}${fee ? " (incl. card fee)" : ""}`, customerId: sc, invoiceId: inv.id, successUrl: `${base(c)}/c/${t}/invoice/${inv.id}?paid=1`, cancelUrl: `${base(c)}/c/${t}/invoice/${inv.id}` });
      return c.redirect(s.url);
    }
    return customerPage(c, "Test payment", html`<p><a href="/c/${t}/invoice/${inv.id}">← Back</a></p><h1>Pay ${fmt(balance + fee)}</h1>
<div class="warn"><strong>Test payment: no money moved.</strong> This demo isn't connected to Stripe yet, so this button records a pretend payment to show how it works.</div>
<form class="card" method="post" action="/c/${t}/pay/${inv.id}"><input type="hidden" name="kind" value="${kind}"><p>${kind === "card" ? "Test card: 4242 4242 4242 4242" : "Test bank account: ending 6789"}</p>${fee ? html`<p class="muted">Includes card fee ${fmt(fee)}</p>` : ""}<button class="btn primary big">Pay ${fmt(balance + fee)} (test)</button></form>`);
  });
  app.post("/c/:token/pay/:id", async (c) => {
    const cu = await cust(c);
    const inv = cu ? await first<any>(c.env.DB, "SELECT * FROM invoices WHERE id = ? AND customer_id = ? AND status = 'sent'", Number(c.req.param("id")), cu.id) : null;
    const t = c.req.param("token");
    if (!inv || stripeOn(c.env)) return c.redirect(`/c/${t}`);
    const f = await c.req.parseBody();
    const balance = Math.max(0, inv.total_cents - inv.paid_cents - inv.deposit_applied_cents);
    if (balance <= 0) return c.redirect(`/c/${t}/invoice/${inv.id}`);
    const pid = await recordPayment(x(c), { invoiceId: inv.id, amountCents: balance, method: f.kind === "bank" ? "bank" : "card", isTest: true, note: "Test payment: no money moved" });
    if (inv.kind === "deposit" && inv.job_id) await run(c.env.DB, "UPDATE jobs SET status = 'scheduled' WHERE id = ?", inv.job_id);
    return c.redirect(`/c/${t}/receipt/${pid}?ok=${encodeURIComponent("Paid (test payment: no money moved). Thank you!")}`);
  });

  app.get("/c/:token/receipt/:id", async (c) => {
    const cu = await cust(c);
    const p = cu ? await first<any>(c.env.DB, "SELECT p.*, i.number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.id = ? AND p.customer_id = ?", Number(c.req.param("id")), cu.id) : null;
    if (!p) return gone(c);
    const t = c.req.param("token");
    if (c.req.query("pdf")) {
      const b = c.get("settings").brand;
      const doc = await PDFDocument.create();
      const pg = doc.addPage([400, 300]);
      const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
      let y = 260;
      const line = (s: string, b2 = false, size = 11) => { pg.drawText(s.replace(/[^\x20-\x7E]/g, ""), { x: 30, y, size, font: b2 ? bold : font, color: b2 ? rgb(0.12, 0.37, 0.23) : rgb(0.1, 0.1, 0.1) }); y -= size + 9; };
      line(b.name, true, 18); line(`${b.phone} | ${b.email} | WA reg. ${b.lni}`, false, 8); y -= 8;
      line("Receipt", true, 14); line(`Received from: ${cu.name}`); line(`Amount: ${fmt(p.amount_cents)}`); line(`For: invoice ${p.number ?? ""}`); line(`Paid: ${p.created_at} by ${p.method}`);
      if (p.is_test) line("Test payment: no money moved", true);
      return c.body(new Uint8Array(await doc.save()), 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="receipt-${p.id}.pdf"` });
    }
    return customerPage(c, "Receipt", html`<h1>Receipt</h1><div class="card" style="text-align:center"><div style="font-size:3rem">✅</div><div class="big-num">${fmt(p.amount_cents)}</div><p>Paid ${niceDate(p.created_at.slice(0, 10))} by ${p.method} for invoice ${p.number ?? ""}</p>
${p.is_test ? html`<p class="warn">Test payment: no money moved.</p>` : ""}<p><a class="btn" href="/c/${t}/receipt/${p.id}?pdf=1">Download receipt (PDF)</a></p></div><p><a href="/c/${t}">← Back to your page</a></p>`);
  });

  // --- Autopay
  app.get("/c/:token/autopay", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const t = c.req.param("token");
    const pm = await first<any>(c.env.DB, "SELECT * FROM payment_methods WHERE customer_id = ? AND active = 1 ORDER BY id DESC LIMIT 1", cu.id);
    const name = c.get("settings").brand.name;
    return customerPage(c, "Autopay", html`<p><a href="/c/${t}">← Back</a></p><h1>Autopay</h1>
${cu.autopay && pm ? html`<div class="card"><p class="flash">✓ Autopay is on with ${pm.label}.</p><p class="muted">We charge it when each invoice is approved. You'll get a receipt every time.</p>
<form method="post" action="/c/${t}/autopay/off"><button class="btn danger big">Turn autopay off</button></form></div>`
      : html`<form class="card" method="post" action="/c/${t}/autopay/on"><p>Save a card or bank account and we'll charge it for each ${"visit or month"} after we approve the invoice. Turn it off anytime here.</p>
<label class="check" style="align-items:flex-start"><input type="checkbox" name="consent" value="1" required style="margin-top:.3rem"> <span>${AUTOPAY_CONSENT(name)}</span></label>
<p><button class="btn primary big" name="kind" value="card">💳 Save a card</button></p><p><button class="btn big" name="kind" value="bank">🏦 Save a bank account</button></p>
${stripeOn(c.env) ? html`<p class="muted">You'll enter details on Stripe's secure page.</p>` : html`<p class="muted">Demo: this saves a test card. No money moves.</p>`}</form>`}`);
  });
  app.post("/c/:token/autopay/on", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const t = c.req.param("token");
    const f = await c.req.parseBody();
    if (f.consent !== "1") return c.redirect(`/c/${t}/autopay?err=${encodeURIComponent("Please tick the box to agree.")}`);
    if (stripeOn(c.env)) {
      const ct = await first<any>(c.env.DB, "SELECT email FROM contacts WHERE customer_id = ? LIMIT 1", cu.id);
      const sc = await ensureStripeCustomer(c.env, cu.stripe_customer_id, cu.name, ct?.email ?? null);
      if (sc !== cu.stripe_customer_id) await run(c.env.DB, "UPDATE customers SET stripe_customer_id = ? WHERE id = ?", sc, cu.id);
      const s = await setupCheckout(c.env, { customerId: sc, crmCustomerId: cu.id, successUrl: `${base(c)}/c/${t}/autopay/done?session={CHECKOUT_SESSION_ID}`, cancelUrl: `${base(c)}/c/${t}/autopay` });
      return c.redirect(s.url);
    }
    await savePm(c, cu.id, null, f.kind === "bank" ? "bank" : "card", f.kind === "bank" ? "Test bank account ending 6789" : "Test Visa ending 4242");
    return c.redirect(`/c/${t}/autopay?ok=${encodeURIComponent("Autopay is on (test card: no money moves).")}`);
  });
  app.get("/c/:token/autopay/done", async (c) => {
    const cu = await cust(c);
    if (!cu || !stripeOn(c.env)) return gone(c);
    const t = c.req.param("token");
    try {
      const r = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(c.req.query("session") ?? "")}`, { headers: { authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}` } });
      const sess: any = await r.json();
      const si = await getSetupIntent(c.env, sess.setup_intent);
      const pm = await getPaymentMethod(c.env, si.payment_method);
      const label = pm.card ? `${pm.card.brand} ending ${pm.card.last4}` : pm.us_bank_account ? `${pm.us_bank_account.bank_name ?? "Bank"} ending ${pm.us_bank_account.last4}` : "Saved payment method";
      await savePm(c, cu.id, pm.id, pm.card ? "card" : "bank", label);
      return c.redirect(`/c/${t}/autopay?ok=Autopay+is+on`);
    } catch { return c.redirect(`/c/${t}/autopay?err=${encodeURIComponent("We couldn't confirm that with Stripe. Please try again.")}`); }
  });
  app.post("/c/:token/autopay/off", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    await run(c.env.DB, "UPDATE customers SET autopay = 0 WHERE id = ?", cu.id);
    await run(c.env.DB, "UPDATE payment_methods SET active = 0 WHERE customer_id = ?", cu.id);
    await audit(c.env.DB, "autopay_off", { customerId: cu.id, who: "customer" });
    return c.redirect(`/c/${c.req.param("token")}/autopay?ok=Autopay+is+off`);
  });

  // --- Skip or pause (owner approves)
  app.get("/c/:token/skip", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const t = c.req.param("token");
    const visits = await all<any>(c.env.DB, "SELECT * FROM visits WHERE customer_id = ? AND date >= ? AND status = 'scheduled' AND plan_id IS NOT NULL AND proposed = 0 ORDER BY date LIMIT 8", cu.id, addDays(seattleToday(), 1));
    const pending = await all<any>(c.env.DB, "SELECT * FROM skip_requests WHERE customer_id = ? ORDER BY id DESC LIMIT 5", cu.id);
    return customerPage(c, "Skip or pause", html`<p><a href="/c/${t}">← Back</a></p><h1>Skip a visit or pause</h1>
${pending.length ? html`<div class="card"><h2 class="mt0">Your requests</h2>${pending.map((p) => html`<p>${p.kind === "pause" ? "Pause" : p.kind === "move" ? "Move" : "Skip"} ${p.from_date ? niceDate(p.from_date) : ""}${p.to_date && p.to_date !== p.from_date ? ` to ${niceDate(p.to_date)}` : ""} ${statusPill(p.status)}</p>`)}</div>` : ""}
<div class="card"><h2 class="mt0">Skip one visit</h2>${visits.length ? html`<div class="list">${visits.map((v) => html`<form method="post" action="/c/${t}/skip" class="spread item"><span>${niceDate(v.date, { weekday: "long", month: "short", day: "numeric" })}</span><input type="hidden" name="visit_id" value="${v.id}"><button class="btn small">Ask to skip</button></form>`)}</div>` : html`<p class="muted">No upcoming plan visits.</p>`}
<p class="muted mb0">Skipped visits aren't billed on per-visit plans.</p></div>
<form class="card" method="post" action="/c/${t}/skip"><h2 class="mt0">Pause while you're away</h2><input type="hidden" name="kind" value="pause"><div class="form-row"><div><label>From</label><input type="date" name="from" required></div><div><label>Back on</label><input type="date" name="to" required></div></div><label>Note (optional)</label><input name="note"><p><button class="btn primary">Ask to pause</button></p></form>`);
  });
  app.post("/c/:token/skip", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const f = await c.req.parseBody();
    if (f.visit_id) {
      const v = await first<any>(c.env.DB, "SELECT * FROM visits WHERE id = ? AND customer_id = ?", Number(f.visit_id), cu.id);
      if (v) { await run(c.env.DB, "INSERT INTO skip_requests (customer_id, visit_id, plan_id, kind, from_date, to_date, status) VALUES (?,?,?, 'skip', ?, ?, 'waiting')", cu.id, v.id, v.plan_id, v.date, v.date); await run(c.env.DB, "UPDATE visits SET skip_requested = 1 WHERE id = ?", v.id); }
    } else {
      await run(c.env.DB, "INSERT INTO skip_requests (customer_id, kind, from_date, to_date, note, status) VALUES (?, 'pause', ?, ?, ?, 'waiting')", cu.id, String(f.from), String(f.to), String(f.note ?? "") || null);
    }
    await audit(c.env.DB, "skip_requested", { customerId: cu.id, who: "customer" });
    return c.redirect(`/c/${c.req.param("token")}/${f.back === "schedule" ? "schedule" : "skip"}?ok=${encodeURIComponent("Request sent. We'll confirm shortly.")}`);
  });

  // --- Renew: next season's plan, accepted with the built-in signing
  app.get("/c/:token/renew", async (c) => {
    const cu = await cust(c);
    if (!cu) return gone(c);
    const t = c.req.param("token");
    const qs = await all<any>(c.env.DB, "SELECT q.*, sp.price_cents AS old_price, sp.renewal_price_cents FROM quotes q JOIN service_plans sp ON sp.id = q.plan_id WHERE q.customer_id = ? AND q.kind = 'renewal' ORDER BY q.id DESC", cu.id);
    return customerPage(c, "Next season", html`<p><a href="/c/${t}">← Back</a></p><h1>Next season</h1>${qs.length ? qs.map((q) => html`<div class="card"><h2 class="mt0">${q.title}</h2><p>This season: ${fmt(q.old_price)} per visit · Next season: <strong>${fmt(q.renewal_price_cents)}</strong> per visit</p>
${q.status === "signed" ? html`<p class="flash mb0">✓ Accepted. Thank you!</p>` : html`<a class="btn primary big" href="/c/${t}/quote/${q.id}">Review and accept</a>`}</div>`) : html`<p class="muted">Nothing to renew right now.</p>`}`);
  });
}

async function savePm(c: C, customerId: number, stripeId: string | null, kind: string, label: string) {
  await run(c.env.DB, "UPDATE payment_methods SET active = 0 WHERE customer_id = ?", customerId);
  await run(c.env.DB, "INSERT INTO payment_methods (customer_id, stripe_pm_id, kind, label, consent_text, consent_at, active) VALUES (?,?,?,?,?, datetime('now'), 1)", customerId, stripeId, kind, label, AUTOPAY_CONSENT(c.get("settings").brand.name));
  await run(c.env.DB, "UPDATE customers SET autopay = 1 WHERE id = ?", customerId);
  await audit(c.env.DB, "autopay_on", { customerId, who: "customer", detail: label });
}

export { WEEKDAYS };
