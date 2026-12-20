import { describe, expect, it } from "vitest";
import { STARTER_BUDGET, budgetVsActual, cleanBudget, computeBudget, expressBudget, healthChecks, judgePrice, loadedWageCents, priceForProfit, priceWork, type Budget } from "../src/lib/budget";

const base: Budget = { ...STARTER_BUDGET, salesGoalCents: 100_000_000, profitPct: 10, burdenPct: 29, unbillablePct: 0, overtimeFactor: 1.5,
  staff: [{ role: "Crew", count: 1, hoursPerYear: 1000, wageCents: 2500, otHoursPerYear: 0 }], equipment: [], materialsCents: 0, subsCents: 0,
  overhead: [{ name: "All overhead", yearCents: 0 }], recovery: "mors", materialsMarkupPct: 0, equipmentMarkupPct: 0, subsMarkupPct: 0 };

describe("budget: labor", () => {
  it("adds burden to a wage ($25.00 at 29% is $32.25)", () => {
    expect(loadedWageCents(2500, 29)).toBe(3225);
  });
  it("overhead carried by labor: $32.25 an hour with 204% overhead breaks even at $98.04", () => {
    // 1,000 hours at $32.25 loaded = $32,250 of labor; 204% of that is the overhead to carry.
    const k = computeBudget({ ...base, overhead: [{ name: "All", yearCents: Math.round(3_225_000 * 2.04) }] });
    expect(k.laborCents).toBe(3_225_000);
    expect(k.rates.laborCostHourCents).toBe(3225);
    expect(k.rates.laborMarkupPct).toBe(204);
    expect(k.rates.breakEvenHourCents).toBe(9804);
    expect(k.rates.sellHourCents).toBe(priceForProfit(9804, 10)); // $108.93: 10% of the price is profit
  });
  it("unbillable time makes every billable hour cost more", () => {
    const k = computeBudget({ ...base, unbillablePct: 25 });
    expect(k.billableHours).toBe(750);
    expect(k.rates.laborCostHourCents).toBe(4300); // $32,250 / 750 h
  });
  it("overtime hours are paid at the overtime rate", () => {
    const k = computeBudget({ ...base, burdenPct: 0, staff: [{ role: "Crew", count: 2, hoursPerYear: 1000, wageCents: 2000, otHoursPerYear: 100 }] });
    expect(k.wagesCents).toBe(2 * (1000 * 2000 + 100 * 2000 * 1.5));
    expect(k.fieldHours).toBe(2200);
  });
});

describe("budget: the three ways to spread overhead all recover every dollar", () => {
  const full: Budget = { ...STARTER_BUDGET };
  for (const recovery of ["mors", "flh", "sors"] as const) {
    it(`${recovery}: selling every billable hour and all materials at budget prices pays every cost plus the profit goal`, () => {
      const k = computeBudget({ ...full, recovery, subsCents: 500_000 });
      const hoursRevenue = k.billableHours * k.rates.breakEvenHourCents;
      const other = k.materialsCents * (1 + k.rates.materialsMarkupPct / 100) + k.subsCents * (1 + k.rates.subsMarkupPct / 100);
      expect(Math.abs(hoursRevenue + other - k.totalCostCents)).toBeLessThan(k.totalCostCents * 0.001); // within a tenth of a percent (rates round to the cent)
      expect(k.neededSalesCents).toBe(priceForProfit(k.totalCostCents, full.profitPct));
    });
  }
  it("one markup on everything (sors) is overhead divided by direct costs: $370k on $630k is 58.7%", () => {
    const k = computeBudget({ ...base, burdenPct: 0, staff: [{ role: "Crew", count: 1, hoursPerYear: 1000, wageCents: 63_000 }], overhead: [{ name: "All", yearCents: 37_000_000 }], recovery: "sors" });
    expect(k.directCents).toBe(63_000_000);
    expect(k.rates.laborMarkupPct).toBe(58.7);
    expect(k.rates.materialsMarkupPct).toBe(58.7);
  });
  it("all on labor hours (flh) is overhead divided by billable hours", () => {
    const k = computeBudget({ ...base, overhead: [{ name: "All", yearCents: 2_000_000 }], recovery: "flh" });
    expect(k.rates.overheadHourCents).toBe(2000);
    expect(k.rates.materialsMarkupPct).toBe(0);
  });
  it("when materials carry some overhead, labor carries less", () => {
    const o = [{ name: "All", yearCents: 2_000_000 }];
    const none = computeBudget({ ...base, overhead: o, materialsCents: 2_000_000 });
    const some = computeBudget({ ...base, overhead: o, materialsCents: 2_000_000, materialsMarkupPct: 20 });
    expect(some.rates.laborMarkupPct).toBeLessThan(none.rates.laborMarkupPct);
    expect(some.rates.overheadHourCents).toBe(Math.round((2_000_000 - 400_000) / 1000));
  });
});

describe("budget: pricing a piece of work step by step", () => {
  const k = computeBudget({ ...base, overhead: [{ name: "All", yearCents: 1_000_000 }], equipment: [{ name: "Truck", yearCents: 500_000 }], materialsCents: 1_000_000, materialsMarkupPct: 10, equipmentMarkupPct: 20 });
  it("builds the price from time, equipment, materials, overhead and profit, and the steps add up", () => {
    const p = priceWork(k.rates, { crewMinutes: 90, materialCents: 10_000 });
    expect(p.laborCents).toBe(Math.round(1.5 * k.rates.laborCostHourCents));
    expect(p.equipmentCents).toBe(Math.round(1.5 * 500));
    expect(p.overheadCents).toBe(Math.round(1.5 * k.rates.overheadHourCents + 1000));
    expect(p.breakEvenCents).toBe(p.laborCents + p.equipmentCents + 10_000 + p.overheadCents);
    expect(p.priceCents).toBe(priceForProfit(p.breakEvenCents, 10));
    expect(p.steps.at(-1)).toMatchObject({ key: "price", cents: p.priceCents });
    expect(p.steps.find((s) => s.key === "profit")!.cents + p.breakEvenCents).toBe(p.priceCents);
    expect(p.steps.map((s) => s.key)).toEqual(["labor", "equipment", "materials", "overhead", "breakEven", "profit", "price"]);
  });
  it("a two-person crew costs twice the time", () => {
    const one = priceWork(k.rates, { crewMinutes: 60 }), two = priceWork(k.rates, { crewMinutes: 60, crewSize: 2 });
    expect(two.laborCents).toBe(one.laborCents * 2);
  });
  it("says whether a price loses money, is thin, or is good", () => {
    expect(judgePrice(9000, 10_000, 11_000).verdict).toBe("loss");
    expect(judgePrice(10_500, 10_000, 11_000)).toMatchObject({ verdict: "thin", netCents: 500, gapCents: -500 });
    expect(judgePrice(11_000, 10_000, 11_000)).toMatchObject({ verdict: "good", netPct: 9.1 });
  });
  it("the price that keeps 12% turns $88 of cost into $100", () => {
    expect(priceForProfit(8800, 12)).toBe(10_000);
  });
});

describe("budget: the starter, the quick start and bad input", () => {
  it("the starter budget gives a sensible Seattle hourly price", () => {
    const k = computeBudget(STARTER_BUDGET);
    expect(k.billableHours).toBe(1350);
    expect(k.laborCents).toBe(6_372_000);
    expect(k.rates.sellHourCents).toBeGreaterThan(7000);
    expect(k.rates.sellHourCents).toBeLessThan(11_000);
    expect(k.share.profitPct).toBe(12);
  });
  it("six answers make a whole budget", () => {
    const b = expressBudget({ salesGoalCents: 30_000_000, people: 3, wageCents: 2400, hoursPerWeek: 40, weeksPerYear: 40, equipmentYearCents: 3_000_000, materialsYearCents: 4_000_000, overheadYearCents: 5_000_000, profitPct: 10 });
    const k = computeBudget(b);
    expect(k.fieldHours).toBe(4800);
    expect(k.overheadCents).toBe(5_000_000);
    expect(k.rates.sellHourCents).toBeGreaterThan(0);
  });
  it("junk in a saved budget can't break the math", () => {
    const b = cleanBudget({ profitPct: 999, unbillablePct: -5, staff: [{ role: "", count: 1, hoursPerYear: 10, wageCents: 10 }, { role: "A", count: Number.NaN, hoursPerYear: 10, wageCents: 10 }], overhead: "nope" as any, recovery: "x" as any });
    expect(b.profitPct).toBe(60);
    expect(b.unbillablePct).toBe(0);
    expect(b.staff).toEqual([]);
    expect(b.recovery).toBe("mors");
    const k = computeBudget(b);
    expect(Number.isFinite(k.rates.sellHourCents)).toBe(true);
    expect(healthChecks(k)[0].level).toBe("fix");
  });
});

describe("budget: health checks and budget against actual", () => {
  it("flags a sales goal the crew can't reach, in plain words", () => {
    const k = computeBudget({ ...STARTER_BUDGET, salesGoalCents: 400_000_00 });
    const first = healthChecks(k)[0];
    expect(first.level).toBe("fix");
    expect(first.text).toContain("$400,000");
  });
  it("says so when goal and crew line up", () => {
    const k0 = computeBudget(STARTER_BUDGET);
    const k = computeBudget({ ...STARTER_BUDGET, salesGoalCents: k0.neededSalesCents });
    expect(healthChecks(k)[0].level).toBe("good");
  });
  it("pro-rates the budget by how much of the year has passed", () => {
    const k = computeBudget({ ...STARTER_BUDGET, salesGoalCents: 120_000_00 });
    const r = budgetVsActual(k, { salesCents: 66_000_00, fieldHours: 1000, billableHours: 700, materialsCents: 10_000_00 }, 0.5);
    expect(r.rows[0]).toMatchObject({ label: "Sales", budget: 60_000_00, actual: 66_000_00, diffPct: 10, good: true });
    expect(r.rows[2].good).toBe(false); // spent more on materials than half the year's budget
    expect(r.salesPerBillableHourCents).toBe(9429);
    expect(r.unbillablePct).toBe(30);
  });
});
