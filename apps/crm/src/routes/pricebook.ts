/** Price book: his services with unit, cost, price, minutes per unit and taxable. Seeded with Seattle guesses. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { page } from "../ui/layout";
import { all, audit, run } from "../lib/db";
import { fmt, parseDollars } from "../lib/money";
import { RECURRING_CHOICES } from "../lib/quotes";

export const UNITS = ["per visit", "per sq ft", "per yard", "per plant", "per hour", "per foot"];
const MEASURES: [string, string][] = [["", "Not measured"], ["lawn", "Lawn sq ft"], ["beds", "Beds sq ft"], ["hardscape", "Hardscape sq ft"], ["hedge", "Hedge feet"]];
const priceText = (cents: number) => (cents < 100 && cents % 1 !== 0 ? `$${(cents / 100).toFixed(4).replace(/0+$/, "")}` : fmt(cents));

export function priceBookRoutes(app: Hono<AppEnv>) {
  app.get("/price-book", async (c) => {
    const items = await all<any>(c.env.DB, "SELECT * FROM price_book_items WHERE active = 1 ORDER BY category, name");
    const cats = [...new Set(items.map((i) => i.category ?? "Other"))];
    const row = (i: any) => html`<details class="item" style="padding:.6rem 0;border-bottom:1px solid #f0ebe2"><summary><span class="spread" style="display:inline-flex;width:calc(100% - 1.5rem)"><span><strong>${i.name}</strong>${i.is_guess ? html` <span class="pill amber" title="Seeded guess: check your real price">guess</span>` : ""}<br><small class="muted">${priceText(i.price_cents)} ${i.unit} · cost ${priceText(i.cost_cents)} · ${i.minutes_per_unit} min/unit${i.taxable ? "" : " · not taxed"}</small></span></span></summary>
<form method="post" action="/price-book/${i.id}" class="form-row three" style="margin-top:.5rem">${fields(i)}<div style="align-self:end;display:flex;gap:.4rem"><button class="btn primary">Save</button><button class="btn danger" formaction="/price-book/${i.id}/remove">Remove</button></div></form></details>`;
    return page(c, "Price book", html`<div class="spread"><h1>Price book</h1></div>
<div class="warn">Prices marked <strong>guess</strong> are starting points for Seattle (December 2026). Replace them with your real prices; saving a price clears the guess mark.</div>
${cats.map((cat) => html`<div class="card"><h2>${cat}</h2>${items.filter((i) => (i.category ?? "Other") === cat).map(row)}</div>`)}
<form class="card" method="post" action="/price-book/new"><h2>Add a service</h2><div class="form-row three">${fields({})}</div><p><button class="btn primary">Add</button></p></form>`, { active: "price_book" });
  });
  app.post("/price-book/new", async (c) => { const f = await c.req.parseBody(); await save(c.env.DB, null, f); return c.redirect("/price-book?ok=Added"); });
  app.post("/price-book/:id", async (c) => { const f = await c.req.parseBody(); await save(c.env.DB, Number(c.req.param("id")), f); return c.redirect("/price-book?ok=Saved"); });
  app.post("/price-book/:id/remove", async (c) => { await run(c.env.DB, "UPDATE price_book_items SET active = 0 WHERE id = ?", Number(c.req.param("id"))); return c.redirect("/price-book?ok=Removed"); });
}

function fields(i: any) {
  const dollars = (v: number | undefined) => (v == null ? "" : (v / 100).toString());
  return html`<div><label>Name</label><input name="name" value="${i.name ?? ""}" required></div>
<div><label>Category</label><input name="category" value="${i.category ?? ""}" placeholder="Lawn care"></div>
<div><label>Unit</label><select name="unit">${UNITS.map((u) => html`<option ${i.unit === u ? "selected" : ""}>${u}</option>`)}</select></div>
<div><label>Price ($ per unit)</label><input name="price" inputmode="decimal" value="${dollars(i.price_cents)}" required></div>
<div><label>Cost to you ($ per unit)</label><input name="cost" inputmode="decimal" value="${dollars(i.cost_cents)}"></div>
<div><label>Crew minutes per unit</label><input name="minutes" type="number" step="any" value="${i.minutes_per_unit ?? ""}"></div>
<div><label>Fill quantity from</label><select name="measure">${MEASURES.map(([v, l]) => html`<option value="${v}" ${(i.measure ?? "") === v ? "selected" : ""}>${l}</option>`)}</select></div>
<div><label>Usually repeats</label><select name="recurring">${RECURRING_CHOICES.map(([v, l]) => html`<option value="${v}" ${(i.recurring_default ?? "") === v ? "selected" : ""}>${l}</option>`)}</select></div>
<div><label class="check" style="margin-top:2rem"><input type="checkbox" name="taxable" value="1" ${i.taxable === 0 ? "" : "checked"}> Taxable</label><label class="check"><input type="checkbox" name="weather" value="1" ${i.weather_sensitive ? "checked" : ""}> Moves for rain</label><label class="check"><input type="checkbox" name="portal" value="1" ${i.show_on_portal === 0 ? "" : "checked"}> Show on customer page</label></div>
<div style="grid-column:1/-1"><label>One line for customers (optional)</label><input name="blurb" value="${i.blurb ?? ""}" maxlength="160" placeholder="e.g. Fresh bark in the beds: fewer weeds, looks sharp"></div>`;
}

async function save(db: D1Database, id: number | null, f: Record<string, any>) {
  const price = Math.round(Number(String(f.price).replace(/[$,]/g, "")) * 10000) / 100; // keep fractions of a cent for per-sq-ft prices
  const cost = Math.round(Number(String(f.cost || "0").replace(/[$,]/g, "")) * 10000) / 100;
  if (!Number.isFinite(price)) return;
  const vals = [String(f.name).trim(), String(f.category ?? "").trim() || null, String(f.unit), Number.isFinite(cost) ? cost : 0, price, Number(f.minutes) || 0, f.taxable === "1" ? 1 : 0, String(f.recurring ?? "") || null, String(f.measure ?? "") || null, f.weather === "1" ? 1 : 0, f.portal === "1" ? 1 : 0, String(f.blurb ?? "").trim().slice(0, 160) || null];
  if (id) await run(db, "UPDATE price_book_items SET name=?, category=?, unit=?, cost_cents=?, price_cents=?, minutes_per_unit=?, taxable=?, recurring_default=?, measure=?, weather_sensitive=?, show_on_portal=?, blurb=?, is_guess=0 WHERE id = ?", ...vals, id);
  else await run(db, "INSERT INTO price_book_items (name, category, unit, cost_cents, price_cents, minutes_per_unit, taxable, recurring_default, measure, weather_sensitive, show_on_portal, blurb, is_guess) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)", ...vals);
  await audit(db, id ? "price_changed" : "price_added", { entity: "price_book", entityId: id ?? "", detail: `${vals[0]}: ${fmt(price)} ${vals[2]}` });
}
export { parseDollars };
