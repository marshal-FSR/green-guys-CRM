/**
 * The whole app, end to end, against a real local database and file store (the same engine Cloudflare runs).
 * Covers the demo path: login, sample data, the customer link, signing, paying, autopay, feature switches, renaming.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { app } from "../src/index";
import { randomToken, sha256Hex } from "../src/lib/crypto";

let proxy: any;
let env: any;
let cookie = "";
const pass = randomToken(24); // made fresh each run, never stored
const ORIGIN = "http://localhost";

async function req(path: string, init: RequestInit & { form?: Record<string, string> } = {}, withCookie = true) {
  const headers = new Headers(init.headers);
  if (withCookie && cookie) headers.set("cookie", cookie);
  let body = init.body;
  if (init.form) { body = new URLSearchParams(init.form).toString(); headers.set("content-type", "application/x-www-form-urlencoded"); }
  const res = await app.fetch(new Request(ORIGIN + path, { method: init.method ?? (init.form ? "POST" : "GET"), headers, body, redirect: "manual" }), env, proxy.ctx as any);
  return res;
}
const text = async (path: string): Promise<string> => {
  const r = await req(path);
  const loc = r.headers.get("location");
  if (r.status === 302 && loc?.startsWith("/") && !loc.startsWith("/login")) return text(loc); // e.g. /schedule opens this week
  expect(r.status, path).toBe(200);
  return r.text();
};
const one = (sql: string, ...p: unknown[]) => env.DB.prepare(sql).bind(...p).first();
const count = async (sql: string, ...p: unknown[]) => Number(Object.values((await one(sql, ...p)) ?? { n: 0 })[0]);

beforeAll(async () => {
  proxy = await getPlatformProxy({ configPath: "wrangler.jsonc", persist: false });
  env = { ...proxy.env, OWNER_EMAIL: "owner@greenguys.example", OWNER_PASSWORD: pass, DEMO_MODE: "on" };
  for (const file of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(`migrations/${file}`, "utf8").replace(/--.*$/gm, "");
    for (const stmt of sql.split(/;\s*\n/).map((s: string) => s.trim()).filter(Boolean)) await env.DB.prepare(stmt).run();
  }
}, 60_000);
afterAll(async () => { await proxy?.dispose(); });

describe("privacy and the demo banner", () => {
  it("robots.txt disallows all, and pages say noindex", async () => {
    expect(await (await req("/robots.txt")).text()).toContain("Disallow: /");
    const r = await req("/login");
    expect(r.headers.get("x-robots-tag")).toContain("noindex");
    const h = await r.text();
    expect(h).toContain('name="robots" content="noindex');
    expect(h).toContain("Demo: sample data, test payments, nothing is sent to real customers.");
  });
  it("owner pages need the login", async () => {
    const r = await req("/");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toMatch(/^\/login/);
    expect((await req("/settings/data/load-sample", { form: {} })).status).toBe(401);
  });
  it("a wrong password is refused, the right one signs in", async () => {
    const bad = await req("/login", { form: { email: "owner@greenguys.example", password: "nope" } });
    expect(bad.headers.get("set-cookie") ?? "").not.toContain("gg_s=");
    const ok = await req("/login", { form: { email: "owner@greenguys.example", password: pass, remember: "1" } });
    expect(ok.status).toBe(302);
    cookie = (ok.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toMatch(/^gg_s=/);
    expect(await text("/")).toContain("Today");
  });
});

describe("sample data", () => {
  it("loads the full Seattle sample", async () => {
    const r = await req("/settings/data/load-sample", { form: {} });
    expect(r.status).toBe(302);
    expect(await count("SELECT COUNT(*) FROM customers WHERE is_sample = 1")).toBe(24);
    expect(await count("SELECT COUNT(*) FROM properties")).toBe(28);
    expect(await count("SELECT COUNT(*) FROM service_plans")).toBe(14);
    expect(await count("SELECT COUNT(*) FROM requests")).toBe(3);
    expect(await count("SELECT COUNT(*) FROM customers WHERE autopay = 1")).toBe(2);
    expect(await count("SELECT COUNT(*) FROM payments WHERE status = 'failed'")).toBeGreaterThanOrEqual(1);
    for (const s of ["draft", "sent", "signed", "declined"]) expect(await count("SELECT COUNT(*) FROM quotes WHERE status = ?", s), s).toBeGreaterThan(0);
    for (const s of ["paid", "sent"]) expect(await count("SELECT COUNT(*) FROM invoices WHERE status = ?", s), s).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) FROM invoices WHERE status = 'sent' AND due_date < date('now')")).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) FROM visits WHERE status = 'done'")).toBeGreaterThan(0);
    const hoods = (await env.DB.prepare("SELECT DISTINCT neighborhood FROM properties").all()).results.map((x: any) => x.neighborhood);
    for (const n of ["Ballard", "Wallingford", "Green Lake", "Queen Anne", "West Seattle", "Magnolia"]) expect(hoods).toContain(n);
  });
  it("nothing is sent to a real customer in demo mode", async () => {
    expect(await count("SELECT COUNT(*) FROM messages WHERE status = 'sent' AND direction = 'out' AND sent_at > datetime('now','-1 hour')")).toBe(0);
  });
  it("every main page opens", async () => {
    for (const p of ["/", "/schedule", "/schedule/day", "/schedule/month", "/schedule/map", "/schedule/plan", "/schedule/rain", "/route", "/visits", "/customers", "/plans", "/pipeline", "/requests", "/quotes", "/jobs", "/price-book", "/invoices", "/payments", "/renewals", "/messages", "/reports", "/settings", "/settings/features", "/settings/customize", "/settings/brand", "/settings/business", "/settings/contract", "/settings/connections", "/settings/data", "/search?q=whit"]) await text(p);
  });
});

describe("the budget sets prices", () => {
  it("the demo has an active budget and its hourly price shows on the Budget page", async () => {
    const b: any = await one("SELECT * FROM budgets WHERE status = 'active'");
    expect(b).toBeTruthy();
    const h = await text("/budget");
    expect(h).toContain("How your hourly price is built");
    expect(h).toContain("Where each sales dollar goes");
    expect(h).toContain("Sets your prices");
  });
  it("saving the budget changes the hourly price; only one budget is active at a time", async () => {
    const b: any = await one("SELECT * FROM budgets WHERE status = 'active'");
    const before = JSON.parse(b.data);
    const form: Record<string, string> = { name: b.name, year: String(b.year), sales_goal: "140000", profit: "20", burden: "18", unbillable: "25", ot_factor: "1.5", materials: "18000", subs: "0", recovery: "mors", mat_mk: "15", equip_mk: "25", sub_mk: "10",
      role_0: "Owner, in the field", count_0: "1", hours_0: "1800", wage_0: "30", ot_0: "0", ename_0: "Truck", ecost_0: "16500", oname_0: "All overhead", ocost_0: "22500" };
    await req(`/budget/${b.id}/save`, { form });
    const saved = JSON.parse(((await one("SELECT data FROM budgets WHERE id = ?", b.id)) as any).data);
    expect(saved.profitPct).toBe(20);
    expect(saved.equipment).toEqual([{ name: "Truck", yearCents: 1650000 }]);
    await req(`/budget/${b.id}/copy`, { form: {} });
    const copy: any = await one("SELECT * FROM budgets WHERE year = ?", b.year + 1);
    expect(copy.status).toBe("draft");
    await req(`/budget/${copy.id}/activate`, { form: {} });
    expect(await count("SELECT COUNT(*) n FROM budgets WHERE status = 'active'")).toBe(1);
    await env.DB.prepare("DELETE FROM budgets WHERE id = ?").bind(copy.id).run();
    await env.DB.prepare("UPDATE budgets SET status = 'active', data = ? WHERE id = ?").bind(JSON.stringify(before), b.id).run();
  });
  it("the price book check changes only the prices the owner ticks", async () => {
    expect(await text("/budget/prices")).toContain("Set ticked prices to the budget price");
    const a: any = await one("SELECT * FROM price_book_items WHERE name = 'General labor'");
    const other: any = await one("SELECT * FROM price_book_items WHERE name = 'Shrub pruning'");
    await req("/budget/prices", { form: { ids: String(a.id) } });
    const now: any = await one("SELECT * FROM price_book_items WHERE id = ?", a.id);
    expect(now.price_cents).not.toBe(a.price_cents);
    expect(now.price_cents).toBeGreaterThan(7000); // an hour of the crew at the starter budget
    expect(((await one("SELECT price_cents FROM price_book_items WHERE id = ?", other.id)) as any).price_cents).toBe(other.price_cents);
    await env.DB.prepare("UPDATE price_book_items SET price_cents = ?, is_guess = ? WHERE id = ?").bind(a.price_cents, a.is_guess, a.id).run();
  });
  it("a quote can be walked step by step and raised to the budget price by the owner", async () => {
    const q: any = await one("SELECT q.id FROM quotes q WHERE q.status != 'signed' AND EXISTS (SELECT 1 FROM quote_options o JOIN quote_lines l ON l.option_id = o.id WHERE o.quote_id = q.id) LIMIT 1");
    const h = await text(`/quotes/${q.id}/pricing`);
    expect(h).toContain("Share of overhead");
    expect(h).toContain("Break-even");
    const line: any = await one("SELECT l.* FROM quote_lines l JOIN quote_options o ON o.id = l.option_id WHERE o.quote_id = ? LIMIT 1", q.id);
    await env.DB.prepare("UPDATE quote_lines SET price_cents = 1 WHERE id = ?").bind(line.id).run(); // far too cheap
    expect(await text(`/quotes/${q.id}/pricing`)).toContain("loses money");
    await req(`/quotes/${q.id}/pricing/apply`, { form: { option_id: String(line.option_id) } });
    const raised: any = await one("SELECT price_cents FROM quote_lines WHERE id = ?", line.id);
    expect(raised.price_cents).toBeGreaterThan(1);
    await env.DB.prepare("UPDATE quote_lines SET price_cents = ? WHERE id = ?").bind(line.price_cents, line.id).run();
  });
  it("with the budget switched off, prices go back to the crew cost in Business settings", async () => {
    await req("/settings/features/budget", { form: {} });
    expect((await req("/budget")).status).toBe(404);
    await req("/settings/features/budget", { form: { on: "1" } });
    expect((await req("/budget")).status).toBe(200);
  });
});

describe("clocking in to tasks and job costing", () => {
  let vid = 0, jobId = 0, lines: any[] = [];
  it("a job made from a quote has its line items to clock in to", async () => {
    // Build a small signed job by hand: a quote with two lines, chosen, and a job visit today.
    const cu: any = await one("SELECT c.id, p.id AS pid FROM customers c JOIN properties p ON p.customer_id = c.id LIMIT 1");
    const items = [await one("SELECT * FROM price_book_items WHERE name = 'Hedge trimming'"), await one("SELECT * FROM price_book_items WHERE name = 'Bark mulch, delivered and spread'")] as any[];
    await env.DB.prepare("INSERT INTO quotes (customer_id, property_id, title, status) VALUES (?,?, 'Costing test job', 'signed')").bind(cu.id, cu.pid).run();
    const qid = ((await one("SELECT MAX(id) id FROM quotes")) as any).id;
    await env.DB.prepare("INSERT INTO quote_options (quote_id, tier, name) VALUES (?, 'good', 'Only option')").bind(qid).run();
    const oid = ((await one("SELECT MAX(id) id FROM quote_options")) as any).id;
    for (const [i, qty] of [[items[0], 60], [items[1], 2]] as const) await env.DB.prepare("INSERT INTO quote_lines (option_id, item_id, name, unit, qty, price_cents, cost_cents, minutes_per_unit, taxable) VALUES (?,?,?,?,?,?,?,?,1)").bind(oid, i.id, i.name, i.unit, qty, i.price_cents, i.cost_cents, i.minutes_per_unit).run();
    await env.DB.prepare("UPDATE quotes SET chosen_option_id = ? WHERE id = ?").bind(oid, qid).run();
    await env.DB.prepare("INSERT INTO jobs (customer_id, property_id, quote_id, name, status, price_cents) VALUES (?,?,?, 'Costing test job', 'scheduled', 37000)").bind(cu.id, cu.pid, qid).run();
    jobId = ((await one("SELECT MAX(id) id FROM jobs")) as any).id;
    await env.DB.prepare("INSERT INTO visits (property_id, customer_id, job_id, date, title, planned_minutes) VALUES (?,?,?, date('now'), 'Costing test job', 126)").bind(cu.pid, cu.id, jobId).run();
    vid = ((await one("SELECT MAX(id) id FROM visits")) as any).id;
    lines = (await env.DB.prepare("SELECT * FROM quote_lines WHERE option_id = ? ORDER BY id").bind(oid).all()).results;
    await req(`/visits/${vid}/start`, { form: {} });
    const h = await text(`/visits/${vid}`);
    expect(h).toContain("What are you working on?");
    expect(h).toContain("Hedge trimming");
    expect(h).toContain("Bark mulch, delivered and spread");
  });
  it("the clock moves from task to task: only one runs at a time", async () => {
    await req(`/visits/${vid}/clock`, { form: { line: String(lines[0].id) } });
    expect(await count("SELECT COUNT(*) n FROM time_entries WHERE visit_id = ? AND ended_at IS NULL", vid)).toBe(1);
    await req(`/visits/${vid}/clock`, { form: { line: String(lines[1].id) } });
    expect(await count("SELECT COUNT(*) n FROM time_entries WHERE visit_id = ? AND ended_at IS NULL", vid)).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM time_entries WHERE visit_id = ? AND ended_at IS NOT NULL", vid)).toBe(1);
    const running: any = await one("SELECT * FROM time_entries WHERE visit_id = ? AND ended_at IS NULL", vid);
    expect(running.quote_line_id).toBe(lines[1].id);
    expect(running.item_id).toBe(lines[1].item_id);
  });
  it("finishing stops the clock and asks the job costing questions", async () => {
    const r = await req(`/visits/${vid}/finish`, { form: {} });
    expect(r.headers.get("location")).toContain(`/visits/${vid}/costing`);
    expect(await count("SELECT COUNT(*) n FROM time_entries WHERE visit_id = ? AND ended_at IS NULL", vid)).toBe(0);
    const h = await text(`/visits/${vid}/costing`);
    expect(h).toContain("Two quick questions");
    expect(h).toContain("How long did each part take?");
    expect(await text("/")).toContain("two quick questions"); // and it waits on the Today page
  });
  it("the answers are saved and the job is compared with its estimate and the budget", async () => {
    await req(`/visits/${vid}/costing`, { form: { [`min_${lines[0].id}`]: "60", [`min_${lines[1].id}`]: "150", [`mat_${lines[1].id}`]: "90.00", extra: "25", note: "Steep bank" } });
    const v: any = await one("SELECT * FROM visits WHERE id = ?", vid);
    expect(v.costed_at).toBeTruthy();
    expect(v.cost_note).toBe("Steep bank");
    expect(await count("SELECT SUM(minutes) n FROM time_entries WHERE visit_id = ?", vid)).toBe(210);
    expect(await count("SELECT SUM(cost_cents * qty) n FROM visit_materials WHERE visit_id = ?", vid)).toBe(9000);
    expect(((await one("SELECT other_costs_cents FROM jobs WHERE id = ?", jobId)) as any).other_costs_cents).toBe(2500);
    const h = await text(`/visits/${vid}/costing`);
    expect(h).toContain("Estimate against actual");
    expect(h).toContain("longer than estimated"); // 210 real minutes against 126 estimated
    expect(await text("/costing")).toContain("Costing test job");
  });
  it("a one-task timed visit costs itself with no questions", async () => {
    const pv: any = await one("SELECT * FROM visits WHERE status = 'scheduled' AND plan_id IS NOT NULL AND proposed = 0 AND job_id IS NULL LIMIT 1");
    await req(`/visits/${pv.id}/start`, { form: {} });
    await env.DB.prepare("UPDATE visits SET started_at = datetime('now','-40 minutes') WHERE id = ?").bind(pv.id).run();
    const r = await req(`/visits/${pv.id}/finish`, { form: {} });
    expect(r.headers.get("location")).not.toContain("/costing");
    const e: any = await one("SELECT * FROM time_entries WHERE visit_id = ?", pv.id);
    expect(e.source).toBe("visit_timer");
    expect(Math.round(e.minutes)).toBe(40);
    expect(((await one("SELECT costed_at FROM visits WHERE id = ?", pv.id)) as any).costed_at).toBeTruthy();
  });
  it("after enough finished work the CRM suggests a real time, and only the owner applies it", async () => {
    const mow: any = await one("SELECT * FROM price_book_items WHERE name = 'Mow, edge and blow'");
    expect(await count("SELECT COUNT(*) n FROM time_entries WHERE item_id = ?", mow.id)).toBeGreaterThan(3);
    const h = await text("/learned");
    expect(h).toContain("What the CRM learned");
    expect(h).toContain("Mow, edge and blow");
    expect(((await one("SELECT minutes_per_unit FROM price_book_items WHERE id = ?", mow.id)) as any).minutes_per_unit).toBe(mow.minutes_per_unit); // looking changes nothing
    if (h.includes(`/learned/${mow.id}/apply`)) {
      await req(`/learned/${mow.id}/apply`, { form: { minutes: "0.0099" } });
      expect(((await one("SELECT minutes_per_unit FROM price_book_items WHERE id = ?", mow.id)) as any).minutes_per_unit).toBe(0.0099);
      await env.DB.prepare("UPDATE price_book_items SET minutes_per_unit = ? WHERE id = ?").bind(mow.minutes_per_unit, mow.id).run();
    }
  });
});

describe("reports dashboard and insights", () => {
  it("shows what to do next, the charts, and the numbers behind them", async () => {
    const h = await text("/reports");
    for (const t of ["What to do next", "Money collected, last 12 months", "Hours on site, last 8 weeks", "Quotes, last 90 days", "Money you're owed", "See the numbers", "Where you under-quote"]) expect(h, t).toContain(t);
    expect(h).toContain('class="chart"');
  });
  it("the Today page leads with what's worth attention", async () => {
    expect(await text("/")).toContain("Worth your attention");
  });
});

describe("Ask Claude", () => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_test" } });
  const message = (textOut: string, stop = "end_turn") => ({ id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: textOut }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });

  it("without a key it says so in plain words and still shows the CRM's own advice", async () => {
    const h = await text("/ask");
    for (const t of ["Ask Claude", "Not connected yet", "Settings, Connections", "What does Claude see?"]) expect(h, t).toContain(t);
    expect(h).toContain('class="check-row');
    const r = await req("/ask", { form: { q: "Where am I losing money?" } });
    expect(r.headers.get("location")).toBe("/ask?why=no_key");
    expect(await text("/settings/connections")).toContain("wrangler secret put ANTHROPIC_API_KEY");
    expect(await text("/")).toContain('href="/ask"');
  });
  it("remembers notes for Claude and forgets them when asked", async () => {
    await req("/ask/notes", { form: { note: "We don't work Sundays" } });
    const n: any = await one("SELECT id FROM ask_log WHERE source = 'note'");
    expect(await text("/ask")).toContain("We don&#39;t work Sundays");
    await req(`/ask/notes/${n.id}/delete`, { form: {} });
    expect(await count("SELECT COUNT(*) FROM ask_log WHERE source = 'note'")).toBe(0);
  });
  it("with a key: sends totals (no customer details), saves the answer and turns page names into buttons", async () => {
    await req("/ask/notes", { form: { note: "Hiring a second person in March" } });
    const sent: any[] = [];
    vi.stubGlobal("fetch", async (url: any, init: any) => { sent.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) }); return reply(message("Mowing runs long.\n\n- Raise the time on /price-book\n- Then check /budget/prices <b>today</b>")); });
    env.ANTHROPIC_API_KEY = "test-key";
    try {
      const r = await req("/ask", { form: { q: "Where am I losing money?" } });
      const loc = r.headers.get("location")!;
      expect(loc).toMatch(/^\/ask\?a=\d+$/);
      expect(sent.length).toBe(1);
      const { url, headers, body } = sent[0];
      expect(url).toContain("api.anthropic.com/v1/messages");
      expect(headers.get("authorization")).toBe("Bearer test-key");
      expect(body.model).toBe("claude-opus-5-5");
      expect(body.thinking).toBeUndefined();
      expect(body.system).toContain("Green Guys");
      const said = JSON.stringify(body);
      expect(said).toContain("Where am I losing money?");
      expect(said).toContain("Hiring a second person in March");
      expect(said).toContain("priceBook");
      // Nothing personal leaves the CRM.
      const people: any[] = (await env.DB.prepare("SELECT c.name, k.phone, k.email, p.address, p.gate_code FROM customers c LEFT JOIN contacts k ON k.customer_id = c.id LEFT JOIN properties p ON p.customer_id = c.id").all()).results;
      expect(people.length).toBeGreaterThan(5);
      for (const p of people) for (const v of [p.name, p.phone, p.email, p.address, p.gate_code]) if (v && String(v).length >= 4) expect(said, `leaked ${v}`).not.toContain(String(v));
      const h = await text(loc);
      expect(h).toContain("Mowing runs long.");
      expect(h).toContain('<a href="/price-book">Price book</a>');
      expect(h).toContain('href="/budget/prices"');
      expect(h).toContain("&lt;b&gt;today&lt;/b&gt;"); // whatever comes back is shown as text, never as page code
      expect(await count("SELECT COUNT(*) FROM ask_log WHERE source = 'claude'")).toBe(1);
    } finally { vi.unstubAllGlobals(); delete env.ANTHROPIC_API_KEY; }
  });
  it("a bad key or a busy service gives a plain message and keeps the question", async () => {
    env.ANTHROPIC_API_KEY = "test-key";
    try {
      vi.stubGlobal("fetch", async () => reply({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401));
      let r = await req("/ask", { form: { q: "How am I doing?" } });
      expect(r.headers.get("location")).toBe("/ask?why=bad_key&q=How%20am%20I%20doing%3F");
      const h = await text(r.headers.get("location")!);
      expect(h).toContain("key isn&#39;t being accepted");
      expect(h).toContain(">How am I doing?</textarea>");
      vi.stubGlobal("fetch", async () => reply(message("", "refusal")));
      r = await req("/ask", { form: { q: "How am I doing?" } });
      expect(r.headers.get("location")).toContain("why=declined");
      expect(await count("SELECT COUNT(*) FROM ask_log WHERE source = 'claude'")).toBe(1);
    } finally { vi.unstubAllGlobals(); delete env.ANTHROPIC_API_KEY; }
  });
  it("stops at the daily limit", async () => {
    env.ANTHROPIC_API_KEY = "test-key";
    let calls = 0;
    vi.stubGlobal("fetch", async () => { calls++; return reply(message("ok")); });
    try {
      for (let i = 0; i < 39; i++) await env.DB.prepare("INSERT INTO ask_log (question, answer, source) VALUES ('filler','x','claude')").run();
      const r = await req("/ask", { form: { q: "One more?" } });
      expect(r.headers.get("location")).toBe("/ask?why=limit");
      expect(calls).toBe(0);
      await env.DB.prepare("DELETE FROM ask_log WHERE question = 'filler'").run();
    } finally { vi.unstubAllGlobals(); delete env.ANTHROPIC_API_KEY; }
  });
});

describe("receipts and basic bookkeeping", () => {
  // A tiny real PNG stands in for the phone photo.
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));
  const snap = async (extra: Record<string, string> = {}) => {
    const d = new FormData();
    d.set("photo", new File([PNG], "receipt.png", { type: "image/png" }));
    for (const [k, v] of Object.entries(extra)) d.set(k, v);
    const r = await req("/receipts", { method: "POST", body: d });
    const loc = r.headers.get("location")!;
    expect(loc).toMatch(/^\/receipts\/\d+$/);
    return Number(loc.split("/").pop());
  };
  let overheadId = 0, jobId = 0;

  it("the page leads with the camera button and shows what was spent", async () => {
    const h = await text("/receipts");
    for (const t of ["Snap a receipt", 'capture="environment"', "Fuel", "for your bookkeeper"]) expect(h, t).toContain(t);
    expect(await text("/")).toContain('href="/receipts"');
  });
  it("snap, then it asks: a job that's going on, or overhead?", async () => {
    overheadId = await snap();
    const job: any = await one("SELECT j.id, j.name FROM jobs j WHERE j.status != 'done' ORDER BY j.id DESC LIMIT 1");
    jobId = job.id;
    const h = await text(`/receipts/${overheadId}`);
    expect(h).toContain("What was this for?");
    expect(h).toContain(job.name.replace(/&/g, "&amp;").replace(/'/g, "&#39;"));
    expect(h).toContain("Overhead: running the business");
    expect((await req(`/receipts/${overheadId}/photo`)).headers.get("content-type")).toBe("image/png");
    expect((await req(`/receipts/${overheadId}/photo`, {}, false)).status).not.toBe(200); // only the owner sees receipts
  });
  it("overhead: asks the category from the budget's own lines, needs a total, then files it", async () => {
    await req(`/receipts/${overheadId}/where`, { form: { overhead: "1" } });
    const h = await text(`/receipts/${overheadId}`);
    for (const t of ["What category?", ">Fuel<", ">Business insurance<", ">Meals<"]) expect(h, t).toContain(t);
    expect(h).not.toContain(">Dump fee<");
    let r = await req(`/receipts/${overheadId}/save`, { form: { category: "Fuel", amount: "", vendor: "Shell" } });
    expect(decodeURIComponent(r.headers.get("location")!)).toContain("Type the total on the receipt first.");
    expect((await one("SELECT vendor, status FROM receipts WHERE id = ?", overheadId))).toMatchObject({ vendor: "Shell", status: "new" }); // what was typed is kept
    r = await req(`/receipts/${overheadId}/save`, { form: { category: "Not a category", amount: "61.20" } });
    expect(decodeURIComponent(r.headers.get("location")!)).toContain("Pick one of the categories.");
    r = await req(`/receipts/${overheadId}/save`, { form: { category: "Fuel", amount: "$61.20", vendor: "Shell" } });
    expect(decodeURIComponent(r.headers.get("location")!)).toContain("Filed: $61.20 under Fuel");
    expect(await one("SELECT amount_cents, bucket, category, status FROM receipts WHERE id = ?", overheadId)).toEqual({ amount_cents: 6120, bucket: "equipment", category: "Fuel", status: "filed" });
    expect(await text("/budget")).toContain("Trucks and equipment");
  });
  it("a job receipt counts against that job, on the job page and in job costing", async () => {
    const before: any = await one("SELECT COALESCE(SUM(amount_cents),0) v FROM receipts WHERE job_id = ? AND status = 'filed'", jobId);
    const id = await snap({ job_id: String(jobId) }); // snapped from the job page: it already knows the job
    const h = await text(`/receipts/${id}`);
    for (const t of ["What category?", ">Materials<", ">Dump fee<"]) expect(h, t).toContain(t);
    expect(h).not.toContain(">Business insurance<");
    await req(`/receipts/${id}/save`, { form: { category: "Materials", amount: "120.00", vendor: "Supply yard", note: "Extra mulch" } });
    expect(await one("SELECT bucket, job_id, status FROM receipts WHERE id = ?", id)).toEqual({ bucket: "job", job_id: jobId, status: "filed" });
    const jp = await text(`/jobs/${jobId}`);
    expect(jp).toContain("Supply yard");
    expect(jp).toContain(`$${((before.v + 12000) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`);
    const { jobReceiptCents } = await import("../src/routes/receipts");
    expect(await jobReceiptCents(env.DB, jobId)).toBe(before.v + 12000);
  });
  it("unsorted receipts show up as something to do, and the year downloads as a spreadsheet", async () => {
    const id = await snap();
    expect(await text("/receipts")).toContain("Waiting to be sorted (1)");
    expect(await text("/reports")).toContain("1 receipt waiting to be sorted");
    const csv = await (await req(`/receipts/export.csv?y=${new Date().getFullYear()}`)).text();
    expect(csv.split("\n")[0]).toBe("Date,Bought from,Amount,Type,Category,Job,Note,Receipt number");
    expect(csv).toContain("Shell,61.20,Overhead,Fuel");
    expect(csv).toContain("Supply yard,120.00,Job cost,Materials");
    const key: any = await one("SELECT file_key FROM receipts WHERE id = ?", id);
    expect(await env.FILES.head(key.file_key)).toBeTruthy();
    await req(`/receipts/${id}/delete`, { form: {} });
    expect(await env.FILES.head(key.file_key)).toBeNull();
    expect(await count("SELECT COUNT(*) FROM receipts WHERE id = ?", id)).toBe(0);
  });
  it("with Ask Claude connected, the total, shop and date are read off the photo; a bad reading just means typing", async () => {
    env.ANTHROPIC_API_KEY = "test-key";
    const msg = (t: string) => new Response(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: t }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } }), { headers: { "content-type": "application/json" } });
    try {
      const sent: any[] = [];
      vi.stubGlobal("fetch", async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return msg(JSON.stringify({ vendor: "Shell", total: 48.17, date: "2026-12-01", category: "Fuel" })); });
      const id = await snap();
      expect(sent.length).toBe(1);
      expect(sent[0].messages[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
      expect(await one("SELECT vendor, amount_cents, spent_on, read_by, suggested_category, status, bucket FROM receipts WHERE id = ?", id)).toEqual({ vendor: "Shell", amount_cents: 4817, spent_on: "2026-12-01", read_by: "claude", suggested_category: "Fuel", status: "new", bucket: null }); // read, but never filed for him
      await req(`/receipts/${id}/where`, { form: { overhead: "1" } });
      const h = await text(`/receipts/${id}`);
      expect(h).toContain('value="48.17"');
      expect(h).toContain("Read off the photo. Check the total before you save.");
      expect(h).toMatch(/class="btn primary" name="category" value="Fuel"/);
      vi.stubGlobal("fetch", async () => msg("sorry, I can't read that"));
      const id2 = await snap();
      expect(await one("SELECT vendor, amount_cents, read_by FROM receipts WHERE id = ?", id2)).toEqual({ vendor: null, amount_cents: null, read_by: null });
      await env.DB.prepare("DELETE FROM receipts WHERE id IN (?, ?)").bind(id, id2).run();
    } finally { vi.unstubAllGlobals(); delete env.ANTHROPIC_API_KEY; }
  });
});

describe("customer link, signing and paying", () => {
  let token = "", quoteId = 0;
  it("the customer page opens without a password; a made-up link doesn't", async () => {
    const link: any = await one("SELECT token FROM customer_links WHERE token = 'demo-dana-whitfield-2026'");
    expect(link).toBeTruthy();
    const r = await req("/c/demo-dana-whitfield-2026", {}, false);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Dana");
    expect((await req("/c/not-a-real-link-1234567", {}, false)).status).toBe(404);
  });
  it("signs a quote with the 6-digit code and stores a fingerprinted PDF", async () => {
    const q: any = await one("SELECT q.id, q.customer_id, (SELECT token FROM customer_links l WHERE l.customer_id = q.customer_id AND revoked = 0 LIMIT 1) AS token FROM quotes q WHERE q.status = 'sent' AND q.kind = 'quote' ORDER BY q.id LIMIT 1");
    quoteId = q.id; token = q.token;
    const opt: any = await one("SELECT id FROM quote_options WHERE quote_id = ? ORDER BY position LIMIT 1 OFFSET 1", quoteId);
    expect((await req(`/c/${token}/quote/${quoteId}/sign?o=${opt.id}`, {}, false)).status).toBe(200);
    const sent = await (await req(`/c/${token}/quote/${quoteId}/code`, { form: {} }, false)).json() as any;
    expect(sent.ok).toBe(true);
    expect(sent.demoCode).toMatch(/^\d{6}$/);
    const wrong = await req(`/c/${token}/quote/${quoteId}/sign`, { form: { o: String(opt.id), consent: "1", typed_name: "Test Signer", code: sent.demoCode === "000000" ? "111111" : "000000" } }, false);
    expect(wrong.headers.get("location")).toContain("err=");
    expect(await count("SELECT COUNT(*) FROM signatures WHERE quote_id = ? AND status = 'signed'", quoteId)).toBe(0);
    const noConsent = await req(`/c/${token}/quote/${quoteId}/sign`, { form: { o: String(opt.id), typed_name: "Test Signer", code: sent.demoCode } }, false);
    expect(noConsent.headers.get("location")).toContain("err=");
    const ok = await req(`/c/${token}/quote/${quoteId}/sign`, { form: { o: String(opt.id), consent: "1", typed_name: "Test Signer", code: sent.demoCode } }, false);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).not.toContain("err=");
    const sg: any = await one("SELECT * FROM signatures WHERE quote_id = ? AND status = 'signed'", quoteId);
    expect(sg.content_sha256).toMatch(/^[0-9a-f]{64}$/);
    const obj = await env.FILES.get(sg.pdf_key);
    expect(await sha256Hex(new Uint8Array(await obj.arrayBuffer()))).toBe(sg.pdf_sha256);
    const v = await req(`/verify/${sg.id}`, {}, false);
    expect(await v.text()).toContain(sg.pdf_sha256.slice(0, 16));
    expect((await one("SELECT status FROM quotes WHERE id = ?", quoteId) as any).status).toBe("signed");
  });
  it("signing never charges a saved card on its own: the deposit waits for the customer to pay", async () => {
    const q: any = await one("SELECT id FROM quotes WHERE customer_id = (SELECT customer_id FROM customer_links WHERE token = 'demo-dana-whitfield-2026') AND status = 'sent' ORDER BY id LIMIT 1");
    expect(q).toBeTruthy(); // Dana is on autopay
    const opt: any = await one("SELECT id FROM quote_options WHERE quote_id = ? ORDER BY position LIMIT 1", q.id);
    const t = "demo-dana-whitfield-2026";
    const sent = await (await req(`/c/${t}/quote/${q.id}/code`, { form: {} }, false)).json() as any;
    await req(`/c/${t}/quote/${q.id}/sign`, { form: { o: String(opt.id), consent: "1", typed_name: "Dana Whitfield", code: sent.demoCode } }, false);
    const dep: any = await one("SELECT * FROM invoices WHERE quote_id = ? AND kind = 'deposit'", q.id);
    expect(dep.status).toBe("sent");
    expect(dep.paid_cents).toBe(0);
    expect(await count("SELECT COUNT(*) FROM payments WHERE invoice_id = ?", dep.id)).toBe(0);
  });
  it("pays an invoice from the customer page (test payment) and the books balance", async () => {
    const inv: any = await one("SELECT i.* FROM invoices i WHERE i.customer_id = (SELECT customer_id FROM customer_links WHERE token = ?) AND i.status = 'sent' ORDER BY i.id DESC LIMIT 1", token)
      ?? await one("SELECT i.*, (SELECT token FROM customer_links l WHERE l.customer_id = i.customer_id LIMIT 1) AS tk FROM invoices i WHERE status = 'sent' LIMIT 1");
    const t = inv.tk ?? token;
    const due = inv.total_cents - inv.paid_cents - inv.deposit_applied_cents;
    const page = await (await req(`/c/${t}/pay/${inv.id}`, {}, false)).text();
    expect(page).toContain("Test payment: no money moved");
    const r = await req(`/c/${t}/pay/${inv.id}`, { form: { kind: "card" } }, false);
    expect(r.status).toBe(302);
    const after: any = await one("SELECT * FROM invoices WHERE id = ?", inv.id);
    expect(after.status).toBe("paid");
    expect(after.paid_cents + after.deposit_applied_cents).toBe(after.total_cents);
    const p: any = await one("SELECT * FROM payments WHERE invoice_id = ? ORDER BY id DESC LIMIT 1", inv.id);
    expect(p.amount_cents).toBe(due);
    expect(p.is_test).toBe(1);
    const receipt: any = await one("SELECT * FROM messages WHERE template = 'receipt' ORDER BY id DESC LIMIT 1");
    expect(receipt.body).toContain("http://localhost/c/"); // full links, so they work from a text or email
    expect(receipt.status).toBe("held"); // demo mode: nothing goes out
    // Paying twice does nothing.
    await req(`/c/${t}/pay/${inv.id}`, { form: { kind: "card" } }, false);
    expect(await count("SELECT COUNT(*) FROM payments WHERE invoice_id = ? AND status = 'succeeded' AND id >= ?", inv.id, p.id)).toBe(1);
  });
  it("the failed autopay shows up for the owner", async () => {
    expect(await text("/payments")).toMatch(/declined|failed/i);
  });
});

describe("crew logins, Spanish pages and review requests (built, off by default)", () => {
  let crewCookie = "";
  it("crew logins only work when the switch is on, and see only their day", async () => {
    await req("/settings/features/staff", { form: { on: "1" } });
    const h = await (await req("/settings/staff", { form: { name: "Sam Crew", email: "sam@crew.example" } })).text();
    const pw = h.match(/Password: <code>([^<]+)<\/code>/)?.[1];
    expect(pw).toBeTruthy();
    const row: any = await one("SELECT pass_hash FROM staff WHERE email = 'sam@crew.example'");
    expect(row.pass_hash).not.toContain(pw!); // only a hash is stored
    const login = await req("/login", { form: { email: "sam@crew.example", password: pw! } }, false);
    expect(login.headers.get("location")).toBe("/crew");
    crewCookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    const asCrew = (path: string, init: any = {}) => req(path, { ...init, headers: { cookie: crewCookie } }, false);
    const crew = await asCrew("/crew");
    expect(crew.status).toBe(200);
    const body = await crew.text();
    expect(body).not.toMatch(/\$\d/); // never prices
    for (const p of ["/", "/invoices", "/customers", "/settings", "/reports"]) expect((await asCrew(p)).headers.get("location"), p).toBe("/crew");
    expect((await asCrew("/settings/data/wipe-sample", { method: "POST" })).status).toBe(403);
    await asCrew("/crew/clock", { method: "POST" });
    expect(await count("SELECT COUNT(*) FROM timesheets WHERE clock_out IS NULL")).toBe(1);
    await req("/settings/features/staff", { form: {} });
    expect((await asCrew("/crew")).status).toBe(404);
    expect((await req("/login", { form: { email: "sam@crew.example", password: pw! } }, false)).headers.get("location")).toContain("err=");
  });
  it("the customer page shows the schedule, upgrades, billing and their details", async () => {
    const T = "demo-dana-whitfield-2026";
    const home = await (await req(`/c/${T}`, {}, false)).text();
    for (const tab of ["Schedule", "Upgrades", "Billing", "Account"]) expect(home, tab).toContain(`>${tab}</span>`);
    expect((await req(`/c/${T}/schedule`, {}, false)).status).toBe(200);
    const ics = await req(`/c/${T}/calendar.ics`, {}, false);
    expect(ics.headers.get("content-type")).toContain("text/calendar");
    expect(await ics.text()).toContain("BEGIN:VCALENDAR");
    expect(await (await req(`/c/${T}/services`, {}, false)).text()).toContain("Ask for this");
    expect(await (await req(`/c/${T}/billing`, {}, false)).text()).toContain("You owe");
    const acct = await (await req(`/c/${T}/account`, {}, false)).text();
    expect(acct).toContain("Gate code");
    const gate: any = await one("SELECT p.gate_code FROM properties p JOIN customer_links l ON l.customer_id = p.customer_id WHERE l.token = ? AND p.gate_code IS NOT NULL", T);
    if (gate) expect(acct).not.toContain(`value="${gate.gate_code}"`); // a gate code is never shown back on a no-password page
    expect((await req("/c/not-a-real-link-1234567/schedule", {}, false)).status).toBe(404);
  });
  it("a customer asks to move a visit; nothing moves until the owner approves", async () => {
    const T = "demo-dana-whitfield-2026";
    const v: any = await one("SELECT v.* FROM visits v JOIN customer_links l ON l.customer_id = v.customer_id WHERE l.token = ? AND v.status = 'scheduled' AND v.proposed = 0 AND v.date > date('now','+2 days') ORDER BY v.date LIMIT 1", T);
    expect(v).toBeTruthy();
    const d = new Date(`${v.date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 2);
    const wanted = d.toISOString().slice(0, 10);
    const bad = await req(`/c/${T}/move`, { form: { visit_id: String(v.id), date: "2020-01-01" } }, false);
    expect(decodeURIComponent(bad.headers.get("location") ?? "")).toContain("after today");
    await req(`/c/${T}/move`, { form: { visit_id: String(v.id), date: wanted } }, false);
    expect(((await one("SELECT date FROM visits WHERE id = ?", v.id)) as any).date).toBe(v.date); // not moved yet
    const ask: any = await one("SELECT * FROM skip_requests WHERE visit_id = ? AND kind = 'move' AND status = 'waiting'", v.id);
    expect(ask.to_date).toBe(wanted);
    await req(`/c/${T}/move`, { form: { visit_id: String(v.id), date: wanted } }, false); // asking twice doesn't pile up
    expect(await count("SELECT COUNT(*) n FROM skip_requests WHERE visit_id = ? AND kind = 'move'", v.id)).toBe(1);
    await req(`/skips/${ask.id}/approve`, { form: {} });
    expect(((await one("SELECT date FROM visits WHERE id = ?", v.id)) as any).date).toBe(wanted);
    await env.DB.prepare("UPDATE visits SET date = ? WHERE id = ?").bind(v.date, v.id).run();
  });
  it("asking for an upgrade makes a work request, never a charge", async () => {
    const T = "demo-dana-whitfield-2026";
    const item: any = await one("SELECT id, name FROM price_book_items WHERE name = 'Core aeration'");
    const before = await count("SELECT COUNT(*) n FROM invoices"), pays = await count("SELECT COUNT(*) n FROM payments");
    await req(`/c/${T}/services/${item.id}`, { form: {} }, false);
    await req(`/c/${T}/services/${item.id}`, { form: {} }, false);
    expect(await count("SELECT COUNT(*) n FROM requests WHERE source = 'upgrade' AND need LIKE 'Upgrade: Core aeration%'")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM invoices")).toBe(before);
    expect(await count("SELECT COUNT(*) n FROM payments")).toBe(pays);
    expect(await (await req(`/c/${T}/services`, {}, false)).text()).toContain("Asked ✓");
    const hidden: any = await one("SELECT id FROM price_book_items WHERE name = 'General labor'");
    await req(`/c/${T}/services/${hidden.id}`, { form: {} }, false);
    expect(await count("SELECT COUNT(*) n FROM requests WHERE need LIKE 'Upgrade: General labor%'")).toBe(0);
  });
  it("customers update their own details; a blank gate code keeps the one on file", async () => {
    const T = "demo-dana-whitfield-2026";
    const p: any = await one("SELECT p.* FROM properties p JOIN customer_links l ON l.customer_id = p.customer_id WHERE l.token = ? ORDER BY p.id LIMIT 1", T);
    await env.DB.prepare("UPDATE properties SET gate_code = '4411' WHERE id = ?").bind(p.id).run();
    await req(`/c/${T}/account/property/${p.id}`, { form: { gate_code: "", dog: "Two cats", parking: "", preferences: "Side gate sticks" } }, false);
    let now: any = await one("SELECT * FROM properties WHERE id = ?", p.id);
    expect([now.gate_code, now.dog, now.preferences]).toEqual(["4411", "Two cats", "Side gate sticks"]);
    await req(`/c/${T}/account/property/${p.id}`, { form: { gate_code: "9090", dog: "Two cats" } }, false);
    now = await one("SELECT * FROM properties WHERE id = ?", p.id);
    expect(now.gate_code).toBe("9090");
    const other: any = await one("SELECT id, dog FROM properties WHERE customer_id != ? LIMIT 1", p.customer_id);
    await req(`/c/${T}/account/property/${other.id}`, { form: { dog: "HACKED" } }, false); // someone else's property
    expect(((await one("SELECT dog FROM properties WHERE id = ?", other.id)) as any).dog).toBe(other.dog);
    const badEmail = await req(`/c/${T}/account/contact`, { form: { phone: "", email: "nope" } }, false);
    expect(decodeURIComponent(badEmail.headers.get("location") ?? "")).toContain("doesn't look right");
    await env.DB.prepare("UPDATE properties SET gate_code = ?, dog = ?, parking = ?, preferences = ? WHERE id = ?").bind(p.gate_code, p.dog, p.parking, p.preferences, p.id).run();
  });
  it("thumbs down on a visit lands in the owner's work requests", async () => {
    const T = "demo-dana-whitfield-2026";
    const v: any = await one("SELECT v.id FROM visits v JOIN customer_links l ON l.customer_id = v.customer_id WHERE l.token = ? AND v.status = 'done' ORDER BY v.date DESC LIMIT 1", T);
    expect(v).toBeTruthy();
    expect(await (await req(`/c/${T}/visit/${v.id}`, {}, false)).text()).toContain("How did we do?");
    await req(`/c/${T}/visit/${v.id}/feedback`, { form: { r: "down", note: "Missed the strip by the fence" } }, false);
    expect(((await one("SELECT rating FROM visits WHERE id = ?", v.id)) as any).rating).toBe(-1);
    expect(await count("SELECT COUNT(*) n FROM requests WHERE source = 'problem' AND need LIKE '%Missed the strip%'")).toBe(1);
    await req(`/c/${T}/visit/${v.id}/feedback`, { form: { r: "up" } }, false);
    expect(((await one("SELECT rating FROM visits WHERE id = ?", v.id)) as any).rating).toBe(1);
    await env.DB.prepare("UPDATE visits SET rating = NULL, rating_note = NULL WHERE id = ?").bind(v.id).run();
    await env.DB.prepare("DELETE FROM requests WHERE source IN ('problem','upgrade')").run();
  });
  it("turning a customer-page switch off removes its tab and its page", async () => {
    const T = "demo-dana-whitfield-2026";
    await req("/settings/features/portal_upgrades", { form: {} });
    expect((await req(`/c/${T}/services`, {}, false)).status).toBe(404);
    expect(await (await req(`/c/${T}`, {}, false)).text()).not.toContain(`/c/${T}/services`);
    await req("/settings/features/portal_upgrades", { form: { on: "1" } });
    expect((await req(`/c/${T}/services`, {}, false)).status).toBe(200);
  });
  it("Spanish customer pages when the switch is on and the customer prefers Spanish", async () => {
    const cid = (await one("SELECT customer_id FROM customer_links WHERE token = 'demo-dana-whitfield-2026'") as any).customer_id;
    await req("/settings/features/spanish", { form: { on: "1" } });
    await req(`/customers/${cid}/edit`, { form: { name: "Dana Whitfield", language: "es" } });
    const h = await (await req("/c/demo-dana-whitfield-2026", {}, false)).text();
    expect(h).toContain('lang="es"');
    expect(h).toContain("Próxima visita");
    expect(h).toContain("Hola Dana");
    await req("/settings/features/spanish", { form: {} });
    expect(await (await req("/c/demo-dana-whitfield-2026", {}, false)).text()).toContain("Next visit");
  });
  it("review requests wait for the owner's OK", async () => {
    await req("/settings/features/reviews", { form: { on: "1" } });
    const inv: any = await one("SELECT i.id, (SELECT token FROM customer_links l WHERE l.customer_id = i.customer_id LIMIT 1) AS tk FROM invoices i WHERE status = 'sent' AND kind != 'deposit' AND customer_id NOT IN (SELECT customer_id FROM messages WHERE template = 'thank_you') LIMIT 1");
    await req(`/c/${inv.tk}/pay/${inv.id}`, { form: { kind: "bank" } }, false);
    const m: any = await one("SELECT * FROM messages WHERE template = 'thank_you' ORDER BY id DESC LIMIT 1");
    expect(m.status).toBe("held");
    await req("/settings/features/reviews", { form: {} });
  });
});

describe("feature switches and customizing", () => {
  it("turning a feature off removes its pages and menu item, and keeps the data", async () => {
    const before = await count("SELECT COUNT(*) FROM quotes");
    expect(await text("/")).toContain('href="/quotes"');
    await req("/settings/features/quotes", { form: {} }); // unchecked box = off
    expect((await req("/quotes")).status).toBe(404);
    expect((await req("/c/demo-dana-whitfield-2026/quote/1", {}, false)).status).toBe(404);
    expect(await text("/")).not.toContain('href="/quotes"');
    expect(await count("SELECT COUNT(*) FROM quotes")).toBe(before);
    await req("/settings/features/quotes", { form: { on: "1" } });
    expect((await req("/quotes")).status).toBe(200);
  });
  it("locked features can't be switched off", async () => {
    await req("/settings/features/schedule", { form: {} });
    expect(await text("/schedule")).toContain("<h1");
  });
  it("renaming Visits to Stops changes it everywhere", async () => {
    await req("/settings/customize/words", { form: { w_Visits: "Stops", w_Visit: "Stop" } });
    const h = await text("/visits");
    expect(h).toContain("Stops");
    await req("/settings/customize/reset?what=words", { form: {} });
    expect(await text("/visits")).not.toContain(">Stops<");
  });
  it("wiping sample data removes only sample customers", async () => {
    await req("/settings/data/wipe-sample", { form: {} });
    expect(await count("SELECT COUNT(*) FROM customers WHERE is_sample = 1")).toBe(0);
    expect(await count("SELECT COUNT(*) FROM properties")).toBe(0);
    expect(await count("SELECT COUNT(*) FROM price_book_items")).toBeGreaterThan(0);
  });
});
