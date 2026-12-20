/**
 * Outgoing messages. Everything goes through the outbox first. In demo mode, or while email/text sending is switched off,
 * nothing leaves the building: the outbox shows exactly what would go. Quiet hours (8 PM to 8 AM) hold texts until morning.
 */
import { all, first, run } from "./db";
import type { Env } from "./env";
import { isDemo } from "./env";
import { isOn } from "./features";
import type { AllSettings } from "./settings";
import { seattleHour } from "./plans";

export const DEFAULT_TEMPLATES: { key: string; name: string; subject: string; body: string }[] = [
  { key: "quote_sent", name: "Quote sent", subject: "Your quote from {business}", body: "Hi {first}, here's your quote for {address}. Pick the option you like and sign right on your phone: {link}\n\nThanks, {business}" },
  { key: "sign_reminder", name: "Reminder to sign", subject: "Your quote is waiting", body: "Hi {first}, just a reminder your quote for {address} is ready when you are: {link}" },
  { key: "sign_code", name: "Signing code", subject: "Your signing code", body: "Your {business} signing code is {code}. It works for 15 minutes." },
  { key: "visit_tomorrow", name: "Visit tomorrow", subject: "We're coming tomorrow", body: "Hi {first}, {business} will be at {address} tomorrow ({date}). Please leave the gate unlocked. Reply SKIP if you need to skip." },
  { key: "on_my_way", name: "On my way", subject: "On our way", body: "Hi {first}, we're on our way to {address}. See you in about {minutes} minutes." },
  { key: "rain_delay", name: "Rain delay", subject: "Rain delay: new date", body: "Hi {first}, heavy rain is coming on {old_date}, so we've moved your visit to {date}. Nothing for you to do. Thanks, {business}" },
  { key: "invoice", name: "Invoice", subject: "Invoice {number} from {business}", body: "Hi {first}, your invoice {number} for {amount} is ready. Pay by card or bank here: {link}" },
  { key: "invoice_reminder", name: "Payment reminder", subject: "Friendly reminder: invoice {number}", body: "Hi {first}, invoice {number} for {amount} is past due. You can pay here: {link}. Thank you!" },
  { key: "receipt", name: "Receipt", subject: "Receipt from {business}", body: "Thanks {first}! We received {amount}. Your receipt: {link}" },
  { key: "autopay_failed", name: "Autopay failed", subject: "Your automatic payment didn't go through", body: "Hi {first}, your automatic payment of {amount} didn't go through. Please update your card or pay here: {link}" },
  { key: "renewal", name: "Renewal", subject: "Your {year} lawn care plan", body: "Hi {first}, thanks for a great season! Your plan for {year} is ready to review and accept: {link}" },
  { key: "offer", name: "Seasonal offer", subject: "{offer}", body: "Hi {first}, {offer_body} Tap to see the price and say yes: {link}" },
  { key: "thank_you", name: "Thank-you + review request", subject: "Thank you from {business}", body: "Thanks {first}! If you're happy with the work, a quick review helps a small business a lot: {review_link}" },
  { key: "signed_copy", name: "Signed copy", subject: "Your signed agreement", body: "Hi {first}, here's your signed copy for your records: {link}" },
];

export function fill(tpl: string, vars: Record<string, string | number | null | undefined>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

/** Pure: when may a message go out? Quiet hours push it to the end of the quiet time (next morning). */
export function sendAfter(now: Date, hour: number, quiet: { start: number; end: number }): Date | null {
  const inQuiet = quiet.start > quiet.end ? hour >= quiet.start || hour < quiet.end : hour >= quiet.start && hour < quiet.end;
  if (!inQuiet) return null;
  const hoursUntil = hour >= quiet.start ? 24 - hour + quiet.end : quiet.end - hour;
  return new Date(now.getTime() + hoursUntil * 3_600_000 - (now.getUTCMinutes() * 60_000));
}

export async function getTemplate(db: D1Database, key: string) {
  const row = await first<{ subject: string; body: string }>(db, "SELECT subject, body FROM message_templates WHERE key = ?", key);
  return row ?? DEFAULT_TEMPLATES.find((t) => t.key === key) ?? { subject: key, body: "" };
}

export type Ctx = { env: Env; settings: AllSettings; features: Record<string, boolean>; origin?: string };

/**
 * Put a message in the outbox. Returns its id. It is only ever sent when demo mode is off AND the channel's feature is on
 * AND a sender is connected. Otherwise it waits, with the reason shown.
 */
export async function queueMessage(x: Ctx, m: { customerId: number | null; template: string; vars: Record<string, any>; channel?: "email" | "sms"; to?: string | null; waitForOk?: boolean }) {
  const db = x.env.DB;
  let to = m.to ?? null;
  let channel = m.channel;
  if (m.customerId && !to) {
    const ct = await first<{ phone: string | null; email: string | null }>(db, "SELECT phone, email FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC, id LIMIT 1", m.customerId);
    if (!channel) channel = ct?.email ? "email" : "sms";
    to = channel === "email" ? ct?.email ?? null : ct?.phone ?? null;
  }
  channel = channel ?? "email";
  const t = await getTemplate(db, m.template);
  // Links to the customer's page are written as full addresses so they work from an email or text.
  const site = x.origin ?? x.env.PUBLIC_URL ?? "";
  const vars: Record<string, any> = { business: x.settings.brand.name, ...m.vars };
  for (const k of Object.keys(vars)) if (typeof vars[k] === "string" && /^\/(c|verify|request)\//.test(vars[k])) vars[k] = site + vars[k];
  const subject = fill(t.subject ?? "", vars);
  const body = fill(t.body, vars);
  const feature = channel === "email" ? "email" : "sms";
  let hold: string | null = null;
  if (isDemo(x.env)) hold = "Demo mode: not sent to real customers";
  else if (m.waitForOk) hold = "Waiting for your OK";
  else if (!isOn(feature, x.features)) hold = `${channel === "email" ? "Email" : "Text"} sending is switched off`;
  else if (!to) hold = "No address on file";
  const after = channel === "sms" ? sendAfter(new Date(), seattleHour(), x.settings.quietHours) : null;
  const r = await run(db, "INSERT INTO messages (customer_id, direction, channel, to_addr, subject, body, template, status, hold_reason, send_after) VALUES (?,?,?,?,?,?,?,?,?,?)",
    m.customerId, "out", channel, to, subject, body, m.template, hold ? "held" : "queued", hold, after ? after.toISOString() : null);
  if (!hold && !after) await trySend(x, r.id);
  return r.id;
}

/** Sends one queued message through the connected sender. Never called in demo mode. */
export async function trySend(x: Ctx, id: number) {
  const msg = await first<any>(x.env.DB, "SELECT * FROM messages WHERE id = ?", id);
  if (!msg || msg.status !== "queued" || isDemo(x.env)) return;
  try {
    if (msg.channel === "email" && x.env.RESEND_API_KEY && x.env.EMAIL_FROM) {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${x.env.RESEND_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ from: x.env.EMAIL_FROM, to: msg.to_addr, subject: msg.subject, text: msg.body }) });
      if (!r.ok) throw new Error(`Email service said ${r.status}`);
    } else if (msg.channel === "sms" && x.env.TWILIO_SID && x.env.TWILIO_TOKEN && x.env.TWILIO_FROM) {
      const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${x.env.TWILIO_SID}/Messages.json`, { method: "POST", headers: { authorization: "Basic " + btoa(`${x.env.TWILIO_SID}:${x.env.TWILIO_TOKEN}`), "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ From: x.env.TWILIO_FROM, To: msg.to_addr, Body: msg.body }) });
      if (!r.ok) throw new Error(`Text service said ${r.status}`);
    } else {
      await run(x.env.DB, "UPDATE messages SET status = 'held', hold_reason = 'No sender connected' WHERE id = ?", id);
      return;
    }
    await run(x.env.DB, "UPDATE messages SET status = 'sent', sent_at = datetime('now') WHERE id = ?", id);
  } catch (e: any) {
    await run(x.env.DB, "UPDATE messages SET status = 'held', hold_reason = ? WHERE id = ?", String(e?.message ?? e).slice(0, 200), id);
  }
}

export async function sendDue(x: Ctx) {
  const due = await all<{ id: number }>(x.env.DB, "SELECT id FROM messages WHERE status = 'queued' AND (send_after IS NULL OR send_after <= ?)", new Date().toISOString());
  for (const m of due) await trySend(x, m.id);
}
