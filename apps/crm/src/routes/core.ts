/** Sign in, Today, search, files, and the small public bits (robots.txt, offline helper). */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, raw } from "../ui/html";
import { page, plainPage, w, statusPill, type C } from "../ui/layout";
import { checkPassword, checkStaff, endSession, startSession, tooManyTries } from "../lib/auth";
import { audit, all, first, run, val } from "../lib/db";
import { isOn } from "../lib/features";
import { sha256Hex, sixDigits } from "../lib/crypto";
import { fmt } from "../lib/money";
import { addDays, seattleToday, weekStart, weekday, SHORT_DAYS } from "../lib/plans";
import { dayMinutes, saveSetting } from "../lib/settings";
import { ensureForecast, forecast, weatherIcon, applySimulatedRain, rainCheck } from "../lib/weather";
import { APP_JS, SW_JS, MANIFEST } from "../ui/app-js";
import { leafSvg, samplePhotoSvg } from "../ui/brand";
import { customerFromToken } from "../lib/links";
import { ensureBasics, loadSample } from "../lib/seed";
import { displayStatus } from "../lib/invoicing";
// @ts-ignore text module
import interB64 from "../vendor/inter-latin.woff2.b64.txt";
// @ts-ignore text module
import leafletJs from "../vendor/leaflet.js.txt";
// @ts-ignore text module
import leafletCss from "../vendor/leaflet.css.txt";

const b64bytes = (b64: string): Uint8Array<ArrayBuffer> => { const bin = atob(b64.trim()); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
let fontCache: Uint8Array<ArrayBuffer> | null = null;

export const niceDate = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
export const x = (c: C) => ({ env: c.env, settings: c.get("settings"), features: c.get("features"), origin: new URL(c.req.url).origin });
export const on = (c: C, key: string) => isOn(key, c.get("features"));
export const base = (c: C) => new URL(c.req.url).origin;

export function coreRoutes(app: Hono<AppEnv>) {
  app.get("/health", (c) => c.text("ok"));
  app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));
  app.get("/sw.js", (c) => c.body(SW_JS, 200, { "content-type": "text/javascript", "cache-control": "no-cache" }));
  app.get("/manifest.webmanifest", (c) => c.body(MANIFEST(c.get("settings").brand.name, c.get("settings").brand.green), 200, { "content-type": "application/manifest+json" }));
  app.get("/static/app.js", (c) => c.body(APP_JS, 200, { "content-type": "text/javascript", "cache-control": "public, max-age=300" }));
  app.get("/static/inter.woff2", (c) => { fontCache ??= b64bytes(interB64); return c.body(fontCache, 200, { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" }); });
  app.get("/static/leaflet.js", (c) => c.body(leafletJs, 200, { "content-type": "text/javascript", "cache-control": "public, max-age=31536000, immutable" }));
  app.get("/static/leaflet.css", (c) => c.body(leafletCss, 200, { "content-type": "text/css", "cache-control": "public, max-age=31536000, immutable" }));
  app.get("/static/icon.svg", (c) => c.body(leafSvg("#1f5f3a", "#7bb661", 512).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '), 200, { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" }));

  // Photos: the owner sees all; a customer sees their own (their link token rides along as ?t=).
  app.get("/photo/:id", async (c) => {
    const ph = await first<any>(c.env.DB, "SELECT vp.*, COALESCE(v.customer_id, p.customer_id) AS customer_id FROM visit_photos vp LEFT JOIN visits v ON v.id = vp.visit_id LEFT JOIN properties p ON p.id = vp.property_id WHERE vp.id = ?", Number(c.req.param("id")));
    if (!ph) return c.notFound();
    if (!c.get("owner")) {
      const cust = await customerFromToken(c.env.DB, c.req.query("t") ?? "");
      if (!cust || cust.id !== ph.customer_id) return c.text("Not allowed", 403);
    }
    if (ph.r2_key.startsWith("sample:")) {
      const [, kind, seed] = ph.r2_key.split(":");
      return c.body(samplePhotoSvg(kind === "after" ? "after" : "before", Number(seed)), 200, { "content-type": "image/svg+xml", "cache-control": "private, max-age=86400" });
    }
    const obj = await c.env.FILES.get(ph.r2_key);
    if (!obj) return c.notFound();
    return c.body(obj.body, 200, { "content-type": obj.httpMetadata?.contentType ?? "image/jpeg", "cache-control": "private, max-age=86400" });
  });

  // --- Sign in
  app.get("/login", (c) => {
    if (c.get("owner")) return c.redirect("/");
    if (c.get("staffId")) return c.redirect("/crew");
    const nextUrl = c.req.query("next") ?? "/";
    return plainPage(c, "Sign in", html`<div class="card" style="max-width:420px;margin:1rem auto">
<h1>Sign in</h1>
<form method="post" action="/login">
<input type="hidden" name="next" value="${nextUrl}">
<label for="em">Email</label><input id="em" name="email" type="email" autocomplete="username" required>
<label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>
<label class="check" style="margin:1rem 0"><input type="checkbox" name="remember" value="1" checked> Remember this phone (90 days)</label>
<button class="btn primary big">Sign in</button></form></div>`);
  });
  app.post("/login", async (c) => {
    const f = await c.req.parseBody();
    const nextUrl = safeNext(String(f.next ?? "/"));
    if (await tooManyTries(c.env.DB)) return c.redirect("/login?err=" + encodeURIComponent("Too many tries. Wait 15 minutes and try again."));
    const isOwner = checkPassword(c.env, String(f.email ?? ""), String(f.password ?? ""));
    const staffId = !isOwner && on(c, "staff") ? await checkStaff(c.env.DB, String(f.email ?? ""), String(f.password ?? "")) : null;
    if (staffId) {
      await startSession(c, f.remember === "1", staffId);
      await audit(c.env.DB, "crew_signed_in", { who: `staff ${staffId}` });
      return c.redirect("/crew");
    }
    if (!isOwner) {
      await audit(c.env.DB, "login_failed", { who: "someone", detail: (c.req.header("cf-connecting-ip") ?? "").slice(0, 60) });
      return c.redirect(`/login?next=${encodeURIComponent(nextUrl)}&err=` + encodeURIComponent("That email and password don't match."));
    }
    const remember = f.remember === "1";
    if (on(c, "two_step")) {
      const code = sixDigits();
      await run(c.env.DB, "INSERT INTO login_codes (code_hash, expires_at, remember) VALUES (?,?,?)", await sha256Hex(code), Date.now() + 10 * 60_000, remember ? 1 : 0);
      // Demo mode shows the code on screen; otherwise it would be emailed to the owner.
      return c.redirect(`/login/code?next=${encodeURIComponent(nextUrl)}${c.get("demo") ? `&demo_code=${code}` : ""}`);
    }
    await startSession(c, remember);
    await audit(c.env.DB, "signed_in");
    return c.redirect(nextUrl);
  });
  app.get("/login/code", (c) => plainPage(c, "Enter your code", html`<div class="card" style="max-width:420px;margin:1rem auto"><h1>Enter your 6-digit code</h1>
${c.req.query("demo_code") ? html`<p class="muted">Demo mode shows the code here instead of emailing it:</p><div class="code-box">${c.req.query("demo_code")}</div>` : html`<p>We emailed a code to the owner address.</p>`}
<form method="post" action="/login/code"><input type="hidden" name="next" value="${c.req.query("next") ?? "/"}"><label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required><p><button class="btn primary big">Continue</button></p></form></div>`));
  app.post("/login/code", async (c) => {
    const f = await c.req.parseBody();
    const row = await first<any>(c.env.DB, "SELECT * FROM login_codes WHERE code_hash = ? AND used = 0 AND expires_at > ?", await sha256Hex(String(f.code ?? "").trim()), Date.now());
    if (!row) return c.redirect("/login?err=" + encodeURIComponent("That code didn't work. Sign in again."));
    await run(c.env.DB, "UPDATE login_codes SET used = 1 WHERE id = ?", row.id);
    await startSession(c, !!row.remember);
    return c.redirect(safeNext(String(f.next ?? "/")));
  });
  app.get("/logout", async (c) => { await endSession(c); return c.redirect("/login"); });

  // --- Demo helpers (owner only): first-run setup and the rain toggle
  app.post("/demo/setup", async (c) => { await ensureBasics(c.env.DB); return c.redirect("/?ok=Ready"); });
  app.post("/demo/simulate-rain", async (c) => {
    const s = c.get("settings");
    const f = await c.req.parseBody();
    s.demo.simulateRain = f.on === "1";
    await saveSetting(c.env.DB, "demo", s.demo);
    await applySimulatedRain(c.env.DB, s);
    const res = await rainCheck(x(c));
    return c.redirect(`/schedule/rain?ok=${encodeURIComponent(s.demo.simulateRain ? `Simulated rain is on${res.proposalId ? ": a reshuffle is ready" : ""}` : "Simulated rain is off")}`);
  });

  // --- Today
  app.get("/", async (c) => {
    const db = c.env.DB;
    const s = c.get("settings");
    if (!(await val<number>(db, "SELECT COUNT(*) FROM pipeline_stages"))) await ensureBasics(db);
    const today = seattleToday();
    const cards = s.homeCards;
    const blocks: unknown[] = [];
    const empty = !(await val<number>(db, "SELECT COUNT(*) FROM customers"));
    for (const key of cards) {
      if (key === "today_route" && on(c, "schedule")) blocks.push(await todayRoute(c, today));
      if (key === "weather" && on(c, "rain_check")) blocks.push(await weatherCard(c, today));
      if (key === "proposals") blocks.push(await proposalsCard(c));
      if (key === "money_due" && on(c, "invoices")) blocks.push(await moneyCard(c, today));
      if (key === "quotes_waiting" && on(c, "quotes")) blocks.push(await quotesCard(c));
      if (key === "new_requests" && on(c, "requests")) blocks.push(await requestsCard(c));
      if (key === "week_hours" && on(c, "schedule")) blocks.push(await hoursCard(c, today));
      if (key === "skips_waiting" && on(c, "skips")) blocks.push(await skipsCard(c));
      if (key === "insights" && on(c, "reports")) blocks.push(await (await import("./reports")).insightsCard(c));
      if (key === "costing_waiting" && on(c, "job_costing")) blocks.push(await (await import("./costing")).costingCard(c));
    }
    const hello = seattleHello();
    return page(c, "Today", html`<div class="spread"><h1>${hello}</h1><span class="muted">${new Date(today + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}</span></div>
${empty ? html`<div class="card"><h2>Welcome</h2><p>There are no customers yet. Add your first one, or load the sample data to look around.</p><div class="row"><a class="btn primary" href="/customers/new">Add a customer</a><form method="post" action="/settings/data/load-sample"><button class="btn">Load sample data</button></form></div></div>` : ""}
<div class="grid cards">${blocks}</div>`, { active: "today" });
  });

  // --- Search: customers, addresses, phone, email, quotes, invoices
  app.get("/search", async (c) => {
    const qs = (c.req.query("q") ?? "").trim();
    const like = `%${qs}%`;
    const rows = qs ? await all<any>(c.env.DB, `SELECT DISTINCT c.id, c.name, p.address, ct.phone, ct.email FROM customers c LEFT JOIN properties p ON p.customer_id = c.id LEFT JOIN contacts ct ON ct.customer_id = c.id
      WHERE c.name LIKE ? OR p.address LIKE ? OR ct.phone LIKE ? OR ct.email LIKE ? OR p.neighborhood LIKE ? LIMIT 40`, like, like, like, like, like) : [];
    const quotes = qs ? await all<any>(c.env.DB, "SELECT q.id, q.title, q.status, c.name FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.title LIKE ? OR c.name LIKE ? LIMIT 10", like, like) : [];
    const invs = qs ? await all<any>(c.env.DB, "SELECT i.id, i.number, i.status, i.due_date, i.total_cents, c.name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.number LIKE ? LIMIT 10", like) : [];
    const today = seattleToday();
    return page(c, "Search", html`<h1>Search</h1><form class="toolbar" action="/search"><input type="search" name="q" value="${qs}" placeholder="Name, address, phone, email" autofocus><button class="btn primary">Search</button></form>
<div class="card list"><h2>${w(c, "Customers")}</h2>${rows.length ? rows.map((r) => html`<a class="item" href="/customers/${r.id}"><div class="t">${r.name}</div><small>${r.address ?? ""} ${r.phone ? `· ${r.phone}` : ""}</small></a>`) : html`<p class="empty">No matches.</p>`}</div>
${quotes.length && on(c, "quotes") ? html`<div class="card list"><h2>${w(c, "Quotes")}</h2>${quotes.map((q) => html`<a class="item" href="/quotes/${q.id}"><div class="t">${q.title}</div><small>${q.name} ${statusPill(q.status)}</small></a>`)}</div>` : ""}
${invs.length && on(c, "invoices") ? html`<div class="card list"><h2>${w(c, "Invoices")}</h2>${invs.map((i) => html`<a class="item" href="/invoices/${i.id}"><div class="t">${i.number} · ${fmt(i.total_cents)}</div><small>${i.name} ${statusPill(displayStatus(i, today))}</small></a>`)}</div>` : ""}`);
  });
}

const safeNext = (n: string) => (n.startsWith("/") && !n.startsWith("//") ? n : "/");
function seattleHello() {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

async function todayRoute(c: C, today: string) {
  const visits = await all<any>(c.env.DB, "SELECT v.*, c.name, p.address, p.gate_code, p.dog FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id WHERE v.date = ? AND v.proposed = 0 AND v.status != 'skipped' ORDER BY v.position, v.id", today);
  const left = visits.filter((v) => v.status !== "done");
  const next = visits.length ? null : await first<{ date: string; n: number }>(c.env.DB, "SELECT date, COUNT(*) AS n FROM visits WHERE date > ? AND proposed = 0 AND status = 'scheduled' GROUP BY date ORDER BY date LIMIT 1", today);
  const mins = visits.reduce((a, v) => a + v.planned_minutes, 0);
  const startHref = on(c, "plan_week") ? "/route" : left[0] ? `/visits/${left[0].id}` : "/schedule";
  return html`<div class="card"><div class="spread"><h2>Today's route</h2><span class="muted">${visits.length} ${w(c, visits.length === 1 ? "Visit" : "Visits").toLowerCase()} · ${Math.round(mins / 6) / 10} h</span></div>
${visits.length ? html`${left.length ? html`<a class="btn primary big" href="${startHref}">▶ Start ${left[0].status === "in_progress" ? "(in progress)" : ""}</a>` : html`<p class="flash mb0">All done for today. Nice work.</p>`}
<div class="list" style="margin-top:.6rem">${visits.map((v, i) => html`<a class="item" href="/visits/${v.id}"><div class="spread"><span class="t">${i + 1}. ${v.name}</span>${statusPill(v.status)}</div><small>${v.address.split(",")[0]} · ${v.title} · ${v.planned_minutes} min${v.gate_code ? ` · gate ${v.gate_code}` : ""}${v.dog ? " · 🐕" : ""}</small></a>`)}</div>`
    : next ? html`<p class="mb0">Nothing today. Next: <strong>${niceDate(next.date, { weekday: "long", month: "short", day: "numeric" })}</strong>, ${next.n} ${w(c, next.n === 1 ? "Visit" : "Visits").toLowerCase()}.</p><p class="mb0" style="margin-top:.6rem"><a class="btn" href="/schedule/day?date=${next.date}">See that day</a></p>`
    : html`<p class="empty">Nothing scheduled today. <a href="/schedule">Open the schedule</a></p>`}</div>`;
}

async function weatherCard(c: C, today: string) {
  const s = c.get("settings");
  await ensureForecast(c.env.DB, s);
  if (c.get("demo")) await applySimulatedRain(c.env.DB, s);
  const days = await forecast(c.env.DB, today, 8);
  const t = days.slice(0, 2);
  const wet = days.filter((d) => d.precip_in > s.business.rainRuleIn && d.date > today);
  return html`<div class="card"><h2>Weather</h2>${t.length ? html`<div class="weather">${t.map((d, i) => html`<div class="wd ${d.precip_in > s.business.rainRuleIn ? "wet" : ""}"><div style="font-size:1.8rem">${weatherIcon(d.code, d.precip_in)}</div><strong>${i === 0 ? "Today" : "Tomorrow"}</strong><div>${d.hi_f != null ? `${Math.round(d.hi_f)}° / ${Math.round(d.lo_f ?? 0)}°` : ""}</div><small>${d.precip_in.toFixed(2)} in rain</small></div>`)}</div>`
    : html`<p class="muted">Forecast not loaded yet.</p>`}
${wet.length ? html`<div class="warn" style="margin:.8rem 0 0">🌧️ Heavy rain coming: ${wet.map((d) => `${niceDate(d.date)} (${d.precip_in.toFixed(2)} in${d.simulated ? ", simulated" : ""})`).join(", ")}. ${on(c, "rain_check") ? html`<a href="/schedule/rain">See the rain check</a>` : ""}</div>` : html`<p class="muted" style="margin-bottom:0">No rain over ${s.business.rainRuleIn} in this week. Light drizzle doesn't move anything.</p>`}</div>`;
}

async function proposalsCard(c: C) {
  const rain = on(c, "rain_check") ? await first<any>(c.env.DB, "SELECT * FROM proposals WHERE kind = 'rain' AND status = 'waiting' ORDER BY id DESC LIMIT 1") : null;
  const proposed = await val<number>(c.env.DB, "SELECT COUNT(*) FROM visits WHERE proposed = 1");
  if (!rain && !proposed) return "";
  return html`<div class="card" style="border-color:#f0d58a"><h2>Waiting for your OK</h2>
${rain ? html`<p>${rain.summary}</p><form method="post" action="/schedule/rain/${rain.id}/accept" class="row"><button class="btn primary">Accept reshuffle</button><a class="btn" href="/schedule/rain">See changes</a></form>` : ""}
${proposed ? html`<p>${proposed} proposed ${w(c, proposed === 1 ? "Visit" : "Visits").toLowerCase()} from newly signed plans.</p><form method="post" action="/schedule/accept-proposed" class="row"><button class="btn primary">Accept all</button><a class="btn" href="/schedule">Review on schedule</a></form>` : ""}</div>`;
}

async function moneyCard(c: C, today: string) {
  const r = await first<any>(c.env.DB, `SELECT
    COALESCE(SUM(CASE WHEN status='sent' AND (due_date IS NULL OR due_date >= ?) THEN total_cents - paid_cents - deposit_applied_cents END),0) AS due,
    COALESCE(SUM(CASE WHEN status='sent' AND due_date < ? THEN total_cents - paid_cents - deposit_applied_cents END),0) AS overdue,
    SUM(CASE WHEN status='sent' AND due_date < ? THEN 1 ELSE 0 END) AS n_over,
    SUM(CASE WHEN status='draft' THEN 1 ELSE 0 END) AS drafts FROM invoices`, today, today, today);
  const failed = on(c, "autopay") ? await val<number>(c.env.DB, "SELECT COUNT(*) FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.status = 'failed' AND i.status = 'sent'") : 0;
  return html`<div class="card"><h2>Money</h2><div class="stats">
<a href="/invoices?status=due"><div class="stat">${fmt(r?.due, { whole: true })}</div><div class="stat-label">Due</div></a>
<a href="/invoices?status=overdue"><div class="stat" style="color:${r?.overdue ? "#a33b25" : "inherit"}">${fmt(r?.overdue, { whole: true })}</div><div class="stat-label">Overdue (${r?.n_over ?? 0})</div></a></div>
${r?.drafts ? html`<p style="margin-bottom:0"><a href="/invoices?status=draft">${r.drafts} draft invoice${r.drafts === 1 ? "" : "s"} waiting for your OK →</a></p>` : ""}
${failed ? html`<p class="bad" style="margin:.6rem 0 0">⚠️ ${failed} autopay payment${failed === 1 ? "" : "s"} failed. <a href="/payments">Send a retry link</a></p>` : ""}</div>`;
}

async function quotesCard(c: C) {
  const rows = await all<any>(c.env.DB, "SELECT q.id, q.title, q.status, q.sent_at, c.name FROM quotes q JOIN customers c ON c.id = q.customer_id WHERE q.status IN ('sent','opened') ORDER BY q.sent_at LIMIT 5");
  return html`<div class="card"><div class="spread"><h2>${w(c, "Quotes")} waiting on a signature</h2><a href="/quotes/new">+ New</a></div>${rows.length ? html`<div class="list">${rows.map((q) => html`<a class="item" href="/quotes/${q.id}"><div class="spread"><span class="t">${q.name}</span>${statusPill(q.status)}</div><small>${q.title} · sent ${q.sent_at ? niceDate(q.sent_at) : ""}</small></a>`)}</div>` : html`<p class="empty">None waiting.</p>`}</div>`;
}

async function requestsCard(c: C) {
  const rows = await all<any>(c.env.DB, "SELECT * FROM requests WHERE status = 'new' ORDER BY created_at DESC LIMIT 5");
  return html`<div class="card"><h2>New work requests</h2>${rows.length ? html`<div class="list">${rows.map((r) => html`<a class="item" href="/requests#r${r.id}"><div class="t">${r.name}</div><small>${r.need.slice(0, 90)}</small></a>`)}</div>` : html`<p class="empty">No new requests.</p>`}</div>`;
}

async function hoursCard(c: C, today: string) {
  const s = c.get("settings");
  const mon = weekday(today) === 0 || weekday(today) === 6 ? addDays(weekStart(today), 7) : weekStart(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i)).filter((d) => s.business.workDays.includes(weekday(d)) && !s.business.closedDates.includes(d));
  const booked = await all<{ date: string; m: number }>(c.env.DB, "SELECT date, SUM(planned_minutes) AS m FROM visits WHERE date >= ? AND date <= ? AND status != 'skipped' GROUP BY date", mon, addDays(mon, 6));
  const per = dayMinutes(s.business) * s.business.crews;
  const total = booked.reduce((a, b) => a + b.m, 0);
  const avail = per * days.length;
  const pct = avail ? Math.min(100, Math.round((total / avail) * 100)) : 0;
  return html`<div class="card"><div class="spread"><h2>This week</h2>${on(c, "plan_week") ? html`<a href="/schedule/plan">Plan my week</a>` : ""}</div>
<div class="big-num">${Math.round(total / 6) / 10} <span style="font-size:1rem;font-weight:600" class="muted">of ${Math.round(avail / 60)} hours booked</span></div>
<div style="background:#ece6db;border-radius:999px;height:12px;margin:.5rem 0"><div style="width:${pct}%;background:${total > avail ? "#c8553d" : "var(--leaf)"};height:12px;border-radius:999px"></div></div>
<div class="row" style="gap:.3rem">${days.map((d) => { const m = booked.find((b) => b.date === d)?.m ?? 0; return html`<a class="pill ${m > per ? "red" : m > per * 0.85 ? "amber" : ""}" href="/schedule/day?date=${d}">${SHORT_DAYS[weekday(d)]} ${Math.round(m / 6) / 10}h</a>`; })}</div></div>`;
}

async function skipsCard(c: C) {
  const rows = await all<any>(c.env.DB, "SELECT s.*, c.name FROM skip_requests s JOIN customers c ON c.id = s.customer_id WHERE s.status = 'waiting' ORDER BY s.created_at LIMIT 5");
  if (!rows.length) return "";
  return html`<div class="card"><h2>Skip and move requests</h2><div class="list">${rows.map((r) => html`<div class="item"><div class="t">${r.name}</div><small>${r.kind === "pause" ? "Pause" : r.kind === "move" ? "Move" : "Skip"} ${r.from_date ? niceDate(r.from_date) : ""}${r.to_date && r.to_date !== r.from_date ? ` to ${niceDate(r.to_date)}` : ""}: ${r.note ?? ""}</small>
<form method="post" action="/skips/${r.id}/approve" class="row" style="margin-top:.4rem"><button class="btn small primary">Approve</button><button class="btn small" formaction="/skips/${r.id}/decline">Decline</button></form></div>`)}</div></div>`;
}

export { raw };
