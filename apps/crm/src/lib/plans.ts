/**
 * Recurring service calendars. A plan says, month by month, how often the crew comes: weekly, every 2 weeks, monthly or not at all.
 * Pure functions; tested in test/plans.test.ts. Dates are plain "YYYY-MM-DD" strings in Seattle time.
 */

export type Freq = "weekly" | "biweekly" | "monthly" | "none";
export type FreqByMonth = Freq[]; // 12 entries, January first

export type RecurringPreset = { code: string; name: string; months: FreqByMonth; seasonStart: string; note: string };

const m = (spec: Partial<Record<number, Freq>>, fallback: Freq = "none"): FreqByMonth =>
  Array.from({ length: 12 }, (_, i) => spec[i + 1] ?? fallback);

/** Seattle defaults (guesses, owner edits). */
export const PRESETS: RecurringPreset[] = [
  { code: "seattle_mowing", name: "Seattle mowing year", seasonStart: "03-15", note: "Weekly mid-March to October, every 2 weeks in November, monthly winter check",
    months: m({ 1: "monthly", 2: "monthly", 3: "weekly", 4: "weekly", 5: "weekly", 6: "weekly", 7: "weekly", 8: "weekly", 9: "weekly", 10: "weekly", 11: "biweekly", 12: "monthly" }) },
  { code: "weekly_apr_oct", name: "Weekly, April to October", seasonStart: "04-01", note: "Weekly in the growing season only",
    months: m({ 4: "weekly", 5: "weekly", 6: "weekly", 7: "weekly", 8: "weekly", 9: "weekly", 10: "weekly" }) },
  { code: "biweekly_apr_oct", name: "Every 2 weeks, April to October", seasonStart: "04-01", note: "Every other week in the growing season",
    months: m({ 4: "biweekly", 5: "biweekly", 6: "biweekly", 7: "biweekly", 8: "biweekly", 9: "biweekly", 10: "biweekly" }) },
  { code: "monthly", name: "Monthly, all year", seasonStart: "01-01", note: "Once a month", months: m({}, "monthly") },
  { code: "spring_fall", name: "Spring and fall cleanup", seasonStart: "03-01", note: "Once in March, once in November", months: m({ 3: "monthly", 11: "monthly" }) },
  { code: "annual_sep", name: "Once a year in September", seasonStart: "09-01", note: "Aeration and overseed time", months: m({ 9: "monthly" }) },
  { code: "beds_monthly_season", name: "Bed care monthly, March to October", seasonStart: "03-01", note: "Weeding and bed upkeep",
    months: m({ 3: "monthly", 4: "monthly", 5: "monthly", 6: "monthly", 7: "monthly", 8: "monthly", 9: "monthly", 10: "monthly" }) },
];

export const presetByCode = (code: string | null | undefined) => PRESETS.find((p) => p.code === code) ?? null;

export const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseYmd = (s: string) => new Date(`${s}T12:00:00Z`);
export const addDays = (s: string, n: number) => { const d = parseYmd(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
export const weekday = (s: string) => parseYmd(s).getUTCDay(); // 0 = Sunday
export const daysBetween = (a: string, b: string) => Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 86_400_000);
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Today in Seattle as YYYY-MM-DD (the Worker clock is UTC). */
export function seattleToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts; // en-CA gives YYYY-MM-DD
}
export function seattleHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(now));
}

/** Monday of the week that holds this date. */
export const weekStart = (s: string) => addDays(s, -((weekday(s) + 6) % 7));

/**
 * Every visit date for a plan between start and end (inclusive), on the home weekday.
 * Weekly = every week. Every 2 weeks = alternate weeks counted from the plan's first date, so the rhythm doesn't reset each month.
 * Monthly = the first home weekday of the month.
 */
export function visitDates(months: FreqByMonth, homeWeekday: number, start: string, end: string, skips: string[] = []): string[] {
  const out: string[] = [];
  let d = start;
  while (weekday(d) !== homeWeekday) d = addDays(d, 1);
  const anchor = d;
  const skip = new Set(skips);
  for (; d <= end; d = addDays(d, 7)) {
    const date = parseYmd(d);
    const f = months[date.getUTCMonth()];
    const dom = date.getUTCDate();
    const ok = f === "weekly" || (f === "biweekly" && (daysBetween(anchor, d) / 7) % 2 === 0) || (f === "monthly" && dom <= 7);
    if (ok && !skip.has(d)) out.push(d);
  }
  return out;
}

/** How many visits a preset makes in one plan year (from its season start). Used for season totals on quotes. */
export function visitsPerSeason(code: string, year = 2027, homeWeekday = 2): number {
  const p = presetByCode(code);
  if (!p) return 1;
  const start = `${year}-${p.seasonStart}`;
  const end = addDays(`${year + 1}-${p.seasonStart}`, -1);
  return visitDates(p.months, homeWeekday, start, end).length;
}

export const freqLabel = (f: Freq) => ({ weekly: "Weekly", biweekly: "Every 2 weeks", monthly: "Monthly", none: "Off" })[f];

/** Short human summary like "Weekly Mar to Oct, every 2 weeks Nov, monthly Dec to Feb". */
export function describeMonths(months: FreqByMonth): string {
  const short = MONTHS.map((x) => x.slice(0, 3));
  const runs: { f: Freq; a: number; b: number }[] = [];
  months.forEach((f, i) => {
    const last = runs[runs.length - 1];
    if (last && last.f === f && last.b === i - 1) last.b = i; else runs.push({ f, a: i, b: i });
  });
  // join a run that wraps from December to January
  if (runs.length > 1 && runs[0].f === runs[runs.length - 1].f && runs[0].a === 0 && runs[runs.length - 1].b === 11) {
    const last = runs.pop()!;
    runs[0] = { f: last.f, a: last.a, b: runs[0].b };
  }
  return runs.filter((r) => r.f !== "none")
    .map((r) => `${freqLabel(r.f).toLowerCase()} ${r.a === r.b ? short[r.a] : `${short[r.a]} to ${short[r.b]}`}`)
    .join(", ").replace(/^./, (c) => c.toUpperCase()) || "No visits";
}
