import { describe, expect, it } from "vitest";
import { buildInsights, type Snapshot } from "../src/lib/insights";

const calm: Snapshot = {
  today: "2026-12-20", revenueByMonth: [{ month: "2026-11", cents: 1_000_000 }, { month: "2026-12", cents: 1_000_000 }],
  mrrCents: 500_000, activePlans: 20, unpaidCents: 0, aging: { currentCents: 0, late30Cents: 0, olderCents: 0, overdueCount: 0 },
  quotes: { sent90: 10, signed90: 5, declined90: 3, waitingOver7: 0 }, services: [], weeklyHours: [{ week: "a", hours: 28 }, { week: "b", hours: 30 }, { week: "c", hours: 29 }, { week: "d", hours: 30 }], capacityHoursWeek: 40,
  customers: { active: 30, withPlan: 20, onAutopay: 15 }, failedPayments30: 0, requestsNew: 0, requestsOlderThan2Days: 0, asksWaiting: 0, thumbsUp30: 0, thumbsDown30: 0,
  costing: { waiting: 0, costed30: 0, losses30: 0 }, learnedOpen: 0, receipts: { toSort: 0, oldestDays: 0, spentThisMonthCents: 0, byCategoryThisYear: [] },
  budget: { salesGoalCents: 12_000_000, salesToDateBudgetCents: 11_600_000, salesYtdCents: 11_700_000, sellHourCents: 8400, breakEvenHourCents: 7400, salesPerBillableHourCents: 9000, profitPct: 12 },
  priceBook: { belowBreakEven: 0, underGoal: 0, guesses: 0 },
};

describe("insights: plain-words advice from the numbers", () => {
  it("says so when nothing needs fixing", () => {
    const list = buildInsights(calm);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ level: "good", title: "Nothing needs fixing right now" });
  });
  it("puts the most urgent thing first, each with a button", () => {
    const list = buildInsights({ ...calm, aging: { currentCents: 0, late30Cents: 20_000, olderCents: 45_000, overdueCount: 3 }, requestsNew: 2, quotes: { ...calm.quotes, waitingOver7: 4 } });
    expect(list[0].title).toBe("$450 is more than 30 days late");
    expect(list[0].action?.href).toBe("/invoices?status=overdue");
    expect(list.map((i) => i.score)).toEqual([...list.map((i) => i.score)].sort((a, b) => b - a));
    expect(list.every((i) => i.level === "good" || i.action)).toBe(true);
  });
  it("flags prices under break-even and points at the budget check", () => {
    const i = buildInsights({ ...calm, priceBook: { belowBreakEven: 2, underGoal: 3, guesses: 0 } })[0];
    expect(i).toMatchObject({ level: "fix", title: "2 services priced below break-even" });
    expect(i.action?.href).toBe("/budget/prices");
  });
  it("names the service that runs longest over its plan", () => {
    const list = buildInsights({ ...calm, services: [{ name: "Hedge trimming", visits: 5, plannedMin: 60, actualMin: 84, ratioPct: 140 }, { name: "Mowing", visits: 30, plannedMin: 30, actualMin: 36, ratioPct: 120 }, { name: "One-off", visits: 1, plannedMin: 10, actualMin: 30, ratioPct: 300 }] });
    expect(list.find((i) => i.title.includes("longer than you plan"))?.title).toBe("Hedge trimming takes 40% longer than you plan"); // the one-off has too few visits to count
  });
  it("notices sales behind budget and earning under break-even per hour", () => {
    const list = buildInsights({ ...calm, budget: { ...calm.budget!, salesYtdCents: 9_000_000, salesPerBillableHourCents: 6000 } });
    expect(list.some((i) => i.title === "Sales are 22% behind budget")).toBe(true);
    expect(list.some((i) => i.title.startsWith("You're earning $60 per hour on site; break-even is $74"))).toBe(true);
  });
  it("suggests a budget when there isn't one, a price rise when everyone says yes, and add-ons when the crew is idle", () => {
    const list = buildInsights({ ...calm, budget: null, quotes: { sent90: 10, signed90: 8, declined90: 1, waitingOver7: 0 }, weeklyHours: calm.weeklyHours.map((w) => ({ ...w, hours: 15 })) });
    expect(list.some((i) => i.title === "No budget yet")).toBe(true);
    expect(list.some((i) => i.title === "You win 80% of your quotes")).toBe(true);
    expect(list.some((i) => i.title === "The crew is only 38% booked on site")).toBe(true);
  });
  it("a customer complaint outranks routine follow-ups", () => {
    const list = buildInsights({ ...calm, thumbsDown30: 1, requestsNew: 1, learnedOpen: 2 });
    expect(list[0].title).toBe("1 customer reported a problem this month");
  });
});
