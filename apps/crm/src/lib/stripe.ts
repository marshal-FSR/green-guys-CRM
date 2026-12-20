/**
 * Stripe: Checkout pages for invoices and deposits (card + US bank), saved payment methods for autopay, refunds, and the
 * webhook check. The CRM never sees a card number. With no Stripe keys set, the app runs clearly labeled test payments
 * instead ("Test payment: no money moved").
 */
import type { Env } from "./env";

export const stripeOn = (env: Env) => !!env.STRIPE_SECRET_KEY;
export const stripeMode = (env: Env) => (!env.STRIPE_SECRET_KEY ? "simulated" : env.STRIPE_SECRET_KEY.startsWith("sk_live") ? "live" : "test");

/** Pure: Stripe's form encoding (nested keys like line_items[0][price_data][currency]). */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") out.push(formEncode(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.filter(Boolean).join("&");
}

async function call(env: Env, path: string, body?: Record<string, unknown>, method = "POST") {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method, headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: body ? formEncode(body) : undefined,
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Stripe said ${r.status}`);
  return j;
}

export async function ensureStripeCustomer(env: Env, existing: string | null, name: string, email: string | null) {
  if (existing) return existing;
  const j = await call(env, "customers", { name, email: email || undefined });
  return j.id as string;
}

/** A Stripe Checkout page for one payment. */
export function checkout(env: Env, p: { amountCents: number; label: string; customerId: string; invoiceId: number; successUrl: string; cancelUrl: string; saveForAutopay?: boolean }) {
  return call(env, "checkout/sessions", {
    mode: "payment", success_url: p.successUrl, cancel_url: p.cancelUrl, customer: p.customerId,
    payment_method_types: { 0: "card", 1: "us_bank_account" },
    line_items: { 0: { quantity: 1, price_data: { currency: "usd", unit_amount: p.amountCents, product_data: { name: p.label } } } },
    metadata: { invoice_id: String(p.invoiceId) },
    payment_intent_data: { metadata: { invoice_id: String(p.invoiceId) }, setup_future_usage: p.saveForAutopay ? "off_session" : undefined },
  }) as Promise<{ id: string; url: string }>;
}

/** A Stripe page that saves a card or bank account for autopay (no charge now). */
export function setupCheckout(env: Env, p: { customerId: string; successUrl: string; cancelUrl: string; crmCustomerId: number }) {
  return call(env, "checkout/sessions", {
    mode: "setup", currency: "usd", success_url: p.successUrl, cancel_url: p.cancelUrl, customer: p.customerId,
    payment_method_types: { 0: "card", 1: "us_bank_account" }, metadata: { crm_customer_id: String(p.crmCustomerId), purpose: "autopay" },
  }) as Promise<{ id: string; url: string }>;
}

/** Charge a saved payment method without the customer present (autopay). */
export function chargeSaved(env: Env, p: { customerId: string; paymentMethodId: string; amountCents: number; invoiceId: number }) {
  return call(env, "payment_intents", {
    amount: p.amountCents, currency: "usd", customer: p.customerId, payment_method: p.paymentMethodId, off_session: "true", confirm: "true",
    payment_method_types: { 0: "card", 1: "us_bank_account" }, metadata: { invoice_id: String(p.invoiceId), autopay: "1" },
  });
}

export const refund = (env: Env, paymentIntent: string, amountCents: number) => call(env, "refunds", { payment_intent: paymentIntent, amount: amountCents });
export const getSetupIntent = (env: Env, id: string) => call(env, `setup_intents/${encodeURIComponent(id)}`, undefined, "GET");
export const getPaymentMethod = (env: Env, id: string) => call(env, `payment_methods/${encodeURIComponent(id)}`, undefined, "GET");

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Checks the Stripe-Signature header (HMAC-SHA256 of "t.payload"), within 5 minutes. */
export async function verifyStripe(secret: string, payload: string, header: string | undefined, nowSec = Math.floor(Date.now() / 1000), tolerance = 300): Promise<boolean> {
  if (!header) return false;
  const t = Number(header.split(",").map((kv) => kv.trim()).find((kv) => kv.startsWith("t="))?.slice(2));
  const sigs = header.split(",").map((kv) => kv.trim()).filter((kv) => kv.startsWith("v1=")).map((kv) => kv.slice(3));
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > tolerance) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${payload}`)));
  return sigs.some((s) => s.length === want.length && [...s].reduce((a, ch, i) => a | (ch.charCodeAt(0) ^ want.charCodeAt(i)), 0) === 0);
}
