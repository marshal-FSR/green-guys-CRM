import { describe, expect, it } from "vitest";
import { fmt, parseDollars, taxCents, invoiceTotals, monthlySplit, depositCents, optionSummary, belowFloor, jobProfit, renewalSuggestion, cardFeeCents } from "../src/lib/money";
import { parseDor, splitAddress, lookupTax } from "../src/lib/tax";

describe("money formatting and input", () => {
  it("formats cents as dollars", () => {
    expect(fmt(123456)).toBe("$1,234.56");
    expect(fmt(-500)).toBe("-$5.00");
    expect(fmt(0)).toBe("$0.00");
    expect(fmt(129999, { whole: true })).toBe("$1,300");
  });
  it("reads what a person types", () => {
    expect(parseDollars("$1,250.5")).toBe(125050);
    expect(parseDollars("45")).toBe(4500);
    expect(parseDollars("0.07")).toBe(7);
    expect(parseDollars("abc")).toBeNull();
    expect(parseDollars("1.234")).toBeNull();
    expect(parseDollars("")).toBeNull();
  });
});

describe("Washington sales tax", () => {
  it("Seattle 10.35% rounds to the cent", () => {
    expect(taxCents(10000, 10.35)).toBe(1035);
    expect(taxCents(4500, 10.35)).toBe(466); // 465.75 rounds up
    expect(taxCents(1, 10.35)).toBe(0);
    expect(taxCents(0, 10.35)).toBe(0);
  });
  it("only taxable lines are taxed", () => {
    const t = invoiceTotals([{ qty: 1, unit_cents: 10000, taxable: 1 }, { qty: 1, unit_cents: 5000, taxable: 0 }], 10.35);
    expect(t).toEqual({ subtotal: 15000, taxable: 10000, tax: 1035, total: 16035, balance: 16035 });
  });
  it("a deposit lowers the balance, not the tax", () => {
    const t = invoiceTotals([{ qty: 1, unit_cents: 200000, taxable: true }], 10.35, 60000);
    expect(t.tax).toBe(20700);
    expect(t.total).toBe(220700);
    expect(t.balance).toBe(160700);
  });
  it("balance never goes below zero", () => {
    expect(invoiceTotals([{ qty: 1, unit_cents: 1000, taxable: 0 }], 10.35, 0, 5000).balance).toBe(0);
  });
  it("fractional quantities (square feet) round per line", () => {
    const t = invoiceTotals([{ qty: 1234, unit_cents: 3.5, taxable: 1 }], 10.1);
    expect(t.subtotal).toBe(4319);
    expect(t.tax).toBe(436);
  });
  it("reads the state's rate lookup answer", () => {
    expect(parseDor("LocationCode=1726 Rate=0.1035 ResultCode=0")).toEqual({ pct: 10.35, code: "1726", exact: true });
    expect(parseDor("LocationCode=1700 Rate=0.101 ResultCode=2")?.exact).toBe(false);
    expect(parseDor("LocationCode=-1 Rate=-1 ResultCode=3")).toBeNull();
    expect(parseDor("garbage")).toBeNull();
  });
  it("splits Seattle addresses", () => {
    expect(splitAddress("5512 22nd Ave NW, Seattle, WA 98107")).toEqual({ street: "5512 22nd Ave NW", city: "Seattle", zip: "98107" });
    expect(splitAddress("no zip here").zip).toBe("");
  });
  it("lookup falls back to null when the state site is down", async () => {
    const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await lookupTax("5512 22nd Ave NW, Seattle, WA 98107", down)).toBeNull();
    const ok = (async () => new Response("LocationCode=1726 Rate=0.1035 ResultCode=0")) as unknown as typeof fetch;
    expect((await lookupTax("5512 22nd Ave NW, Seattle, WA 98107", ok))?.pct).toBe(10.35);
  });
});

describe("plans and quotes", () => {
  it("monthly split adds back up exactly", () => {
    const parts = monthlySplit(181003);
    expect(parts).toHaveLength(12);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(181003);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  });
  it("deposit is a percent of one-time work", () => {
    expect(depositCents(250000, 30)).toBe(75000);
    expect(depositCents(33333, 30)).toBe(10000);
  });
  it("option summary: recurring lines multiply by visits, margin uses crew cost", () => {
    const s = optionSummary([
      { qty: 1, price_cents: 5500, cost_cents: 0, minutes_per_unit: 40, taxable: 1, recurring: "weekly" },
      { qty: 4, price_cents: 9500, cost_cents: 4500, minutes_per_unit: 15, taxable: 1, recurring: null },
    ], () => 30, 4500, 10.35);
    expect(s.perVisitCents).toBe(5500);
    expect(s.oneTimeCents).toBe(38000);
    expect(s.seasonCents).toBe(5500 * 30 + 38000);
    expect(s.crewHours).toBe(21);
    expect(s.costCents).toBe(18000 + 94500);
    expect(s.seasonTaxCents).toBe(taxCents(203000, 10.35));
    expect(s.oneTimeTaxCents).toBe(taxCents(38000, 10.35));
    expect(s.marginPct).toBeCloseTo(44.6, 1);
    expect(belowFloor(s.marginPct, 35)).toBe(false);
    expect(belowFloor(30, 35)).toBe(true);
  });
  it("job profit counts real hours, materials and dump fees", () => {
    expect(jobProfit({ priceCents: 100000, actualMinutes: 480, crewHourCents: 4500, materialsCents: 20000, dumpFeesCents: 5000 })).toEqual({ laborCents: 36000, profitCents: 39000, marginPct: 39 });
  });
  it("renewal: bump when on time, raise more when it takes longer", () => {
    const onTime = renewalSuggestion({ priceCents: 5500, quotedMinutes: 40, actualMinutes: 40, crewHourCents: 4500, targetMarginPct: 35 });
    expect(onTime.suggestedCents).toBe(5700);
    expect(onTime.reason).toMatch(/Yearly/);
    const slow = renewalSuggestion({ priceCents: 5500, quotedMinutes: 40, actualMinutes: 70, crewHourCents: 4500, targetMarginPct: 35 });
    expect(slow.suggestedCents).toBe(8100);
    expect(slow.reason).toBe("Takes longer than quoted");
  });
  it("card fee is off by default and never above 3%", () => {
    expect(cardFeeCents(10000, false)).toBe(0);
    expect(cardFeeCents(10000, true)).toBe(300);
    expect(cardFeeCents(100000, true)).toBe(2930);
  });
});
