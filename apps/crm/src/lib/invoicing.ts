/**
 * Invoices and payments. The CRM drafts; the owner approves (a human approves every dollar). Finished visits go on the
 * customer's open monthly invoice; flat-monthly plans get the same amount on the 1st; skipped visits are never billed.
 */
import { all, audit, first, run, val } from "./db";
import { invoiceTotals, monthlySplit, fmt } from "./money";
import type { Ctx } from "./messages";
import { queueMessage } from "./messages";
import { customerToken } from "./links";
import { chargeSaved, stripeOn } from "./stripe";
import { addDays, seattleToday } from "./plans";
import { isOn } from "./features";

export const invoiceNumber = (id: number) => `GG-${1000 + id}`;

export async function taxRateFor(db: D1Database, propertyId: number | null, fallback: number): Promise<number> {
  if (!propertyId) return fallback;
  const r = await val<number | null>(db, "SELECT tax_rate FROM properties WHERE id = ?", propertyId);
  return r ?? fallback;
}

export async function recalc(db: D1Database, invoiceId: number) {
  const inv = await first<any>(db, "SELECT * FROM invoices WHERE id = ?", invoiceId);
  if (!inv) return null;
  const lines = await all<any>(db, "SELECT qty, unit_cents, taxable FROM invoice_lines WHERE invoice_id = ?", invoiceId);
  const paid = (await val<number>(db, "SELECT COALESCE(SUM(amount_cents - refunded_cents),0) FROM payments WHERE invoice_id = ? AND status = 'succeeded'", invoiceId)) ?? 0;
  const t = invoiceTotals(lines, inv.tax_rate, inv.deposit_applied_cents, paid);
  let status = inv.status;
  if (t.total > 0 && t.balance === 0 && status !== "void") status = "paid";
  else if (status === "paid" && t.balance > 0) status = "sent";
  await run(db, "UPDATE invoices SET subtotal_cents = ?, tax_cents = ?, total_cents = ?, paid_cents = ?, status = ? WHERE id = ?", t.subtotal, t.tax, t.total, paid, status, invoiceId);
  return { ...t, status };
}

export async function createInvoice(db: D1Database, p: { customerId: number; propertyId: number | null; kind: string; lines: { name: string; qty: number; unit_cents: number; taxable: boolean | number; visit_id?: number | null }[]; taxRate: number; quoteId?: number | null; jobId?: number | null; period?: string | null; depositApplied?: number; status?: string }) {
  const r = await run(db, "INSERT INTO invoices (customer_id, property_id, quote_id, job_id, kind, status, tax_rate, period, deposit_applied_cents) VALUES (?,?,?,?,?,?,?,?,?)",
    p.customerId, p.propertyId, p.quoteId ?? null, p.jobId ?? null, p.kind, p.status ?? "draft", p.taxRate, p.period ?? null, p.depositApplied ?? 0);
  await run(db, "UPDATE invoices SET number = ? WHERE id = ?", invoiceNumber(r.id), r.id);
  for (const l of p.lines) await run(db, "INSERT INTO invoice_lines (invoice_id, visit_id, name, qty, unit_cents, taxable) VALUES (?,?,?,?,?,?)", r.id, l.visit_id ?? null, l.name, l.qty, l.unit_cents, l.taxable ? 1 : 0);
  await recalc(db, r.id);
  await audit(db, "invoice_drafted", { customerId: p.customerId, entity: "invoice", entityId: r.id, detail: `${invoiceNumber(r.id)} (${p.kind})` });
  return r.id;
}

/**
 * A finished visit goes on next invoice: per-visit plans and add-ons. Flat-monthly plan visits are already covered by the
 * monthly amount; job days are billed by the job's final invoice. Returns the invoice id, or null when not billed per visit.
 */
export async function billFinishedVisit(db: D1Database, visitId: number, fallbackTax: number): Promise<number | null> {
  const v = await first<any>(db, "SELECT v.*, sp.billing_mode FROM visits v LEFT JOIN service_plans sp ON sp.id = v.plan_id WHERE v.id = ?", visitId);
  if (!v || v.invoice_id || v.status !== "done" || v.price_cents <= 0) return null;
  if (v.job_id) return null;
  if (v.plan_id && v.billing_mode === "flat_monthly") return null;
  const period = v.date.slice(0, 7);
  let inv = await first<{ id: number }>(db, "SELECT id FROM invoices WHERE customer_id = ? AND kind = 'monthly' AND status = 'draft' AND period = ? ORDER BY id DESC LIMIT 1", v.customer_id, period);
  const rate = await taxRateFor(db, v.property_id, fallbackTax);
  const line = { name: `${v.title} (${v.date})`, qty: 1, unit_cents: v.price_cents, taxable: true, visit_id: v.id };
  let id: number;
  if (!inv) id = await createInvoice(db, { customerId: v.customer_id, propertyId: v.property_id, kind: "monthly", lines: [line], taxRate: rate, period });
  else {
    id = inv.id;
    await run(db, "INSERT INTO invoice_lines (invoice_id, visit_id, name, qty, unit_cents, taxable) VALUES (?,?,?,?,?,1)", id, v.id, line.name, 1, v.price_cents);
    await recalc(db, id);
  }
  await run(db, "UPDATE visits SET invoice_id = ? WHERE id = ?", id, v.id);
  return id;
}

/** On the 1st: a draft for every flat-monthly plan (same amount each month). Per-visit drafts already exist from finished visits. */
export async function monthlyRollups(db: D1Database, today: string, fallbackTax: number) {
  const period = today.slice(0, 7);
  const monthIdx = Number(today.slice(5, 7)) - 1;
  const plans = await all<any>(db, "SELECT * FROM service_plans WHERE status IN ('active','paused') AND billing_mode = 'flat_monthly'");
  let made = 0;
  for (const p of plans) {
    const exists = await val<number>(db, "SELECT COUNT(*) FROM invoices WHERE customer_id = ? AND kind = 'flat_monthly' AND period = ?", p.customer_id, period);
    if (exists) continue;
    const amount = monthlySplit(p.season_total_cents)[monthIdx];
    if (amount <= 0) continue;
    await createInvoice(db, { customerId: p.customer_id, propertyId: p.property_id, kind: "flat_monthly", period, taxRate: await taxRateFor(db, p.property_id, fallbackTax),
      lines: [{ name: `${p.name}: ${new Date(`${period}-15T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })} (even monthly plan)`, qty: 1, unit_cents: amount, taxable: true }] });
    made++;
  }
  return made;
}

/** Record money in (Stripe, cash, check or test). Updates the invoice, pipeline and timeline, queues a receipt. */
export async function recordPayment(x: Ctx, p: { invoiceId: number; amountCents: number; method: string; stripeId?: string | null; isTest?: boolean; note?: string | null; receipt?: boolean }) {
  const db = x.env.DB;
  const inv = await first<any>(db, "SELECT * FROM invoices WHERE id = ?", p.invoiceId);
  if (!inv) throw new Error("Invoice not found");
  if (p.stripeId) {
    const dup = await val<number>(db, "SELECT COUNT(*) FROM payments WHERE stripe_id = ?", p.stripeId);
    if (dup) return null; // Stripe can tell us twice; record once
  }
  const r = await run(db, "INSERT INTO payments (invoice_id, customer_id, amount_cents, method, stripe_id, is_test, note) VALUES (?,?,?,?,?,?,?)",
    p.invoiceId, inv.customer_id, p.amountCents, p.method, p.stripeId ?? null, p.isTest ? 1 : 0, p.note ?? null);
  const t = await recalc(db, p.invoiceId);
  await audit(db, "payment_recorded", { customerId: inv.customer_id, entity: "invoice", entityId: p.invoiceId, detail: `${fmt(p.amountCents)} by ${p.method}${p.isTest ? " (test: no money moved)" : ""}`, who: p.method === "cash" || p.method === "check" ? "owner" : "customer" });
  if (inv.quote_id && t?.status === "paid") {
    if (inv.kind === "deposit") await run(db, "UPDATE quotes SET stage_key = 'scheduled', stage_changed_at = datetime('now') WHERE id = ? AND stage_key IN ('signed','quote_sent')", inv.quote_id);
    else await run(db, "UPDATE quotes SET stage_key = 'paid', stage_changed_at = datetime('now') WHERE id = ?", inv.quote_id);
  }
  if (p.receipt !== false) {
    const token = await customerToken(db, inv.customer_id);
    const c = await first<any>(db, "SELECT name FROM customers WHERE id = ?", inv.customer_id);
    await queueMessage(x, { customerId: inv.customer_id, template: "receipt", vars: { first: firstName(c?.name), amount: fmt(p.amountCents), link: `/c/${token}/receipt/${r.id}` } });
  }
  // Review request after a job is paid in full (feature "reviews", off by default). It waits in the outbox for his OK.
  if (t?.status === "paid" && inv.kind !== "deposit" && isOn("reviews", x.features)) {
    const c = await first<any>(db, "SELECT name FROM customers WHERE id = ?", inv.customer_id);
    const asked = await val<number>(db, "SELECT COUNT(*) FROM messages WHERE customer_id = ? AND template = 'thank_you' AND created_at > datetime('now','-180 days')", inv.customer_id);
    if (!asked) await queueMessage(x, { customerId: inv.customer_id, template: "thank_you", waitForOk: true, vars: { first: firstName(c?.name), review_link: x.settings.business.reviewLink || "(add your Google review link in Settings → Business)" } });
  }
  return r.id;
}

export const firstName = (name: string | null | undefined) => String(name ?? "").trim().split(/\s+/)[0] || "there";

/**
 * Approve and send an invoice. If the customer is on autopay, charge the saved card or bank now. A failure alerts the owner
 * (it shows on Payments and Today) and sends the customer a retry link.
 */
/** opts.noAutopay: send it to the customer to pay themselves, even if they're on autopay (used for the deposit right after signing,
 *  which the owner hasn't approved yet: nothing is charged without his tap). */
export async function approveAndSend(x: Ctx, invoiceId: number, base: string, opts: { noAutopay?: boolean } = {}) {
  const db = x.env.DB;
  const inv = await first<any>(db, "SELECT * FROM invoices WHERE id = ?", invoiceId);
  if (!inv || inv.status === "void" || inv.status === "paid") return { sent: false };
  const today = seattleToday();
  if (inv.status === "draft") await run(db, "UPDATE invoices SET status = 'sent', issue_date = ?, due_date = ?, sent_at = datetime('now') WHERE id = ?", today, addDays(today, x.settings.business.paymentTermsDays), invoiceId);
  const t = await recalc(db, invoiceId);
  const c = await first<any>(db, "SELECT * FROM customers WHERE id = ?", inv.customer_id);
  const token = await customerToken(db, inv.customer_id);
  const link = `${base}/c/${token}/invoice/${invoiceId}`;
  let autopay: "none" | "paid" | "failed" = "none";
  if (c?.autopay && !opts.noAutopay && t && t.balance > 0) {
    const pm = await first<any>(db, "SELECT * FROM payment_methods WHERE customer_id = ? AND active = 1 ORDER BY id DESC LIMIT 1", inv.customer_id);
    if (pm) autopay = await chargeAutopay(x, inv, pm, t.balance, link);
  }
  if (autopay === "none") await queueMessage(x, { customerId: inv.customer_id, template: "invoice", vars: { first: firstName(c?.name), number: inv.number, amount: fmt(t?.balance ?? inv.total_cents), link } });
  await audit(db, "invoice_sent", { customerId: inv.customer_id, entity: "invoice", entityId: invoiceId, detail: `${inv.number}${autopay !== "none" ? ` (autopay ${autopay})` : ""}` });
  return { sent: true, autopay };
}

async function chargeAutopay(x: Ctx, inv: any, pm: any, amount: number, link: string): Promise<"paid" | "failed"> {
  const db = x.env.DB;
  const c = await first<any>(db, "SELECT * FROM customers WHERE id = ?", inv.customer_id);
  try {
    if (stripeOn(x.env) && pm.stripe_pm_id && c.stripe_customer_id) {
      const pi = await chargeSaved(x.env, { customerId: c.stripe_customer_id, paymentMethodId: pm.stripe_pm_id, amountCents: amount, invoiceId: inv.id });
      if (pi.status === "succeeded" || pi.status === "processing") {
        if (pi.status === "succeeded") await recordPayment(x, { invoiceId: inv.id, amountCents: amount, method: `autopay ${pm.kind}`, stripeId: pi.id });
        return "paid";
      }
      throw new Error(`Payment ${pi.status}`);
    }
    if (pm.simulate_fail) throw new Error("Card declined (test)");
    await recordPayment(x, { invoiceId: inv.id, amountCents: amount, method: `autopay ${pm.kind}`, isTest: true, note: "Test payment: no money moved" });
    return "paid";
  } catch (e: any) {
    await run(db, "INSERT INTO payments (invoice_id, customer_id, amount_cents, method, status, failure, is_test) VALUES (?,?,?,?, 'failed', ?, ?)", inv.id, inv.customer_id, amount, `autopay ${pm.kind}`, String(e?.message ?? e).slice(0, 200), stripeOn(x.env) ? 0 : 1);
    await audit(db, "autopay_failed", { customerId: inv.customer_id, entity: "invoice", entityId: inv.id, detail: String(e?.message ?? e).slice(0, 200), who: "system" });
    await queueMessage(x, { customerId: inv.customer_id, template: "autopay_failed", vars: { first: firstName(c?.name), amount: fmt(amount), link } });
    return "failed";
  }
}

/** Overdue = sent, not paid, past its due date. */
export const isOverdue = (inv: { status: string; due_date: string | null }, today: string) => inv.status === "sent" && !!inv.due_date && inv.due_date < today;
export const displayStatus = (inv: { status: string; due_date: string | null }, today: string) => (isOverdue(inv, today) ? "overdue" : inv.status === "sent" ? "due" : inv.status);
