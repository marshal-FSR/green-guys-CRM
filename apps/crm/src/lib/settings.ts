/** Settings with sensible defaults (every default is a guess the owner can change; see GUESSES.md). */
import { all, run } from "./db";

export type Brand = {
  name: string; tagline: string; phone: string; email: string; website: string; lni: string;
  green: string; leaf: string; sand: string; ink: string; logoKey: string | null;
};
export type Business = {
  workStart: string; workEnd: string; workDays: number[]; lunchMinutes: number; crewSize: number; crews: number;
  crewHourCents: number; marginFloorPct: number; depositPct: number; rainRuleIn: number; taxFallbackPct: number;
  base: { lat: number; lng: number; label: string }; serviceArea: [number, number][] | null; smallAddonCents: number;
  quoteValidDays: number; paymentTermsDays: number; closedDates: string[]; reviewLink: string;
};
export type AllSettings = {
  brand: Brand; business: Business;
  menu: { order: string[]; hidden: string[] };
  homeCards: string[];
  quietHours: { start: number; end: number };
  demo: { simulateRain: boolean; loadedAt: string | null; autoLoaded?: string | null };
  ownerEmail: string | null;
  autoInvoiceOnFinish: boolean;
  /** Set on each request when a budget is active: the budget's rates price the work. Never saved. */
  rates?: import("./budget").Rates | null;
};

export const DEFAULT_BRAND: Brand = {
  name: "Green Guys", tagline: "Lawn care and landscaping, Seattle", phone: "(206) 555-0142", email: "hello@greenguys.example", website: "greenguys.example",
  lni: "GREENGL000XX", green: "#1f5f3a", leaf: "#7bb661", sand: "#f4efe6", ink: "#1d2521", logoKey: null,
};
export const DEFAULT_BUSINESS: Business = {
  workStart: "08:00", workEnd: "16:30", workDays: [1, 2, 3, 4, 5], lunchMinutes: 30, crewSize: 1, crews: 1,
  crewHourCents: 4500, marginFloorPct: 35, depositPct: 30, rainRuleIn: 0.25, taxFallbackPct: 10.35,
  base: { lat: 47.6687, lng: -122.3767, label: "Ballard (home base)" }, serviceArea: null, smallAddonCents: 50000,
  quoteValidDays: 30, paymentTermsDays: 15, reviewLink: "",
  closedDates: ["2026-12-25", "2027-01-01", "2027-05-31", "2027-07-05", "2027-09-06", "2027-11-25", "2027-11-26", "2027-12-24", "2027-12-31"],
};
export const ALL_CARDS = ["today_route", "weather", "money_due", "quotes_waiting", "new_requests", "week_hours", "skips_waiting", "proposals", "costing_waiting", "insights"];
export const DEFAULTS: AllSettings = {
  brand: DEFAULT_BRAND, business: DEFAULT_BUSINESS,
  menu: { order: [], hidden: [] },
  homeCards: ["today_route", "insights", "weather", "proposals", "costing_waiting", "money_due", "quotes_waiting", "new_requests", "week_hours", "skips_waiting"],
  quietHours: { start: 20, end: 8 },
  demo: { simulateRain: false, loadedAt: null },
  ownerEmail: null,
  autoInvoiceOnFinish: true,
};

const KEYS: (keyof AllSettings)[] = ["brand", "business", "menu", "homeCards", "quietHours", "demo", "ownerEmail", "autoInvoiceOnFinish"];

export async function loadSettings(db: D1Database): Promise<AllSettings> {
  const rows = await all<{ key: string; value: string }>(db, "SELECT key, value FROM settings");
  const out: any = structuredClone(DEFAULTS);
  for (const r of rows) {
    if (!KEYS.includes(r.key as keyof AllSettings)) continue;
    try {
      const v = JSON.parse(r.value);
      out[r.key] = v && typeof v === "object" && !Array.isArray(v) && typeof out[r.key] === "object" && out[r.key] !== null && !Array.isArray(out[r.key]) ? { ...out[r.key], ...v } : v;
    } catch { /* keep default */ }
  }
  return out;
}

export async function saveSetting<K extends keyof AllSettings>(db: D1Database, key: K, value: AllSettings[K]) {
  await run(db, "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", key, JSON.stringify(value));
}

/** Minutes the crew can work in a day: start to end, minus lunch. */
export function dayMinutes(b: Business): number {
  const toMin = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };
  return Math.max(0, toMin(b.workEnd) - toMin(b.workStart) - b.lunchMinutes);
}

export async function loadFeatures(db: D1Database): Promise<Record<string, boolean>> {
  const rows = await all<{ key: string; on_off: number }>(db, "SELECT key, on_off FROM features");
  return Object.fromEntries(rows.map((r) => [r.key, !!r.on_off]));
}
export async function loadLabels(db: D1Database): Promise<Record<string, string>> {
  const rows = await all<{ key: string; text: string }>(db, "SELECT key, text FROM labels");
  return Object.fromEntries(rows.map((r) => [r.key, r.text]));
}
