import { describe, expect, it } from "vitest";
import { blurbFor, icsFeed, monthGrid, moveProblem, planProgress, seasonalPicks, todoList, upgradeEstimate } from "../src/lib/portal";

const item = (o: Partial<Parameters<typeof upgradeEstimate>[0]>) => ({ id: 1, name: "Core aeration", category: "Lawn health", unit: "per sq ft", price_cents: 2, measure: "lawn", ...o });

describe("customer page: upgrade prices", () => {
  it("works the price out for a measured yard, rounded to the dollar", () => {
    const e = upgradeEstimate(item({}), { lawn_sqft: 3260 });
    expect(e).toEqual({ cents: 6500, forYard: true, text: "About $65.00 for your yard" });
  });
  it("keeps fractions of a cent per square foot right", () => {
    expect(upgradeEstimate(item({ price_cents: 1.25 }), { lawn_sqft: 4000 }).cents).toBe(5000);
  });
  it("falls back to the unit price when the yard isn't measured", () => {
    expect(upgradeEstimate(item({}), { lawn_sqft: 0 }).text).toBe("Priced by the size of your yard");
    expect(upgradeEstimate(item({ unit: "per plant", measure: null, price_cents: 6500 })).text).toBe("From $65.00 per plant");
    expect(upgradeEstimate(item({ unit: "per visit", measure: null, price_cents: 9500 })).text).toBe("$95.00 per visit");
  });
  it("uses the right measurement for each kind of work", () => {
    expect(upgradeEstimate(item({ measure: "hedge", unit: "per foot", price_cents: 300 }), { hedge_ft: 40, lawn_sqft: 9999 }).cents).toBe(12000);
  });
  it("the owner's own description wins over the built-in one", () => {
    expect(blurbFor({ name: "Core aeration", blurb: "Mine" })).toBe("Mine");
    expect(blurbFor({ name: "Core aeration" })).toMatch(/plugs/);
    expect(blurbFor({ name: "Something new" })).toBe("");
  });
  it("offers what fits the month", () => {
    const all = ["Core aeration", "Fall leaf cleanup", "Hedge trimming", "Bark mulch, delivered and spread"].map((name) => ({ name }));
    expect(seasonalPicks(9, all).map((i) => i.name)).toEqual(["Core aeration"]);
    expect(seasonalPicks(7, all).map((i) => i.name)).toEqual(["Hedge trimming"]);
    expect(seasonalPicks(12, all, 1)).toHaveLength(1);
  });
});

describe("customer page: schedule", () => {
  it("makes a calendar file with one all-day event per visit", () => {
    const ics = icsFeed([{ id: 7, date: "2026-12-31", title: "Winter check; leaf blow", address: "12 Pine St, Seattle" }], "Green Guys", "example.test", new Date("2026-12-20T10:00:00Z"));
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("UID:visit-7@example.test");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231");
    expect(ics).toContain("DTEND;VALUE=DATE:20270101"); // the day after, across the new year
    expect(ics).toContain("SUMMARY:Green Guys: Winter check\\; leaf blow");
    expect(ics).toContain("LOCATION:12 Pine St\\, Seattle");
    expect(ics.trim().endsWith("END:VCALENDAR")).toBe(true);
  });
  it("lays a month out in whole weeks, Sunday first", () => {
    const g = monthGrid("2026-12"); // December 1, 2026 is a Tuesday
    expect(g[0]).toEqual([null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(g.flat().filter(Boolean)).toHaveLength(31);
    expect(monthGrid("2028-02").flat().filter(Boolean)).toHaveLength(29);
  });
  it("only lets a visit move to a sensible day", () => {
    expect(moveProblem("2026-12-20", "2026-12-22", "2026-12-24")).toBeNull();
    expect(moveProblem("2026-12-20", "2026-12-22", "2026-12-20")).toMatch(/after today/);
    expect(moveProblem("2026-12-20", "2026-12-22", "2026-12-22")).toMatch(/already/);
    expect(moveProblem("2026-12-20", "2026-12-22", "2027-03-01")).toMatch(/60 days/);
    expect(moveProblem("2026-12-20", "2026-12-22", "soon")).toMatch(/pick a day/);
  });
  it("says how far through the season they are", () => {
    expect(planProgress(12, 18)).toBe("12 of 30 visits done this year, 18 to go.");
    expect(planProgress(30, 0)).toBe("All 30 visits done this year.");
    expect(planProgress(0, 0)).toMatch(/No visits/);
  });
});

describe("customer page: what needs them", () => {
  it("puts past-due invoices first and skips paid ones", () => {
    const list = todoList("tok", { invoices: [{ id: 1, number: "INV-1", balance: 5000, overdue: false }, { id: 2, number: "INV-2", balance: 7000, overdue: true }, { id: 3, number: "INV-3", balance: 0, overdue: false }], quotes: [{ id: 9, title: "Spring cleanup", kind: "standard" }, { id: 10, title: "Next season", kind: "renewal" }] });
    expect(list.map((d) => d.kind)).toEqual(["pay", "pay", "sign", "renew"]);
    expect(list[0]).toMatchObject({ label: "Invoice INV-2 is past due", cta: "Pay $70.00", href: "/c/tok/invoice/2" });
    expect(list[2].href).toBe("/c/tok/quote/9");
  });
});
