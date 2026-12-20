/** Messages: outbox (everything the CRM would send, with preview), inbox (customer replies), templates and quiet hours. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page, w, statusPill } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { DEFAULT_TEMPLATES, queueMessage, trySend } from "../lib/messages";
import { saveSetting } from "../lib/settings";
import { niceDate, x } from "./core";

export function messageRoutes(app: Hono<AppEnv>) {
  app.get("/messages", async (c) => {
    const tab = c.req.query("tab") ?? "outbox";
    const db = c.env.DB;
    const s = c.get("settings");
    const unread = (await first<any>(db, "SELECT COUNT(*) n FROM messages WHERE direction = 'in' AND read = 0"))?.n ?? 0;
    let body: unknown;
    if (tab === "inbox") {
      const rows = await all<any>(db, "SELECT m.*, c.name FROM messages m LEFT JOIN customers c ON c.id = m.customer_id WHERE m.direction = 'in' ORDER BY m.created_at DESC LIMIT 100");
      await run(db, "UPDATE messages SET read = 1 WHERE direction = 'in' AND read = 0");
      body = html`<div class="card list">${rows.map((m) => html`<div class="item"><div class="spread"><span class="t">${m.name ? html`<a href="/customers/${m.customer_id}">${m.name}</a>` : m.to_addr} · ${m.channel}</span><small>${niceDate(m.created_at.slice(0, 10))}</small></div>${m.subject ? html`<strong>${m.subject}</strong><br>` : ""}<span style="white-space:pre-wrap">${m.body}</span>
${m.customer_id ? html`<details style="margin-top:.4rem"><summary>Reply</summary><form method="post" action="/messages/reply" class="row"><input type="hidden" name="customer_id" value="${m.customer_id}"><input type="hidden" name="channel" value="${m.channel}"><input name="body" required style="flex:1" placeholder="Your reply"><button class="btn small primary">Send</button></form></details>` : ""}</div>`)}${rows.length ? "" : html`<p class="empty">No customer replies yet.</p>`}</div>`;
    } else if (tab === "templates") {
      const rows = await all<any>(db, "SELECT * FROM message_templates WHERE key != '_reply' ORDER BY name");
      body = html`<p class="muted">Words in {braces} fill in by themselves: {first}, {business}, {address}, {date}, {amount}, {link}, {number}.</p>${rows.map((t) => html`<form class="card" method="post" action="/messages/templates/${t.key}"><h3 class="mt0">${t.name}</h3><label>Subject (email)</label><input name="subject" value="${t.subject ?? ""}"><label>Message</label><textarea name="body" rows="3">${t.body}</textarea><div class="row"><button class="btn small primary">Save</button><button class="btn small" formaction="/messages/templates/${t.key}/reset">Reset to default</button></div></form>`)}
<form class="card" method="post" action="/messages/quiet"><h3 class="mt0">Quiet hours</h3><p class="muted">Texts are held during these hours and go out in the morning.</p><div class="form-row"><div><label>From (hour, 24h)</label><input name="start" type="number" min="0" max="23" value="${s.quietHours.start}"></div><div><label>Until</label><input name="end" type="number" min="0" max="23" value="${s.quietHours.end}"></div></div><p><button class="btn small primary">Save</button></p></form>`;
    } else {
      const rows = await all<any>(db, "SELECT m.*, c.name FROM messages m LEFT JOIN customers c ON c.id = m.customer_id WHERE m.direction = 'out' ORDER BY m.created_at DESC LIMIT 150");
      body = html`${c.get("demo") ? html`<div class="warn">Demo mode: nothing leaves the building. This is exactly what would go.</div>` : ""}<div class="card list">${rows.map((m) => html`<details class="item"><summary><span class="spread" style="display:inline-flex;width:calc(100% - 1.5rem)"><span><strong>${m.name ?? m.to_addr ?? "?"}</strong> · ${m.channel === "sms" ? "📱 text" : "✉️ email"} · ${m.subject || m.body.slice(0, 50)}</span>${statusPill(m.status)}</span></summary>
<div style="background:var(--sand);border-radius:10px;padding:.7rem;margin-top:.5rem"><small class="muted">To: ${m.to_addr ?? "(no address)"} · ${niceDate(m.created_at.slice(0, 10))}${m.send_after ? ` · held for quiet hours until ${new Date(m.send_after).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", weekday: "short" })}` : ""}</small>${m.subject ? html`<p class="mb0"><strong>${m.subject}</strong></p>` : ""}<p style="white-space:pre-wrap;margin:.3rem 0">${m.body}</p>${m.hold_reason ? html`<small class="muted">${m.hold_reason}</small>` : ""}</div>
${m.status === "held" && !c.get("demo") ? html`<form method="post" action="/messages/${m.id}/retry"><button class="btn small">Try sending again</button></form>` : ""}</details>`)}${rows.length ? "" : html`<p class="empty">Nothing in the outbox.</p>`}</div>`;
    }
    return page(c, w(c, "Messages"), html`<h1>${w(c, "Messages")}</h1><nav class="tabs"><a href="?tab=outbox" class="${tab === "outbox" ? "on" : ""}">Outbox</a><a href="?tab=inbox" class="${tab === "inbox" ? "on" : ""}">Inbox ${unread ? html`<span class="pill amber">${unread}</span>` : ""}</a><a href="?tab=templates" class="${tab === "templates" ? "on" : ""}">Templates</a></nav>${body}`, { active: "messages" });
  });
  app.post("/messages/reply", async (c) => {
    const f = await c.req.parseBody();
    const cid = Number(f.customer_id);
    const ct = await first<any>(c.env.DB, "SELECT phone, email FROM contacts WHERE customer_id = ? LIMIT 1", cid);
    const ch = f.channel === "sms" ? "sms" : "email";
    await run(c.env.DB, "INSERT INTO message_templates (key, name, subject, body) VALUES ('_reply', 'Reply', 'Re: your message', '{text}') ON CONFLICT(key) DO NOTHING");
    await queueMessage(x(c), { customerId: cid, template: "_reply", channel: ch, to: ch === "sms" ? ct?.phone : ct?.email, vars: { text: String(f.body) } });
    await audit(c.env.DB, "reply_sent", { customerId: cid, detail: String(f.body).slice(0, 80) });
    return c.redirect("/messages?tab=inbox&ok=Reply+queued");
  });
  app.post("/messages/templates/:key", async (c) => {
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE message_templates SET subject = ?, body = ? WHERE key = ?", String(f.subject ?? ""), String(f.body ?? ""), c.req.param("key"));
    return c.redirect("/messages?tab=templates&ok=Saved");
  });
  app.post("/messages/templates/:key/reset", async (c) => {
    const d = DEFAULT_TEMPLATES.find((t) => t.key === c.req.param("key"));
    if (d) await run(c.env.DB, "UPDATE message_templates SET subject = ?, body = ? WHERE key = ?", d.subject, d.body, d.key);
    return c.redirect("/messages?tab=templates&ok=Reset");
  });
  app.post("/messages/quiet", async (c) => {
    const f = await c.req.parseBody();
    await saveSetting(c.env.DB, "quietHours", { start: Math.min(23, Math.max(0, Number(f.start))), end: Math.min(23, Math.max(0, Number(f.end))) });
    return c.redirect("/messages?tab=templates&ok=Saved");
  });
  app.post("/messages/:id/retry", async (c) => {
    await run(c.env.DB, "UPDATE messages SET status = 'queued', hold_reason = NULL WHERE id = ? AND status = 'held'", Number(c.req.param("id")));
    await trySend(x(c), Number(c.req.param("id")));
    return c.redirect("/messages?ok=Tried+again");
  });
}
