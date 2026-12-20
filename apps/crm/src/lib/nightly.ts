/**
 * Nightly jobs (Cron Trigger, 2 AM Seattle time) and an hourly pass for messages held by quiet hours.
 * Each job only runs if its feature is on.
 */
import type { Env } from "./env";
import { isOn } from "./features";
import { loadFeatures, loadSettings } from "./settings";
import { applySimulatedRain, rainCheck, refreshForecast } from "./weather";
import { monthlyRollups } from "./invoicing";
import { sendDue } from "./messages";
import { all, run } from "./db";
import { isDemo } from "./env";
import { schedulePlanVisits } from "./visits";
import { seattleHour, seattleToday } from "./plans";

export async function backupNow(env: Env) {
  const tables = (await all<{ name: string }>(env.DB, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_cf_KV','d1_migrations','sessions','login_codes')")).map((t) => t.name);
  const dump: Record<string, unknown[]> = {};
  for (const t of tables) dump[t] = await all(env.DB, `SELECT * FROM ${t}`);
  const body = JSON.stringify({ at: new Date().toISOString(), tables: dump });
  const key = `backups/${new Date().toISOString().slice(0, 10)}-${Date.now()}.json`;
  await env.FILES.put(key, body, { httpMetadata: { contentType: "application/json" } });
  await run(env.DB, "INSERT INTO backups (r2_key, bytes) VALUES (?,?)", key, body.length);
  return key;
}

export async function nightly(env: Env, now = new Date()) {
  const settings = await loadSettings(env.DB);
  const features = await loadFeatures(env.DB);
  const x = { env, settings, features };
  const hour = seattleHour(now);
  if (hour !== 2) { await sendDue(x); return; } // hourly: only send what quiet hours held
  const today = seattleToday(now);
  if (isOn("rain_check", features)) {
    await refreshForecast(env.DB, settings);
    if (isDemo(env)) await applySimulatedRain(env.DB, settings, today);
    await rainCheck(x, today);
  }
  if (isOn("service_plans", features)) {
    const plans = await all<{ id: number }>(env.DB, "SELECT id FROM service_plans WHERE status = 'active'");
    for (const p of plans) await schedulePlanVisits(env.DB, p.id, today, 6);
  }
  if (today.endsWith("-01") && isOn("flat_monthly", features)) await monthlyRollups(env.DB, today, settings.business.taxFallbackPct);
  if (isOn("backups", features)) await backupNow(env);
  await run(env.DB, "DELETE FROM sessions WHERE expires_at < ?", Date.now());
  await sendDue(x);
}
