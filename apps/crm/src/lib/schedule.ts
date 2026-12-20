/**
 * Smart scheduling, as pure functions (tested in test/schedule.test.ts).
 *
 * Plan my week: put each visit that's due on a day, so each day is one tight part of town, keep recurring customers on
 * their usual weekday when possible, order the stops (nearest-next, then 2-opt to remove crossings), and say plainly
 * when there's more work than hours. Days carry a crew number so a second crew is just more days in the list.
 */

export type LatLng = { lat: number; lng: number };
export type Stop = LatLng & {
  id: number; minutes: number; homeWeekday?: number | null; fixedDate?: string | null; weatherSensitive?: boolean;
  currentDate?: string | null; currentPos?: number | null; label?: string;
};
export type Day = { date: string; weekday: number; availableMinutes: number; crew: number };
export type DayPlan = { date: string; crew: number; stops: Stop[]; workMinutes: number; driveMinutes: number };
export type WeekPlan = {
  days: DayPlan[]; overflow: Stop[]; workMinutes: number; availableMinutes: number;
  currentDriveMinutes: number; proposedDriveMinutes: number; message: string | null;
};

const R_KM = 6371;
export function km(a: LatLng, b: LatLng): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180, dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Drive time guess for Seattle streets: straight line x 1.35 for real roads, 28 km/h average, plus 2 minutes to park and unload. */
export function driveMinutes(a: LatLng, b: LatLng): number {
  const d = km(a, b);
  if (d < 0.05) return 0;
  return Math.round(((d * 1.35) / 28) * 60 + 2);
}

/** Total drive for a day: from home base, through each stop, and back. */
export function routeDrive(depot: LatLng, stops: LatLng[]): number {
  if (!stops.length) return 0;
  let t = driveMinutes(depot, stops[0]);
  for (let i = 1; i < stops.length; i++) t += driveMinutes(stops[i - 1], stops[i]);
  return t + driveMinutes(stops[stops.length - 1], depot);
}

/** Nearest-next from the home base. */
export function nearestNext<T extends LatLng>(depot: LatLng, stops: T[]): T[] {
  const left = [...stops];
  const out: T[] = [];
  let at: LatLng = depot;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((s, i) => { const d = km(at, s); if (d < bd) { bd = d; bi = i; } });
    at = left[bi];
    out.push(left.splice(bi, 1)[0]);
  }
  return out;
}

/** 2-opt: keep reversing a stretch of the route while that makes the loop shorter. */
export function twoOpt<T extends LatLng>(depot: LatLng, route: T[]): T[] {
  let best = [...route];
  const cost = (r: LatLng[]) => routeDrive(depot, r) + r.length * 0 + kmLoop(depot, r) / 1000; // km tie-breaker
  let bestCost = cost(best);
  let improved = true, guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const cand = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
        const c = cost(cand);
        if (c < bestCost - 1e-9) { best = cand; bestCost = c; improved = true; }
      }
    }
  }
  return best;
}
function kmLoop(depot: LatLng, r: LatLng[]) {
  if (!r.length) return 0;
  let t = km(depot, r[0]);
  for (let i = 1; i < r.length; i++) t += km(r[i - 1], r[i]);
  return t + km(r[r.length - 1], depot);
}

export const orderStops = <T extends LatLng>(depot: LatLng, stops: T[]) => twoOpt(depot, nearestNext(depot, stops));

const centroid = (pts: LatLng[]): LatLng | null =>
  pts.length ? { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length } : null;

/** Rough added minutes if this stop joins a day: its work plus the drive from the day's closest stop (or base). */
function addCost(depot: LatLng, day: Stop[], s: Stop) {
  const near = day.length ? Math.min(...day.map((x) => driveMinutes(x, s))) : driveMinutes(depot, s) * 2;
  return s.minutes + near;
}

export function planWeek(stops: Stop[], days: Day[], depot: LatLng): WeekPlan {
  const buckets = new Map<string, Stop[]>(days.map((d) => [`${d.date}#${d.crew}`, []]));
  const key = (d: Day) => `${d.date}#${d.crew}`;
  const cache = new Map<string, number>();
  const used = (d: Day) => {
    const k = key(d);
    if (!cache.has(k)) { const s = buckets.get(k)!; cache.set(k, s.reduce((a, x) => a + x.minutes, 0) + routeDrive(depot, nearestNext(depot, s))); }
    return cache.get(k)!;
  };
  const put = (d: Day, s: Stop) => { buckets.get(key(d))!.push(s); cache.delete(key(d)); };
  const fits = (d: Day, s: Stop) => used(d) + addCost(depot, buckets.get(key(d))!, s) <= d.availableMinutes;
  const overflow: Stop[] = [];
  const pending: Stop[] = [];

  // 1. Pinned dates (booked job days) stay put.
  for (const s of stops) {
    if (s.fixedDate) {
      const d = days.find((x) => x.date === s.fixedDate);
      if (d) put(d, s); else overflow.push(s);
    } else pending.push(s);
  }
  // 2. Recurring customers on their home weekday, where it fits (biggest jobs first).
  const rest: Stop[] = [];
  for (const s of [...pending].sort((a, b) => b.minutes - a.minutes)) {
    const d = s.homeWeekday != null ? days.filter((x) => x.weekday === s.homeWeekday).find((x) => fits(x, s)) : undefined;
    if (d) put(d, s); else rest.push(s);
  }
  // 3. Everyone else goes to the day whose zone is closest and still has room. Empty days get seeded with the stop
  //    farthest from any zone so far, which spreads the zones across town.
  const left = [...rest];
  while (left.length) {
    const centers = days.map((d) => ({ d, c: centroid(buckets.get(key(d))!) }));
    let pickIdx = 0, best: Day | null = null, bestScore = Infinity;
    for (let i = 0; i < left.length; i++) {
      const s = left[i];
      for (const { d, c } of centers) {
        if (!fits(d, s)) continue;
        const score = c ? km(c, s) : 3 + km(depot, s) * 0.2; // an empty day costs a little more than a nearby zone
        if (score < bestScore) { bestScore = score; best = d; pickIdx = i; }
      }
    }
    if (!best) { overflow.push(...left); break; }
    put(best, left.splice(pickIdx, 1)[0]);
  }

  const planDays: DayPlan[] = days.map((d) => {
    const ordered = orderStops(depot, buckets.get(key(d))!);
    return { date: d.date, crew: d.crew, stops: ordered, workMinutes: ordered.reduce((a, s) => a + s.minutes, 0), driveMinutes: routeDrive(depot, ordered) };
  });

  const workMinutes = stops.reduce((a, s) => a + s.minutes, 0);
  const availableMinutes = days.reduce((a, d) => a + d.availableMinutes, 0);
  const proposedDriveMinutes = planDays.reduce((a, d) => a + d.driveMinutes, 0);
  const currentDriveMinutes = currentDrive(stops, depot);
  const needed = workMinutes + proposedDriveMinutes;
  const message = overflow.length
    ? `${Math.round(needed / 60)} hours of work, ${Math.round(availableMinutes / 60)} hours available: push ${overflow.length === 1 ? "this 1 visit" : `these ${overflow.length}`} or add a day.`
    : null;
  return { days: planDays, overflow, workMinutes, availableMinutes, currentDriveMinutes, proposedDriveMinutes, message };
}

/** Drive time of the schedule as it stands today (stops grouped by their current date, in their current order). */
export function currentDrive(stops: Stop[], depot: LatLng): number {
  const byDay = new Map<string, Stop[]>();
  for (const s of stops) if (s.currentDate) { if (!byDay.has(s.currentDate)) byDay.set(s.currentDate, []); byDay.get(s.currentDate)!.push(s); }
  let t = 0;
  for (const list of byDay.values()) t += routeDrive(depot, [...list].sort((a, b) => (a.currentPos ?? 0) - (b.currentPos ?? 0)));
  return t;
}

/** Suggested home weekday for a new property: the day whose regular stops are closest ("Tuesdays: you're 4 blocks away already"). */
export function suggestWeekday(p: LatLng, regulars: (LatLng & { weekday: number })[]): { weekday: number; blocks: number } | null {
  let best: { weekday: number; blocks: number } | null = null;
  for (const r of regulars) {
    const blocks = Math.max(1, Math.round(km(p, r) / 0.1)); // Seattle blocks are about 100 m
    if (!best || blocks < best.blocks) best = { weekday: r.weekday, blocks };
  }
  return best;
}

/**
 * Planned minutes for a visit: price book minutes x measured quantity, replaced by the property's real average once it has
 * at least 3 visits with real start and finish times.
 */
export function plannedMinutes(estimate: number, actuals: number[]): { minutes: number; learned: boolean } {
  const real = actuals.filter((x) => x > 0 && x < 12 * 60);
  if (real.length >= 3) return { minutes: Math.round(real.reduce((a, b) => a + b, 0) / real.length), learned: true };
  return { minutes: Math.max(5, Math.round(estimate)), learned: false };
}

// Rain check ------------------------------------------------------------------------------------------------

export type RainVisit = { id: number; date: string; minutes: number; weatherSensitive: boolean; label?: string };
export type RainMove = { visitId: number; from: string; to: string; label?: string };

/**
 * Days with more rain than the rule (default 0.25 in; Seattle drizzle doesn't count) get a proposed reshuffle: weather work
 * (mowing) moves to the next dry work day in the next week with room. Work that doesn't care about rain stays.
 */
export function rainReshuffle(visits: RainVisit[], rainIn: Record<string, number>, thresholdIn: number, workDays: string[], dayCapacity: number) {
  const wet = new Set(workDays.filter((d) => (rainIn[d] ?? 0) > thresholdIn));
  const load = new Map<string, number>(workDays.map((d) => [d, 0]));
  for (const v of visits) load.set(v.date, (load.get(v.date) ?? 0) + v.minutes);
  const moves: RainMove[] = [];
  const stuck: RainVisit[] = [];
  const sorted = [...visits].sort((a, b) => a.date.localeCompare(b.date) || b.minutes - a.minutes);
  for (const v of sorted) {
    if (!wet.has(v.date) || !v.weatherSensitive) continue;
    const target = workDays.find((d) => d > v.date && !wet.has(d) && (load.get(d) ?? 0) + v.minutes <= dayCapacity);
    if (!target) { stuck.push(v); continue; }
    load.set(target, (load.get(target) ?? 0) + v.minutes);
    load.set(v.date, (load.get(v.date) ?? 0) - v.minutes);
    moves.push({ visitId: v.id, from: v.date, to: target, label: v.label });
  }
  return { wetDays: [...wet], moves, stuck };
}
