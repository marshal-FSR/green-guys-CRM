import { describe, expect, it } from "vitest";
import { km, driveMinutes, routeDrive, nearestNext, orderStops, planWeek, suggestWeekday, plannedMinutes, rainReshuffle, type Stop, type Day } from "../src/lib/schedule";
import { visitDates, visitsPerSeason, PRESETS, weekStart, addDays, weekday, seattleToday, describeMonths } from "../src/lib/plans";
import { polygonSqFt, lineFt, areaTotals, inside, rectAround } from "../src/lib/geo";

const base = { lat: 47.6687, lng: -122.3767 }; // Ballard
const ballard = { lat: 47.668, lng: -122.384 }, wallingford = { lat: 47.661, lng: -122.334 }, westSeattle = { lat: 47.566, lng: -122.387 };

describe("distance and drive time", () => {
  it("Ballard to West Seattle is about 11 km", () => {
    expect(km(ballard, westSeattle)).toBeGreaterThan(10);
    expect(km(ballard, westSeattle)).toBeLessThan(12);
  });
  it("drive time includes a road factor and parking", () => {
    expect(driveMinutes(ballard, ballard)).toBe(0); // same address: no drive
    expect(driveMinutes(ballard, { lat: 47.669, lng: -122.384 })).toBe(2); // next block: mostly parking time
    expect(driveMinutes(ballard, westSeattle)).toBeGreaterThan(30);
  });
  it("route ordering never makes the drive longer than the given order", () => {
    const pts = [westSeattle, ballard, wallingford, { lat: 47.67, lng: -122.39 }, { lat: 47.57, lng: -122.39 }];
    expect(routeDrive(base, orderStops(base, pts))).toBeLessThanOrEqual(routeDrive(base, pts));
    expect(nearestNext(base, pts)[0]).toEqual(ballard);
  });
});

const days = (start: string, n: number, minutes = 450): Day[] => Array.from({ length: n }, (_, i) => ({ date: addDays(start, i), weekday: weekday(addDays(start, i)), availableMinutes: minutes, crew: 1 }));
const stop = (id: number, p: { lat: number; lng: number }, extra: Partial<Stop> = {}): Stop => ({ id, ...p, minutes: 45, ...extra });

describe("Plan my week", () => {
  const monday = "2027-05-03";
  it("keeps neighborhoods together on the same day", () => {
    const stops: Stop[] = [];
    for (let i = 0; i < 5; i++) stops.push(stop(i, { lat: westSeattle.lat + i * 0.002, lng: westSeattle.lng }));
    for (let i = 0; i < 5; i++) stops.push(stop(10 + i, { lat: wallingford.lat + i * 0.002, lng: wallingford.lng }));
    const plan = planWeek(stops, days(monday, 5), base);
    const dayOf = (id: number) => plan.days.find((d) => d.stops.some((s) => s.id === id))!.date;
    expect(new Set([0, 1, 2, 3, 4].map(dayOf)).size).toBe(1);
    expect(new Set([10, 11, 12, 13, 14].map(dayOf)).size).toBe(1);
    expect(dayOf(0)).not.toBe(dayOf(10));
    expect(plan.overflow).toEqual([]);
    expect(plan.message).toBeNull();
  });
  it("keeps recurring customers on their home weekday", () => {
    const plan = planWeek([stop(1, ballard, { homeWeekday: 4 }), stop(2, westSeattle, { homeWeekday: 2 })], days(monday, 5), base);
    expect(plan.days.find((d) => d.stops.some((s) => s.id === 1))!.date).toBe("2027-05-06");
    expect(plan.days.find((d) => d.stops.some((s) => s.id === 2))!.date).toBe("2027-05-04");
  });
  it("pinned job days stay put", () => {
    const plan = planWeek([stop(1, ballard, { fixedDate: "2027-05-07", minutes: 400 })], days(monday, 5), base);
    expect(plan.days.find((d) => d.date === "2027-05-07")!.stops.map((s) => s.id)).toEqual([1]);
  });
  it("says plainly when there is more work than hours", () => {
    const stops = Array.from({ length: 30 }, (_, i) => stop(i, { lat: ballard.lat + (i % 5) * 0.003, lng: ballard.lng + i * 0.001 }, { minutes: 90 }));
    const plan = planWeek(stops, days(monday, 2), base);
    expect(plan.overflow.length).toBeGreaterThan(0);
    expect(plan.message).toMatch(/hours of work, \d+ hours available/);
    for (const d of plan.days) expect(d.workMinutes + d.driveMinutes).toBeLessThanOrEqual(450 + 90);
    expect(plan.days.flatMap((d) => d.stops).length + plan.overflow.length).toBe(30);
  });
  it("never loses or duplicates a visit", () => {
    const stops = Array.from({ length: 40 }, (_, i) => stop(i, { lat: 47.55 + (i * 7 % 15) * 0.01, lng: -122.4 + (i * 3 % 11) * 0.008 }, { minutes: 30 + (i % 4) * 15, homeWeekday: i % 3 ? null : 1 + (i % 5) }));
    const plan = planWeek(stops, days(monday, 5), base);
    const ids = [...plan.days.flatMap((d) => d.stops.map((s) => s.id)), ...plan.overflow.map((s) => s.id)].sort((a, b) => a - b);
    expect(ids).toEqual(stops.map((s) => s.id));
  });
  it("suggests the weekday whose stops are closest", () => {
    expect(suggestWeekday({ lat: 47.6685, lng: -122.3845 }, [{ ...ballard, weekday: 2 }, { ...westSeattle, weekday: 4 }])?.weekday).toBe(2);
    expect(suggestWeekday(ballard, [])).toBeNull();
  });
  it("learns real time on site after 3 timed visits", () => {
    expect(plannedMinutes(40, [55, 50])).toEqual({ minutes: 40, learned: false });
    expect(plannedMinutes(40, [55, 50, 60])).toEqual({ minutes: 55, learned: true });
    expect(plannedMinutes(40, [55, 50, 9999])).toEqual({ minutes: 40, learned: false });
  });
});

describe("rain check", () => {
  const week = ["2027-05-03", "2027-05-04", "2027-05-05", "2027-05-06", "2027-05-07"];
  it("moves mowing off a rainy day, leaves other work, ignores drizzle", () => {
    const visits = [
      { id: 1, date: "2027-05-04", minutes: 45, weatherSensitive: true },
      { id: 2, date: "2027-05-04", minutes: 120, weatherSensitive: false },
      { id: 3, date: "2027-05-05", minutes: 45, weatherSensitive: true },
    ];
    const r = rainReshuffle(visits, { "2027-05-04": 0.62, "2027-05-05": 0.1 }, 0.25, week, 450);
    expect(r.wetDays).toEqual(["2027-05-04"]);
    expect(r.moves).toEqual([{ visitId: 1, from: "2027-05-04", to: "2027-05-05", label: undefined }]);
  });
  it("respects day capacity and reports what can't move", () => {
    const visits = [{ id: 1, date: "2027-05-07", minutes: 45, weatherSensitive: true }];
    const r = rainReshuffle(visits, { "2027-05-07": 1 }, 0.25, week, 450);
    expect(r.moves).toEqual([]);
    expect(r.stuck.map((v) => v.id)).toEqual([1]);
    const full = rainReshuffle([{ id: 1, date: "2027-05-03", minutes: 60, weatherSensitive: true }, { id: 2, date: "2027-05-04", minutes: 420, weatherSensitive: false }], { "2027-05-03": 1 }, 0.25, week, 450);
    expect(full.moves[0].to).toBe("2027-05-05");
  });
});

describe("service plan calendars", () => {
  it("weekly in season on the home weekday", () => {
    const d = visitDates(PRESETS.find((p) => p.code === "weekly_apr_oct")!.months, 2, "2027-04-01", "2027-04-30");
    expect(d).toEqual(["2027-04-06", "2027-04-13", "2027-04-20", "2027-04-27"]);
  });
  it("every 2 weeks keeps its rhythm across months", () => {
    const d = visitDates(PRESETS.find((p) => p.code === "biweekly_apr_oct")!.months, 3, "2027-04-01", "2027-05-31");
    expect(d).toEqual(["2027-04-07", "2027-04-21", "2027-05-05", "2027-05-19"]);
  });
  it("monthly is the first home weekday of the month; skips are left out", () => {
    const d = visitDates(PRESETS.find((p) => p.code === "monthly")!.months, 1, "2027-01-01", "2027-03-31", ["2027-02-01"]);
    expect(d).toEqual(["2027-01-04", "2027-03-01"]);
  });
  it("Seattle mowing year has about 40 visits", () => {
    const n = visitsPerSeason("seattle_mowing");
    expect(n).toBeGreaterThan(36);
    expect(n).toBeLessThan(44);
    expect(describeMonths(PRESETS[0].months)).toBe("Monthly Dec to Feb, weekly Mar to Oct, every 2 weeks Nov");
  });
  it("weeks start on Monday; today is a date in Seattle", () => {
    expect(weekStart("2027-05-09")).toBe("2027-05-03");
    expect(weekStart("2027-05-03")).toBe("2027-05-03");
    expect(seattleToday(new Date("2027-01-01T07:30:00Z"))).toBe("2026-12-31");
  });
});

describe("map measuring", () => {
  it("a 50 x 40 ft lawn is 2,000 sq ft", () => {
    const sq = polygonSqFt(rectAround(47.6687, -122.3767, 50, 40));
    expect(Math.abs(sq - 2000)).toBeLessThan(20);
  });
  it("a hedge line is measured in feet", () => {
    const ft = lineFt([[-122.3767, 47.6687], [-122.3767, 47.6687 + 100 * 0.3048 / 111320]]);
    expect(Math.abs(ft - 100)).toBeLessThanOrEqual(1);
  });
  it("totals by kind", () => {
    const t = areaTotals({ type: "FeatureCollection", features: [
      { type: "Feature", properties: { kind: "lawn" }, geometry: { type: "Polygon", coordinates: [rectAround(47.6687, -122.3767, 50, 40)] } },
      { type: "Feature", properties: { kind: "lawn" }, geometry: { type: "Polygon", coordinates: [rectAround(47.6687, -122.3767, 10, 10, 100)] } },
      { type: "Feature", properties: { kind: "beds" }, geometry: { type: "Polygon", coordinates: [rectAround(47.6687, -122.3767, 20, 5)] } },
    ] });
    expect(Math.abs(t.lawn - 2100)).toBeLessThan(25);
    expect(Math.abs(t.beds - 100)).toBeLessThan(5);
    expect(t.hedge).toBe(0);
  });
  it("service area check", () => {
    const ring = rectAround(47.6687, -122.3767, 5000, 5000);
    expect(inside([-122.3767, 47.6687], ring)).toBe(true);
    expect(inside([-122.2, 47.6687], ring)).toBe(false);
  });
});
