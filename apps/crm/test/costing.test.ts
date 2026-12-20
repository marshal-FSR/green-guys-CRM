import { describe, expect, it } from "vitest";
import { costResult, learnItem, needsPrompt, splitMinutes } from "../src/lib/costing";
import { STARTER_BUDGET, computeBudget } from "../src/lib/budget";

describe("job costing: time", () => {
  it("shares a visit's minutes across tasks by their estimates, and the parts add back up", () => {
    expect(splitMinutes(100, [30, 60, 10])).toEqual([30, 60, 10]);
    const parts = splitMinutes(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    expect(splitMinutes(47, [0, 0])).toEqual([24, 23]); // no estimates: split evenly
    expect(splitMinutes(50, [])).toEqual([]);
  });
  it("only asks the owner when there's something to ask", () => {
    expect(needsPrompt({ isJob: false, taskCount: 1, clockedTasks: 1, expectedMaterialCents: 0 })).toBe(false); // a timed mow costs itself
    expect(needsPrompt({ isJob: true, taskCount: 1, clockedTasks: 1, expectedMaterialCents: 0 })).toBe(true);
    expect(needsPrompt({ isJob: false, taskCount: 3, clockedTasks: 1, expectedMaterialCents: 0 })).toBe(true);
    expect(needsPrompt({ isJob: false, taskCount: 3, clockedTasks: 3, expectedMaterialCents: 0 })).toBe(false);
  });
});

describe("job costing: how the job came out", () => {
  const r = computeBudget(STARTER_BUDGET).rates;
  it("a job that ran long and under break-even is called a loss, in plain words", () => {
    const x = costResult(r, 4500, { priceCents: 30_000, estMinutes: 180, actualMinutes: 300, estMaterialCents: 5000, actualMaterialCents: 6000 });
    expect(x.hoursDiffPct).toBe(66.7);
    expect(x.materialDiffCents).toBe(1000);
    expect(x.verdict).toBe("loss");
    expect(x.netCents).toBe(30_000 - x.breakEvenCents);
    expect(x.headline).toBe("Took 66.7% longer than estimated. This one lost money.");
  });
  it("a job on time at a fair price hits the profit goal", () => {
    const x = costResult(r, 4500, { priceCents: 40_000, estMinutes: 180, actualMinutes: 185, estMaterialCents: 5000, actualMaterialCents: 5000 });
    expect(x.verdict).toBe("good");
    expect(x.headline).toBe("Time was on the estimate. It hit your profit goal.");
    expect(x.netPct).toBeGreaterThanOrEqual(12);
  });
  it("without a budget it still compares price with crew time and materials", () => {
    const x = costResult(null, 6000, { priceCents: 20_000, estMinutes: 60, actualMinutes: 120, estMaterialCents: 0, actualMaterialCents: 2000, otherCents: 500 });
    expect(x.costCents).toBe(12_000 + 2000 + 500);
    expect(x.netCents).toBe(5500);
  });
});

describe("learning from finished work", () => {
  it("needs three finished jobs before it suggests anything", () => {
    expect(learnItem([{ qty: 1, minutes: 60 }, { qty: 1, minutes: 70 }], 45)).toMatchObject({ n: 2, learned: null, suggest: false });
  });
  it("weights by quantity and suggests when the book is off by 15% or more", () => {
    const l = learnItem([{ qty: 10, minutes: 100 }, { qty: 20, minutes: 260 }, { qty: 5, minutes: 60 }], 10); // 420 min over 35 units = 12 each
    expect(l).toMatchObject({ n: 3, learned: 12, diffPct: 20, suggest: true });
  });
  it("leaves the book alone when it's close", () => {
    expect(learnItem([{ qty: 1, minutes: 46 }, { qty: 1, minutes: 44 }, { qty: 1, minutes: 47 }], 45).suggest).toBe(false);
  });
  it("keeps the precision small per-square-foot times need", () => {
    const l = learnItem([{ qty: 4000, minutes: 30 }, { qty: 3000, minutes: 24 }, { qty: 5000, minutes: 36 }], 0.0065);
    expect(l.learned).toBe(0.0075);
    expect(l.suggest).toBe(true);
  });
  it("ignores empty samples", () => {
    expect(learnItem([{ qty: 0, minutes: 50 }, { qty: 1, minutes: 0 }, { qty: 1, minutes: 30 }], 30).n).toBe(1);
  });
});
