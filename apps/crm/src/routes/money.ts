/** Invoices, payments and the Stripe webhook. Drafts wait for the owner's OK; he approves every dollar. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, back, statusPill, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { fmt, invoiceTotals, parseDollars } from "../lib/money";
import { seattleToday } from "../lib/plans";
import { approveAndSend, displayStatus, recalc, recordPayment, monthlyRollups, firstName, createInvoice } from "../lib/invoicing";
import { customerToken } from "../lib/links";
import { queueMessage } from "../lib/messages";
import { refund, stripeMode, stripeOn, verifyStripe } from "../lib/stripe";
import { toolbar, orderBy } from "../ui/list";
import { niceDate, on, base, x } from "./core";

export function moneyRoutes(app: Hono<AppEnv>) {
  app.get("/invoices", async (c) => {
    const today = seattleToday();
    const st = c.req.query("status") ?? "", qs = c.req.query("q") ?? "";
    const sort = orderBy(c, { due: "i.due_date IS NULL, i.due_date", newest: "i.id DESC", amount: "i.total_cents DESC", customer: "c.name" }, "newest");
    const rows = await all<any>(c.env.DB, `SELECT i.*, c.name, c.autopay FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE (? = '' OR c.name LIKE ? OR i.number LIKE ?) ORDER BY ${sort} LIMIT 500`, qs, `%${qs}%`, `%${qs}%`);
    const list = rows.filter((i) => !st || displayStatus(i, today) === st);
    const sum = (s: string) => rows.filter((i) => displayStatus(i, today) === s).reduce((a, i) => a + Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents), 0);
    const drafts = rows.filter((i) => i.status === "draft");
    return page(c, w(c, "Invoices"), html`<div class="spread"><h1>${w(c, "Invoices")}</h1>${on(c, "flat_monthly") ? html`<form method="post" action="/invoices/rollup"><button class="btn">Make this month's plan invoices</button></form>` : ""}</div>
<div class="stats card"><a href="?status=draft"><div class="stat">${drafts.length}</div><div class="stat-label">Drafts to approve</div></a><a href="?status=due"><div class="stat">${fmt(sum("due"), { whole: true })}</div><div class="stat-label">Due</div></a><a href="?status=overdue"><div class="stat" style="color:#a33b25">${fmt(sum("overdue"), { whole: true })}</div><div class="stat-label">Overdue</div></a><a href="?status=paid"><div class="stat">${rows.filter((i) => i.status === "paid").length}</div><div class="stat-label">Paid</div></a></div>
<nav class="tabs">${[["", "All"], ["draft", "Drafts"], ["due", "Due"], ["overdue", "Overdue"], ["paid", "Paid"]].map(([k, l]) => html`<a href="?status=${k}" class="${st === k ? "on" : ""}">${l}</a>`)}</nav>
${await toolbar(c, { page: "invoices", placeholder: "Customer or invoice number", sorts: [["newest", "Newest"], ["due", "Due date"], ["amount", "Amount"], ["customer", "Customer"]] })}
<form method="post" action="/invoices/bulk" class="card"><div class="row" style="margin-bottom:.6rem"><button class="btn primary small" name="do" value="send">Approve + send checked</button><button class="btn small" name="do" value="remind">Remind checked</button><label class="check" style="margin:0"><input type="checkbox" onclick="document.querySelectorAll('.pick').forEach(function(b){b.checked=this.checked}.bind(this))"> All</label></div>
<table><thead><tr><th></th><th>Invoice</th><th class="hide-phone">Customer</th><th>Status</th><th class="num">Owed</th></tr></thead><tbody>
${list.map((i) => html`<tr><td><input type="checkbox" class="pick" name="ids" value="${i.id}" aria-label="Select ${i.number}"></td><td><a href="/invoices/${i.id}"><strong>${i.number}</strong></a><br><small>${i.kind.replace("_", " ")}${i.period ? ` · ${i.period}` : ""}${i.due_date ? ` · due ${niceDate(i.due_date)}` : ""}</small><div class="hide-wide"><small>${i.name}</small></div></td>
<td class="hide-phone">${i.name}${i.autopay ? html` <span class="pill green">autopay</span>` : ""}</td><td>${statusPill(displayStatus(i, today))}</td><td class="num">${fmt(i.status === "paid" ? 0 : Math.max(0, i.total_cents - i.paid_cents - i.deposit_applied_cents))}<br><small class="muted">of ${fmt(i.total_cents)}</small></td></tr>`)}</tbody></table>
${list.length ? "" : html`<p class="empty">No invoices here.</p>`}</form>`, { active: "invoices" });
  });

  app.post("/invoices/bulk", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const ids = ([] as unknown[]).concat(f.ids ?? []).map(Number).filter(Boolean);
    let n = 0;
    for (const id of ids) {
      if (f.do === "send") { if ((await approveAndSend(x(c), id, base(c))).sent) n++; }
      else if (await remind(c, id)) n++;
    }
    return c.redirect(`/invoices?ok=${encodeURIComponent(`${f.do === "send" ? "Approved and sent" : "Reminded"}: ${n}${c.get("demo") ? " (demo: messages wait in the outbox)" : ""}`)}`);
  });
  app.post("/invoices/rollup", async (c) => {
    const n = await monthlyRollups(c.env.DB, seattleToday(), c.get("settings").business.taxFallbackPct);
    return c.redirect(`/invoices?status=draft&ok=${encodeURIComponent(`${n} flat-monthly invoice${n === 1 ? "" : "s"} drafted for this month. Finished per-visit work is already on drafts.`)}`);
  });

  app.get("/invoices/:id", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const inv = await first<any>(db, "SELECT i.*, c.name, c.autopay FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?", id);
    if (!inv) return c.notFound();
    const lines = await all<any>(db, "SELECT * FROM invoice_lines WHERE invoice_id = ?", id);
    const pays = await all<any>(db, "SELECT * FROM payments WHERE invoice_id = ? ORDER BY id", id);
    const t = invoiceTotals(lines, inv.tax_rate, inv.deposit_applied_cents, inv.paid_cents);
    const today = seattleToday();
    const link = `${base(c)}/c/${await customerToken(db, inv.customer_id)}/invoice/${id}`;
    const draft = inv.status === "draft";
    return page(c, inv.number, html`${back("/invoices", w(c, "Invoices"))}<div class="spread"><h1 class="mb0">${inv.number}</h1>${statusPill(displayStatus(inv, today))}</div>
<p class="muted"><a href="/customers/${inv.customer_id}">${inv.name}</a> · ${inv.kind.replace("_", " ")}${inv.period ? ` · ${inv.period}` : ""}${inv.due_date ? ` · due ${niceDate(inv.due_date)}` : ""}${inv.autopay ? " · autopay customer" : ""}</p>
<div class="card"><table><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Each</th><th class="num">Total</th>${draft ? html`<th></th>` : ""}</tr></thead><tbody>
${lines.map((l) => html`<tr><td>${l.name}${l.taxable ? "" : html` <small class="muted">(not taxed)</small>`}</td><td class="num">${l.qty}</td><td class="num">${fmt(l.unit_cents)}</td><td class="num">${fmt(Math.round(l.qty * l.unit_cents))}</td>${draft ? html`<td><form method="post" action="/invoices/${id}/line/${l.id}/remove"><button class="btn small" aria-label="Remove line">✕</button></form></td>` : ""}</tr>`)}
<tr><td colspan="3" class="right">Subtotal</td><td class="num">${fmt(t.subtotal)}</td></tr>
${on(c, "wa_tax") || t.tax ? html`<tr><td colspan="3" class="right">WA sales tax ${inv.tax_rate}% (on ${fmt(t.taxable)})</td><td class="num">${fmt(t.tax)}</td></tr>` : ""}
<tr><td colspan="3" class="right"><strong>Total</strong></td><td class="num"><strong>${fmt(t.total)}</strong></td></tr>
${inv.deposit_applied_cents ? html`<tr><td colspan="3" class="right">Deposit applied</td><td class="num">−${fmt(inv.deposit_applied_cents)}</td></tr>` : ""}
${pays.map((p) => html`<tr><td colspan="3" class="right">${p.status === "failed" ? html`<span style="color:#a33b25">Failed ${p.method}: ${p.failure}</span>` : `Paid ${niceDate(p.created_at.slice(0, 10))} · ${p.method}${p.is_test ? " (test: no money moved)" : ""}${p.refunded_cents ? ` · refunded ${fmt(p.refunded_cents)}` : ""}`}</td><td class="num">${p.status === "succeeded" ? `−${fmt(p.amount_cents - p.refunded_cents)}` : ""}</td></tr>`)}
<tr><td colspan="3" class="right"><strong>Balance</strong></td><td class="num"><strong>${fmt(t.balance)}</strong></td></tr></tbody></table>
${draft ? html`<form method="post" action="/invoices/${id}/line" class="form-row three" style="margin-top:.8rem"><input name="name" placeholder="Add a line: e.g. Extra leaf haul" required><input name="amount" placeholder="$ amount" inputmode="decimal" required><div class="row"><label class="check" style="margin:0"><input type="checkbox" name="taxable" value="1" checked> Taxed</label><button class="btn small">Add</button></div></form>` : ""}</div>
<div class="card"><div class="row">
${draft ? html`<form method="post" action="/invoices/${id}/send"><button class="btn primary">✓ Approve and send${inv.autopay ? " (charges autopay)" : ""}</button></form>` : ""}
${inv.status === "sent" ? html`<form method="post" action="/invoices/${id}/remind"><button class="btn">Send reminder</button></form>` : ""}
${inv.status === "sent" ? html`<details><summary class="btn">Record cash / check</summary><form method="post" action="/invoices/${id}/record" class="card" style="margin-top:.5rem"><label>Amount</label><input name="amount" value="${(t.balance / 100).toFixed(2)}" inputmode="decimal"><label>How</label><select name="method"><option>check</option><option>cash</option><option>Zelle / Venmo</option></select><label>Note (check #)</label><input name="note"><p><button class="btn primary">Record payment</button></p></form></details>` : ""}
${!draft ? html`<a class="btn" href="#" data-copy="${link}">Copy pay link</a><a class="btn" href="${link}" target="_blank" rel="noopener">Customer view</a>` : ""}
${inv.status !== "paid" && inv.status !== "void" ? html`<form method="post" action="/invoices/${id}/void"><button class="btn danger">Void</button></form>` : ""}</div></div>
${pays.some((p) => p.status === "succeeded" && p.amount_cents > p.refunded_cents) ? html`<div class="card"><h2>Refund</h2>${pays.filter((p) => p.status === "succeeded" && p.amount_cents > p.refunded_cents).map((p) => html`<form method="post" action="/payments/${p.id}/refund" class="row"><span>${fmt(p.amount_cents - p.refunded_cents)} by ${p.method}</span><input name="amount" value="${((p.amount_cents - p.refunded_cents) / 100).toFixed(2)}" style="width:8rem" inputmode="decimal" aria-label="Refund amount"><button class="btn danger small">Refund</button></form>`)}<p class="muted">${stripeOn(c.env) ? "Card and bank payments are refunded through Stripe." : "Demo: refunds of test payments are recorded only."} Cash and check refunds are just recorded.</p></div>` : ""}`, { active: "invoices" });
  });

  app.post("/invoices/:id/line", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const cents = parseDollars(String(f.amount));
    if (cents == null) return c.redirect(`/invoices/${id}?err=Amount+not+understood`);
    await run(c.env.DB, "INSERT INTO invoice_lines (invoice_id, name, qty, unit_cents, taxable) SELECT ?, ?, 1, ?, ? WHERE EXISTS (SELECT 1 FROM invoices WHERE id = ? AND status = 'draft')", id, String(f.name), cents, f.taxable === "1" ? 1 : 0, id);
    await recalc(c.env.DB, id);
    return c.redirect(`/invoices/${id}`);
  });
  app.post("/invoices/:id/line/:lid/remove", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE visits SET invoice_id = NULL WHERE id = (SELECT visit_id FROM invoice_lines WHERE id = ?)", Number(c.req.param("lid")));
    await run(c.env.DB, "DELETE FROM invoice_lines WHERE id = ? AND invoice_id IN (SELECT id FROM invoices WHERE id = ? AND status = 'draft')", Number(c.req.param("lid")), id);
    await recalc(c.env.DB, id);
    return c.redirect(`/invoices/${id}`);
  });
  app.post("/invoices/:id/send", async (c) => {
    const id = Number(c.req.param("id"));
    const r = await approveAndSend(x(c), id, base(c));
    const msg = r.autopay === "paid" ? "Approved. Autopay charged it." : r.autopay === "failed" ? "Approved, but autopay failed. The customer got a retry link." : c.get("demo") ? "Approved and sent to the outbox (demo: not delivered)" : "Approved and sent";
    return c.redirect(`/invoices/${id}?ok=${encodeURIComponent(msg)}`);
  });
  app.post("/invoices/:id/remind", async (c) => { await remind(c, Number(c.req.param("id"))); return c.redirect(`/invoices/${c.req.param("id")}?ok=Reminder+queued`); });
  app.post("/invoices/:id/record", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const cents = parseDollars(String(f.amount));
    if (!cents || cents <= 0) return c.redirect(`/invoices/${id}?err=Amount+not+understood`);
    await recordPayment(x(c), { invoiceId: id, amountCents: cents, method: String(f.method), note: String(f.note ?? "") || null });
    return c.redirect(`/invoices/${id}?ok=Payment+recorded`);
  });
  app.post("/invoices/:id/void", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE invoices SET status = 'void' WHERE id = ? AND status != 'paid'", id);
    await run(c.env.DB, "UPDATE visits SET invoice_id = NULL WHERE invoice_id = ?", id);
    const inv = await first<any>(c.env.DB, "SELECT customer_id, number FROM invoices WHERE id = ?", id);
    await audit(c.env.DB, "invoice_voided", { customerId: inv?.customer_id, entity: "invoice", entityId: id, detail: inv?.number });
    return c.redirect(`/invoices/${id}?ok=Voided`);
  });

  // --- Payments
  app.get("/payments", async (c) => {
    const db = c.env.DB;
    const rows = await all<any>(db, "SELECT p.*, c.name, i.number, i.status AS inv_status FROM payments p JOIN customers c ON c.id = p.customer_id LEFT JOIN invoices i ON i.id = p.invoice_id ORDER BY p.id DESC LIMIT 300");
    const failed = rows.filter((p) => p.status === "failed" && p.inv_status === "sent");
    const autopay = on(c, "autopay") ? await all<any>(db, "SELECT c.id, c.name, pm.label FROM customers c JOIN payment_methods pm ON pm.customer_id = c.id AND pm.active = 1 WHERE c.autopay = 1 ORDER BY c.name") : [];
    const month = seattleToday().slice(0, 7);
    const inMonth = rows.filter((p) => p.status === "succeeded" && p.created_at.slice(0, 7) === month);
    const total = inMonth.reduce((a, p) => a + p.amount_cents - p.refunded_cents, 0);
    const online = inMonth.filter((p) => /card|bank|autopay/.test(p.method)).reduce((a, p) => a + p.amount_cents - p.refunded_cents, 0);
    const mode = stripeMode(c.env);
    return page(c, w(c, "Payments"), html`<h1>${w(c, "Payments")}</h1>
${mode === "simulated" ? html`<div class="warn">Stripe isn't connected yet, so card and bank payments are clearly labeled tests (no money moves). Connect it in <a href="/settings/connections">Connections</a>.</div>` : mode === "test" ? html`<div class="warn">Stripe is in test mode.</div>` : ""}
${failed.length ? html`<div class="card" style="border-color:#f1b8ab"><h2>⚠️ Failed autopay</h2>${failed.map((p) => html`<div class="spread item"><span><strong>${p.name}</strong> · ${fmt(p.amount_cents)} · ${p.failure}</span><form method="post" action="/payments/${p.id}/retry"><button class="btn small primary">Send retry link</button></form></div>`)}</div>` : ""}
<div class="card"><h2>Payouts this month</h2><div class="stats"><div><div class="stat">${fmt(total, { whole: true })}</div><div class="stat-label">Received</div></div><div><div class="stat">${fmt(online, { whole: true })}</div><div class="stat-label">Online (Stripe pays out in about 2 business days)</div></div></div></div>
${on(c, "autopay") ? html`<div class="card"><h2>Autopay customers (${autopay.length})</h2>${autopay.length ? html`<div class="list">${autopay.map((a) => html`<a class="item" href="/customers/${a.id}"><span class="t">${a.name}</span> <small>${a.label}</small></a>`)}</div>` : html`<p class="muted">None yet. Customers turn it on from their page.</p>`}</div>` : ""}
<div class="card"><h2>All payments</h2><table><thead><tr><th>When</th><th>Customer</th><th class="hide-phone">How</th><th class="num">Amount</th></tr></thead><tbody>${rows.map((p) => html`<tr><td>${niceDate(p.created_at.slice(0, 10))}</td><td>${p.name}<br><small><a href="/invoices/${p.invoice_id}">${p.number ?? ""}</a> ${p.status !== "succeeded" ? statusPill(p.status) : ""}${p.is_test ? html` <span class="pill gray">test</span>` : ""}</small></td><td class="hide-phone">${p.method}</td><td class="num">${fmt(p.amount_cents)}${p.refunded_cents ? html`<br><small>refunded ${fmt(p.refunded_cents)}</small>` : ""}</td></tr>`)}</tbody></table></div>`, { active: "payments" });
  });
  app.post("/payments/:id/retry", async (c) => {
    const p = await first<any>(c.env.DB, "SELECT p.*, c.name FROM payments p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?", Number(c.req.param("id")));
    if (!p) return c.notFound();
    const link = `${base(c)}/c/${await customerToken(c.env.DB, p.customer_id)}/invoice/${p.invoice_id}`;
    await queueMessage(x(c), { customerId: p.customer_id, template: "autopay_failed", vars: { first: firstName(p.name), amount: fmt(p.amount_cents), link } });
    await audit(c.env.DB, "retry_link_sent", { customerId: p.customer_id, entity: "invoice", entityId: p.invoice_id });
    return c.redirect(`/payments?ok=${encodeURIComponent("Retry link queued for " + p.name)}`);
  });
  app.post("/payments/:id/refund", async (c) => {
    const p = await first<any>(c.env.DB, "SELECT * FROM payments WHERE id = ?", Number(c.req.param("id")));
    const f = await c.req.parseBody();
    const cents = parseDollars(String(f.amount));
    if (!p || !cents || cents <= 0 || cents > p.amount_cents - p.refunded_cents) return c.redirect(`/invoices/${p?.invoice_id}?err=Refund+amount+not+valid`);
    if (p.stripe_id && stripeOn(c.env)) {
      try { await refund(c.env, p.stripe_id, cents); } catch (e: any) { return c.redirect(`/invoices/${p.invoice_id}?err=${encodeURIComponent("Stripe refused: " + e.message)}`); }
    }
    await run(c.env.DB, "UPDATE payments SET refunded_cents = refunded_cents + ? WHERE id = ?", cents, p.id);
    if (p.invoice_id) await recalc(c.env.DB, p.invoice_id);
    await audit(c.env.DB, "refund", { customerId: p.customer_id, entity: "invoice", entityId: p.invoice_id, detail: `${fmt(cents)}${p.is_test ? " (test)" : ""}` });
    return c.redirect(`/invoices/${p.invoice_id}?ok=Refund+recorded`);
  });

  // --- Stripe webhook: verified, records payments, failures and refunds
  app.post("/stripe/webhook", async (c) => {
    const body = await c.req.text();
    if (!c.env.STRIPE_WEBHOOK_SECRET || !(await verifyStripe(c.env.STRIPE_WEBHOOK_SECRET, body, c.req.header("stripe-signature")))) return c.text("bad signature", 400);
    const ev = JSON.parse(body);
    const o = ev.data?.object ?? {};
    const ctx = x(c);
    if (ev.type === "checkout.session.completed" && o.mode === "payment" && o.payment_status === "paid" && o.metadata?.invoice_id) {
      await recordPayment(ctx, { invoiceId: Number(o.metadata.invoice_id), amountCents: o.amount_total, method: (o.payment_method_types ?? []).includes("us_bank_account") && o.payment_method_types.length === 1 ? "bank" : "card", stripeId: o.payment_intent });
    } else if (ev.type === "checkout.session.async_payment_succeeded" && o.metadata?.invoice_id) {
      await recordPayment(ctx, { invoiceId: Number(o.metadata.invoice_id), amountCents: o.amount_total, method: "bank", stripeId: o.payment_intent });
    } else if (ev.type === "payment_intent.succeeded" && o.metadata?.autopay === "1" && o.metadata?.invoice_id) {
      await recordPayment(ctx, { invoiceId: Number(o.metadata.invoice_id), amountCents: o.amount_received, method: "autopay", stripeId: o.id });
    } else if ((ev.type === "payment_intent.payment_failed" || ev.type === "checkout.session.async_payment_failed") && (o.metadata?.invoice_id)) {
      const inv = await first<any>(c.env.DB, "SELECT * FROM invoices WHERE id = ?", Number(o.metadata.invoice_id));
      if (inv) {
        await run(c.env.DB, "INSERT INTO payments (invoice_id, customer_id, amount_cents, method, status, failure, stripe_id) VALUES (?,?,?,?, 'failed', ?, ?)", inv.id, inv.customer_id, o.amount ?? o.amount_total ?? 0, o.metadata?.autopay ? "autopay" : "online", o.last_payment_error?.message ?? "Payment failed", null);
        await audit(c.env.DB, "payment_failed", { customerId: inv.customer_id, entity: "invoice", entityId: inv.id, who: "stripe", detail: o.last_payment_error?.message ?? "" });
      }
    } else if (ev.type === "charge.refunded" && o.payment_intent) {
      const p = await first<any>(c.env.DB, "SELECT * FROM payments WHERE stripe_id = ?", o.payment_intent);
      if (p && o.amount_refunded > p.refunded_cents) { await run(c.env.DB, "UPDATE payments SET refunded_cents = ? WHERE id = ?", o.amount_refunded, p.id); if (p.invoice_id) await recalc(c.env.DB, p.invoice_id); }
    }
    return c.json({ received: true });
  });
}

async function remind(c: C, id: number) {
  const inv = await first<any>(c.env.DB, "SELECT i.*, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ? AND i.status = 'sent'", id);
  if (!inv) return false;
  const link = `${base(c)}/c/${await customerToken(c.env.DB, inv.customer_id)}/invoice/${id}`;
  await queueMessage(x(c), { customerId: inv.customer_id, template: "invoice_reminder", vars: { first: firstName(inv.name), number: inv.number, amount: fmt(Math.max(0, inv.total_cents - inv.paid_cents - inv.deposit_applied_cents)), link } });
  await run(c.env.DB, "UPDATE invoices SET last_reminded_at = datetime('now') WHERE id = ?", id);
  await audit(c.env.DB, "invoice_reminder", { customerId: inv.customer_id, entity: "invoice", entityId: id, detail: inv.number });
  return true;
}

export { createInvoice };
