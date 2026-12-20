/**
 * Crew logins (feature "staff", off by default). A crew member sees only today's stops: address, directions, gate code,
 * dog, parking, notes and the checklist, with Start / Finish and a time clock. Never prices, invoices or settings.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html } from "../ui/html";
import { plainPage, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { seattleToday } from "../lib/plans";
import { directionsUrl, finishVisit } from "./visits";
import { niceDate } from "./core";

const who = (c: C) => c.get("staffId");

async function openShift(c: C, staffId: number) {
  return first<any>(c.env.DB, "SELECT * FROM timesheets WHERE staff_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1", staffId);
}

export function crewRoutes(app: Hono<AppEnv>) {
  app.get("/crew", async (c) => {
    const sid = who(c);
    if (!sid) return c.redirect(c.get("owner") ? "/settings/staff" : "/login");
    const me = await first<any>(c.env.DB, "SELECT name FROM staff WHERE id = ?", sid);
    const today = seattleToday();
    const shift = await openShift(c, sid);
    const stops = await all<any>(c.env.DB, `SELECT v.id, v.title, v.status, v.checklist, v.crew_notes, v.planned_minutes, p.address, p.gate_code, p.dog, p.parking, p.access_notes, p.no_mow, p.preferences, p.irrigation
      FROM visits v JOIN properties p ON p.id = v.property_id WHERE v.date = ? AND v.proposed = 0 AND v.status != 'skipped' ORDER BY v.crew, v.position, v.id`, today);
    const note = (label: string, v: string | null) => (v ? html`<div><strong>${label}:</strong> ${v}</div>` : "");
    return plainPage(c, "Today", html`<div class="spread"><h1 class="mt0">Hi ${me?.name ?? ""}</h1><a href="/logout">Sign out</a></div>
<div class="card"><h2 class="mt0">${niceDate(today, { weekday: "long", month: "long", day: "numeric" })}</h2>
<form method="post" action="/crew/clock">${shift ? html`<p>Clocked in at ${shift.clock_in.slice(11, 16)} (UTC)</p><button class="btn big">Clock out</button>` : html`<button class="btn primary big">Clock in</button>`}</form></div>
${stops.length ? stops.map((v, i) => {
      const list = JSON.parse(v.checklist ?? "[]") as { t: string; done: boolean }[];
      return html`<div class="card"><div class="spread"><h2 class="mt0">${i + 1}. ${v.address.split(",")[0]}</h2><span class="pill ${v.status === "done" ? "green" : v.status === "in_progress" ? "amber" : "gray"}">${v.status === "done" ? "Done" : v.status === "in_progress" ? "Working" : "Next"}</span></div>
<p class="mt0">${v.title} · about ${v.planned_minutes} min · <a href="${directionsUrl(v.address)}" target="_blank" rel="noopener">Directions</a></p>
<div class="notes">${note("Gate", v.gate_code)}${note("Dog", v.dog)}${note("Park", v.parking)}${note("Access", v.access_notes)}${note("Don't mow", v.no_mow)}${note("Customer wants", v.preferences)}${note("Irrigation", v.irrigation)}${note("Notes", v.crew_notes)}</div>
${list.length ? html`<ul>${list.map((it) => html`<li>${it.done ? "✓ " : ""}${it.t}</li>`)}</ul>` : ""}
${v.status === "scheduled" ? html`<form method="post" action="/crew/visit/${v.id}/start" data-gps><input type="hidden" name="lat"><input type="hidden" name="lng"><button class="btn primary big">Start</button></form>` : ""}
${v.status === "in_progress" ? html`<form method="post" action="/crew/visit/${v.id}/finish" data-gps><input type="hidden" name="lat"><input type="hidden" name="lng"><label for="n${v.id}">Note for the office (optional)</label><input id="n${v.id}" name="note"><button class="btn primary big" style="margin-top:.5rem">Finish</button></form>` : ""}</div>`;
    }) : html`<div class="card"><p>No stops today.</p></div>`}`);
  });

  app.post("/crew/clock", async (c) => {
    const sid = who(c);
    if (!sid) return c.redirect("/login");
    const shift = await openShift(c, sid);
    if (shift) await run(c.env.DB, "UPDATE timesheets SET clock_out = datetime('now') WHERE id = ?", shift.id);
    else await run(c.env.DB, "INSERT INTO timesheets (staff_id, date, clock_in) VALUES (?,?, datetime('now'))", sid, seattleToday());
    return c.redirect(`/crew?ok=${shift ? "Clocked+out" : "Clocked+in"}`);
  });

  app.post("/crew/visit/:id/start", async (c) => {
    const sid = who(c);
    if (!sid) return c.redirect("/login");
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    await run(c.env.DB, "UPDATE visits SET status = 'in_progress', started_at = COALESCE(started_at, datetime('now')), start_lat = ?, start_lng = ? WHERE id = ? AND status = 'scheduled' AND date = ?", Number(f.lat) || null, Number(f.lng) || null, id, seattleToday());
    await audit(c.env.DB, "visit_started", { entity: "visit", entityId: id, who: `staff ${sid}` });
    return c.redirect("/crew");
  });

  app.post("/crew/visit/:id/finish", async (c) => {
    const sid = who(c);
    if (!sid) return c.redirect("/login");
    const id = Number(c.req.param("id"));
    const v = await first<any>(c.env.DB, "SELECT id, crew_notes FROM visits WHERE id = ? AND date = ? AND status = 'in_progress'", id, seattleToday());
    if (!v) return c.redirect("/crew");
    const f = await c.req.parseBody();
    const note = String(f.note ?? "").trim().slice(0, 500);
    if (note) await run(c.env.DB, "UPDATE visits SET crew_notes = ? WHERE id = ?", [v.crew_notes, note].filter(Boolean).join("\n"), id);
    await finishVisit(c, id, Number(f.lat) || null, Number(f.lng) || null);
    return c.redirect("/crew?ok=Finished");
  });
}
