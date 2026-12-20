/** Page frame: demo banner, top bar, menu (renamed, reordered, hidden and feature-switched per the owner), bottom tabs on phones. */
import { toSpanish } from "../lib/i18n";
import type { Context } from "hono";
import type { AppEnv } from "../lib/env";
import { isOn } from "../lib/features";
import { CSS } from "./css";
import { html, raw, Html, esc } from "./html";
import { leafSvg } from "./brand";

export type C = Context<AppEnv>;

/** A word as the owner calls it (Customize page can rename "Visits" to "Stops"). */
export function w(c: C, text: string): string {
  const l = c.get("labels") ?? {};
  if (l[`word:${text}`]) return l[`word:${text}`];
  // Also follow a renamed plural/singular pair: renaming "Visits" renames "Visit" if the singular wasn't set
  const plural = l[`word:${text}s`];
  if (plural && plural.endsWith("s")) return plural.slice(0, -1);
  const single = text.endsWith("s") ? l[`word:${text.slice(0, -1)}`] : undefined;
  if (single) return single + "s";
  return text;
}
/** A field label (Customize page renames fields). */
export const fl = (c: C, entity: string, field: string, text: string) => c.get("labels")?.[`field:${entity}.${field}`] || text;

export type MenuItem = { key: string; label: string; href: string; icon: string; feature: string; section: string };
export const MENU: MenuItem[] = [
  { key: "today", label: "Today", href: "/", icon: "☀️", feature: "core", section: "Daily work" },
  { key: "schedule", label: "Schedule", href: "/schedule", icon: "📅", feature: "schedule", section: "Daily work" },
  { key: "route", label: "Route", href: "/route", icon: "🚚", feature: "plan_week", section: "Daily work" },
  { key: "visits", label: "Visits", href: "/visits", icon: "✅", feature: "schedule", section: "Daily work" },
  { key: "customers", label: "Customers", href: "/customers", icon: "👥", feature: "customers", section: "Customers and sales" },
  { key: "plans", label: "Service plans", href: "/plans", icon: "🔁", feature: "service_plans", section: "Customers and sales" },
  { key: "pipeline", label: "Pipeline", href: "/pipeline", icon: "📋", feature: "pipeline", section: "Customers and sales" },
  { key: "requests", label: "Requests", href: "/requests", icon: "📨", feature: "requests", section: "Customers and sales" },
  { key: "quotes", label: "Quotes", href: "/quotes", icon: "📝", feature: "quotes", section: "Customers and sales" },
  { key: "jobs", label: "Jobs", href: "/jobs", icon: "🌱", feature: "jobs", section: "Customers and sales" },
  { key: "price_book", label: "Price book", href: "/price-book", icon: "🏷️", feature: "quotes", section: "Customers and sales" },
  { key: "invoices", label: "Invoices", href: "/invoices", icon: "📄", feature: "invoices", section: "Money" },
  { key: "payments", label: "Payments", href: "/payments", icon: "💳", feature: "payments", section: "Money" },
  { key: "renewals", label: "Renewals", href: "/renewals", icon: "🔄", feature: "renewals", section: "Money" },
  { key: "offers", label: "Seasonal offers", href: "/offers", icon: "🎁", feature: "offers", section: "Money" },
  { key: "receipts", label: "Receipts", href: "/receipts", icon: "🧾", feature: "receipts", section: "Money" },
  { key: "costing", label: "Job costing", href: "/costing", icon: "⏱️", feature: "job_costing", section: "Money" },
  { key: "budget", label: "Budget", href: "/budget", icon: "🎯", feature: "budget", section: "Money" },
  { key: "reports", label: "Reports", href: "/reports", icon: "📈", feature: "reports", section: "Money" },
  { key: "ask", label: "Ask Claude", href: "/ask", icon: "✨", feature: "ask_claude", section: "Money" },
  { key: "messages", label: "Messages", href: "/messages", icon: "💬", feature: "messages", section: "Messages" },
  { key: "chemicals", label: "Chemical log", href: "/chemicals", icon: "🧪", feature: "chemical_log", section: "More" },
  { key: "irrigation", label: "Irrigation", href: "/irrigation", icon: "💧", feature: "irrigation", section: "More" },
  { key: "referrals", label: "Referrals", href: "/referrals", icon: "⭐", feature: "reviews", section: "More" },
  { key: "equipment", label: "Equipment", href: "/equipment", icon: "🛠️", feature: "equipment", section: "More" },
  { key: "inventory", label: "Inventory", href: "/inventory", icon: "📦", feature: "inventory", section: "More" },
  { key: "snow", label: "Snow and ice", href: "/snow", icon: "❄️", feature: "snow", section: "More" },
  { key: "quickbooks", label: "QuickBooks export", href: "/quickbooks", icon: "📤", feature: "quickbooks", section: "More" },
  { key: "settings", label: "Settings", href: "/settings", icon: "⚙️", feature: "settings", section: "Settings" },
];

export const menuLabel = (c: C, m: MenuItem) => c.get("labels")?.[`menu:${m.key}`] || w(c, m.label);

export function visibleMenu(c: C): MenuItem[] {
  const s = c.get("settings");
  const feats = c.get("features") ?? {};
  const order = s?.menu.order ?? [];
  const hidden = new Set(s?.menu.hidden ?? []);
  const items = MENU.filter((m) => isOn(m.feature, feats) && !hidden.has(m.key));
  return items.sort((a, b) => {
    const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
    if (ia === -1 && ib === -1) return MENU.indexOf(a) - MENU.indexOf(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

export function brandVars(c: C) {
  const b = c.get("settings")?.brand;
  return `:root{--green:${safeColor(b?.green, "#1f5f3a")};--leaf:${safeColor(b?.leaf, "#7bb661")};--sand:${safeColor(b?.sand, "#f4efe6")};--ink:${safeColor(b?.ink, "#1d2521")}}`;
}
const safeColor = (v: string | undefined, d: string) => (v && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : d);

export function logoHtml(c: C, size = 30) {
  const b = c.get("settings")!.brand;
  const mark = b.logoKey ? `<img src="/brand/logo?v=${esc(b.logoKey)}" alt="">` : leafSvg("#ffffff22", b.leaf, size).replace('fill="#ffffff22"', 'fill="rgba(255,255,255,.14)"');
  return raw(`<span class="brandmark">${mark}<span>${esc(b.name)}</span></span>`);
}

export function head(c: C, title: string, extra: Html | string = "") {
  const b = c.get("settings")?.brand;
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="${b?.green ?? "#1f5f3a"}">
<title>${title} · ${b?.name ?? "Green Guys"}</title><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/static/icon.svg">
<link rel="preload" href="/static/inter.woff2" as="font" type="font/woff2" crossorigin>
<style>${raw(brandVars(c))}${raw(CSS)}</style>${extra}</head>`;
}

export const demoBanner = (c: C) => (c.get("demo") ? html`<div class="demo" role="note">Demo: sample data, test payments, nothing is sent to real customers.</div>` : "");

export function page(c: C, title: string, body: Html | string, opts: { active?: string; head?: Html | string; scripts?: Html | string; wide?: boolean } = {}) {
  const items = visibleMenu(c);
  const active = opts.active ?? "";
  const flash = c.req.query("ok");
  const err = c.req.query("err");
  let lastSection = "";
  const side = items.map((m) => {
    const sec = m.section !== lastSection ? `<div class="sec">${esc(m.section)}</div>` : "";
    lastSection = m.section;
    return raw(`${sec}<a href="${m.href}" class="${m.key === active ? "on" : ""}"><span aria-hidden="true">${m.icon}</span>${esc(menuLabel(c, m))}</a>`);
  });
  const bottomKeys = ["today", "schedule", "customers", "quotes"].filter((k) => items.some((m) => m.key === k));
  const bottom = bottomKeys.map((k) => { const m = items.find((x) => x.key === k)!; return raw(`<a href="${m.href}" class="${k === active ? "on" : ""}"><span class="ic" aria-hidden="true">${m.icon}</span>${esc(menuLabel(c, m))}</a>`); });
  return c.html(html`${head(c, title, opts.head ?? "")}<body>
${demoBanner(c)}
<header class="top"><a href="/">${logoHtml(c)}</a>
<form class="search" action="/search" role="search"><input type="search" name="q" placeholder="Search" aria-label="Search customers, addresses, quotes" value="${c.req.path === "/search" ? c.req.query("q") ?? "" : ""}"></form></header>
<div class="shell"><nav class="side" aria-label="Menu">${side}<div class="sec">Account</div><a href="/logout">↩︎ Sign out</a></nav>
<main id="main">${flash ? html`<div class="flash" role="status">${flash}</div>` : ""}${err ? html`<div class="bad" role="alert">${err}</div>` : ""}${body}</main></div>
<nav class="tabs-bottom" aria-label="Quick menu">${bottom}<a href="#" id="moreBtn"><span class="ic" aria-hidden="true">☰</span>More</a></nav>
<div class="more-sheet" id="moreSheet"><nav aria-label="All pages">${items.map((m) => raw(`<a href="${m.href}">${m.icon} ${esc(menuLabel(c, m))}</a>`))}<a href="/logout">↩︎ Sign out</a></nav></div>
<div class="offline-note" id="offlineNote"></div>
<script src="/static/app.js" defer></script>${opts.scripts ?? ""}
</body></html>`.s);
}

/** Customer-facing frame: branded, phone-first, no owner menu. */
export function customerPage(c: C, title: string, body: Html | string, opts: { head?: Html | string; scripts?: Html | string } = {}) {
  const b = c.get("settings")!.brand;
  const out = html`${head(c, title, opts.head ?? "")}<body class="cust">
${demoBanner(c)}
<header class="cust-top">${logoHtml(c, 34)}<div style="opacity:.85;font-size:.85rem;margin-top:.2rem">${b.tagline}</div></header>
<main>${c.req.query("ok") ? html`<div class="flash" role="status">${c.req.query("ok")}</div>` : ""}${c.req.query("err") ? html`<div class="bad" role="alert">${c.req.query("err")}</div>` : ""}${body}
<p class="muted" style="text-align:center;font-size:.85rem;margin-top:2rem">${b.name} · ${b.phone} · ${b.email}<br>WA contractor reg. ${b.lni}</p></main>
<script src="/static/app.js" defer></script>${opts.scripts ?? ""}
</body></html>`.s;
  return c.html(c.get("lang") === "es" ? toSpanish(out) : out);
}

/** A page for people who aren't signed in and aren't customers (login, public form, verify). */
export function plainPage(c: C, title: string, body: Html | string, opts: { scripts?: Html | string } = {}) {
  return c.html(html`${head(c, title)}<body class="cust">${demoBanner(c)}
<header class="cust-top">${logoHtml(c, 34)}</header><main>${c.req.query("err") ? html`<div class="bad" role="alert">${c.req.query("err")}</div>` : ""}${c.req.query("ok") ? html`<div class="flash">${c.req.query("ok")}</div>` : ""}${body}</main>
<script src="/static/app.js" defer></script>${opts.scripts ?? ""}</body></html>`.s);
}

export const back = (href: string, text: string) => html`<p class="mt0"><a href="${href}">← ${text}</a></p>`;
export const statusPill = (s: string) => {
  const map: Record<string, string> = { draft: "gray", sent: "blue", opened: "blue", signed: "green", declined: "red", expired: "gray", paid: "green", due: "amber", overdue: "red", scheduled: "blue", in_progress: "amber", done: "green", skipped: "gray", active: "green", paused: "amber", failed: "red", succeeded: "green", queued: "amber", held: "amber", waiting: "amber", new: "blue", approved: "green", cancelled: "gray", refunded: "gray", proposed: "amber", partial: "amber", void: "gray" };
  return html`<span class="pill ${map[s] ?? ""}">${s.replace(/_/g, " ")}</span>`;
};
