/**
 * Receipts: snap a photo, say whether it's for a job or for running the business, pick a category. Three taps.
 * Job receipts count against that job's profit; overhead receipts are compared with the budget. When Ask Claude is
 * connected the shop, total and date are read off the photo so there's nothing to type; the owner still files it.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, raw, type Html } from "../ui/html";
import { back, page, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { fmt, parseDollars } from "../lib/money";
import { seattleToday } from "../lib/plans";
import { randomToken } from "../lib/crypto";
import { toCsv } from "../lib/csv";
import { JOB_CATEGORIES, bucketFor, byCategory, cleanReading, overheadCategories, receiptProblem } from "../lib/receipts";
import { activeBudget, parseBudget } from "../lib/budget-store";
import { readReceipt } from "../lib/ask";
import { niceDate, on } from "./core";

const cats = async (c: C) => overheadCategories(on(c, "budget") ? await activeBudget(c.env.DB).then((r) => (r ? parseBudget(r) : null)) : null);
const openJobs = (db: D1Database) => all<any>(db, "SELECT j.id, j.name, c.name AS customer FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.status != 'done' OR EXISTS (SELECT 1 FROM visits v WHERE v.job_id = j.id AND v.date >= date('now','-14 days')) ORDER BY j.id DESC LIMIT 8");
const where = (r: any) => (r.bucket === "job" ? (r.job_name ? `Job: ${r.job_name}` : "A job") : r.bucket ? "Overhead" : "Not sorted yet");
const one = (db: D1Database, id: number) => first<any>(db, "SELECT r.*, j.name AS job_name FROM receipts r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.id = ?", id);

/** Shrinks the photo in the browser before sending, so it uploads fast on a phone signal. Falls back to a plain upload. */
const SNAP_JS = raw(`<script>(function(){var f=document.getElementById("snapf"),i=document.getElementById("snap"),l=document.getElementById("snapl");if(!f||!i)return;i.addEventListener("change",function(){var file=i.files&&i.files[0];if(!file)return;l.textContent="Saving the photo...";var plain=function(){f.submit()};if(!window.createImageBitmap||!file.type||file.type.indexOf("image/")!==0)return plain();createImageBitmap(file).then(function(b){var m=1600,s=Math.min(1,m/Math.max(b.width,b.height)),c=document.createElement("canvas");c.width=Math.round(b.width*s);c.height=Math.round(b.height*s);c.getContext("2d").drawImage(b,0,0,c.width,c.height);c.toBlob(function(blob){if(!blob)return plain();var d=new FormData(f);d.set("photo",blob,"receipt.jpg");fetch(f.action,{method:"POST",body:d,credentials:"same-origin"}).then(function(r){location.href=r.url}).catch(plain)},"image/jpeg",0.82)}).catch(plain)})})()</script>`);
const snapForm = (jobId?: number, label = "📷 Snap a receipt") => html`<form method="post" action="/receipts" enctype="multipart/form-data" id="snapf">${jobId ? html`<input type="hidden" name="job_id" value="${jobId}">` : ""}<label class="btn primary big" for="snap" id="snapl" style="display:flex;align-items:center;justify-content:center;cursor:pointer">${label}</label><input id="snap" type="file" name="photo" accept="image/*" capture="environment" required style="position:absolute;left:-9999px" aria-label="Take a photo of a receipt"><noscript><button class="btn">Upload</button></noscript></form>`;

/** A small card for the job page: what's been spent on this job, and a button to add to it. */
export async function jobReceiptsCard(c: C, jobId: number): Promise<Html> {
  if (!on(c, "receipts")) return html``;
  const rows = await all<any>(c.env.DB, "SELECT * FROM receipts WHERE job_id = ? ORDER BY spent_on DESC, id DESC", jobId);
  const total = rows.filter((r) => r.status === "filed").reduce((a, r) => a + (r.amount_cents ?? 0), 0);
  return html`<div class="card"><div class="spread"><h2 class="mt0">Receipts</h2>${total ? html`<strong>${fmt(total)}</strong>` : ""}</div>${rows.length ? html`<div class="list">${rows.map((r) => html`<a class="item" href="/receipts/${r.id}"><div class="spread"><span class="t">${r.vendor || r.category || "Receipt"}</span><span>${r.amount_cents ? fmt(r.amount_cents) : "needs a total"}</span></div><small>${niceDate(r.spent_on)}${r.category ? ` · ${r.category}` : ""}</small></a>`)}</div>` : html`<p class="muted">Nothing bought for this job yet.</p>`}
<div style="margin-top:.6rem">${snapForm(jobId, "📷 Snap a receipt for this job")}</div>${SNAP_JS}<p class="muted mb0" style="margin-top:.5rem">Receipts filed here count against this job's profit in job costing.</p></div>`;
}
/** What receipts add to a job's costs (filed ones only). */
export const jobReceiptCents = async (db: D1Database, jobId: number) => (await first<{ v: number }>(db, "SELECT COALESCE(SUM(amount_cents),0) v FROM receipts WHERE job_id = ? AND status = 'filed'", jobId))?.v ?? 0;

export function receiptRoutes(app: Hono<AppEnv>) {
  app.get("/receipts", async (c) => {
    const db = c.env.DB, today = seattleToday(), month = c.req.query("m") && /^\d{4}-\d{2}$/.test(c.req.query("m")!) ? c.req.query("m")! : today.slice(0, 7);
    const waiting = await all<any>(db, "SELECT r.*, j.name AS job_name FROM receipts r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.status = 'new' ORDER BY r.id DESC");
    const filed = await all<any>(db, "SELECT r.*, j.name AS job_name FROM receipts r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.status = 'filed' AND r.spent_on LIKE ? ORDER BY r.spent_on DESC, r.id DESC", `${month}%`);
    const sums = byCategory(filed), total = sums.reduce((a, s) => a + s.cents, 0), max = Math.max(1, ...sums.map((s) => s.cents));
    const jobTotal = sums.filter((s) => s.bucket === "job").reduce((a, s) => a + s.cents, 0);
    const d = new Date(`${month}-15T12:00:00Z`), prev = new Date(d), next = new Date(d);
    prev.setUTCMonth(d.getUTCMonth() - 1); next.setUTCMonth(d.getUTCMonth() + 1);
    const mName = d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), ym = (x: Date) => x.toISOString().slice(0, 7);
    return page(c, "Receipts", html`<h1>Receipts</h1>
<p class="muted mt0">Snap the receipt before it gets lost in the truck. Say if it's for a job or for running the business, pick a category, done.</p>
<div style="margin-bottom:1rem">${snapForm()}</div>
${waiting.length ? html`<div class="card"><h2 class="mt0">Waiting to be sorted (${waiting.length})</h2><div class="list">${waiting.map((r) => html`<a class="item" href="/receipts/${r.id}"><div class="spread"><span class="t">${r.vendor || "Receipt"}${r.amount_cents ? ` · ${fmt(r.amount_cents)}` : ""}</span><span class="pill amber">Sort it</span></div><small>${niceDate(r.spent_on)} · ${where(r)}</small></a>`)}</div></div>` : ""}
<div class="card"><div class="spread"><h2 class="mt0">${mName}</h2><span class="row" style="flex-wrap:nowrap"><a class="btn small" href="/receipts?m=${ym(prev)}" aria-label="Month before">←</a>${ym(next) <= today.slice(0, 7) ? html`<a class="btn small" href="/receipts?m=${ym(next)}" aria-label="Month after">→</a>` : ""}</span></div>
${sums.length ? html`<div class="tiles"><div class="tile hero"><small>Spent</small><strong>${fmt(total)}</strong><span>${filed.length} receipt${filed.length === 1 ? "" : "s"}</span></div><div class="tile"><small>On jobs</small><strong>${fmt(jobTotal)}</strong><span>counted in job costing</span></div><div class="tile"><small>Overhead</small><strong>${fmt(total - jobTotal)}</strong><span>running the business</span></div></div>
<table><tr><th>Category</th><th></th><th class="num">Spent</th></tr>${sums.map((s) => html`<tr><td>${s.category}<br><small class="muted">${s.bucket === "job" ? "Jobs" : "Overhead"} · ${s.count} receipt${s.count === 1 ? "" : "s"}</small></td><td style="width:40%"><div style="background:var(--green);height:.7rem;border-radius:4px;width:${Math.max(3, Math.round((s.cents / max) * 100))}%"></div></td><td class="num">${fmt(s.cents)}</td></tr>`)}</table>` : html`<p class="empty">No receipts filed for ${mName}.</p>`}</div>
${filed.length ? html`<div class="card"><h2 class="mt0">Filed</h2><div class="list">${filed.map((r) => html`<a class="item" href="/receipts/${r.id}"><div class="spread"><span class="t">${r.vendor || r.category}</span><span>${fmt(r.amount_cents ?? 0)}</span></div><small>${niceDate(r.spent_on)} · ${where(r)} · ${r.category}</small></a>`)}</div></div>` : ""}
<p><a class="btn" href="/receipts/export.csv?y=${today.slice(0, 4)}" style="white-space:normal">Download ${today.slice(0, 4)} for your bookkeeper</a></p>`, { active: "receipts", scripts: SNAP_JS });
  });

  app.post("/receipts", async (c) => {
    const db = c.env.DB, f = await c.req.parseBody(), file = f.photo as File, today = seattleToday();
    if (!file || typeof file !== "object" || !file.size) return c.redirect("/receipts");
    if (file.size > 12_000_000) return c.redirect("/receipts?ok=" + encodeURIComponent("That photo is too big. Try taking it again."));
    const type = file.type || "image/jpeg", ok = /^image\/|^application\/pdf$/.test(type);
    if (!ok) return c.redirect("/receipts?ok=" + encodeURIComponent("That file isn't a photo. Take a picture of the receipt."));
    const buf = await file.arrayBuffer(), key = `receipts/${today.slice(0, 7)}/${Date.now()}-${randomToken(6)}`;
    await c.env.FILES.put(key, buf, { httpMetadata: { contentType: type } });
    const job = f.job_id ? await first<any>(db, "SELECT id FROM jobs WHERE id = ?", Number(f.job_id)) : null;
    // With Ask Claude connected, the shop, total and date are read off the photo. Without it, the owner types the total.
    const list = await cats(c);
    const read = on(c, "ask_claude") && c.env.ANTHROPIC_API_KEY ? cleanReading(await readReceipt({ apiKey: c.env.ANTHROPIC_API_KEY, image: buf, mediaType: type, categories: [...JOB_CATEGORIES, ...list.map((x) => x.name)] }), today, [...JOB_CATEGORIES, ...list.map((x) => x.name)]) : null;
    const row = await first<{ id: number }>(db, "INSERT INTO receipts (file_key, content_type, vendor, amount_cents, spent_on, bucket, job_id, read_by, suggested_category) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id",
      key, type, read?.vendor ?? null, read?.amountCents ?? null, read?.date ?? today, job ? "job" : null, job?.id ?? null, read && (read.vendor || read.amountCents) ? "claude" : null, read?.category ?? null);
    await audit(db, "receipt_added", { entity: "receipt", entityId: row?.id });
    return c.redirect(`/receipts/${row?.id}`);
  });

  app.get("/receipts/export.csv", async (c) => {
    const y = /^\d{4}$/.test(c.req.query("y") ?? "") ? c.req.query("y")! : seattleToday().slice(0, 4);
    const rows = await all<any>(c.env.DB, "SELECT r.spent_on, r.vendor, r.amount_cents, r.bucket, r.category, j.name AS job, r.note, r.id FROM receipts r LEFT JOIN jobs j ON j.id = r.job_id WHERE r.status = 'filed' AND r.spent_on LIKE ? ORDER BY r.spent_on, r.id", `${y}%`);
    return c.body(toCsv(rows.map((r) => ({ Date: r.spent_on, "Bought from": r.vendor ?? "", Amount: ((r.amount_cents ?? 0) / 100).toFixed(2), Type: r.bucket === "job" ? "Job cost" : "Overhead", Category: r.category ?? "", Job: r.job ?? "", Note: r.note ?? "", "Receipt number": r.id }))), 200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="receipts-${y}.csv"` });
  });

  app.get("/receipts/:id/photo", async (c) => {
    const r = await first<any>(c.env.DB, "SELECT file_key, content_type FROM receipts WHERE id = ?", Number(c.req.param("id")));
    const obj = r?.file_key ? await c.env.FILES.get(r.file_key) : null;
    if (!obj) return c.notFound();
    return c.body(obj.body as any, 200, { "content-type": r.content_type || "image/jpeg", "cache-control": "private, max-age=3600" });
  });

  app.get("/receipts/:id", async (c) => {
    const db = c.env.DB, id = Number(c.req.param("id")), r = await one(db, id);
    if (!r) return c.notFound();
    const change = c.req.query("change");
    const photo = r.file_key ? (String(r.content_type).startsWith("image/") ? html`<a href="/receipts/${id}/photo"><img src="/receipts/${id}/photo" alt="Photo of the receipt" style="max-width:100%;max-height:46vh;border-radius:12px;display:block;margin:0 auto"></a>` : html`<a class="btn" href="/receipts/${id}/photo">Open the receipt</a>`) : html`<p class="muted mb0">No photo with this one.</p>`;
    const top = html`${back("/receipts", "Receipts")}<div class="card">${photo}</div>`;
    const del = html`<form method="post" action="/receipts/${id}/delete" onsubmit="return confirm('Delete this receipt and its photo?')" style="margin-top:1.2rem"><button class="btn danger small">Delete this receipt</button></form>`;

    // Step 1: a job, or overhead?
    if (!r.bucket || change === "where") {
      const jobs = await openJobs(db), more = await all<any>(db, `SELECT j.id, j.name, c.name AS customer FROM jobs j JOIN customers c ON c.id = j.customer_id ${jobs.length ? `WHERE j.id NOT IN (${jobs.map((j) => j.id).join(",")})` : ""} ORDER BY j.id DESC LIMIT 40`);
      return page(c, "Sort a receipt", html`${top}<h1>What was this for?</h1>
<form method="post" action="/receipts/${id}/where">${jobs.length ? html`<p class="muted mt0">A job that's going on now:</p>${jobs.map((j) => html`<button class="btn big" name="job_id" value="${j.id}" style="margin-bottom:.5rem"><span style="display:block;width:100%;text-align:left">🌱 ${j.name}<br><small class="muted" style="font-weight:400">${j.customer}</small></span></button>`)}` : html`<p class="muted mt0">No jobs are going on right now.</p>`}
<button class="btn big leaf" name="overhead" value="1" style="margin:.5rem 0"><span style="display:block;width:100%;text-align:left">🏢 Overhead: running the business<br><small style="font-weight:400">fuel, truck, tools, insurance, phone</small></span></button></form>
${more.length ? html`<form method="post" action="/receipts/${id}/where" class="row" style="margin-top:.6rem"><select name="job_id" aria-label="A different job" style="flex:1;min-width:10rem"><option value="">A different job…</option>${more.map((j) => html`<option value="${j.id}">${j.name} (${j.customer})</option>`)}</select><button class="btn">Use this job</button></form>` : ""}${del}`, { active: "receipts" });
    }

    // Step 2: category and total. Tapping a category saves it.
    if (r.status !== "filed" || change) {
      const isJob = r.bucket === "job", list = isJob ? JOB_CATEGORIES : (await cats(c)).map((x) => x.name);
      const likely = r.category ?? (r.suggested_category && list.includes(r.suggested_category) ? r.suggested_category : null);
      return page(c, "Sort a receipt", html`${top}<h1 class="mb0">${isJob ? r.job_name ?? "Job" : "Overhead"}</h1><p class="muted mt0"><a href="/receipts/${id}?change=where">Not right? Change it</a></p>
<form method="post" action="/receipts/${id}/save"><div class="card">${r.read_by === "claude" ? html`<p class="muted mt0">✨ Read off the photo. Check the total before you save.</p>` : ""}
<div class="form-row three"><div><label for="am">Total on the receipt</label><input id="am" name="amount" inputmode="decimal" placeholder="0.00" value="${r.amount_cents ? (r.amount_cents / 100).toFixed(2) : ""}" style="font-size:1.3rem" ${r.amount_cents ? "" : "autofocus"}></div><div><label for="vn">Bought from</label><input id="vn" name="vendor" value="${r.vendor ?? ""}" placeholder="e.g. Home Depot"></div><div><label for="dt">Date</label><input id="dt" type="date" name="date" value="${r.spent_on}" max="${seattleToday()}"></div></div>
<label for="nt">Note (optional)</label><input id="nt" name="note" value="${r.note ?? ""}" placeholder="e.g. Extra mulch for the back bed"></div>
<h2>What category? <small class="muted" style="font-weight:400">Tap one to save.</small></h2><div class="row">${list.map((n) => html`<button class="btn ${n === likely ? "primary" : ""}" name="category" value="${n}" style="min-height:52px">${n}${n === likely && !r.category ? " ✨" : ""}</button>`)}</div></form>${del}`, { active: "receipts" });
    }

    return page(c, "Receipt", html`${top}<div class="card good-edge"><div class="spread"><h1 class="mb0">${fmt(r.amount_cents ?? 0)}</h1><span class="pill green">Filed</span></div>
<dl class="kv"><dt>For</dt><dd>${r.bucket === "job" && r.job_id ? html`<a href="/jobs/${r.job_id}">${r.job_name ?? "Job"}</a>` : "Overhead"}</dd><dt>Category</dt><dd>${r.category}</dd><dt>Bought from</dt><dd>${r.vendor || "Not written down"}</dd><dt>Date</dt><dd>${niceDate(r.spent_on)}</dd>${r.note ? html`<dt>Note</dt><dd>${r.note}</dd>` : ""}</dl>
<p class="mb0"><a class="btn" href="/receipts/${id}?change=1">Change</a></p></div>${del}`, { active: "receipts" });
  });

  app.post("/receipts/:id/where", async (c) => {
    const db = c.env.DB, id = Number(c.req.param("id")), f = await c.req.parseBody();
    const job = f.job_id ? await first<any>(db, "SELECT id FROM jobs WHERE id = ?", Number(f.job_id)) : null;
    if (!job && !f.overhead) return c.redirect(`/receipts/${id}?change=where&err=` + encodeURIComponent("Pick a job, or tap Overhead."));
    // Changing where it belongs clears the category, since job and overhead categories are different lists.
    await run(db, "UPDATE receipts SET bucket = ?, job_id = ?, category = NULL, status = 'new' WHERE id = ?", job ? "job" : "overhead", job?.id ?? null, id);
    return c.redirect(`/receipts/${id}`);
  });

  app.post("/receipts/:id/save", async (c) => {
    const db = c.env.DB, id = Number(c.req.param("id")), f = await c.req.parseBody(), r = await one(db, id);
    if (!r || !r.bucket) return c.redirect(`/receipts/${id}`);
    const amountCents = parseDollars(String(f.amount ?? "")), category = String(f.category ?? "").trim().slice(0, 60), date = String(f.date ?? "") || r.spent_on;
    const vendor = String(f.vendor ?? "").trim().slice(0, 80) || null, note = String(f.note ?? "").trim().slice(0, 300) || null;
    // Keep what was typed even when something's missing, so nothing has to be typed twice.
    await run(db, "UPDATE receipts SET vendor = ?, note = ?, amount_cents = COALESCE(?, amount_cents) WHERE id = ?", vendor, note, amountCents && amountCents > 0 ? amountCents : null, id);
    const problem = receiptProblem({ amountCents, category, date }, seattleToday());
    if (problem) return c.redirect(`/receipts/${id}?change=1&err=${encodeURIComponent(problem)}`);
    const isJob = r.bucket === "job", list = await cats(c);
    const allowed = isJob ? JOB_CATEGORIES : list.map((x) => x.name);
    if (!allowed.includes(category)) return c.redirect(`/receipts/${id}?change=1&err=${encodeURIComponent("Pick one of the categories.")}`);
    await run(db, "UPDATE receipts SET amount_cents = ?, category = ?, spent_on = ?, bucket = ?, status = 'filed' WHERE id = ?", amountCents, category, date, bucketFor(category, isJob, list), id);
    await audit(db, "receipt_filed", { entity: "receipt", entityId: id, detail: `${fmt(amountCents!)} ${category}` });
    return c.redirect("/receipts?ok=" + encodeURIComponent(`Filed: ${fmt(amountCents!)} under ${category}${isJob && r.job_name ? ` for ${r.job_name}` : ""}.`));
  });

  app.post("/receipts/:id/delete", async (c) => {
    const db = c.env.DB, id = Number(c.req.param("id")), r = await first<any>(db, "SELECT file_key FROM receipts WHERE id = ?", id);
    if (r?.file_key) await c.env.FILES.delete(r.file_key);
    await run(db, "DELETE FROM receipts WHERE id = ?", id);
    await audit(db, "receipt_deleted", { entity: "receipt", entityId: id });
    return c.redirect("/receipts?ok=Receipt+deleted");
  });
}
