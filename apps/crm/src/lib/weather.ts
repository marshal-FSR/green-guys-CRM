/**
 * Weather from Open-Meteo (free, no key) and the rain check. The forecast is saved so pages load fast and work offline.
 * Demo toggle: if the real forecast is dry, one day next week can be marked rainy (clearly labeled "simulated").
 */
import { all, audit, first, run } from "./db";
import type { AllSettings } from "./settings";
import { dayMinutes } from "./settings";
import { addDays, seattleToday, weekday } from "./plans";
import { rainReshuffle } from "./schedule";
import type { Ctx } from "./messages";
import { queueMessage } from "./messages";
import { firstName } from "./invoicing";

export type WeatherDay = { date: string; precip_in: number; precip_prob: number | null; hi_f: number | null; lo_f: number | null; code: number | null; simulated: number };

export async function refreshForecast(db: D1Database, s: AllSettings, f: typeof fetch = fetch) {
  const { lat, lng } = s.business.base;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=precipitation_sum,precipitation_probability_max,temperature_2m_max,temperature_2m_min,weather_code&precipitation_unit=inch&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=14`;
  try {
    const r = await f(u, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return false;
    const j: any = await r.json();
    const d = j.daily;
    for (let i = 0; i < (d?.time?.length ?? 0); i++) {
      await run(db, `INSERT INTO weather_days (date, precip_in, precip_prob, hi_f, lo_f, code, simulated, fetched_at) VALUES (?,?,?,?,?,?,0,datetime('now'))
        ON CONFLICT(date) DO UPDATE SET precip_in = CASE WHEN weather_days.simulated = 1 THEN weather_days.precip_in ELSE excluded.precip_in END, precip_prob = excluded.precip_prob, hi_f = excluded.hi_f, lo_f = excluded.lo_f, code = excluded.code, fetched_at = excluded.fetched_at`,
        d.time[i], Number(d.precipitation_sum[i] ?? 0), d.precipitation_probability_max?.[i] ?? null, d.temperature_2m_max?.[i] ?? null, d.temperature_2m_min?.[i] ?? null, d.weather_code?.[i] ?? null);
    }
    return true;
  } catch { return false; }
}

/** Fetch again if the saved forecast is older than 3 hours. */
export async function ensureForecast(db: D1Database, s: AllSettings) {
  const latest = await first<{ fetched_at: string }>(db, "SELECT fetched_at FROM weather_days WHERE simulated = 0 ORDER BY fetched_at DESC LIMIT 1");
  if (!latest || Date.now() - new Date(latest.fetched_at.replace(" ", "T") + "Z").getTime() > 3 * 3_600_000) await refreshForecast(db, s);
}

export async function forecast(db: D1Database, from: string, days: number): Promise<WeatherDay[]> {
  return all<WeatherDay>(db, "SELECT * FROM weather_days WHERE date >= ? AND date < ? ORDER BY date", from, addDays(from, days));
}

/** Demo: make one work day next week rainy if nothing real is. Turning the toggle off removes it. */
export async function applySimulatedRain(db: D1Database, s: AllSettings, today = seattleToday()) {
  await run(db, "UPDATE weather_days SET simulated = 0, precip_in = 0.02 WHERE simulated = 1");
  if (!s.demo.simulateRain) return null;
  const nextMon = addDays(today, ((8 - weekday(today)) % 7) || 7);
  const days = Array.from({ length: 5 }, (_, i) => addDays(nextMon, i));
  const real = await all<WeatherDay>(db, "SELECT * FROM weather_days WHERE date >= ? AND date <= ?", days[0], days[4]);
  if (real.some((d) => d.precip_in > s.business.rainRuleIn)) return null;
  const target = days[1]; // Tuesday
  await run(db, `INSERT INTO weather_days (date, precip_in, precip_prob, hi_f, lo_f, code, simulated) VALUES (?, 0.62, 90, 49, 41, 63, 1)
    ON CONFLICT(date) DO UPDATE SET precip_in = 0.62, precip_prob = 90, code = 63, simulated = 1`, target);
  return target;
}

export const weatherIcon = (code: number | null, precip: number) =>
  precip > 0.25 ? "🌧️" : precip > 0.04 ? "🌦️" : code == null ? "⛅" : code <= 1 ? "☀️" : code <= 3 ? "⛅" : code >= 71 && code <= 77 ? "🌨️" : code >= 45 && code <= 48 ? "🌫️" : "☁️";

/** Nightly (and on demand): read the next week's forecast and propose a reshuffle for days over the rain rule. */
export async function rainCheck(x: Ctx, today = seattleToday()) {
  const db = x.env.DB;
  const s = x.settings;
  const end = addDays(today, 8);
  const visits = await all<any>(db, "SELECT v.id, v.date, v.planned_minutes, v.weather_sensitive, c.name, p.address FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id WHERE v.date > ? AND v.date <= ? AND v.status = 'scheduled' AND v.proposed = 0", today, end);
  const wx = await all<WeatherDay>(db, "SELECT * FROM weather_days WHERE date > ? AND date <= ?", today, addDays(end, 7));
  const rain = Object.fromEntries(wx.map((d) => [d.date, d.precip_in]));
  const workDays: string[] = [];
  for (let d = addDays(today, 1); d <= addDays(end, 7); d = addDays(d, 1)) if (s.business.workDays.includes(weekday(d))) workDays.push(d);
  const res = rainReshuffle(visits.map((v) => ({ id: v.id, date: v.date, minutes: v.planned_minutes, weatherSensitive: !!v.weather_sensitive, label: `${v.name}, ${v.address.split(",")[0]}` })), rain, s.business.rainRuleIn, workDays, dayMinutes(s.business) * s.business.crews);
  await run(db, "UPDATE proposals SET status = 'replaced' WHERE kind = 'rain' AND status = 'waiting'");
  if (!res.moves.length) return { ...res, proposalId: null };
  const wetText = res.wetDays.map((d) => `${new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })} (${rain[d]?.toFixed(2)} in)`).join(", ");
  const r = await run(db, "INSERT INTO proposals (kind, summary, moves_json) VALUES ('rain', ?, ?)", `Heavy rain ${wetText}: move ${res.moves.length} mowing visit${res.moves.length === 1 ? "" : "s"}, keep other work.`, JSON.stringify(res.moves));
  return { ...res, proposalId: r.id };
}

/** He taps Accept: visits move, and each affected customer gets a "rain delay, new date" message (queued in demo). */
export async function acceptRainProposal(x: Ctx, id: number) {
  const db = x.env.DB;
  const p = await first<any>(db, "SELECT * FROM proposals WHERE id = ? AND status = 'waiting'", id);
  if (!p) return 0;
  const moves: { visitId: number; from: string; to: string }[] = JSON.parse(p.moves_json);
  for (const m of moves) {
    const pos = (await first<{ n: number }>(db, "SELECT COALESCE(MAX(position),0)+1 AS n FROM visits WHERE date = ?", m.to))?.n ?? 1;
    await run(db, "UPDATE visits SET date = ?, position = ? WHERE id = ? AND status = 'scheduled'", m.to, pos, m.visitId);
    const v = await first<any>(db, "SELECT v.customer_id, c.name, p.address FROM visits v JOIN customers c ON c.id = v.customer_id JOIN properties p ON p.id = v.property_id WHERE v.id = ?", m.visitId);
    if (v) {
      const nice = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
      await queueMessage(x, { customerId: v.customer_id, template: "rain_delay", vars: { first: firstName(v.name), old_date: nice(m.from), date: nice(m.to), address: v.address.split(",")[0] }, channel: "sms" });
      await audit(db, "rain_delay", { customerId: v.customer_id, entity: "visit", entityId: m.visitId, detail: `${m.from} → ${m.to}` });
    }
  }
  await run(db, "UPDATE proposals SET status = 'accepted' WHERE id = ?", id);
  return moves.length;
}
