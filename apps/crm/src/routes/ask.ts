/**
 * Ask Claude: a question box on top of everything the CRM records. Claude reads a summary (no customer names or
 * contact details), answers in plain words and points at the page that acts on it. It can't change anything.
 * Every question and answer is kept, and the owner can add notes for Claude to remember.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, type Html } from "../ui/html";
import { page, type C } from "../ui/layout";
import { all, first, run, val } from "../lib/db";
import { ASK_ERRORS, ASK_PAGES, DAILY_LIMIT, SUGGESTED, answerBlocks, askClaude } from "../lib/ask";
import { buildInsights } from "../lib/insights";
import { activeBudget, parseBudget } from "../lib/budget-store";
import { computeBudget } from "../lib/budget";
import { learnedList } from "../lib/costing";
import { niceDate, on } from "./core";
import { insightList, snapshotFor } from "./reports";

const dollars = (c: number) => Math.round(c) / 100;

/** Everything Claude gets to read. Totals, prices and times only: no customer names, addresses, phones or gate codes. */
export async function askContext(c: C) {
  const db = c.env.DB, s = c.get("settings");
  const snapshot = await snapshotFor(c);
  const row = on(c, "budget") ? await activeBudget(db) : null;
  const k = row ? computeBudget(parseBudget(row)) : null;
  const book = await all<any>(db, "SELECT name, category, unit, cost_cents, price_cents, minutes_per_unit, is_guess FROM price_book_items WHERE active = 1 ORDER BY name LIMIT 80");
  const learned = on(c, "job_costing") ? await learnedList(db) : [];
  const tasks = on(c, "job_costing") ? await all<any>(db, "SELECT name, COUNT(*) times, ROUND(SUM(est_minutes)) planned, ROUND(SUM(minutes)) actual FROM time_entries WHERE minutes > 0 AND created_at > datetime('now','-6 months') GROUP BY name ORDER BY times DESC LIMIT 30") : [];
  const notes = await all<any>(db, "SELECT question FROM ask_log WHERE source = 'note' ORDER BY id DESC LIMIT 30");
  const past = await all<any>(db, "SELECT question, answer, created_at FROM ask_log WHERE source = 'claude' ORDER BY id DESC LIMIT 3");
  return {
    today: snapshot.today,
    crew: { people: s.business.crewSize, priceOfOneCrewHour: dollars(s.business.crewHourCents) },
    snapshot,
    alreadyFlaggedByTheCrm: buildInsights(snapshot).map((i) => ({ level: i.level, title: i.title, detail: i.text })),
    budget: k && row ? {
      year: row.year, name: row.name, salesGoal: dollars(k.budget.salesGoalCents), salesNeededForProfitGoal: dollars(k.neededSalesCents), allCosts: dollars(k.totalCostCents),
      labor: dollars(k.laborCents), equipment: dollars(k.equipmentCents), materials: dollars(k.materialsCents), subcontractors: dollars(k.subsCents), overhead: dollars(k.overheadCents),
      hoursOnSiteYouCanBill: k.billableHours, hoursPaid: k.fieldHours, profitGoalPct: k.budget.profitPct, shareOfEachSalesDollarPct: k.share,
      perPersonHour: { laborCost: dollars(k.rates.laborCostHourCents), equipmentCost: dollars(k.rates.equipmentCostHourCents), overhead: dollars(k.rates.overheadHourCents), breakEven: dollars(k.rates.breakEvenHourCents), price: dollars(k.rates.sellHourCents) },
    } : null,
    priceBook: book.map((i) => ({ name: i.name, category: i.category, unit: i.unit, price: dollars(i.price_cents), materialCost: dollars(i.cost_cents), minutesPerUnit: i.minutes_per_unit, starterGuess: !!i.is_guess })),
    learnedFromFinishedWork: learned.filter((l) => l.learned != null).map((l) => ({ service: l.item.name, unit: l.item.unit, priceBookMinutesPerUnit: l.item.minutes_per_unit, realMinutesPerUnit: l.learned, differencePct: l.diffPct, timesMeasured: l.n })),
    timeByTaskLast6Months: tasks.map((t) => ({ task: t.name, times: t.times, plannedMinutes: t.planned, actualMinutes: t.actual })),
    notesTheOwnerAskedYouToRemember: notes.map((n) => n.question),
    yourLastAnswers: past.reverse().map((p) => ({ on: String(p.created_at).slice(0, 10), question: p.question, answer: String(p.answer).slice(0, 700) })),
  };
}

function answerHtml(text: string): Html {
  const blocks = answerBlocks(text), out: Html[] = [];
  const parts = (b: (typeof blocks)[number]) => b.parts.map((p) => (p.href ? html`<a href="${p.href}">${p.text}</a>` : html`${p.text}`));
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].kind === "p") { out.push(html`<p>${parts(blocks[i])}</p>`); continue; }
    const items: Html[] = [];
    while (i < blocks.length && blocks[i].kind === "li") items.push(html`<li>${parts(blocks[i++])}</li>`);
    i--;
    out.push(html`<ul>${items}</ul>`);
  }
  const links = [...new Set(blocks.flatMap((b) => b.parts.filter((p) => p.href).map((p) => p.href!)))];
  return html`<div class="answer">${out}</div>${links.length ? html`<div class="row" style="margin-top:.6rem">${links.map((h) => html`<a class="btn small" href="${h}">${ASK_PAGES[h]} →</a>`)}</div>` : ""}`;
}

const askedToday = (db: D1Database) => val<number>(db, "SELECT COUNT(*) FROM ask_log WHERE source = 'claude' AND created_at > datetime('now','-1 day')");

export function askRoutes(app: Hono<AppEnv>) {
  app.get("/ask", async (c) => {
    const db = c.env.DB, connected = !!c.env.ANTHROPIC_API_KEY;
    const showId = Number(c.req.query("a")) || 0, err = c.req.query("why") as keyof typeof ASK_ERRORS | "limit" | "empty" | undefined, q = c.req.query("q") ?? "";
    const shown = showId ? await first<any>(db, "SELECT * FROM ask_log WHERE id = ? AND source = 'claude'", showId) : null;
    const history = await all<any>(db, "SELECT * FROM ask_log WHERE source = 'claude' AND id != ? ORDER BY id DESC LIMIT 10", showId);
    const notes = await all<any>(db, "SELECT * FROM ask_log WHERE source = 'note' ORDER BY id DESC LIMIT 30");
    const insights = connected ? [] : buildInsights(await snapshotFor(c)).slice(0, 6);
    const message = err === "limit" ? `That's ${DAILY_LIMIT} questions in a day, which is the limit that keeps the cost in check. Ask again tomorrow.` : err === "empty" ? "Type a question first." : err && err in ASK_ERRORS ? ASK_ERRORS[err as keyof typeof ASK_ERRORS] : "";

    return page(c, "Ask Claude", html`<h1>Ask Claude</h1>
<p class="muted mt0">Ask anything about your business in plain words. Claude reads what the CRM has recorded and tells you what it would do. It only gives advice: nothing changes until you press a button.</p>
${message && err !== "no_key" ? html`<div class="warn">${message}</div>` : ""}
${!connected ? html`<div class="card"><div class="spread"><h2 class="mt0">Not connected yet</h2><span class="pill gray">Needs a key</span></div><p>Ask Claude needs a key from Anthropic (the company that makes Claude). It takes about five minutes and costs a few cents per question. <a href="/settings/connections">Settings, Connections</a> has the steps.</p><p class="mb0">Until then, here is what the CRM's own checks say is worth doing:</p>${insightList(insights)}</div>` : ""}
<form method="post" action="/ask" class="card" id="askf"><label for="q">Your question</label><textarea id="q" name="q" rows="3" maxlength="600" placeholder="e.g. Am I charging enough for weekly mowing?" ${connected ? "" : "disabled"}>${q}</textarea>
<p class="mb0" style="margin-top:.6rem"><button class="btn primary big" id="askb" ${connected ? "" : "disabled"}>Ask Claude</button></p>
<p class="muted" style="margin:.8rem 0 .4rem">Or tap one:</p><div class="row">${SUGGESTED.map((s) => html`<button class="btn small" name="q" value="${s}" ${connected ? "" : "disabled"}>${s}</button>`)}</div></form>
${shown ? html`<div class="card good-edge"><p class="muted mt0">You asked: <strong>${shown.question}</strong></p>${answerHtml(shown.answer)}<p class="muted mb0" style="margin-top:.8rem;font-size:.85rem">Advice from Claude, based on the numbers in this CRM. Check anything important before you act on it.</p></div>` : ""}
<div class="card"><h2 class="mt0">Things Claude should remember</h2><p class="muted mt0">Facts the numbers don't show. Claude reads these with every question.</p>
${notes.length ? html`<div class="list">${notes.map((n) => html`<div class="item spread"><div>${n.question}</div><form method="post" action="/ask/notes/${n.id}/delete"><button class="btn small" aria-label="Forget this note">Forget</button></form></div>`)}</div>` : ""}
<form method="post" action="/ask/notes" class="row" style="margin-top:.6rem"><input name="note" maxlength="300" placeholder="e.g. We don't work Sundays. Hiring a second person in March." aria-label="A note for Claude to remember" style="flex:1;min-width:12rem"><button class="btn">Remember this</button></form></div>
${history.length ? html`<div class="card"><h2 class="mt0">Earlier questions</h2><div class="list">${history.map((h) => html`<a class="item" href="/ask?a=${h.id}"><div class="t">${h.question}</div><small>${niceDate(String(h.created_at).slice(0, 10))}</small></a>`)}</div></div>` : ""}
<details class="card"><summary><strong>What does Claude see?</strong></summary><p>A summary of your numbers: money collected and owed, quote counts, your budget, your price book, planned against real time on site, job costing results, what you spent by category from receipts (not the photos), the notes above and its last three answers.</p><p class="mb0">It does <strong>not</strong> get customer names, addresses, phone numbers, emails, gate codes or private notes. Questions go to Anthropic to be answered and are kept here so you can read them again.</p></details>`,
      { active: "ask", scripts: html`<script>document.getElementById("askf").addEventListener("submit",function(){var b=document.getElementById("askb");setTimeout(function(){b.textContent="Claude is thinking. This can take up to a minute.";b.disabled=true},0)})</script>` });
  });

  app.post("/ask", async (c) => {
    const db = c.env.DB, f = await c.req.parseBody({ all: true });
    const qs = ([] as unknown[]).concat(f.q ?? []).map((x) => String(x).trim()).filter(Boolean);
    const question = (qs[qs.length - 1] ?? "").slice(0, 600); // a tapped suggestion comes after the text box
    if (!question) return c.redirect("/ask?why=empty");
    if (!c.env.ANTHROPIC_API_KEY) return c.redirect("/ask?why=no_key");
    if (((await askedToday(db)) ?? 0) >= DAILY_LIMIT) return c.redirect("/ask?why=limit");
    const r = await askClaude({ apiKey: c.env.ANTHROPIC_API_KEY, business: c.get("settings").brand.name, question, context: await askContext(c) });
    if (!r.ok) return c.redirect(`/ask?why=${r.reason}&q=${encodeURIComponent(question)}`);
    const row = await first<{ id: number }>(db, "INSERT INTO ask_log (question, answer, source) VALUES (?, ?, 'claude') RETURNING id", question, r.answer);
    return c.redirect(`/ask?a=${row?.id ?? ""}`);
  });

  app.post("/ask/notes", async (c) => {
    const note = String((await c.req.parseBody()).note ?? "").trim().slice(0, 300);
    if (note) await run(c.env.DB, "INSERT INTO ask_log (question, answer, source) VALUES (?, '', 'note')", note);
    return c.redirect("/ask");
  });
  app.post("/ask/notes/:id/delete", async (c) => {
    await run(c.env.DB, "DELETE FROM ask_log WHERE id = ? AND source = 'note'", Number(c.req.param("id")));
    return c.redirect("/ask");
  });
}
