/**
 * Starting data: the price book (Seattle guesses), message templates, contract terms, pipeline stages, and the demo's
 * sample customers. Sample rows are marked is_sample so "Wipe sample data" removes only them.
 */
import { STARTER_BUDGET } from "./budget";
import { all, first, run, val } from "./db";
import { sha256Hex, randomToken } from "./crypto";
import { DEFAULT_TEMPLATES } from "./messages";
import { DEFAULT_TERMS } from "./sign";
import { PRESETS, addDays, seattleToday, weekStart, weekday } from "./plans";
import { rectAround, areaTotals, type AreaCollection } from "./geo";
import { invoiceTotals, monthlySplit } from "./money";
import { checklistFor } from "./visits";

type PB = [name: string, category: string, unit: string, costCents: number, priceCents: number, minPerUnit: number, taxable: 0 | 1, recurring: string | null, measure: string | null, weather: 0 | 1];
/** About 25 realistic Seattle landscaping services. Every price is a guess the owner should check. */
export const PRICE_BOOK: PB[] = [
  ["Mow, edge and blow", "Lawn care", "per sq ft", 0.1, 1.25, 0.0065, 1, "weekly_apr_oct", "lawn", 1],
  ["Mowing, small lawn (flat)", "Lawn care", "per visit", 300, 5500, 30, 1, "weekly_apr_oct", null, 1],
  ["Winter lawn check + leaf blow", "Lawn care", "per visit", 200, 4500, 25, 1, "monthly", null, 1],
  ["Bed weeding and upkeep", "Beds", "per sq ft", 0.5, 6, 0.03, 1, "beds_monthly_season", "beds", 0],
  ["Hedge trimming", "Pruning", "per foot", 10, 300, 0.6, 1, null, "hedge", 0],
  ["Shrub pruning", "Pruning", "per plant", 50, 1800, 8, 1, null, null, 0],
  ["Small tree pruning (under 15 ft)", "Pruning", "per plant", 300, 8500, 45, 1, null, null, 0],
  ["Spring cleanup", "Cleanups", "per hour", 600, 7500, 60, 1, null, null, 0],
  ["Fall leaf cleanup", "Cleanups", "per hour", 600, 7500, 60, 1, null, null, 0],
  ["Core aeration", "Lawn health", "per sq ft", 0.2, 2, 0.004, 1, "annual_sep", "lawn", 1],
  ["Overseeding (perennial rye/fescue)", "Lawn health", "per sq ft", 0.8, 2.5, 0.002, 1, "annual_sep", "lawn", 1],
  ["Moss treatment (iron)", "Lawn health", "per sq ft", 1, 3, 0.002, 1, null, "lawn", 0],
  ["Lawn fertilizing (slow release)", "Lawn health", "per sq ft", 0.5, 1.5, 0.0015, 1, null, "lawn", 0],
  ["Bark mulch, delivered and spread", "Beds", "per yard", 3800, 9500, 45, 1, null, null, 0],
  ["Compost top-dress", "Beds", "per yard", 4200, 11000, 50, 1, null, null, 0],
  ["Natural spade edge on beds", "Beds", "per foot", 10, 250, 0.5, 1, null, null, 0],
  ["Plant 1-gallon perennial", "Planting", "per plant", 900, 2200, 6, 1, null, null, 0],
  ["Plant 5-gallon shrub", "Planting", "per plant", 3000, 6500, 20, 1, null, null, 0],
  ["Blackberry / ivy removal", "Cleanups", "per hour", 500, 8000, 60, 1, null, null, 0],
  ["Yard waste haul-away (dump fee incl.)", "Cleanups", "per yard", 2500, 6500, 15, 1, null, null, 0],
  ["Irrigation spring start-up", "Irrigation", "per visit", 200, 9500, 45, 1, null, null, 0],
  ["Irrigation winter blow-out", "Irrigation", "per visit", 200, 9500, 40, 1, null, null, 0],
  ["Pressure wash patio / walks", "Hardscape", "per sq ft", 2, 35, 0.06, 1, null, "hardscape", 0],
  ["Paver patio install", "Hardscape", "per sq ft", 1200, 2800, 9, 1, null, "hardscape", 0],
  ["Sod install", "Lawn health", "per sq ft", 75, 225, 0.06, 1, null, "lawn", 0],
  ["General labor", "Other", "per hour", 0, 7000, 60, 1, null, null, 0],
];

export const STAGES: [string, string][] = [["new_request", "New request"], ["visit_booked", "Visit booked"], ["quote_sent", "Quote sent"], ["signed", "Signed"], ["scheduled", "Scheduled"], ["done", "Done"], ["paid", "Paid"]];

/** First-run setup: safe to call on every deploy; only fills what's missing. */
export async function ensureBasics(db: D1Database) {
  if (!(await val<number>(db, "SELECT COUNT(*) FROM pipeline_stages"))) {
    for (const [i, [key, name]] of STAGES.entries()) await run(db, "INSERT INTO pipeline_stages (key, name, position) VALUES (?,?,?)", key, name, i);
  }
  if (!(await val<number>(db, "SELECT COUNT(*) FROM message_templates"))) {
    for (const t of DEFAULT_TEMPLATES) await run(db, "INSERT INTO message_templates (key, name, subject, body) VALUES (?,?,?,?)", t.key, t.name, t.subject, t.body);
  }
  if (!(await val<number>(db, "SELECT COUNT(*) FROM contract_terms"))) {
    await run(db, "INSERT INTO contract_terms (text, sha256) VALUES (?,?)", DEFAULT_TERMS, await sha256Hex(DEFAULT_TERMS));
  }
  if (!(await val<number>(db, "SELECT COUNT(*) FROM price_book_items"))) {
    for (const p of PRICE_BOOK) await run(db, "INSERT INTO price_book_items (name, category, unit, cost_cents, price_cents, minutes_per_unit, taxable, recurring_default, measure, weather_sensitive, is_guess) VALUES (?,?,?,?,?,?,?,?,?,?,1)", ...p);
    await run(db, "UPDATE price_book_items SET show_on_portal = 0 WHERE name = 'General labor'");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sample data

const HOODS = [
  { name: "Ballard", lat: 47.6705, lng: -122.3830, zip: "98107", streets: ["NW 65th St", "24th Ave NW", "NW 58th St", "28th Ave NW", "NW 70th St"], wd: 1 },
  { name: "Magnolia", lat: 47.6497, lng: -122.4035, zip: "98199", streets: ["W McGraw St", "34th Ave W", "W Raye St", "28th Ave W", "W Barrett St"], wd: 1 },
  { name: "Wallingford", lat: 47.6610, lng: -122.3345, zip: "98103", streets: ["Densmore Ave N", "N 50th St", "Meridian Ave N", "Bagley Ave N", "N 43rd St"], wd: 2 },
  { name: "Green Lake", lat: 47.6800, lng: -122.3290, zip: "98103", streets: ["Woodlawn Ave N", "N 72nd St", "Kirkwood Pl N", "Sunnyside Ave N", "N 77th St"], wd: 2 },
  { name: "Queen Anne", lat: 47.6365, lng: -122.3600, zip: "98119", streets: ["W Galer St", "3rd Ave W", "W Blaine St", "6th Ave W", "W Howe St"], wd: 3 },
  { name: "West Seattle", lat: 47.5660, lng: -122.3870, zip: "98116", streets: ["44th Ave SW", "SW Hinds St", "California Ave SW", "SW Massachusetts St", "47th Ave SW"], wd: 4 },
];
const NAMES = ["Dana Whitfield", "Marcus Lee", "Priya Raman", "Tom & Erin Kowalski", "Grace Nakamura", "Luis Ortega", "Hannah Berg", "Samir Haddad", "Olivia Chen", "Ben Okafor", "Rachel Stein", "Kenji Watanabe",
  "Megan O'Neill", "Carlos Mendez", "Aisha Rahman", "Jordan Pike", "Laura Svensson", "Nate Freeman", "Mei Lin Park", "Victor Alvarez", "Sophie Martin", "Derek Johansson", "Fatima Noor", "Chris Delgado"];
const DOGS = [null, "Friendly lab, keep gate closed", null, null, "Two small dogs: check yard before mowing", null, null, "Dog is shy, stays inside on Tuesdays", null, null, null, null];
const PARK = ["Street parking out front", "Alley behind house", "Driveway is fine", "Park on the side street, not the driveway"];
const PREFS = ["Bag clippings", "Don't edge the west bed", "Leave clippings (mulch mow)", "Please close the side gate", "Mow high, 3 inches", null, null];

/** Deterministic pseudo-random so the sample data is the same every time it's loaded. */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

export async function wipeSample(db: D1Database) {
  const ids = (await all<{ id: number }>(db, "SELECT id FROM customers WHERE is_sample = 1")).map((r) => r.id);
  if (!ids.length) return 0;
  const list = ids.join(",");
  const stmts = [
    `DELETE FROM visit_photos WHERE visit_id IN (SELECT id FROM visits WHERE customer_id IN (${list})) OR property_id IN (SELECT id FROM properties WHERE customer_id IN (${list}))`,
    "DELETE FROM receipts WHERE is_sample = 1",
    // Real receipts that were filed to a sample job go back to "waiting to be sorted" rather than being lost.
    `UPDATE receipts SET job_id = NULL, bucket = NULL, category = NULL, status = 'new' WHERE job_id IN (SELECT id FROM jobs WHERE customer_id IN (${list}))`,
    `DELETE FROM time_entries WHERE visit_id IN (SELECT id FROM visits WHERE customer_id IN (${list}))`,
    `DELETE FROM visit_materials WHERE visit_id IN (SELECT id FROM visits WHERE customer_id IN (${list}))`,
    `DELETE FROM chemical_logs WHERE visit_id IN (SELECT id FROM visits WHERE customer_id IN (${list}))`,
    `DELETE FROM invoice_lines WHERE invoice_id IN (SELECT id FROM invoices WHERE customer_id IN (${list}))`,
    `DELETE FROM quote_lines WHERE option_id IN (SELECT o.id FROM quote_options o JOIN quotes q ON q.id = o.quote_id WHERE q.customer_id IN (${list}))`,
    `DELETE FROM quote_options WHERE quote_id IN (SELECT id FROM quotes WHERE customer_id IN (${list}))`,
    `DELETE FROM custom_values WHERE entity_id IN (${list}) AND field_id IN (SELECT id FROM custom_fields WHERE entity = 'customer')`,
    ...["visits", "invoices", "payments", "payment_methods", "quotes", "service_plans", "jobs", "signatures", "documents", "messages", "requests", "skip_requests", "audit_log", "customer_links", "contacts", "properties", "offer_sends", "referrals"]
      .map((t) => `DELETE FROM ${t} WHERE customer_id IN (${list})`),
    `DELETE FROM plant_notes WHERE property_id NOT IN (SELECT id FROM properties)`,
    `DELETE FROM requests WHERE source = 'sample'`,
    `DELETE FROM proposals`,
    `DELETE FROM customers WHERE id IN (${list})`,
  ];
  await db.batch(stmts.map((s) => db.prepare(s)));
  return ids.length;
}

export async function loadSample(db: D1Database, today = seattleToday()) {
  await ensureBasics(db);
  await wipeSample(db);
  // The demo comes with a starter budget already setting prices, so the pricing walkthrough has something to show.
  if (!(await val<number>(db, "SELECT COUNT(*) FROM budgets"))) await run(db, "INSERT INTO budgets (year, name, status, data) VALUES (?,?, 'active', ?)", Number(today.slice(0, 4)), `${today.slice(0, 4)} budget (starter guesses)`, JSON.stringify(STARTER_BUDGET));
  const r = rng(20261220);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  const next = async (t: string) => ((await val<number>(db, `SELECT COALESCE(MAX(id),0) FROM ${t}`)) ?? 0) + 1;
  let cid = await next("customers"), pid = await next("properties"), vid = await next("visits"), iid = await next("invoices"), qid = await next("quotes"), oid = await next("quote_options"), spid = await next("service_plans"), jid = await next("jobs"), payid = await next("payments");
  const S: D1PreparedStatement[] = [];
  const q = (sql: string, ...p: unknown[]) => S.push(db.prepare(sql).bind(...p.map((x) => (x === undefined ? null : x))));
  const pb = await all<any>(db, "SELECT * FROM price_book_items");
  const item = (name: string) => pb.find((x) => x.name.startsWith(name))!;
  const terms = await first<{ id: number; sha256: string }>(db, "SELECT id, sha256 FROM contract_terms ORDER BY id DESC LIMIT 1");
  const TAX = 10.35;

  // On a weekend, "this week" means the coming one.
  const monday = weekday(today) === 0 || weekday(today) === 6 ? addDays(weekStart(today), 7) : weekStart(today);
  const nextMonday = addDays(monday, 7);
  const closed = new Set(["2026-12-25", "2027-01-01"]);
  const workDays = (from: string) => Array.from({ length: 5 }, (_, i) => addDays(from, i)).filter((d) => !closed.has(d));

  type P = { id: number; cid: number; lat: number; lng: number; address: string; hood: (typeof HOODS)[number]; lawn: number; beds: number; hard: number; hedge: number };
  const customers: { id: number; name: string; props: P[]; email: string; phone: string }[] = [];
  for (let i = 0; i < 24; i++) {
    const hood = HOODS[i % HOODS.length];
    const name = NAMES[i];
    const id = cid++;
    const slug = name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
    const email = `${slug}@example.com`;
    const phone = `(206) 555-${String(1100 + i * 37).slice(-4)}`;
    q("INSERT INTO customers (id, name, status, source, is_sample, created_at) VALUES (?,?,?,?,1, datetime('now', ?))", id, name, "active", pick(["Referral", "Website form", "Yard sign", "Nextdoor", "Google"]), `-${30 + Math.floor(r() * 500)} days`);
    q("INSERT INTO contacts (customer_id, name, phone, email, is_primary) VALUES (?,?,?,?,1)", id, name, phone, email);
    q("INSERT INTO customer_links (token, customer_id) VALUES (?,?)", i === 0 ? "demo-dana-whitfield-2026" : randomToken(24), id);
    const nProps = i === 3 || i === 9 || i === 14 || i === 20 ? 2 : 1;
    const props: P[] = [];
    for (let k = 0; k < nProps; k++) {
      const h = k === 1 ? HOODS[(i + 2) % HOODS.length] : hood;
      const lat = h.lat + (r() - 0.5) * 0.014, lng = h.lng + (r() - 0.5) * 0.018;
      const num = 1000 + Math.floor(r() * 8900);
      const address = `${num} ${pick(h.streets)}, Seattle, WA ${h.zip}`;
      const lawnW = 30 + Math.floor(r() * 40), lawnH = 25 + Math.floor(r() * 35);
      const fc: AreaCollection = { type: "FeatureCollection", features: [
        { type: "Feature", properties: { kind: "lawn", name: "Front lawn" }, geometry: { type: "Polygon", coordinates: [rectAround(lat, lng, lawnW, lawnH * 0.6, 0, -40)] } },
        { type: "Feature", properties: { kind: "lawn", name: "Back lawn" }, geometry: { type: "Polygon", coordinates: [rectAround(lat, lng, lawnW, lawnH, 0, 45)] } },
        { type: "Feature", properties: { kind: "beds", name: "Front beds" }, geometry: { type: "Polygon", coordinates: [rectAround(lat, lng, lawnW, 6, 0, -18)] } },
        { type: "Feature", properties: { kind: "beds", name: "Side bed" }, geometry: { type: "Polygon", coordinates: [rectAround(lat, lng, 5, 30, lawnW / 2 + 6, 10)] } },
        { type: "Feature", properties: { kind: "hardscape", name: "Driveway" }, geometry: { type: "Polygon", coordinates: [rectAround(lat, lng, 10, 40, -lawnW / 2 - 8, -20)] } },
        { type: "Feature", properties: { kind: "hedge", name: "Laurel hedge" }, geometry: { type: "LineString", coordinates: rectAround(lat, lng, lawnW, 4, 0, 72).slice(0, 2) } },
      ] };
      const t = areaTotals(fc);
      const p: P = { id: pid++, cid: id, lat, lng, address, hood: h, lawn: t.lawn, beds: t.beds, hard: t.hardscape, hedge: t.hedge };
      q(`INSERT INTO properties (id, customer_id, address, neighborhood, lat, lng, access_notes, gate_code, dog, parking, irrigation, no_mow, preferences, areas_geojson, lawn_sqft, beds_sqft, hardscape_sqft, hedge_ft, tax_rate, tax_code, home_weekday) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        p.id, id, address, h.name, lat, lng, pick(["Side gate on the left", "Gate latch sticks: lift and push", "Back yard through the alley gate", null]),
        r() < 0.45 ? String(1000 + Math.floor(r() * 9000)) : null, pick(DOGS), pick(PARK), r() < 0.4 ? "Controller in garage, left wall" : null,
        r() < 0.3 ? "Don't mow the wildflower patch by the fence" : null, pick(PREFS), JSON.stringify(fc), t.lawn, t.beds, t.hardscape, t.hedge, TAX, "1726", h.wd);
      props.push(p);
    }
    customers.push({ id, name, props, email, phone });
  }

  // --- Service plans: 14 customers on weekly or every-2-weeks mowing
  const mowPerSqFt = item("Mow, edge and blow");
  const planned: { plan: number; p: P; price: number; minutes: number; flat: boolean; wd: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const c = customers[i];
    const p = c.props[0];
    const biweekly = i % 4 === 3;
    const preset = PRESETS.find((x) => x.code === "seattle_mowing")!;
    const months = biweekly ? preset.months.map((f) => (f === "weekly" ? "biweekly" : f)) : preset.months;
    const price = Math.max(4500, Math.round((p.lawn * mowPerSqFt.price_cents) / 100) * 100);
    const minutes = Math.max(25, Math.round(p.lawn * mowPerSqFt.minutes_per_unit + 10));
    const flat = i === 2 || i === 6 || i === 10 || i === 12;
    const seasonVisits = biweekly ? 22 : 36;
    const season = price * seasonVisits;
    const id = spid++;
    q(`INSERT INTO service_plans (id, customer_id, property_id, name, frequency_by_month, season_start, season_end, home_weekday, billing_mode, price_cents, season_total_cents, planned_minutes, weather_sensitive, status, renewal_status, year)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,'active','none',?)`, id, c.id, p.id, biweekly ? "Mowing every 2 weeks (Seattle year)" : "Weekly mowing (Seattle year)", JSON.stringify(months),
      `${today.slice(0, 4)}-03-15`, `${Number(today.slice(0, 4)) + 1}-03-14`, p.hood.wd, flat ? "flat_monthly" : "per_visit", price, season, minutes, Number(today.slice(0, 4)));
    planned.push({ plan: id, p, price, minutes, flat, wd: p.hood.wd });
  }
  // Customers 0 and 1 on autopay; customer 1's card fails
  for (const [k, fail] of [[0, 0], [1, 1]] as const) {
    q("UPDATE customers SET autopay = 1 WHERE id = ?", customers[k].id);
    q("INSERT INTO payment_methods (customer_id, kind, label, consent_text, consent_at, active, simulate_fail) VALUES (?,?,?,?, datetime('now','-60 days'), 1, ?)", customers[k].id, k === 0 ? "card" : "bank",
      k === 0 ? "Test Visa ending 4242" : "Test bank account ending 6789", "I authorize Green Guys to charge this payment method for each approved invoice until I turn autopay off.", fail);
  }

  // --- Past visits (last 8 weeks, weekly / biweekly), with real times. Some properties take longer than quoted.
  const past: { id: number; cid: number; date: string; price: number; flat: boolean; pid: number }[] = [];
  let photoSeed = 1;
  for (const [n, pl] of planned.entries()) {
    const slow = n % 3 === 0 ? 1.3 : n % 3 === 1 ? 0.95 : 1.05;
    for (let wk = 8; wk >= 1; wk--) {
      if (pl.flat && wk % 2) continue;
      if (n % 4 === 3 && wk % 2) continue; // every 2 weeks
      const date = addDays(addDays(monday, -7 * wk), pl.wd - 1);
      const startMin = 8 * 60 + ((n * 37) % 300);
      const actual = Math.round(pl.minutes * slow + (r() - 0.5) * 8);
      const st = `${date} ${String(Math.floor(startMin / 60) + 8).padStart(2, "0")}:${String(startMin % 60).padStart(2, "0")}:00`;
      const fin = new Date(Date.parse(st.replace(" ", "T") + "Z") + actual * 60000).toISOString().replace("T", " ").slice(0, 19);
      const id = vid++;
      q(`INSERT INTO visits (id, property_id, customer_id, plan_id, date, position, title, checklist, planned_minutes, price_cents, weather_sensitive, status, started_at, finished_at, start_lat, start_lng, crew_notes, customer_notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,1,'done',?,?,?,?,?,?)`, id, pl.p.id, pl.p.cid, pl.plan, date, n, wk > 4 ? "Weekly mowing" : "Leaf blow + mow", checklistFor("mow").replace(/false/g, "true"), pl.minutes, pl.flat ? 0 : pl.price,
        st, fin, pl.p.lat, pl.p.lng, pick(["", "Lots of leaves this week", "Gate was locked, customer let us in", "Edged extra along driveway", ""]), wk === 1 ? "Mowed, edged and cleared leaves from the walks." : null);
      if (wk <= 2) {
        q("INSERT INTO visit_photos (visit_id, property_id, kind, r2_key) VALUES (?,?, 'before', ?)", id, pl.p.id, `sample:before:${photoSeed}`);
        q("INSERT INTO visit_photos (visit_id, property_id, kind, r2_key) VALUES (?,?, 'after', ?)", id, pl.p.id, `sample:after:${photoSeed++}`);
      }
      past.push({ id, cid: pl.p.cid, date, price: pl.flat ? 0 : pl.price, flat: pl.flat, pid: pl.p.id });
    }
  }

  // --- Invoices: per-visit customers get monthly invoices; flat-monthly get the even amount. Mix of paid, due, overdue.
  const byCustMonth = new Map<string, typeof past>();
  for (const v of past) if (!v.flat) { const k = `${v.cid}|${v.date.slice(0, 7)}`; if (!byCustMonth.has(k)) byCustMonth.set(k, []); byCustMonth.get(k)!.push(v); }
  const thisMonth = today.slice(0, 7);
  let invCount = 0;
  // The failed autopay is only the customer's latest past bill; earlier ones were charged fine.
  const lastPast = new Map<string, string>();
  for (const k of byCustMonth.keys()) { const [cu, per] = k.split("|"); if (per !== thisMonth && per > (lastPast.get(cu) ?? "")) lastPast.set(cu, per); }
  for (const [k, vs] of byCustMonth) {
    const [cust, period] = k.split("|");
    const id = iid++;
    const isCurrent = period === thisMonth;
    const ci = customers.findIndex((c) => c.id === Number(cust));
    const lines = vs.map((v) => ({ qty: 1, unit_cents: v.price, taxable: 1 }));
    const t = invoiceTotals(lines, TAX);
    // Current month: open draft (more visits will join it). Older: sent; most paid, a couple overdue, one due.
    const status = isCurrent ? "draft" : ci === 4 || ci === 8 ? "sent" : ci === 1 && lastPast.get(cust) === period ? "sent" : "paid";
    const issue = isCurrent ? null : `${period}-28`;
    const due = isCurrent ? null : ci === 8 ? addDays(today, 5) : addDays(`${period}-28`, 15);
    q(`INSERT INTO invoices (id, customer_id, property_id, kind, status, number, issue_date, due_date, tax_rate, subtotal_cents, tax_cents, total_cents, paid_cents, period, sent_at, created_at) VALUES (?,?,?, 'monthly', ?,?,?,?,?,?,?,?,?,?,?, datetime('now','-10 days'))`,
      id, Number(cust), vs[0].pid, status, `GG-${1000 + id}`, issue, due, TAX, t.subtotal, t.tax, t.total, status === "paid" ? t.total : 0, period, issue);
    for (const v of vs) { q("INSERT INTO invoice_lines (invoice_id, visit_id, name, qty, unit_cents, taxable) VALUES (?,?,?,1,?,1)", id, v.id, `Mowing visit (${v.date})`, v.price); q("UPDATE visits SET invoice_id = ? WHERE id = ?", id, v.id); }
    if (status === "paid") q("INSERT INTO payments (id, invoice_id, customer_id, amount_cents, method, status, is_test, note, created_at) VALUES (?,?,?,?,?, 'succeeded', 1, 'Sample payment', ?)", payid++, id, Number(cust), t.total, ci === 0 ? "autopay card" : pick(["card", "bank", "check", "cash"]), `${addDays(`${period}-28`, 3)} 10:00:00`);
    if (status === "sent" && ci === 1) q("INSERT INTO payments (id, invoice_id, customer_id, amount_cents, method, status, failure, is_test, created_at) VALUES (?,?,?,?, 'autopay bank', 'failed', 'Bank account declined the charge (test)', 1, datetime('now','-2 days'))", payid++, id, Number(cust), t.total);
    invCount++;
  }
  for (const pl of planned.filter((x) => x.flat)) {
    const monthly = monthlySplit(pl.price * 36)[0];
    for (const [back, status] of [[1, "paid"], [0, "sent"]] as const) {
      const d = new Date(`${thisMonth}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - back);
      const period = d.toISOString().slice(0, 7);
      const t = invoiceTotals([{ qty: 1, unit_cents: monthly, taxable: 1 }], TAX);
      const id = iid++;
      q(`INSERT INTO invoices (id, customer_id, property_id, kind, status, number, issue_date, due_date, tax_rate, subtotal_cents, tax_cents, total_cents, paid_cents, period, sent_at) VALUES (?,?,?, 'flat_monthly', ?,?,?,?,?,?,?,?,?,?,?)`,
        id, pl.p.cid, pl.p.id, status, `GG-${1000 + id}`, `${period}-01`, addDays(`${period}-01`, 15), TAX, t.subtotal, t.tax, t.total, status === "paid" ? t.total : 0, period, `${period}-01`);
      q("INSERT INTO invoice_lines (invoice_id, name, qty, unit_cents, taxable) VALUES (?,?,1,?,1)", id, `Weekly mowing: even monthly plan (${period})`, monthly);
      if (status === "paid") q("INSERT INTO payments (id, invoice_id, customer_id, amount_cents, method, status, is_test, note, created_at) VALUES (?,?,?,?, 'card', 'succeeded', 1, 'Sample payment', ?)", payid++, id, pl.p.cid, t.total, `${period}-04 09:00:00`);
    }
  }

  // --- This week and next week. December: winter checks + leaf blows (weather-sensitive), cleanups, pruning (not).
  // Next week is deliberately spread out (zones mixed across days) so "Plan my week" has something to fix.
  const week1 = workDays(monday), week2 = workDays(nextMonday);
  const winter = item("Winter lawn check");
  const addVisit = (p: P, date: string, pos: number, title: string, minutes: number, price: number, weather: number, planId: number | null, jobId: number | null) => {
    const id = vid++;
    const done = date < today;
    q(`INSERT INTO visits (id, property_id, customer_id, plan_id, job_id, date, position, title, checklist, planned_minutes, price_cents, weather_sensitive, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, p.id, p.cid, planId, jobId, date, pos, title, checklistFor(title), minutes, price, weather, done ? "done" : "scheduled",
      done ? `${date} 16:${String(10 + pos).padStart(2, "0")}:00` : null, done ? `${date} 17:${String(5 + pos).padStart(2, "0")}:00` : null);
    return id;
  };
  for (const [n, pl] of planned.entries()) {
    const sameDay = week1.find((d) => weekday(d) === pl.wd) ?? week1[n % week1.length];
    addVisit(pl.p, sameDay, n, "Winter lawn check + leaf blow", Math.round(winter.minutes_per_unit + pl.minutes * 0.3), pl.flat ? 0 : winter.price_cents, 1, pl.plan, null);
    const scrambled = week2[(n * 3 + 1) % week2.length];
    addVisit(pl.p, scrambled, n, "Winter lawn check + leaf blow", Math.round(winter.minutes_per_unit + pl.minutes * 0.3), pl.flat ? 0 : winter.price_cents, 1, pl.plan, null);
  }
  // One-time jobs: leaf cleanups, winter pruning, mulch refresh
  const jobsSpec = [
    { c: 14, name: "Fall leaf cleanup + haul-away", item: "Fall leaf cleanup", qty: 4, extra: ["Yard waste haul-away", 3], day: 0, week: 1, status: "scheduled" },
    { c: 15, name: "Winter pruning: laurel hedge + shrubs", item: "Hedge trimming", qty: 60, extra: ["Shrub pruning", 8], day: 2, week: 1, status: "scheduled" },
    { c: 16, name: "Bark mulch refresh (front beds)", item: "Bark mulch", qty: 6, extra: ["Natural spade edge", 80], day: 1, week: 2, status: "scheduled" },
    { c: 17, name: "Blackberry removal along back fence", item: "Blackberry", qty: 5, extra: ["Yard waste haul-away", 4], day: 3, week: 2, status: "scheduled" },
    { c: 18, name: "Fall leaf cleanup", item: "Fall leaf cleanup", qty: 3, extra: ["Yard waste haul-away", 2], day: -1, week: 0, status: "done" },
  ] as const;
  for (const j of jobsSpec) {
    const c = customers[j.c], p = c.props[0];
    const a = item(j.item), b = item(j.extra[0]);
    const price = Math.round(a.price_cents * j.qty + b.price_cents * j.extra[1]);
    const minutes = Math.round(a.minutes_per_unit * j.qty + b.minutes_per_unit * j.extra[1]);
    const id = jid++;
    const materials = [{ name: a.unit === "per yard" ? a.name : b.name, qty: a.unit === "per yard" ? j.qty : j.extra[1], unit: "yard", costCents: (a.unit === "per yard" ? a : b).cost_cents }];
    q("INSERT INTO jobs (id, customer_id, property_id, name, status, price_cents, materials_json, dump_fees_cents) VALUES (?,?,?,?,?,?,?,?)", id, c.id, p.id, j.name, j.status, price, JSON.stringify(materials), j.status === "done" ? 8500 : 0);
    const date = j.week === 0 ? addDays(monday, -4) : (j.week === 1 ? week1 : week2)[Math.min(j.day, (j.week === 1 ? week1 : week2).length - 1)];
    const v = addVisit(p, date, 20, j.name, minutes, 0, 0, null, id);
    if (j.status === "done") {
      q("UPDATE visits SET started_at = ?, finished_at = ? WHERE id = ?", `${date} 16:00:00`, `${date} 19:40:00`, v);
      q("INSERT INTO visit_materials (visit_id, name, qty, unit, cost_cents) VALUES (?,?,?,?,?)", v, "Yard waste haul-away", 3, "yard", 2500);
      q("INSERT INTO visit_photos (visit_id, property_id, kind, r2_key) VALUES (?,?, 'before', ?)", v, p.id, `sample:before:${photoSeed}`);
      q("INSERT INTO visit_photos (visit_id, property_id, kind, r2_key) VALUES (?,?, 'after', ?)", v, p.id, `sample:after:${photoSeed++}`);
      const lines = [{ qty: 1, unit_cents: price, taxable: 1 }];
      const t = invoiceTotals(lines, TAX);
      const inv = iid++;
      q(`INSERT INTO invoices (id, customer_id, property_id, job_id, kind, status, number, issue_date, due_date, tax_rate, subtotal_cents, tax_cents, total_cents, paid_cents, sent_at) VALUES (?,?,?,?, 'final', 'sent', ?,?,?,?,?,?,?,0,?)`,
        inv, c.id, p.id, id, `GG-${1000 + inv}`, addDays(monday, -3), addDays(monday, 12), TAX, t.subtotal, t.tax, t.total, addDays(monday, -3));
      q("INSERT INTO invoice_lines (invoice_id, name, qty, unit_cents, taxable) VALUES (?,?,1,?,1)", inv, j.name, price);
    }
  }

  // --- Quotes in every status (one waiting for a signature), each with good / better / best
  const quoteSpecs = [
    { c: 19, status: "sent", stage: "quote_sent", title: "Weekly mowing + bed care", ago: 3 },
    { c: 20, status: "opened", stage: "quote_sent", title: "Spring cleanup + mulch", ago: 6 },
    { c: 21, status: "draft", stage: "visit_booked", title: "Lawn renovation", ago: 1 },
    { c: 22, status: "signed", stage: "signed", title: "Aeration + overseed", ago: 12 },
    { c: 23, status: "declined", stage: "quote_sent", title: "Paver patio", ago: 20 },
    { c: 5, status: "expired", stage: "quote_sent", title: "Hedge and shrub pruning", ago: 45 },
    { c: 0, status: "sent", stage: "quote_sent", title: "Moss treatment + aeration (add-on)", ago: 2 },
  ];
  for (const s of quoteSpecs) {
    const c = customers[s.c], p = c.props[0];
    const id = qid++;
    q(`INSERT INTO quotes (id, customer_id, property_id, title, status, stage_key, stage_changed_at, deposit_pct, terms_version_id, sent_at, opened_at, signed_at, expires_at, created_at) VALUES (?,?,?,?,?,?, datetime('now', ?), ?, ?, ?, ?, ?, ?, datetime('now', ?))`,
      id, c.id, p.id, s.title, s.status, s.stage, `-${s.ago} days`, 30, terms?.id ?? null,
      s.status === "draft" ? null : addDays(today, -s.ago), ["opened", "signed", "declined"].includes(s.status) ? addDays(today, -s.ago + 1) : null, s.status === "signed" ? addDays(today, -s.ago + 2) : null,
      addDays(today, -s.ago + 30), `-${s.ago} days`);
    const tiers: [string, string, [string, number, string | null][]][] = [
      ["good", "Basic", [["Mow, edge and blow", p.lawn, "biweekly_apr_oct"]]],
      ["better", "Recommended", [["Mow, edge and blow", p.lawn, "weekly_apr_oct"], ["Bed weeding", p.beds, "beds_monthly_season"]]],
      ["best", "Full care", [["Mow, edge and blow", p.lawn, "weekly_apr_oct"], ["Bed weeding", p.beds, "beds_monthly_season"], ["Bark mulch", 4, null], ["Core aeration", p.lawn, null]]],
    ];
    if (/patio/i.test(s.title)) { tiers[0][2] = [["Paver patio install", 120, null]]; tiers[1][2] = [["Paver patio install", 180, null]]; tiers[2][2] = [["Paver patio install", 240, null], ["Plant 5-gallon", 6, null]]; }
    if (/Spring cleanup/i.test(s.title)) { tiers[0][2] = [["Spring cleanup", 3, null]]; tiers[1][2] = [["Spring cleanup", 4, null], ["Bark mulch", 4, null]]; tiers[2][2] = [["Spring cleanup", 5, null], ["Bark mulch", 6, null], ["Natural spade edge", 100, null]]; }
    if (/Aeration|Moss/i.test(s.title)) { tiers[0][2] = [["Moss treatment", p.lawn, null]]; tiers[1][2] = [["Core aeration", p.lawn, null], ["Overseeding", p.lawn, null]]; tiers[2][2] = [["Core aeration", p.lawn, null], ["Overseeding", p.lawn, null], ["Moss treatment", p.lawn, null], ["Lawn fertilizing", p.lawn, null]]; }
    if (/pruning/i.test(s.title)) { tiers[0][2] = [["Hedge trimming", 40, null]]; tiers[1][2] = [["Hedge trimming", 60, null], ["Shrub pruning", 8, null]]; tiers[2][2] = [["Hedge trimming", 60, null], ["Shrub pruning", 12, null], ["Small tree pruning", 2, null]]; }
    let chosen: number | null = null;
    for (const [pos, [tier, name, lines]] of tiers.entries()) {
      const o = oid++;
      q("INSERT INTO quote_options (id, quote_id, tier, name, position) VALUES (?,?,?,?,?)", o, id, tier, name, pos);
      if (tier === "better") chosen = o;
      for (const [lp, [nm, qty, rec]] of lines.entries()) {
        const it = item(nm);
        q("INSERT INTO quote_lines (option_id, item_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable, recurring, weather_sensitive, position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
          o, it.id, it.name, it.unit, qty, it.price_cents, it.cost_cents, it.minutes_per_unit, it.taxable, rec, it.weather_sensitive, lp);
      }
    }
    if (s.status === "signed") {
      q("UPDATE quotes SET chosen_option_id = ? WHERE id = ?", chosen, id);
      q("INSERT INTO signatures (id, quote_id, customer_id, signer_name, signer_email, link_token, status, code_confirmed, consent, typed_name, option_id, signed_at, ip, user_agent, content_sha256, terms_sha256) VALUES (?,?,?,?,?,?, 'signed', 1, 1, ?, ?, ?, '203.0.113.24', 'Sample: iPhone Safari', ?, ?)",
        `sig_sample_${id}`, id, c.id, c.name, c.email, randomToken(20), c.name, chosen, `${addDays(today, -10)} 18:22:00`, "sample-content-fingerprint", terms?.sha256 ?? "");
    }
  }

  // --- Work requests
  const reqs = [
    ["Jenna Morales", "(206) 555-0188", "jenna.m@example.com", "7342 Mary Ave NW, Seattle, WA 98117", "Our lawn is mostly moss. Can you quote moss treatment and overseeding in spring?", "form"],
    ["Paul Ibarra", "(206) 555-0123", "p.ibarra@example.com", "3916 Burke Ave N, Seattle, WA 98103", "Looking for weekly mowing starting in March. Small front and back yard.", "form"],
    ["Hannah Berg", null, null, null, "Can you also clean out the gutters-side beds and add mulch before spring?", "customer"],
  ];
  for (const [n, ph, em, ad, need, src] of reqs) {
    const cust = src === "customer" ? customers[6].id : null;
    q("INSERT INTO requests (customer_id, name, phone, email, address, need, source, status, created_at) VALUES (?,?,?,?,?,?,?, 'new', datetime('now', ?))", cust, n, ph, em, ad, need, src === "customer" ? "customer" : "sample", `-${1 + Math.floor(r() * 3)} days`);
  }

  // --- Skip request from a customer, and a few messages
  q("INSERT INTO skip_requests (customer_id, kind, from_date, to_date, note, status) VALUES (?, 'skip', ?, ?, 'Hosting family over the holidays, please skip this one', 'waiting')", customers[3].id, week2[0], week2[0]);
  q("INSERT INTO messages (customer_id, direction, channel, to_addr, subject, body, status, created_at) VALUES (?, 'in', 'sms', ?, NULL, 'Thanks for the great job on the leaves! Can you look at the hedge next time?', 'received', datetime('now','-1 days'))", customers[2].id, customers[2].phone);
  q("INSERT INTO messages (customer_id, direction, channel, to_addr, subject, body, status, created_at) VALUES (?, 'in', 'email', ?, 'Gate code', 'Our new gate code is 4471. See you Tuesday.', 'received', datetime('now','-3 hours'))", customers[7].id, customers[7].email);
  q("INSERT INTO messages (customer_id, direction, channel, to_addr, subject, body, template, status, hold_reason, created_at) VALUES (?, 'out', 'email', ?, 'Your quote from Green Guys', ?, 'quote_sent', 'held', 'Demo mode: not sent to real customers', datetime('now','-3 days'))",
    customers[19].id, customers[19].email, `Hi ${customers[19].name.split(" ")[0]}, here's your quote. Pick the option you like and sign right on your phone.`);

  // Timeline entries
  for (const c of customers) q("INSERT INTO audit_log (who, customer_id, entity, entity_id, action, detail, at) VALUES ('owner', ?, 'customer', ?, 'customer_added', 'Sample customer', datetime('now','-90 days'))", c.id, c.id);

  for (let i = 0; i < S.length; i += 80) await db.batch(S.slice(i, i + 80));
  // Job costing history: every timed mowing visit is a sample the CRM learns real mowing times from.
  await run(db, `INSERT INTO time_entries (visit_id, plan_id, item_id, quote_line_id, name, qty, est_minutes, people, minutes, source)
    SELECT v.id, v.plan_id, (SELECT id FROM price_book_items WHERE name = 'Mow, edge and blow' LIMIT 1), 0, 'Mow, edge and blow', p.lawn_sqft, v.planned_minutes, 1, ROUND((julianday(v.finished_at) - julianday(v.started_at)) * 1440, 1), 'visit_timer'
    FROM visits v JOIN properties p ON p.id = v.property_id JOIN customers c ON c.id = v.customer_id
    WHERE c.is_sample = 1 AND v.status = 'done' AND v.plan_id IS NOT NULL AND v.title IN ('Weekly mowing', 'Leaf blow + mow') AND v.started_at IS NOT NULL AND v.finished_at IS NOT NULL AND p.lawn_sqft > 0`);
  await run(db, "UPDATE visits SET costed_at = finished_at WHERE status = 'done' AND plan_id IS NOT NULL AND customer_id IN (SELECT id FROM customers WHERE is_sample = 1)");
  // A few sample receipts (no photos) so Receipts, job costing and the budget have spending to show.
  const sampleJob = await first<{ id: number }>(db, "SELECT j.id FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE c.is_sample = 1 ORDER BY (j.status = 'done'), j.id LIMIT 1");
  const rc: [number, string, number, string, string, number | null][] = [[2, "Shell", 6840, "equipment", "Fuel", null], [9, "Shell", 7215, "equipment", "Fuel", null], [5, "Stihl dealer", 4380, "equipment", "Repairs and blades", null], [12, "Print shop", 9600, "overhead", "Marketing", null], [3, "Phone company", 8500, "overhead", "Phone and software", null]];
  if (sampleJob) rc.push([1, "Landscape supply yard", 31250, "job", "Materials", sampleJob.id], [1, "Transfer station", 4500, "job", "Dump fee", sampleJob.id]);
  for (const [ago, vendor, cents, bucket, category, jobId] of rc) await run(db, "INSERT INTO receipts (vendor, amount_cents, spent_on, bucket, job_id, category, status, is_sample) VALUES (?,?,?,?,?,?, 'filed', 1)", vendor, cents, addDays(today, -ago), bucket, jobId, category);
  return { customers: customers.length, properties: customers.reduce((a, c) => a + c.props.length, 0), plans: planned.length, invoices: invCount };
}
