/** Settings: Features (switches), Customize, Brand, Business, Contract terms, Connections, Data. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, jsonScript, raw } from "../ui/html";
import { page, w, back, MENU, menuLabel, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { FEATURES, GROUPS, PRESETS, isOn, dependents, FEATURE } from "../lib/features";
import { saveSetting, ALL_CARDS, DEFAULT_BRAND, DEFAULT_BUSINESS, dayMinutes } from "../lib/settings";
import { sha256Hex, randomToken } from "../lib/crypto";
import { hashPassword } from "../lib/auth";
import { toCsv } from "../lib/csv";
import { loadSample, wipeSample, STAGES } from "../lib/seed";
import { backupNow } from "../lib/nightly";
import { stripeMode } from "../lib/stripe";
import { WEEKDAYS } from "../lib/plans";
import { MAP_HEAD, MAP_LAYERS_JS } from "./properties";
import { niceDate, on, base } from "./core";

const CARD_NAMES: Record<string, string> = { today_route: "Today's route + Start", weather: "Weather + rain warnings", proposals: "Waiting for your OK (rain reshuffle, proposed visits)", money_due: "Money due / overdue", quotes_waiting: "Quotes waiting on a signature", new_requests: "New work requests", week_hours: "This week: booked vs available hours", skips_waiting: "Skip and move requests", costing_waiting: "Job costing questions and what the CRM learned", insights: "Worth your attention (top insights)" };
const CARD_FEATURE: Record<string, string> = { today_route: "schedule", weather: "rain_check", proposals: "core", money_due: "invoices", quotes_waiting: "quotes", new_requests: "requests", week_hours: "schedule", skips_waiting: "skips", costing_waiting: "job_costing", insights: "reports" };
const WORDS = ["Customer", "Customers", "Property", "Properties", "Visit", "Visits", "Quote", "Quotes", "Job", "Jobs", "Invoices", "Payments", "Pipeline", "Messages"];
const FIELDS: [string, string, string][] = [["customer", "name", "Name"], ["customer", "phone", "Phone"], ["customer", "email", "Email"], ["property", "address", "Address"], ["property", "gate_code", "Gate code"], ["property", "dog", "Dog"], ["property", "parking", "Where to park"], ["property", "irrigation", "Irrigation controller"], ["property", "access_notes", "Access notes"], ["property", "no_mow", "Areas not to mow"], ["property", "preferences", "Customer preferences"]];
const TABLES = ["customers", "contacts", "properties", "service_plans", "visits", "quotes", "quote_options", "quote_lines", "invoices", "invoice_lines", "payments", "price_book_items", "jobs", "messages", "requests", "receipts", "audit_log"];

export function settingsRoutes(app: Hono<AppEnv>) {
  app.get("/settings", (c) => {
    const links: [string, string, string, string][] = [
      ["/settings/features", "Features", "Turn things on and off", "features"], ["/settings/customize", "Customize", "Rename, reorder, home cards, custom fields, stages", "customize"],
      ["/settings/brand", "Brand", "Logo, colors, business name, L&I number", "brand"], ["/settings/business", "Business", "Hours, crew, costs, margin floor, tax, rain rule", "settings"],
      ["/settings/contract", "Contract terms", "What customers sign", "signing"], ["/settings/connections", "Connections", "Stripe, email, texts", "settings"],
      ["/settings/data", "Data", "Import, export, backups, history, sample data", "settings"], ["/price-book", "Price book", "Services and prices", "quotes"], ["/messages?tab=templates", "Message templates", "What the CRM says, and quiet hours", "messages"],
      ["/settings/staff", "Staff", "Crew logins", "staff"],
    ];
    return page(c, "Settings", html`<h1>Settings</h1><div class="grid two">${links.filter((l) => isOn(l[3], c.get("features"))).map(([h, t, d]) => html`<a class="card" href="${h}" style="text-decoration:none;color:inherit;display:block"><h2 class="mt0">${t}</h2><p class="muted mb0">${d}</p></a>`)}</div>
<p class="muted">Signed in as ${c.env.OWNER_EMAIL ?? "the owner"}. <a href="/logout">Sign out</a></p>`, { active: "settings" });
  });

  // --- Features
  app.get("/settings/features", async (c) => {
    const st = c.get("features");
    const log = await all<any>(c.env.DB, "SELECT * FROM audit_log WHERE action = 'feature_switched' ORDER BY id DESC LIMIT 12");
    return page(c, "Features", html`${back("/settings", "Settings")}<h1>Features</h1><p class="muted">Off means gone from menus, home cards and automations. Nothing is deleted; turn it back on anytime.</p>
<div class="card"><h2 class="mt0">Presets</h2><form method="post" action="/settings/features/preset" class="row">${Object.entries(PRESETS).map(([k, p]) => html`<button class="btn" name="preset" value="${k}">${p.name}</button>`)}</form><p class="muted mb0">"Just starting" keeps the core and turns off extras. "Everything" turns all on (things that need an outside account still wait for it).</p></div>
${GROUPS.map((g) => html`<div class="card"><h2 class="mt0">${g}</h2>${FEATURES.filter((f) => f.group === g).map((f) => {
      const onNow = isOn(f.key, st);
      const raw_ = f.locked ? true : st[f.key] ?? f.defaultOn;
      const blocked = !f.locked && raw_ && !onNow;
      const needEnv = (f.needsEnv ?? []).filter((k) => !(c.env as any)[k]);
      return html`<div class="switch"><div class="txt"><strong>${f.name}</strong><div>${f.description}</div><div class="meta">${f.needs ? html`⚙️ ${f.needs}${needEnv.length ? " (not connected yet)" : " (connected)"} · ` : ""}${f.dependsOn?.length ? html`Needs: ${f.dependsOn.map((d) => FEATURE[d]?.name).join(", ")} · ` : ""}${f.locked ? "Always on" : ""}${blocked ? html`<span style="color:#a33b25">On, but waiting for ${f.dependsOn!.filter((d) => !isOn(d, st)).map((d) => FEATURE[d]?.name).join(", ")}</span>` : ""}</div></div>
<form method="post" action="/settings/features/${f.key}"><label class="toggle" title="${f.locked ? "Always on" : onNow ? "Turn off" : "Turn on"}"><input type="checkbox" name="on" value="1" ${raw_ ? "checked" : ""} ${f.locked ? "disabled" : ""} onchange="this.form.submit()" aria-label="${f.name}"><span></span></label><noscript><button class="btn small">Save</button></noscript></form></div>`;
    })}</div>`)}
<div class="card"><h2 class="mt0">Changes</h2>${log.length ? html`<ul class="timeline">${log.map((l) => html`<li>${l.detail}<br><small>${l.at}</small></li>`)}</ul>` : html`<p class="muted">No changes yet.</p>`}</div>`, { active: "settings" });
  });
  app.post("/settings/features/preset", async (c) => {
    const f = await c.req.parseBody();
    const p = PRESETS[String(f.preset)];
    if (!p) return c.redirect("/settings/features");
    for (const ft of FEATURES.filter((x) => !x.locked)) await run(c.env.DB, "INSERT INTO features (key, on_off) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET on_off = excluded.on_off, updated_at = datetime('now')", ft.key, p.on.includes(ft.key) ? 1 : 0);
    await audit(c.env.DB, "feature_switched", { detail: `Preset: ${p.name}` });
    return c.redirect(`/settings/features?ok=${encodeURIComponent(`Preset applied: ${p.name}`)}`);
  });
  app.post("/settings/features/:key", async (c) => {
    const key = c.req.param("key");
    const ft = FEATURE[key];
    if (!ft || ft.locked) return c.redirect("/settings/features");
    const f = await c.req.parseBody();
    const onNow = f.on === "1";
    await run(c.env.DB, "INSERT INTO features (key, on_off) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET on_off = excluded.on_off, updated_at = datetime('now')", key, onNow ? 1 : 0);
    await audit(c.env.DB, "feature_switched", { detail: `${ft.name}: ${onNow ? "on" : "off"}` });
    const deps = dependents(key).map((d) => FEATURE[d].name);
    return c.redirect(`/settings/features?ok=${encodeURIComponent(`${ft.name} is ${onNow ? "on" : "off"}${!onNow && deps.length ? `. Also paused: ${deps.join(", ")}` : ""}`)}#${key}`);
  });

  // --- Customize
  app.get("/settings/customize", async (c) => {
    const s = c.get("settings");
    const labels = c.get("labels");
    const stages = await all<any>(c.env.DB, "SELECT * FROM pipeline_stages ORDER BY position");
    const fields = await all<any>(c.env.DB, "SELECT * FROM custom_fields ORDER BY entity, position, id");
    const order = [...MENU].sort((a, b) => { const ia = s.menu.order.indexOf(a.key), ib = s.menu.order.indexOf(b.key); return (ia === -1 ? 999 + MENU.indexOf(a) : ia) - (ib === -1 ? 999 + MENU.indexOf(b) : ib); }).filter((m) => isOn(m.feature, c.get("features")));
    const cards = [...s.homeCards, ...ALL_CARDS.filter((k) => !s.homeCards.includes(k))];
    return page(c, "Customize", html`${back("/settings", "Settings")}<h1>Customize</h1>
<form class="card" method="post" action="/settings/customize/words"><h2 class="mt0">Words</h2><p class="muted">Call things what you call them. Renaming "Visits" to "Stops" changes it everywhere.</p><div class="form-row three">${WORDS.map((wd) => html`<div><label>${wd}</label><input name="w_${wd}" value="${labels[`word:${wd}`] ?? ""}" placeholder="${wd}"></div>`)}</div><div class="row"><button class="btn primary">Save words</button><button class="btn" formaction="/settings/customize/reset?what=words">Reset to default</button></div></form>
<form class="card" method="post" action="/settings/customize/menu"><h2 class="mt0">Menu</h2><p class="muted">Rename, reorder (lower numbers first) and hide menu items.</p><table><thead><tr><th>Order</th><th>Name</th><th>Show</th></tr></thead><tbody>${order.map((m, i) => html`<tr><td><input name="o_${m.key}" type="number" value="${i + 1}" style="width:4.5rem" aria-label="Order for ${m.label}"></td><td><input name="l_${m.key}" value="${labels[`menu:${m.key}`] ?? ""}" placeholder="${menuLabel(c, m)}" aria-label="Name for ${m.label}"></td><td><input type="checkbox" name="s_${m.key}" value="1" ${s.menu.hidden.includes(m.key) ? "" : "checked"} aria-label="Show ${m.label}"></td></tr>`)}</tbody></table><div class="row"><button class="btn primary">Save menu</button><button class="btn" formaction="/settings/customize/reset?what=menu">Reset to default</button></div></form>
<form class="card" method="post" action="/settings/customize/cards"><h2 class="mt0">Home cards</h2><p class="muted">Choose and order the cards on Today.</p>${cards.filter((k) => isOn(CARD_FEATURE[k], c.get("features"))).map((k) => html`<div class="row" style="padding:.3rem 0"><input name="o_${k}" type="number" value="${s.homeCards.includes(k) ? s.homeCards.indexOf(k) + 1 : 99}" style="width:4.5rem" aria-label="Order"><label class="check" style="margin:0"><input type="checkbox" name="c_${k}" value="1" ${s.homeCards.includes(k) ? "checked" : ""}> ${CARD_NAMES[k]}</label></div>`)}<div class="row"><button class="btn primary">Save cards</button><button class="btn" formaction="/settings/customize/reset?what=cards">Reset to default</button></div></form>
<form class="card" method="post" action="/settings/customize/fields"><h2 class="mt0">Field names</h2><div class="form-row three">${FIELDS.map(([e, k, d]) => html`<div><label>${d} <small class="muted">(${e})</small></label><input name="f_${e}.${k}" value="${labels[`field:${e}.${k}`] ?? ""}" placeholder="${d}"></div>`)}</div><div class="row"><button class="btn primary">Save field names</button><button class="btn" formaction="/settings/customize/reset?what=fields">Reset to default</button></div></form>
<div class="card" id="custom"><h2 class="mt0">Custom fields</h2>${fields.length ? html`<table>${fields.map((f) => html`<tr><td>${f.label}</td><td>${f.entity}</td><td>${f.type}${f.options ? `: ${f.options}` : ""}</td><td><form method="post" action="/settings/customize/fields/${f.id}/delete"><button class="btn small danger">Remove</button></form></td></tr>`)}</table>` : html`<p class="muted">None yet.</p>`}
<form method="post" action="/settings/customize/fields/new" class="form-row three"><div><label>Label</label><input name="label" required placeholder="e.g. Sprinkler zones"></div><div><label>On</label><select name="entity"><option value="customer">Customers</option><option value="property">Properties</option><option value="quote">Quotes</option><option value="visit">Visits</option></select></div><div><label>Type</label><select name="type"><option value="text">Text</option><option value="number">Number</option><option value="yesno">Yes / no</option><option value="dropdown">Dropdown</option><option value="date">Date</option><option value="photo">Photo</option></select></div><div><label>Dropdown choices (comma separated)</label><input name="options"></div><div style="align-self:end"><button class="btn primary">Add field</button></div></form></div>
<form class="card" id="stages" method="post" action="/settings/customize/stages"><h2 class="mt0">Pipeline stages</h2><table><thead><tr><th>Stage</th><th>Amber after (days)</th></tr></thead><tbody>${stages.map((st) => html`<tr><td><input name="n_${st.id}" value="${st.name}" aria-label="Stage name"></td><td><input name="d_${st.id}" type="number" value="${st.stale_days}" style="width:5rem" aria-label="Days before amber"></td></tr>`)}</tbody></table><div class="row"><button class="btn primary">Save stages</button><button class="btn" formaction="/settings/customize/reset?what=stages">Reset to default</button></div></form>`, { active: "settings" });
  });
  app.post("/settings/customize/words", async (c) => {
    const f = await c.req.parseBody();
    for (const wd of WORDS) await setLabel(c, `word:${wd}`, String(f[`w_${wd}`] ?? "").trim());
    await audit(c.env.DB, "customized", { detail: "words" });
    return c.redirect("/settings/customize?ok=Saved");
  });
  app.post("/settings/customize/menu", async (c) => {
    const f = await c.req.parseBody();
    const s = c.get("settings");
    const order = MENU.map((m) => ({ k: m.key, o: Number(f[`o_${m.key}`] ?? 999) })).sort((a, b) => a.o - b.o).map((x) => x.k);
    const hidden = MENU.filter((m) => f[`o_${m.key}`] != null && f[`s_${m.key}`] !== "1").map((m) => m.key).concat(s.menu.hidden.filter((k) => f[`o_${k}`] == null));
    await saveSetting(c.env.DB, "menu", { order, hidden });
    for (const m of MENU) if (f[`l_${m.key}`] != null) await setLabel(c, `menu:${m.key}`, String(f[`l_${m.key}`]).trim());
    await audit(c.env.DB, "customized", { detail: "menu" });
    return c.redirect("/settings/customize?ok=Saved");
  });
  app.post("/settings/customize/cards", async (c) => {
    const f = await c.req.parseBody();
    const cards = ALL_CARDS.filter((k) => f[`c_${k}`] === "1").sort((a, b) => Number(f[`o_${a}`] ?? 99) - Number(f[`o_${b}`] ?? 99));
    await saveSetting(c.env.DB, "homeCards", cards);
    return c.redirect("/settings/customize?ok=Saved");
  });
  app.post("/settings/customize/fields", async (c) => {
    const f = await c.req.parseBody();
    for (const [e, k] of FIELDS) await setLabel(c, `field:${e}.${k}`, String(f[`f_${e}.${k}`] ?? "").trim());
    return c.redirect("/settings/customize?ok=Saved");
  });
  app.post("/settings/customize/fields/new", async (c) => {
    const f = await c.req.parseBody();
    const ent = ["customer", "property", "quote", "visit"].includes(String(f.entity)) ? String(f.entity) : "customer";
    const type = ["text", "number", "yesno", "dropdown", "date", "photo"].includes(String(f.type)) ? String(f.type) : "text";
    await run(c.env.DB, "INSERT INTO custom_fields (entity, label, type, options, position) VALUES (?,?,?,?, (SELECT COALESCE(MAX(position),0)+1 FROM custom_fields))", ent, String(f.label).slice(0, 60), type, String(f.options ?? "") || null);
    return c.redirect("/settings/customize?ok=Field+added#custom");
  });
  app.post("/settings/customize/fields/:id/delete", async (c) => {
    await run(c.env.DB, "DELETE FROM custom_fields WHERE id = ?", Number(c.req.param("id")));
    return c.redirect("/settings/customize?ok=Removed#custom");
  });
  app.post("/settings/customize/stages", async (c) => {
    const f = await c.req.parseBody();
    for (const st of await all<any>(c.env.DB, "SELECT id FROM pipeline_stages")) {
      if (f[`n_${st.id}`] != null) await run(c.env.DB, "UPDATE pipeline_stages SET name = ?, stale_days = ? WHERE id = ?", String(f[`n_${st.id}`]).slice(0, 40), Number(f[`d_${st.id}`]) || 7, st.id);
    }
    return c.redirect("/settings/customize?ok=Saved#stages");
  });
  app.post("/settings/customize/reset", async (c) => {
    const what = c.req.query("what");
    if (what === "words") await run(c.env.DB, "DELETE FROM labels WHERE key LIKE 'word:%'");
    if (what === "fields") await run(c.env.DB, "DELETE FROM labels WHERE key LIKE 'field:%'");
    if (what === "menu") { await run(c.env.DB, "DELETE FROM labels WHERE key LIKE 'menu:%'"); await run(c.env.DB, "DELETE FROM settings WHERE key = 'menu'"); }
    if (what === "cards") await run(c.env.DB, "DELETE FROM settings WHERE key = 'homeCards'");
    if (what === "stages") for (const [key, name] of STAGES) await run(c.env.DB, "UPDATE pipeline_stages SET name = ?, stale_days = 7 WHERE key = ?", name, key);
    await audit(c.env.DB, "customized", { detail: `reset ${what}` });
    return c.redirect("/settings/customize?ok=Reset+to+default");
  });

  // --- Brand
  app.get("/brand/logo", async (c) => {
    const key = c.get("settings").brand.logoKey;
    const o = key ? await c.env.FILES.get(key) : null;
    return o ? c.body(o.body, 200, { "content-type": o.httpMetadata?.contentType ?? "image/png", "cache-control": "public, max-age=86400" }) : c.redirect("/static/icon.svg");
  });
  app.get("/settings/brand", async (c) => {
    const b = c.get("settings").brand;
    const anyCust = await first<any>(c.env.DB, "SELECT customer_id FROM customer_links WHERE revoked = 0 LIMIT 1");
    const { customerToken } = await import("../lib/links");
    const preview = anyCust ? `/c/${await customerToken(c.env.DB, anyCust.customer_id)}` : null;
    const field = (k: keyof typeof b, label: string, type = "text") => html`<div><label for="${k}">${label}</label><input id="${k}" name="${k}" type="${type}" value="${String(b[k] ?? "")}"></div>`;
    return page(c, "Brand", html`${back("/settings", "Settings")}<h1>Brand</h1><div class="grid two"><form class="card" method="post" action="/settings/brand" enctype="multipart/form-data">
${field("name", "Business name")}${field("tagline", "Tagline")}<div class="form-row">${field("phone", "Phone", "tel")}${field("email", "Email", "email")}</div>${field("website", "Website")}${field("lni", "WA L&I contractor registration #")}
<small class="muted">Printed on quotes, contracts and invoices. Washington requires landscapers doing certain work to register; check yours.</small>
<div class="form-row"><div><label>Deep green</label><input type="color" name="green" value="${b.green}"></div><div><label>Leaf green</label><input type="color" name="leaf" value="${b.leaf}"></div><div><label>Background (sand)</label><input type="color" name="sand" value="${b.sand}"></div><div><label>Text</label><input type="color" name="ink" value="${b.ink}"></div></div>
<label>Logo (PNG, JPG or SVG)</label>${b.logoKey ? html`<p><img src="/brand/logo?v=${b.logoKey}" alt="Current logo" style="max-height:60px"> <label class="check"><input type="checkbox" name="remove_logo" value="1"> Remove</label></p>` : html`<p class="muted">No logo yet: the leaf wordmark is used.</p>`}<input type="file" name="logo" accept="image/png,image/jpeg,image/svg+xml">
<div class="row" style="margin-top:1rem"><button class="btn primary">Save brand</button><button class="btn" formaction="/settings/brand/reset">Reset to default</button></div></form>
<div class="card"><h2 class="mt0">Customer page preview</h2>${preview ? html`<iframe src="${preview}" title="Customer page preview" style="width:100%;height:640px;border:1px solid #e3ddd2;border-radius:12px"></iframe>` : html`<p class="muted">Add a customer to see a preview.</p>`}</div></div>`, { active: "settings" });
  });
  app.post("/settings/brand", async (c) => {
    const f = await c.req.parseBody();
    const b = { ...c.get("settings").brand };
    for (const k of ["name", "tagline", "phone", "email", "website", "lni"] as const) if (f[k] != null) b[k] = String(f[k]).slice(0, 120);
    for (const k of ["green", "leaf", "sand", "ink"] as const) if (/^#[0-9a-fA-F]{6}$/.test(String(f[k] ?? ""))) b[k] = String(f[k]);
    const logo = f.logo as File;
    if (logo && typeof logo === "object" && logo.size && logo.size < 2_000_000) {
      const key = `brand/logo-${Date.now()}`;
      await c.env.FILES.put(key, await logo.arrayBuffer(), { httpMetadata: { contentType: logo.type || "image/png" } });
      b.logoKey = key;
    }
    if (f.remove_logo === "1") b.logoKey = null;
    await saveSetting(c.env.DB, "brand", b);
    await audit(c.env.DB, "brand_changed");
    return c.redirect("/settings/brand?ok=Saved");
  });
  app.post("/settings/brand/reset", async (c) => { await saveSetting(c.env.DB, "brand", DEFAULT_BRAND); return c.redirect("/settings/brand?ok=Reset"); });

  // --- Business
  app.get("/settings/business", (c) => {
    const b = c.get("settings").business;
    return page(c, "Business", html`${back("/settings", "Settings")}<h1>Business</h1><form method="post" action="/settings/business">
<div class="card"><h2 class="mt0">Work days and crew</h2><div class="row">${WEEKDAYS.map((d, i) => html`<label class="check" style="margin:0 .6rem 0 0"><input type="checkbox" name="wd" value="${i}" ${b.workDays.includes(i) ? "checked" : ""}> ${d.slice(0, 3)}</label>`)}</div>
<div class="form-row three"><div><label>Start</label><input type="time" name="workStart" value="${b.workStart}"></div><div><label>End</label><input type="time" name="workEnd" value="${b.workEnd}"></div><div><label>Lunch (minutes)</label><input type="number" name="lunchMinutes" value="${b.lunchMinutes}"></div>
<div><label>People per crew</label><input type="number" name="crewSize" min="1" value="${b.crewSize}"></div><div><label>Crews</label><input type="number" name="crews" min="1" max="5" value="${b.crews}"></div><div><label>Crew cost per hour ($, for margin)</label><input name="crewHour" value="${(b.crewHourCents / 100).toFixed(2)}" inputmode="decimal"></div></div>
<p class="muted">That's ${Math.round(dayMinutes(b) / 6) / 10} working hours a day per crew.</p><label>Closed dates (holidays), one per line</label><textarea name="closed" rows="3">${b.closedDates.join("\n")}</textarea></div>
<div class="card"><h2 class="mt0">Money</h2><div class="form-row three"><div><label>Margin floor (%)</label><input type="number" name="marginFloorPct" value="${b.marginFloorPct}"></div><div><label>Default deposit (%)</label><input type="number" name="depositPct" value="${b.depositPct}"></div><div><label>Invoice due in (days)</label><input type="number" name="paymentTermsDays" value="${b.paymentTermsDays}"></div>
<div><label>Quotes valid for (days)</label><input type="number" name="quoteValidDays" value="${b.quoteValidDays}"></div><div><label>Add-ons under this skip the full contract ($)</label><input name="smallAddon" value="${(b.smallAddonCents / 100).toFixed(0)}" inputmode="decimal"></div><div><label>Tax rate when the state lookup is down (%)</label><input type="number" step="0.01" name="taxFallbackPct" value="${b.taxFallbackPct}"></div></div></div>
<div class="card"><h2 class="mt0">Reviews</h2><label>Your Google review link (used in review requests)</label><input name="reviewLink" value="${b.reviewLink}" placeholder="https://g.page/r/..."></div>
<div class="card"><h2 class="mt0">Rain rule</h2><label>Move mowing only if more than this much rain is forecast (inches)</label><input type="number" step="0.05" name="rainRuleIn" value="${b.rainRuleIn}" style="max-width:10rem"><p class="muted">Seattle drizzles constantly, so light rain doesn't cancel anything.</p></div>
<div class="card"><h2 class="mt0">Home base and service area</h2><p class="muted">Tap the map to move home base (where the day starts and ends). Use "Draw service area" to outline where you work.</p><div id="map" class="map" style="height:380px"></div>
<div class="row" style="margin-top:.5rem"><button type="button" class="btn small" id="drawArea">Draw service area</button><button type="button" class="btn small" id="doneArea">Finish area</button><button type="button" class="btn small danger" id="clearArea">Clear area</button></div>
<input type="hidden" name="base" id="baseIn" value="${JSON.stringify(b.base)}"><input type="hidden" name="area" id="areaIn" value="${JSON.stringify(b.serviceArea)}"></div>
<div class="row"><button class="btn primary big">Save</button></div></form><form method="post" action="/settings/business/reset" style="margin-top:.6rem"><button class="btn">Reset to default</button></form>`,
      { active: "settings", head: MAP_HEAD, scripts: html`<script>(function(){var b=${jsonScript(b.base)},area=${jsonScript(b.serviceArea)};${raw(MAP_LAYERS_JS.replace(/\n/g, ""))}
var m=L.map('map').setView([b.lat,b.lng],11);ggLayers(m);var mk=L.marker([b.lat,b.lng]).addTo(m).bindTooltip('Home base');var poly=area?L.polygon(area.map(function(p){return[p[1],p[0]]}),{color:'#7bb661'}).addTo(m):null;var drawing=false,pts=[];
m.on('click',function(e){if(drawing){pts.push([e.latlng.lng,e.latlng.lat]);if(poly)m.removeLayer(poly);poly=L.polygon(pts.map(function(p){return[p[1],p[0]]}),{color:'#7bb661'}).addTo(m);return}mk.setLatLng(e.latlng);document.getElementById('baseIn').value=JSON.stringify({lat:e.latlng.lat,lng:e.latlng.lng,label:'Home base'})});
document.getElementById('drawArea').onclick=function(){drawing=true;pts=[];};document.getElementById('doneArea').onclick=function(){drawing=false;if(pts.length>2)document.getElementById('areaIn').value=JSON.stringify(pts)};document.getElementById('clearArea').onclick=function(){drawing=false;pts=[];if(poly)m.removeLayer(poly);poly=null;document.getElementById('areaIn').value='null'};})();</script>` });
  });
  app.post("/settings/business", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const b = { ...c.get("settings").business };
    const num = (k: string, d: number) => (Number.isFinite(Number(f[k])) && String(f[k]) !== "" ? Number(f[k]) : d);
    b.workDays = ([] as unknown[]).concat(f.wd ?? []).map(Number).filter((n) => n >= 0 && n <= 6);
    b.workStart = /^\d\d:\d\d$/.test(String(f.workStart)) ? String(f.workStart) : b.workStart;
    b.workEnd = /^\d\d:\d\d$/.test(String(f.workEnd)) ? String(f.workEnd) : b.workEnd;
    b.lunchMinutes = num("lunchMinutes", b.lunchMinutes); b.crewSize = Math.max(1, num("crewSize", b.crewSize)); b.crews = Math.min(5, Math.max(1, num("crews", b.crews)));
    b.crewHourCents = Math.round(num("crewHour", b.crewHourCents / 100) * 100);
    b.marginFloorPct = num("marginFloorPct", b.marginFloorPct); b.depositPct = num("depositPct", b.depositPct); b.paymentTermsDays = num("paymentTermsDays", b.paymentTermsDays); b.quoteValidDays = num("quoteValidDays", b.quoteValidDays);
    b.smallAddonCents = Math.round(num("smallAddon", b.smallAddonCents / 100) * 100); b.taxFallbackPct = num("taxFallbackPct", b.taxFallbackPct); b.rainRuleIn = num("rainRuleIn", b.rainRuleIn);
    b.reviewLink = /^https:\/\/\S+$/.test(String(f.reviewLink ?? "").trim()) ? String(f.reviewLink).trim().slice(0, 300) : "";
    b.closedDates = String(f.closed ?? "").split(/\s+/).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    try { const base_ = JSON.parse(String(f.base)); if (Number.isFinite(base_.lat) && Number.isFinite(base_.lng)) b.base = { lat: base_.lat, lng: base_.lng, label: "Home base" }; } catch { /* keep */ }
    try { const a = JSON.parse(String(f.area)); b.serviceArea = Array.isArray(a) && a.length > 2 ? a : null; } catch { /* keep */ }
    await saveSetting(c.env.DB, "business", b);
    await audit(c.env.DB, "business_settings_changed");
    return c.redirect("/settings/business?ok=Saved");
  });
  app.post("/settings/business/reset", async (c) => { await saveSetting(c.env.DB, "business", DEFAULT_BUSINESS); return c.redirect("/settings/business?ok=Reset"); });

  // --- Contract terms
  app.get("/settings/contract", async (c) => {
    const versions = await all<any>(c.env.DB, "SELECT * FROM contract_terms ORDER BY id DESC");
    const cur = versions[0];
    return page(c, "Contract terms", html`${back("/settings", "Settings")}<h1>Contract terms</h1><div class="bad"><strong>Have a Washington lawyer read this before using it with real customers.</strong> It's a plain, fair starting template, not legal advice.</div>
<form class="card" method="post" action="/settings/contract"><label for="t">The terms customers sign</label><textarea id="t" name="text" rows="22" style="font-size:.9rem">${cur?.text ?? ""}</textarea><p class="muted">Saving makes a new version with its own fingerprint. Quotes already signed keep the version they signed.</p><p><button class="btn primary">Save new version</button></p></form>
<div class="card"><h2 class="mt0">Versions</h2><table>${versions.map((v, i) => html`<tr><td>${i === 0 ? html`<strong>Current</strong>` : `v${versions.length - i}`}</td><td>${v.created_at}</td><td style="word-break:break-all;font-size:.8rem">${v.sha256}</td></tr>`)}</table></div>`, { active: "settings" });
  });
  app.post("/settings/contract", async (c) => {
    const f = await c.req.parseBody();
    const text = String(f.text ?? "").trim();
    if (text.length < 50) return c.redirect("/settings/contract?err=Terms+look+too+short");
    const sha = await sha256Hex(text);
    const cur = await first<any>(c.env.DB, "SELECT sha256 FROM contract_terms ORDER BY id DESC LIMIT 1");
    if (cur?.sha256 !== sha) await run(c.env.DB, "INSERT INTO contract_terms (text, sha256) VALUES (?,?)", text, sha);
    await audit(c.env.DB, "contract_terms_changed", { detail: sha.slice(0, 12) });
    return c.redirect("/settings/contract?ok=Saved+as+a+new+version");
  });

  // --- Connections
  app.get("/settings/connections", (c) => {
    const env = c.env;
    const mode = stripeMode(env);
    const row = (name: string, ok: boolean, okText: string, steps: string[]) => html`<div class="card"><div class="spread"><h2 class="mt0">${name}</h2><span class="pill ${ok ? "green" : "gray"}">${ok ? "Connected" : "Not connected"}</span></div>${ok ? html`<p>${okText}</p>` : ""}<details ${ok ? "" : "open"}><summary>How to connect</summary><ol>${steps.map((s) => html`<li>${raw(s)}</li>`)}</ol></details></div>`;
    return page(c, "Connections", html`${back("/settings", "Settings")}<h1>Connections</h1>${c.get("demo") ? html`<div class="warn">Demo mode is on: even when connected, nothing is sent to real customers and payments are test-only.</div>` : ""}
${row("Stripe (payments)", mode !== "simulated", mode === "live" ? "Live keys: real money." : "Test keys: Stripe test mode, no real money.", ["Make a Stripe account at stripe.com (Business type: Landscaping).", "In Stripe, Developers → API keys: copy the <strong>Secret key</strong>.", `Developers → Webhooks → Add endpoint: <code>${base(c)}/stripe/webhook</code>, events: checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, payment_intent.succeeded, payment_intent.payment_failed, charge.refunded. Copy the <strong>Signing secret</strong>.`, "Whoever manages the Cloudflare account runs: <code>wrangler secret put STRIPE_SECRET_KEY</code> and <code>wrangler secret put STRIPE_WEBHOOK_SECRET</code>.", "Turn on US bank account (ACH) payments in Stripe → Settings → Payment methods."])}
${row("Email sending", !!(env.RESEND_API_KEY && env.EMAIL_FROM), `Sending as ${env.EMAIL_FROM}.`, ["Make a Resend account (resend.com) and add your domain (they show the DNS records to add).", "Create an API key.", "Run <code>wrangler secret put RESEND_API_KEY</code> and <code>wrangler secret put EMAIL_FROM</code> (like <code>Green Guys &lt;hello@yourdomain.com&gt;</code>).", "Turn on Email sending in Features."])}
${row("Text messages", !!(env.TWILIO_SID && env.TWILIO_TOKEN && env.TWILIO_FROM), `Texting from ${env.TWILIO_FROM}.`, ["Make a Twilio account and buy a local Seattle (206) number.", "Register for A2P 10DLC (US carriers require it for business texting; takes a few days).", "Run <code>wrangler secret put TWILIO_SID</code>, <code>TWILIO_TOKEN</code>, <code>TWILIO_FROM</code>.", "Turn on Text messages in Features."])}
${row("Ask Claude", !!env.ANTHROPIC_API_KEY, "Connected. Questions on the Ask Claude page are answered from your CRM's numbers. Each one costs a few cents, billed by Anthropic.", ["Make an account at <strong>platform.claude.com</strong> (Anthropic, the company that makes Claude) and add a payment card. A few dollars of credit goes a long way.", "Under API keys, create a key and copy it.", "Whoever manages the Cloudflare account runs: <code>wrangler secret put ANTHROPIC_API_KEY</code> and pastes the key.", "Open Ask Claude from the menu. The CRM sends totals only, never customer names or contact details."])}
${row("Weather (Open-Meteo)", true, "Free, no key needed. Checked nightly.", [])}
${row("Maps and address lookup", true, "OpenStreetMap, Esri satellite imagery and Nominatim. Free, no key needed.", [])}
${row("WA sales tax lookup", true, "Washington Department of Revenue's free rate lookup by address.", [])}`, { active: "settings" });
  });

  // --- Data
  app.get("/settings/data", async (c) => {
    const backups = await all<any>(c.env.DB, "SELECT * FROM backups ORDER BY id DESC LIMIT 10");
    const page_ = Math.max(0, Number(c.req.query("p") ?? 0));
    const logs = await all<any>(c.env.DB, "SELECT a.*, c.name FROM audit_log a LEFT JOIN customers c ON c.id = a.customer_id ORDER BY a.id DESC LIMIT 50 OFFSET ?", page_ * 50);
    const samples = await val<number>(c.env.DB, "SELECT COUNT(*) FROM customers WHERE is_sample = 1");
    return page(c, "Data", html`${back("/settings", "Settings")}<h1>Data</h1>
<div class="card"><h2 class="mt0">Sample data</h2><p>${samples ? `${samples} sample customers are loaded.` : "No sample data loaded."} Wiping removes only sample customers and everything attached to them.</p><div class="row"><form method="post" action="/settings/data/load-sample"><button class="btn primary">${samples ? "Reload sample data" : "Load sample data"}</button></form>${samples ? html`<form method="post" action="/settings/data/wipe-sample"><button class="btn danger">Wipe sample data</button></form>` : ""}</div></div>
<div class="card"><h2 class="mt0">Import and export</h2><p><a class="btn" href="/customers/import">Import customers from CSV</a></p><p class="muted">Download any list as a spreadsheet (CSV):</p><div class="row">${TABLES.map((t) => html`<a class="btn small" href="/settings/data/export/${t}">${t.replace(/_/g, " ")}</a>`)}</div></div>
<div class="card"><h2 class="mt0">Backups</h2><p class="muted">${on(c, "backups") ? "A full copy is saved every night." : "Nightly backups are off (Features)."}</p><form method="post" action="/settings/data/backup"><button class="btn">Back up now</button></form>${backups.length ? html`<table style="margin-top:.6rem">${backups.map((b) => html`<tr><td>${b.created_at}</td><td>${Math.round(b.bytes / 1024)} KB</td><td><a href="/settings/data/backup/${b.id}">Download</a></td></tr>`)}</table>` : ""}</div>
<div class="card"><h2 class="mt0">History (audit log)</h2><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>${logs.map((l) => html`<tr><td style="white-space:nowrap"><small>${l.at}</small></td><td>${l.who}</td><td>${l.action.replace(/_/g, " ")}${l.name ? html` · <a href="/customers/${l.customer_id}">${l.name}</a>` : ""}${l.detail ? html`<br><small class="muted">${l.detail}</small>` : ""}</td></tr>`)}</tbody></table>
<div class="row">${page_ > 0 ? html`<a class="btn small" href="?p=${page_ - 1}">Newer</a>` : ""}${logs.length === 50 ? html`<a class="btn small" href="?p=${page_ + 1}">Older</a>` : ""}</div></div>`, { active: "settings" });
  });
  app.post("/settings/data/load-sample", async (c) => {
    const r = await loadSample(c.env.DB);
    await audit(c.env.DB, "sample_loaded", { detail: `${r.customers} customers` });
    return c.redirect(`/?ok=${encodeURIComponent(`Sample data loaded: ${r.customers} customers, ${r.properties} properties, ${r.plans} plans.`)}`);
  });
  app.post("/settings/data/wipe-sample", async (c) => {
    const n = await wipeSample(c.env.DB);
    await audit(c.env.DB, "sample_wiped", { detail: `${n} customers` });
    return c.redirect(`/settings/data?ok=${encodeURIComponent(`Removed ${n} sample customers and their data.`)}`);
  });
  app.get("/settings/data/export/:table", async (c) => {
    const t = c.req.param("table");
    if (!TABLES.includes(t)) return c.notFound();
    const rows = await all<any>(c.env.DB, `SELECT * FROM ${t}`);
    return c.body(toCsv(rows), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${t}-${new Date().toISOString().slice(0, 10)}.csv"` });
  });
  app.post("/settings/data/backup", async (c) => { await backupNow(c.env); return c.redirect("/settings/data?ok=Backed+up"); });
  app.get("/settings/data/backup/:id", async (c) => {
    const b = await first<any>(c.env.DB, "SELECT * FROM backups WHERE id = ?", Number(c.req.param("id")));
    const o = b ? await c.env.FILES.get(b.r2_key) : null;
    return o ? c.body(o.body, 200, { "content-type": "application/json", "content-disposition": `attachment; filename="${b.r2_key.split("/").pop()}"` }) : c.notFound();
  });

  // --- Staff logins and timesheets
  const staffPage = async (c: C, shown?: { name: string; email: string; password: string }) => {
    const staff = await all<any>(c.env.DB, "SELECT * FROM staff ORDER BY active DESC, name");
    const sheets = await all<any>(c.env.DB, "SELECT t.*, s.name FROM timesheets t JOIN staff s ON s.id = t.staff_id WHERE t.date >= date('now','-14 days') ORDER BY t.date DESC, t.id DESC");
    const hrs = (a: string, b: string | null) => (b ? Math.round(((Date.parse(b.replace(" ", "T") + "Z") - Date.parse(a.replace(" ", "T") + "Z")) / 3_600_000) * 100) / 100 : null);
    return page(c, "Staff", html`${back("/settings", "Settings")}<h1>Staff logins</h1>
${shown ? html`<div class="flash"><strong>${shown.name}'s login.</strong> Give them these now; the password isn't shown again.<br>Email: <code>${shown.email}</code><br>Password: <code>${shown.password}</code></div>` : ""}
<p class="muted">A crew login sees only today's stops: addresses, gate codes, notes and checklists, with Start, Finish and a time clock. Never prices, invoices or customers' money.</p>
<div class="card">${staff.length ? html`<table>${staff.map((s) => html`<tr><td>${s.name}<br><small>${s.email}</small></td><td>${s.active ? "Active" : "Turned off"}</td><td class="row"><form method="post" action="/settings/staff/${s.id}/reset"><button class="btn small">New password</button></form><form method="post" action="/settings/staff/${s.id}/toggle"><button class="btn small ${s.active ? "danger" : ""}">${s.active ? "Turn off" : "Turn on"}</button></form></td></tr>`)}</table>` : html`<p class="muted">No crew logins yet.</p>`}
<form method="post" action="/settings/staff" class="form-row three"><div><label>Name</label><input name="name" required></div><div><label>Email</label><input name="email" type="email" required></div><div style="align-self:end"><button class="btn primary">Add crew login</button></div></form></div>
<div class="card"><h2 class="mt0">Timesheets, last 2 weeks</h2>${sheets.length ? html`<table><thead><tr><th>Date</th><th>Who</th><th>In</th><th>Out</th><th>Hours</th></tr></thead><tbody>${sheets.map((t) => html`<tr><td>${t.date}</td><td>${t.name}</td><td>${t.clock_in.slice(11, 16)}</td><td>${t.clock_out ? t.clock_out.slice(11, 16) : "still in"}</td><td>${hrs(t.clock_in, t.clock_out) ?? ""}</td></tr>`)}</tbody></table><p class="muted">Times are UTC.</p>` : html`<p class="muted">No clock-ins yet.</p>`}</div>`, { active: "settings" });
  };
  app.get("/settings/staff", (c) => staffPage(c));
  app.post("/settings/staff", async (c) => {
    const f = await c.req.parseBody();
    const name = String(f.name ?? "").trim().slice(0, 60), email = String(f.email ?? "").trim().toLowerCase().slice(0, 120);
    if (!name || !/^[^@\s]+@[^@\s]+$/.test(email)) return c.redirect("/settings/staff?err=Name+and+email+please");
    if (await first(c.env.DB, "SELECT id FROM staff WHERE email = ?", email)) return c.redirect("/settings/staff?err=That+email+already+has+a+login");
    const password = randomToken(14), salt = randomToken(16);
    await run(c.env.DB, "INSERT INTO staff (name, email, pass_hash, salt) VALUES (?,?,?,?)", name, email, await hashPassword(password, salt), salt);
    await audit(c.env.DB, "staff_added", { detail: name });
    return staffPage(c, { name, email, password });
  });
  app.post("/settings/staff/:id/reset", async (c) => {
    const s = await first<any>(c.env.DB, "SELECT * FROM staff WHERE id = ?", Number(c.req.param("id")));
    if (!s) return c.redirect("/settings/staff");
    const password = randomToken(14), salt = randomToken(16);
    await run(c.env.DB, "UPDATE staff SET pass_hash = ?, salt = ? WHERE id = ?", await hashPassword(password, salt), salt, s.id);
    await run(c.env.DB, "DELETE FROM sessions WHERE staff_id = ?", s.id);
    await audit(c.env.DB, "staff_password_reset", { detail: s.name });
    return staffPage(c, { name: s.name, email: s.email, password });
  });
  app.post("/settings/staff/:id/toggle", async (c) => {
    const id = Number(c.req.param("id"));
    await run(c.env.DB, "UPDATE staff SET active = 1 - active WHERE id = ?", id);
    await run(c.env.DB, "DELETE FROM sessions WHERE staff_id = ?", id);
    return c.redirect("/settings/staff?ok=Saved");
  });
}

async function setLabel(c: C, key: string, text: string) {
  if (text) await run(c.env.DB, "INSERT INTO labels (key, text) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET text = excluded.text", key, text.slice(0, 40));
  else await run(c.env.DB, "DELETE FROM labels WHERE key = ?", key);
}

export { niceDate };
