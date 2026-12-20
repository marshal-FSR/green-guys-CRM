/** Schedule (day / week / month / map), drag to move, Plan my week, rain check, and full-screen route mode. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, jsonScript, raw } from "../ui/html";
import { page, w, statusPill, plainPage, head, demoBanner, type C } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { addDays, seattleToday, weekStart, weekday, SHORT_DAYS, WEEKDAYS, MONTHS, parseYmd, ymd } from "../lib/plans";
import { dayMinutes } from "../lib/settings";
import { planWeek, driveMinutes, routeDrive, orderStops, type Stop, type Day } from "../lib/schedule";
import { forecast, weatherIcon, rainCheck, acceptRainProposal, ensureForecast, applySimulatedRain } from "../lib/weather";
import { MAP_HEAD, MAP_LAYERS_JS } from "./properties";
import { directionsUrl } from "./visits";
import { niceDate, on, x } from "./core";

const hours = (m: number) => `${Math.round(m / 6) / 10} h`;
const chip = (c: C, v: any) => html`<a class="vchip ${v.status === "done" ? "done" : ""} ${v.proposed ? "proposed" : ""}" href="/visits/${v.id}" data-drag-id="${v.id}"><strong>${v.name}</strong><br><small>${v.address.split(",")[0]} · ${v.planned_minutes} min${v.proposed ? " · proposed" : ""}${v.weather_sensitive ? " · 🌱" : ""}</small></a>`;

async function weekVisits(c: C, from: string, to: string) {
  return all<any>(c.env.DB, "SELECT v.*, c.name, p.address, p.lat, p.lng, p.neighborhood, COALESCE(sp.home_weekday, p.home_weekday) AS home_wd FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id LEFT JOIN service_plans sp ON sp.id = v.plan_id WHERE v.date >= ? AND v.date <= ? AND v.status != 'skipped' ORDER BY v.date, v.position, v.id", from, to);
}
const workWeek = (c: C, mon: string) => {
  const b = c.get("settings").business;
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i)).filter((d) => b.workDays.includes(weekday(d)) && !b.closedDates.includes(d));
};
const thisMonday = (today: string) => (weekday(today) === 0 || weekday(today) === 6 ? addDays(weekStart(today), 7) : weekStart(today));

function viewTabs(c: C, on_: string, date: string) {
  return html`<nav class="tabs">${[["day", "Day"], ["week", "Week"], ["month", "Month"], ["map", "Map"]].map(([k, l]) => html`<a href="/schedule/${k}?date=${date}" class="${on_ === k ? "on" : ""}">${l}</a>`)}${on(c, "plan_week") ? html`<a href="/schedule/plan?date=${date}">✨ Plan my week</a>` : ""}${on(c, "rain_check") ? html`<a href="/schedule/rain">🌧️ Rain check</a>` : ""}</nav>`;
}

async function rainBanner(c: C) {
  if (!on(c, "rain_check")) return "";
  const p = await first<any>(c.env.DB, "SELECT * FROM proposals WHERE kind = 'rain' AND status = 'waiting' ORDER BY id DESC LIMIT 1");
  return p ? html`<div class="warn">🌧️ ${p.summary} <form method="post" action="/schedule/rain/${p.id}/accept" style="display:inline"><button class="btn small primary">Accept in one tap</button></form> <a href="/schedule/rain">See changes</a></div>` : "";
}

/** Move a visit to a date and slot, then renumber that day. */
async function moveVisit(db: D1Database, id: number, date: string, index: number) {
  const day = (await all<{ id: number }>(db, "SELECT id FROM visits WHERE date = ? AND id != ? ORDER BY position, id", date, id)).map((r) => r.id);
  day.splice(Math.max(0, Math.min(index, day.length)), 0, id);
  await db.batch([db.prepare("UPDATE visits SET date = ? WHERE id = ?").bind(date, id), ...day.map((vid, i) => db.prepare("UPDATE visits SET position = ? WHERE id = ?").bind(i + 1, vid))]);
}

export function scheduleRoutes(app: Hono<AppEnv>) {
  app.get("/schedule", (c) => c.redirect(`/schedule/week${c.req.query("date") ? `?date=${c.req.query("date")}` : ""}`));

  app.get("/schedule/week", async (c) => {
    const today = seattleToday();
    const date = c.req.query("date") ?? today;
    const mon = c.req.query("date") ? weekStart(date) : thisMonday(today);
    const s = c.get("settings");
    const showDays = Array.from({ length: 7 }, (_, i) => addDays(mon, i)).filter((d) => s.business.workDays.includes(weekday(d)) || s.business.closedDates.includes(d));
    const visits = await weekVisits(c, mon, addDays(mon, 6));
    const wx = on(c, "rain_check") ? Object.fromEntries((await forecast(c.env.DB, mon, 7)).map((d) => [d.date, d])) : {};
    const cap = dayMinutes(s.business) * s.business.crews;
    const proposed = visits.filter((v) => v.proposed).length;
    return page(c, "Schedule", html`<div class="spread"><h1 class="mb0">Week of ${niceDate(mon, { month: "long", day: "numeric" })}</h1><div class="row"><a class="btn small" href="?date=${addDays(mon, -7)}">←</a><a class="btn small" href="?date=${today}">This week</a><a class="btn small" href="?date=${addDays(mon, 7)}">→</a></div></div>
${viewTabs(c, "week", mon)}${await rainBanner(c)}
${proposed ? html`<div class="warn">${proposed} proposed ${w(c, proposed === 1 ? "Visit" : "Visits").toLowerCase()} (dashed). <form method="post" action="/schedule/accept-proposed" style="display:inline"><button class="btn small primary">Accept all</button></form></div>` : ""}
<p class="muted">Drag a ${w(c, "Visit").toLowerCase()} to another day or up and down to reorder. On a phone, hold it for a moment, then drag.</p>
<div class="week ${showDays.length > 5 ? "seven" : ""}" data-drop-url="/schedule/move">${showDays.map((d) => {
      const vs = visits.filter((v) => v.date === d);
      const m = vs.reduce((a, v) => a + v.planned_minutes, 0);
      const closed = s.business.closedDates.includes(d);
      const wd = wx[d];
      const wet = wd && wd.precip_in > s.business.rainRuleIn;
      return html`<section class="day-col ${wet ? "rain" : ""}" data-drop="${d}" aria-label="${WEEKDAYS[weekday(d)]}"><h3><a href="/schedule/day?date=${d}">${SHORT_DAYS[weekday(d)]} ${niceDate(d, { month: "numeric", day: "numeric" })}</a><span>${wd ? `${weatherIcon(wd.code, wd.precip_in)}` : ""} <span class="pill ${m > cap ? "red" : m > cap * 0.85 ? "amber" : "gray"}">${hours(m)}</span></span></h3>
${closed ? html`<p class="muted" style="font-size:.85rem">Closed</p>` : ""}${wet ? html`<p style="font-size:.8rem;margin:.2rem 0 .4rem;color:#1d5a8c">${wd!.precip_in.toFixed(2)} in rain${wd!.simulated ? " (simulated)" : ""}</p>` : ""}${vs.map((v) => chip(c, v))}</section>`;
    })}</div>`, { active: "schedule" });
  });

  app.get("/schedule/day", async (c) => {
    const date = c.req.query("date") ?? seattleToday();
    const vs = await weekVisits(c, date, date);
    const s = c.get("settings");
    const base = s.business.base;
    const withLL = vs.filter((v) => v.lat);
    const drive = routeDrive(base, withLL);
    const wd = on(c, "rain_check") ? (await forecast(c.env.DB, date, 1))[0] : null;
    return page(c, niceDate(date), html`<div class="spread"><h1 class="mb0">${niceDate(date, { weekday: "long", month: "long", day: "numeric" })}</h1><div class="row"><a class="btn small" href="?date=${addDays(date, -1)}">←</a><a class="btn small" href="?date=${addDays(date, 1)}">→</a></div></div>
${viewTabs(c, "day", date)}${await rainBanner(c)}
<div class="card"><div class="spread"><span>${vs.length} ${w(c, "Visits").toLowerCase()} · ${hours(vs.reduce((a, v) => a + v.planned_minutes, 0))} work · about ${drive} min driving${wd ? ` · ${weatherIcon(wd.code, wd.precip_in)} ${wd.precip_in.toFixed(2)} in` : ""}</span>${on(c, "plan_week") && vs.length ? html`<form method="post" action="/schedule/reorder-day"><input type="hidden" name="date" value="${date}"><button class="btn small">Best order</button></form>` : ""}</div>
<div data-drop="${date}" data-drop-url="/schedule/move" style="margin-top:.6rem;min-height:60px">${vs.map((v, i) => html`<div class="vchip ${v.status === "done" ? "done" : ""} ${v.proposed ? "proposed" : ""}" data-drag-id="${v.id}" style="display:flex;justify-content:space-between;gap:.5rem;align-items:center"><a href="/visits/${v.id}" style="text-decoration:none;color:inherit;flex:1"><strong>${i + 1}. ${v.name}</strong><br><small>${v.address.split(",")[0]} · ${v.title} · ${v.planned_minutes} min</small></a>${statusPill(v.proposed ? "proposed" : v.status)}</div>`)}</div>
${vs.length ? "" : html`<p class="empty">Nothing scheduled.</p>`}</div>`, { active: "schedule" });
  });

  app.get("/schedule/month", async (c) => {
    const date = c.req.query("date") ?? seattleToday();
    const first_ = `${date.slice(0, 7)}-01`;
    const start = addDays(first_, -((weekday(first_) + 6) % 7));
    const counts = await all<any>(c.env.DB, "SELECT date, COUNT(*) n, SUM(planned_minutes) m FROM visits WHERE date >= ? AND date < ? AND status != 'skipped' GROUP BY date", start, addDays(start, 42));
    const nextMonth = ymd(new Date(Date.UTC(parseYmd(first_).getUTCFullYear(), parseYmd(first_).getUTCMonth() + 1, 1)));
    const prevMonth = ymd(new Date(Date.UTC(parseYmd(first_).getUTCFullYear(), parseYmd(first_).getUTCMonth() - 1, 1)));
    return page(c, "Month", html`<div class="spread"><h1 class="mb0">${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}</h1><div class="row"><a class="btn small" href="?date=${prevMonth}">←</a><a class="btn small" href="?date=${nextMonth}">→</a></div></div>
${viewTabs(c, "month", date)}<div class="month">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => html`<div style="min-height:0;background:none;border:0;text-align:center;font-weight:700">${d}</div>`)}
${Array.from({ length: 42 }, (_, i) => { const d = addDays(start, i); const r = counts.find((x) => x.date === d); return html`<div class="${d.slice(0, 7) !== date.slice(0, 7) ? "out" : ""}"><a href="/schedule/day?date=${d}" style="text-decoration:none;color:inherit;display:block;height:100%"><span class="dn">${Number(d.slice(8))}</span>${r ? html`<br>${r.n} ${w(c, r.n === 1 ? "Visit" : "Visits").toLowerCase()}<br><small>${hours(r.m)}</small>` : ""}</a></div>`; })}</div>`, { active: "schedule" });
  });

  app.get("/schedule/map", async (c) => {
    const date = c.req.query("date") ?? seattleToday();
    const mon = c.req.query("date") ? weekStart(date) : thisMonday(seattleToday());
    const vs = (await weekVisits(c, mon, addDays(mon, 6))).filter((v) => v.lat);
    const colors = ["#1f5f3a", "#c0712d", "#1d5a8c", "#8a3ea8", "#b8323b", "#2f8f8a", "#6b6b20"];
    const days = [...new Set(vs.map((v) => v.date))].sort();
    return page(c, "Map", html`<h1 class="mb0">Week of ${niceDate(mon)}</h1>${viewTabs(c, "map", mon)}
<div class="row" style="margin-bottom:.5rem">${days.map((d, i) => html`<span class="pill" style="background:${colors[i % 7]};color:#fff">${SHORT_DAYS[weekday(d)]} (${vs.filter((v) => v.date === d).length})</span>`)}</div><div id="map" class="map" style="height:min(70vh,620px)"></div>`,
      { active: "schedule", head: MAP_HEAD, scripts: html`<script>(function(){var P=${jsonScript({ base: c.get("settings").business.base, days, colors, pts: vs.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, d: v.date, n: v.name, a: v.address.split(",")[0], p: v.position })) })};
${raw(MAP_LAYERS_JS.replace(/\n/g, ""))}var m=L.map('map').setView([P.base.lat,P.base.lng],12);ggLayers(m);var b=[];P.days.forEach(function(d,i){var pts=P.pts.filter(function(p){return p.d===d});var col=P.colors[i%7];L.polyline([[P.base.lat,P.base.lng]].concat(pts.map(function(p){return[p.lat,p.lng]})),{color:col,weight:3,opacity:.7}).addTo(m);
pts.forEach(function(p,k){b.push([p.lat,p.lng]);L.circleMarker([p.lat,p.lng],{radius:9,color:'#fff',weight:2,fillColor:col,fillOpacity:1}).bindPopup('<a href="/visits/'+p.id+'">'+p.n+'</a><br>'+p.a).addTo(m)})});L.marker([P.base.lat,P.base.lng]).bindPopup('Home base').addTo(m);if(b.length)m.fitBounds(b,{padding:[30,30]})})();</script>` });
  });

  app.post("/schedule/move", async (c) => {
    const f = await c.req.parseBody();
    const id = Number(f.id), to = String(f.to), index = Number(f.index) || 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return c.text("bad date", 400);
    const v = await first<any>(c.env.DB, "SELECT customer_id, date FROM visits WHERE id = ?", id);
    await moveVisit(c.env.DB, id, to, index);
    if (v && v.date !== to) await audit(c.env.DB, "visit_moved", { customerId: v.customer_id, entity: "visit", entityId: id, detail: `${v.date} → ${to}` });
    return c.json({ ok: true });
  });
  app.post("/schedule/reorder", async (c) => {
    const f = await c.req.parseBody();
    await moveVisit(c.env.DB, Number(f.id), String(f.to), Number(f.index) || 0);
    return c.json({ ok: true });
  });
  app.post("/schedule/reorder-day", async (c) => {
    const f = await c.req.parseBody();
    const date = String(f.date);
    const vs = await weekVisits(c, date, date);
    const ordered = orderStops(c.get("settings").business.base, vs.filter((v) => v.lat && v.status !== "done"));
    const done = vs.filter((v) => v.status === "done" || !v.lat);
    const all_ = [...done, ...ordered];
    await c.env.DB.batch(all_.map((v, i) => c.env.DB.prepare("UPDATE visits SET position = ? WHERE id = ?").bind(i + 1, v.id)));
    return c.redirect(`/schedule/day?date=${date}&ok=${encodeURIComponent(`Reordered: about ${routeDrive(c.get("settings").business.base, ordered)} min driving`)}`);
  });
  app.post("/schedule/accept-proposed", async (c) => {
    const r = await run(c.env.DB, "UPDATE visits SET proposed = 0 WHERE proposed = 1");
    await audit(c.env.DB, "proposed_visits_accepted", { detail: `${r.changes}` });
    return c.redirect(`/schedule?ok=${encodeURIComponent(`${r.changes} accepted`)}`);
  });

  // --- Plan my week
  app.get("/schedule/plan", async (c) => {
    const today = seattleToday();
    const mon = c.req.query("date") ? weekStart(c.req.query("date")!) : thisMonday(today);
    const s = c.get("settings");
    const days = workWeek(c, mon).filter((d) => d >= today);
    const vs = (await weekVisits(c, mon, addDays(mon, 6))).filter((v) => v.status === "scheduled" && v.date >= today);
    const movable = vs.filter((v) => v.lat);
    const stops: Stop[] = movable.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, minutes: v.planned_minutes, homeWeekday: v.plan_id ? v.home_wd : null, fixedDate: v.job_id && !v.proposed ? v.date : null, currentDate: v.date, currentPos: v.position, label: v.name }));
    const dayList: Day[] = [];
    for (let crew = 1; crew <= s.business.crews; crew++) for (const d of days) dayList.push({ date: d, weekday: weekday(d), availableMinutes: dayMinutes(s.business), crew });
    const plan = planWeek(stops, dayList, s.business.base);
    const byId = Object.fromEntries(movable.map((v) => [v.id, v]));
    const moves = plan.days.flatMap((d) => d.stops.map((st, i) => ({ id: st.id, date: d.date, pos: i + 1, crew: d.crew })));
    const changed = moves.filter((m) => byId[m.id].date !== m.date).length;
    const saved = plan.currentDriveMinutes - plan.proposedDriveMinutes;
    return page(c, "Plan my week", html`<h1 class="mb0">Plan my week</h1><p class="muted">Week of ${niceDate(mon)} · ${vs.length} ${w(c, "Visits").toLowerCase()} due · ${hours(plan.workMinutes)} of work, ${hours(plan.availableMinutes)} available</p>
${plan.message ? html`<div class="bad">⚠️ ${plan.message}</div>` : ""}
<div class="card"><div class="stats"><div><div class="stat">${plan.currentDriveMinutes} min</div><div class="stat-label">Driving now</div></div><div><div class="stat" style="color:#25652f">${plan.proposedDriveMinutes} min</div><div class="stat-label">Driving with this plan</div></div><div><div class="stat">${saved > 0 ? `${saved} min` : "0"}</div><div class="stat-label">Saved</div></div><div><div class="stat">${changed}</div><div class="stat-label">${w(c, "Visits")} change day</div></div></div>
<form method="post" action="/schedule/plan/accept" style="margin-top:1rem"><input type="hidden" name="moves" value="${JSON.stringify(moves)}"><button class="btn primary big" ${moves.length ? "" : "disabled"}>✓ Accept this plan</button></form></div>
<div class="grid two">${plan.days.map((d) => html`<div class="card"><h2 class="mt0">${WEEKDAYS[weekday(d.date)]} ${niceDate(d.date, { month: "short", day: "numeric" })}${s.business.crews > 1 ? ` · crew ${d.crew}` : ""}</h2><p class="muted mt0">${hours(d.workMinutes)} work + ${d.driveMinutes} min driving${d.stops.length ? ` · ${[...new Set(d.stops.map((st) => byId[st.id].neighborhood).filter(Boolean))].join(", ")}` : ""}</p>
<ol style="padding-left:1.2rem;margin:0">${d.stops.map((st) => { const v = byId[st.id]; const moved = v.date !== d.date; return html`<li style="padding:.2rem 0">${v.name} <small class="muted">${v.address.split(",")[0]}</small>${moved ? html` <span class="pill amber">from ${SHORT_DAYS[weekday(v.date)]}</span>` : ""}${st.fixedDate ? html` <span class="pill gray">booked</span>` : ""}</li>`; })}</ol>${d.stops.length ? "" : html`<p class="empty">Free day</p>`}</div>`)}</div>
${plan.overflow.length ? html`<div class="card"><h2>Didn't fit</h2><ul>${plan.overflow.map((st) => html`<li>${byId[st.id].name} (${st.minutes} min)</li>`)}</ul><p class="muted">These stay where they are. Push them to next week or add a work day in <a href="/settings/business">Business settings</a>.</p></div>` : ""}`, { active: "schedule" });
  });
  app.post("/schedule/plan/accept", async (c) => {
    const f = await c.req.parseBody();
    let moves: { id: number; date: string; pos: number }[] = [];
    try { moves = JSON.parse(String(f.moves)); } catch { /* nothing */ }
    const db = c.env.DB;
    await db.batch(moves.filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.date)).map((m) => db.prepare("UPDATE visits SET date = ?, position = ? WHERE id = ? AND status = 'scheduled'").bind(m.date, m.pos, Number(m.id))));
    await audit(db, "week_planned", { detail: `${moves.length} visits placed` });
    return c.redirect(`/schedule/week?date=${moves[0]?.date ?? seattleToday()}&ok=${encodeURIComponent("Week planned. Customers whose day changed can get a heads-up from Messages.")}`);
  });

  // --- Rain check
  app.get("/schedule/rain", async (c) => {
    const s = c.get("settings");
    const today = seattleToday();
    await ensureForecast(c.env.DB, s);
    if (c.get("demo")) await applySimulatedRain(c.env.DB, s);
    const days = await forecast(c.env.DB, today, 14);
    const p = await first<any>(c.env.DB, "SELECT * FROM proposals WHERE kind = 'rain' AND status = 'waiting' ORDER BY id DESC LIMIT 1");
    const moves: any[] = p ? JSON.parse(p.moves_json) : [];
    return page(c, "Rain check", html`<h1>Rain check</h1>${viewTabs(c, "", today)}
<p>The rule: move mowing only when more than <strong>${s.business.rainRuleIn} in</strong> of rain is forecast. Seattle drizzle doesn't count. Other work stays. <a href="/settings/business">Change the rule</a></p>
<div class="card"><h2 class="mt0">Next two weeks</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:.4rem">${days.map((d) => html`<div class="wd" style="background:${d.precip_in > s.business.rainRuleIn ? "#e3effa" : "var(--sand)"};border-radius:10px;padding:.4rem;text-align:center;font-size:.85rem"><strong>${SHORT_DAYS[weekday(d.date)]} ${Number(d.date.slice(8))}</strong><div style="font-size:1.4rem">${weatherIcon(d.code, d.precip_in)}</div>${d.precip_in.toFixed(2)} in${d.simulated ? html`<br><span class="pill amber">simulated</span>` : ""}</div>`)}</div>
${days.length ? "" : html`<p class="muted">The forecast hasn't loaded yet. It's fetched from Open-Meteo every night and when you open this page.</p>`}</div>
${p ? html`<div class="card" style="border-color:#bcd6ec"><h2 class="mt0">Proposed reshuffle</h2><p>${p.summary}</p><table><thead><tr><th>${w(c, "Visit")}</th><th>From</th><th>To</th></tr></thead><tbody>${moves.map((m) => html`<tr><td>${m.label ?? `#${m.visitId}`}</td><td>${niceDate(m.from)}</td><td><strong>${niceDate(m.to)}</strong></td></tr>`)}</tbody></table>
<form method="post" action="/schedule/rain/${p.id}/accept" style="margin-top:1rem"><button class="btn primary big">✓ Accept and tell customers</button></form><p class="muted">Each customer gets "rain delay, new date"${c.get("demo") ? " (in demo mode it waits in the outbox)" : ""}.</p></div>`
      : html`<div class="card"><p class="mb0">No reshuffle needed right now.</p></div>`}
<div class="row"><form method="post" action="/schedule/rain/run"><button class="btn">Check again now</button></form>
${c.get("demo") ? html`<form method="post" action="/demo/simulate-rain"><input type="hidden" name="on" value="${s.demo.simulateRain ? "0" : "1"}"><button class="btn">${s.demo.simulateRain ? "Demo: turn off simulated rain" : "Demo: simulate rain next Tuesday"}</button></form>` : ""}</div>`, { active: "schedule" });
  });
  app.post("/schedule/rain/run", async (c) => {
    const s = c.get("settings");
    await ensureForecast(c.env.DB, s);
    if (c.get("demo")) await applySimulatedRain(c.env.DB, s);
    const r = await rainCheck(x(c));
    return c.redirect(`/schedule/rain?ok=${encodeURIComponent(r.moves.length ? `${r.moves.length} ${w(c, "Visits").toLowerCase()} to move` : "Nothing needs to move")}`);
  });
  app.post("/schedule/rain/:id/accept", async (c) => {
    const n = await acceptRainProposal(x(c), Number(c.req.param("id")));
    return c.redirect(`/schedule/week?ok=${encodeURIComponent(`${n} moved. Rain-delay messages ${c.get("demo") ? "are in the outbox (demo)" : "sent"}.`)}`);
  });

  // --- Route mode: full screen on the phone
  app.get("/route", async (c) => {
    const today = seattleToday();
    const vs = await all<any>(c.env.DB, "SELECT v.*, c.name, p.address, p.lat, p.lng, p.gate_code, p.dog, p.access_notes FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id WHERE v.date = ? AND v.proposed = 0 AND v.status != 'skipped' ORDER BY v.position, v.id", today);
    const s = c.get("settings");
    const firstOpen = vs.findIndex((v) => v.status !== "done");
    const i = Math.max(0, Math.min(vs.length - 1, c.req.query("i") != null ? Number(c.req.query("i")) : firstOpen === -1 ? vs.length - 1 : firstOpen));
    const v = vs[i], nx = vs[i + 1];
    const prevPt = i > 0 && vs[i - 1].lat ? vs[i - 1] : s.business.base;
    const drive = v?.lat ? driveMinutes(prevPt, v) : null;
    const nextDrive = v?.lat && nx?.lat ? driveMinutes(v, nx) : null;
    const body = v ? html`<div class="route-full"><div style="display:flex;justify-content:space-between;align-items:center;padding:.8rem 1rem;border-bottom:1px solid rgba(255,255,255,.2)"><a href="/">✕ Exit</a><span>Stop ${i + 1} of ${vs.length}</span><span>${vs.filter((x) => x.status === "done").length} done</span></div>
<div class="stop" id="stop"><div style="opacity:.8">${v.status === "done" ? "✓ Done" : v.status === "in_progress" ? "In progress" : "Current stop"}${drive != null ? ` · about ${drive} min drive` : ""}</div>
<div style="font-size:2rem;font-weight:800;line-height:1.1">${v.name}</div><div style="font-size:1.2rem">${v.address.split(",")[0]}</div><div>${v.title} · ${v.planned_minutes} min</div>
${v.gate_code || v.dog || v.access_notes ? html`<div style="background:rgba(255,255,255,.14);border-radius:14px;padding:.8rem">${v.gate_code ? html`<div style="font-size:1.6rem;font-weight:800">Gate ${v.gate_code}</div>` : ""}${v.dog ? html`<div>🐕 ${v.dog}</div>` : ""}${v.access_notes ? html`<div>${v.access_notes}</div>` : ""}</div>` : ""}
<a class="btn big" style="background:#fff;color:var(--green)" href="${directionsUrl(v.address)}" target="_blank" rel="noopener">🧭 Directions</a>
${v.status === "scheduled" ? html`<form method="post" action="/visits/${v.id}/start" data-gps data-offline><input type="hidden" name="lat"><input type="hidden" name="lng"><button class="btn big leaf">▶ Start</button></form>` : v.status === "in_progress" ? html`<form method="post" action="/visits/${v.id}/finish" data-gps data-offline><input type="hidden" name="lat"><input type="hidden" name="lng"><button class="btn big leaf">✓ Finish</button></form>` : ""}
<a href="/visits/${v.id}" style="text-align:center">Open full ${w(c, "Visit").toLowerCase()} (photos, notes)</a>
${nx ? html`<div style="margin-top:auto;border-top:1px solid rgba(255,255,255,.2);padding-top:.8rem;opacity:.9">Next: <strong>${nx.name}</strong>, ${nx.address.split(",")[0]}${nextDrive != null ? ` · ${nextDrive} min drive` : ""}</div>` : html`<div style="margin-top:auto;opacity:.9">Last stop of the day.</div>`}</div>
<div style="display:flex;gap:.5rem;padding:.8rem 1rem calc(.8rem + env(safe-area-inset-bottom))">${i > 0 ? html`<a class="btn" style="flex:1" href="/route?i=${i - 1}">← Back</a>` : ""}${nx ? html`<a class="btn primary" style="flex:2;background:#fff;color:var(--green)" href="/route?i=${i + 1}" id="nextLink">Next stop →</a>` : ""}</div></div>`
      : html`<div class="route-full"><div class="stop" style="justify-content:center;text-align:center"><div style="font-size:3rem">🌿</div><h1>No stops today</h1><a class="btn big" href="/schedule" style="background:#fff;color:var(--green)">Open the schedule</a><a href="/">Back to Today</a></div></div>`;
    return c.html(html`${head(c, "Route")}<body>${demoBanner(c)}${c.req.query("ok") ? html`<div class="flash" style="position:fixed;top:0;left:0;right:0;z-index:200;border-radius:0;margin:0">${c.req.query("ok")}</div>` : ""}${body}<div class="offline-note" id="offlineNote"></div>
<script src="/static/app.js" defer></script><script>(function(){var s=document.getElementById('stop');if(!s)return;var x0=null;s.addEventListener('touchstart',function(e){x0=e.touches[0].clientX},{passive:true});s.addEventListener('touchend',function(e){if(x0==null)return;var dx=e.changedTouches[0].clientX-x0;x0=null;if(dx<-70){var n=document.getElementById('nextLink');if(n)location.href=n.href}else if(dx>70&&${i}>0){location.href='/route?i=${i - 1}'}})})();</script></body></html>`.s);
  });
}

export { plainPage };
