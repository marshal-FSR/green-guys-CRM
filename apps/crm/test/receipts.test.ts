import { describe, expect, it } from "vitest";
import { STARTER_BUDGET, budgetVsActual, computeBudget } from "../src/lib/budget";
import { JOB_CATEGORIES, bucketFor, byCategory, cleanReading, overheadCategories, receiptProblem } from "../src/lib/receipts";

describe("receipts: categories", () => {
  it("offers the owner's own budget lines, minus things nobody gets a receipt for", () => {
    const names = overheadCategories(STARTER_BUDGET).map((c) => c.name);
    for (const n of ["Fuel", "Repairs and blades", "Business insurance", "Marketing", "Meals", "Other overhead"]) expect(names, n).toContain(n);
    expect(names.join("|")).not.toMatch(/Owner's pay|Everything else/);
    expect(new Set(names).size).toBe(names.length);
  });
  it("has a sensible list when there's no budget yet", () => {
    const names = overheadCategories(null).map((c) => c.name);
    expect(names).toContain("Fuel");
    expect(names).toContain("Other overhead");
  });
  it("knows which pile a category lands in", () => {
    const cats = overheadCategories(STARTER_BUDGET);
    expect(bucketFor("Fuel", false, cats)).toBe("equipment");
    expect(bucketFor("Marketing", false, cats)).toBe("overhead");
    expect(bucketFor("Something new", false, cats)).toBe("overhead");
    expect(bucketFor(JOB_CATEGORIES[0], true, cats)).toBe("job");
  });
});

describe("receipts: checks and totals", () => {
  const today = "2026-12-20";
  it("needs a total, a category and a date that isn't in the future", () => {
    expect(receiptProblem({ amountCents: null, category: "Fuel", date: today }, today)).toMatch(/total/);
    expect(receiptProblem({ amountCents: 0, category: "Fuel", date: today }, today)).toMatch(/total/);
    expect(receiptProblem({ amountCents: 6000_000_00, category: "Fuel", date: today }, today)).toMatch(/too big/);
    expect(receiptProblem({ amountCents: 4210, category: "", date: today }, today)).toMatch(/category/);
    expect(receiptProblem({ amountCents: 4210, category: "Fuel", date: "2026-12-21" }, today)).toMatch(/future/);
    expect(receiptProblem({ amountCents: 4210, category: "Fuel", date: today }, today)).toBeNull();
  });
  it("adds up filed receipts by category, biggest first, in whole cents", () => {
    const sums = byCategory([
      { amount_cents: 1999, bucket: "equipment", category: "Fuel", status: "filed" }, { amount_cents: 3001, bucket: "equipment", category: "Fuel", status: "filed" },
      { amount_cents: 12000, bucket: "job", category: "Materials", status: "filed" }, { amount_cents: 99999, bucket: null, category: null, status: "new" }, { amount_cents: null, bucket: "overhead", category: "Meals", status: "filed" },
    ]);
    expect(sums).toEqual([{ category: "Materials", bucket: "job", cents: 12000, count: 1 }, { category: "Fuel", bucket: "equipment", cents: 5000, count: 2 }]);
  });
  it("the budget compares equipment and overhead receipts with the year so far", () => {
    const k = computeBudget(STARTER_BUDGET);
    const without = budgetVsActual(k, { salesCents: 0, fieldHours: 0, billableHours: 0, materialsCents: 0 }, 0.5).rows.map((r) => r.label);
    expect(without).toEqual(["Sales", "Billable hours", "Materials"]);
    const rows = budgetVsActual(k, { salesCents: 0, fieldHours: 0, billableHours: 0, materialsCents: 0, equipmentCents: 9_000_00, overheadCents: 5_000_00 }, 0.5).rows;
    const eq = rows.find((r) => r.label === "Trucks and equipment")!, oh = rows.find((r) => r.label === "Overhead")!;
    expect(eq.budget).toBe(8_250_00); expect(eq.good).toBe(false); // spent 9,000 against 8,250 budgeted to date
    expect(oh.budget).toBe(11_250_00); expect(oh.good).toBe(true);
  });
});

describe("receipts: what was read off a photo", () => {
  const today = "2026-12-20", allowed = ["Fuel", "Materials"];
  it("keeps a clean reading", () => {
    expect(cleanReading({ vendor: " Shell ", total: 68.4, date: "2026-12-18", category: "fuel" }, today, allowed)).toEqual({ vendor: "Shell", amountCents: 6840, date: "2026-12-18", category: "Fuel" });
  });
  it("drops anything doubtful so the owner types it instead", () => {
    expect(cleanReading({ vendor: "", total: -5, date: "12/18/2026", category: "Groceries" }, today, allowed)).toEqual({ vendor: null, amountCents: null, date: null, category: null });
    expect(cleanReading({ total: "68.40", date: "2027-01-01" }, today, allowed)).toMatchObject({ amountCents: null, date: null });
    expect(cleanReading(null, today, allowed)).toEqual({ vendor: null, amountCents: null, date: null, category: null });
    expect(cleanReading({ total: 900000 }, today, allowed).amountCents).toBeNull();
  });
});
