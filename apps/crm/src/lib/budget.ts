/**
 * The yearly budget: what the business costs to run, and from that, what every hour and every dollar of material must
 * sell for. Modeled on how the green industry's budgeting tools work (LMN's budget above all): labor with burden and
 * unbillable time, equipment, materials, subcontractors, overhead, then a way of spreading overhead onto the work.
 *
 * All money is whole cents except hourly rates, which are also rounded to whole cents. Pure functions: no database.
 */

export type Staff = { role: string; count: number; hoursPerYear: number; wageCents: number; otHoursPerYear?: number };
export type CostLine = { name: string; yearCents: number };
/** How overhead is spread onto the work. "mors": set markups on materials, equipment and subs; labor carries the rest (recommended). "flh": all of it on labor hours. "sors": one markup on every cost. */
export type Recovery = "mors" | "flh" | "sors";
export type Budget = {
  salesGoalCents: number; profitPct: number;
  burdenPct: number; overtimeFactor: number; unbillablePct: number;
  staff: Staff[]; equipment: CostLine[]; materialsCents: number; subsCents: number; overhead: CostLine[];
  recovery: Recovery; materialsMarkupPct: number; equipmentMarkupPct: number; subsMarkupPct: number;
};

/** A starting budget for a one-truck Seattle crew. Every number is a guess to replace (see GUESSES.md). */
export const STARTER_BUDGET: Budget = {
  salesGoalCents: 140_000_00, profitPct: 12,
  burdenPct: 18, overtimeFactor: 1.5, unbillablePct: 25,
  staff: [{ role: "Owner, in the field", count: 1, hoursPerYear: 1800, wageCents: 3000, otHoursPerYear: 0 }],
  equipment: [{ name: "Truck (payment, insurance, tabs)", yearCents: 6_000_00 }, { name: "Trailer", yearCents: 1_200_00 }, { name: "Mowers and hand tools", yearCents: 3_500_00 }, { name: "Fuel", yearCents: 4_000_00 }, { name: "Repairs and blades", yearCents: 1_800_00 }],
  materialsCents: 18_000_00, subsCents: 0,
  overhead: [{ name: "Business insurance", yearCents: 2_400_00 }, { name: "Phone and software", yearCents: 1_800_00 }, { name: "Marketing", yearCents: 2_400_00 }, { name: "Licenses and bookkeeping", yearCents: 1_500_00 }, { name: "Storage", yearCents: 1_200_00 }, { name: "Owner's pay for office time", yearCents: 12_000_00 }, { name: "Everything else", yearCents: 1_200_00 }],
  recovery: "mors", materialsMarkupPct: 15, equipmentMarkupPct: 25, subsMarkupPct: 10,
};

const num = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/** Makes any saved or typed-in budget safe to compute with: fills gaps from the starter and clamps silly values. */
export function cleanBudget(x: Partial<Budget> | null | undefined): Budget {
  const s = STARTER_BUDGET, b = x ?? {};
  const lines = (v: unknown, fallback: CostLine[]) => (Array.isArray(v) ? v.map((l: any) => ({ name: String(l?.name ?? "").trim().slice(0, 80), yearCents: Math.round(num(l?.yearCents)) })).filter((l) => l.name) : fallback);
  const staff = Array.isArray(b.staff) ? b.staff.map((p: any) => ({ role: String(p?.role ?? "").trim().slice(0, 80), count: num(p?.count, 0, 500), hoursPerYear: num(p?.hoursPerYear, 0, 4000), wageCents: Math.round(num(p?.wageCents, 0, 100_000)), otHoursPerYear: num(p?.otHoursPerYear, 0, 2000) })).filter((p) => p.role && p.count > 0) : s.staff;
  return {
    salesGoalCents: Math.round(num(b.salesGoalCents ?? s.salesGoalCents)), profitPct: num(b.profitPct ?? s.profitPct, 0, 60),
    burdenPct: num(b.burdenPct ?? s.burdenPct, 0, 100), overtimeFactor: num(b.overtimeFactor ?? s.overtimeFactor, 1, 3), unbillablePct: num(b.unbillablePct ?? s.unbillablePct, 0, 80),
    staff, equipment: lines(b.equipment, s.equipment), materialsCents: Math.round(num(b.materialsCents ?? s.materialsCents)), subsCents: Math.round(num(b.subsCents ?? s.subsCents)), overhead: lines(b.overhead, s.overhead),
    recovery: b.recovery === "flh" || b.recovery === "sors" ? b.recovery : "mors",
    materialsMarkupPct: num(b.materialsMarkupPct ?? s.materialsMarkupPct, 0, 300), equipmentMarkupPct: num(b.equipmentMarkupPct ?? s.equipmentMarkupPct, 0, 300), subsMarkupPct: num(b.subsMarkupPct ?? s.subsMarkupPct, 0, 300),
  };
}

/** Wage with burden (payroll taxes, L&I, paid time off) on top. $25.00 at 29% is $32.25. */
export const loadedWageCents = (wageCents: number, burdenPct: number) => Math.round(wageCents * (1 + burdenPct / 100));
/** The price that leaves profitPct of the price as profit. $88 of cost at 12% profit sells for $100. */
export const priceForProfit = (costCents: number, profitPct: number) => Math.round(costCents / (1 - Math.min(profitPct, 95) / 100));

export type Rates = {
  /** Per billable hour of ONE person, in cents. */
  laborCostHourCents: number; equipmentCostHourCents: number; overheadHourCents: number; breakEvenHourCents: number; sellHourCents: number;
  /** Markups in percent that carry overhead (before profit). */
  laborMarkupPct: number; equipmentMarkupPct: number; materialsMarkupPct: number; subsMarkupPct: number;
  profitPct: number; recovery: Recovery;
};

export function computeBudget(input: Partial<Budget>) {
  const b = cleanBudget(input);
  const fieldHours = sum(b.staff.map((p) => p.count * (p.hoursPerYear + (p.otHoursPerYear ?? 0))));
  const wages = Math.round(sum(b.staff.map((p) => p.count * (p.hoursPerYear * p.wageCents + (p.otHoursPerYear ?? 0) * p.wageCents * b.overtimeFactor))));
  const burden = Math.round((wages * b.burdenPct) / 100);
  const labor = wages + burden;
  const billableHours = Math.round(fieldHours * (1 - b.unbillablePct / 100) * 10) / 10;
  const equipment = sum(b.equipment.map((l) => l.yearCents));
  const overhead = sum(b.overhead.map((l) => l.yearCents));
  const direct = labor + equipment + b.materialsCents + b.subsCents;
  const totalCost = direct + overhead;
  const neededSales = priceForProfit(totalCost, b.profitPct);

  // Spread overhead onto the work.
  let laborMk = 0, equipMk = 0, matMk = 0, subMk = 0, overheadHourFlat = 0;
  if (b.recovery === "sors") laborMk = equipMk = matMk = subMk = direct > 0 ? (overhead / direct) * 100 : 0;
  else if (b.recovery === "flh") overheadHourFlat = billableHours > 0 ? overhead / billableHours : 0;
  else {
    matMk = b.materialsMarkupPct; equipMk = b.equipmentMarkupPct; subMk = b.subsMarkupPct;
    const carried = (b.materialsCents * matMk + equipment * equipMk + b.subsCents * subMk) / 100;
    laborMk = labor > 0 ? (Math.max(0, overhead - carried) / labor) * 100 : 0;
  }
  const h = billableHours > 0 ? billableHours : 1;
  const laborHr = labor / h, equipHr = equipment / h;
  const overheadHr = b.recovery === "flh" ? overheadHourFlat : (laborHr * laborMk + equipHr * equipMk) / 100;
  const breakEvenHr = laborHr + equipHr + overheadHr;
  const rates: Rates = {
    laborCostHourCents: Math.round(laborHr), equipmentCostHourCents: Math.round(equipHr), overheadHourCents: Math.round(overheadHr),
    breakEvenHourCents: Math.round(breakEvenHr), sellHourCents: priceForProfit(breakEvenHr, b.profitPct),
    laborMarkupPct: Math.round(laborMk * 10) / 10, equipmentMarkupPct: Math.round(equipMk * 10) / 10, materialsMarkupPct: Math.round(matMk * 10) / 10, subsMarkupPct: Math.round(subMk * 10) / 10,
    profitPct: b.profitPct, recovery: b.recovery,
  };
  const netAtGoal = b.salesGoalCents - totalCost;
  return {
    budget: b, rates,
    fieldHours, billableHours, wagesCents: wages, burdenCents: burden, laborCents: labor, equipmentCents: equipment,
    materialsCents: b.materialsCents, subsCents: b.subsCents, directCents: direct, overheadCents: overhead, totalCostCents: totalCost,
    /** Sales that cover every cost: zero profit. */ breakEvenSalesCents: totalCost,
    /** Sales needed to hit the profit goal with this team and these costs. */ neededSalesCents: neededSales,
    grossProfitAtGoalCents: b.salesGoalCents - direct, netAtGoalCents: netAtGoal, netPctAtGoal: pct(netAtGoal, b.salesGoalCents),
    /** Sales goal minus what this team can actually bill at budget prices. Positive means the goal needs more hours (or higher prices). */
    goalGapCents: b.salesGoalCents - neededSales,
    revenuePerFieldHourCents: fieldHours > 0 ? Math.round(neededSales / fieldHours) : 0,
    share: { laborPct: pct(labor, neededSales), equipmentPct: pct(equipment, neededSales), materialsPct: pct(b.materialsCents, neededSales), subsPct: pct(b.subsCents, neededSales), overheadPct: pct(overhead, neededSales), profitPct: pct(neededSales - totalCost, neededSales) },
  };
}
export type Computed = ReturnType<typeof computeBudget>;

// ---- Pricing a piece of work from the budget, one step at a time

export type PriceStep = { key: "labor" | "equipment" | "materials" | "subs" | "overhead" | "breakEven" | "profit" | "price"; label: string; cents: number; how: string };
const money = (c: number) => `$${(Math.round(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hrs = (m: number) => `${Math.round((m / 60) * 100) / 100} h`;

/**
 * The price for one piece of work, built up the way the budget says: crew time, the equipment that time uses, materials,
 * each one's share of overhead, then profit. crewMinutes is clock time for the whole crew; crewSize is how many people.
 */
export function priceWork(r: Rates, w: { crewMinutes: number; materialCents?: number; subCents?: number; crewSize?: number }) {
  const people = Math.max(1, w.crewSize ?? 1), manHours = (Math.max(0, w.crewMinutes) / 60) * people;
  const mat = Math.max(0, w.materialCents ?? 0), sub = Math.max(0, w.subCents ?? 0);
  const labor = Math.round(manHours * r.laborCostHourCents), equip = Math.round(manHours * r.equipmentCostHourCents);
  const overhead = Math.round(manHours * r.overheadHourCents + (mat * r.materialsMarkupPct + sub * r.subsMarkupPct) / 100);
  const breakEven = labor + equip + mat + sub + overhead;
  const price = priceForProfit(breakEven, r.profitPct);
  const who = people > 1 ? `${hrs(w.crewMinutes)} × ${people} people` : hrs(w.crewMinutes);
  const steps: PriceStep[] = [
    { key: "labor", label: "Crew time", cents: labor, how: `${who} × ${money(r.laborCostHourCents)} an hour (wage, burden and unbillable time)` },
    { key: "equipment", label: "Truck and equipment", cents: equip, how: `${who} × ${money(r.equipmentCostHourCents)} an hour` },
    ...(mat ? [{ key: "materials" as const, label: "Materials", cents: mat, how: "What the materials cost you" }] : []),
    ...(sub ? [{ key: "subs" as const, label: "Subcontractors", cents: sub, how: "What the sub charges you" }] : []),
    { key: "overhead", label: "Share of overhead", cents: overhead, how: r.recovery === "flh" ? `${who} × ${money(r.overheadHourCents)} an hour` : `${r.laborMarkupPct}% on labor, ${r.equipmentMarkupPct}% on equipment${mat ? `, ${r.materialsMarkupPct}% on materials` : ""}${sub ? `, ${r.subsMarkupPct}% on subs` : ""}` },
    { key: "breakEven", label: "Break-even", cents: breakEven, how: "Below this you lose money on the work" },
    { key: "profit", label: `Profit (${r.profitPct}%)`, cents: price - breakEven, how: `${r.profitPct}% of the price is yours to keep` },
    { key: "price", label: "Budget price", cents: price, how: "What to charge, before sales tax" },
  ];
  return { laborCents: labor, equipmentCents: equip, materialCents: mat, subCents: sub, overheadCents: overhead, breakEvenCents: breakEven, profitCents: price - breakEven, priceCents: price, steps };
}

/** How a price you charge compares with the budget: what you keep after every cost, and whether it clears break-even. */
export function judgePrice(priceCents: number, breakEvenCents: number, budgetPriceCents: number) {
  const net = priceCents - breakEvenCents;
  return { netCents: net, netPct: pct(net, priceCents), verdict: priceCents < breakEvenCents ? ("loss" as const) : priceCents < budgetPriceCents * 0.98 ? ("thin" as const) : ("good" as const), gapCents: priceCents - budgetPriceCents };
}

// ---- Health checks: plain-words flags, like the ratio checks in LMN's budget

export type Check = { level: "good" | "watch" | "fix"; title: string; text: string };
/** Typical ranges for a small residential maintenance company. Rules of thumb, not law: marked as guesses in GUESSES.md. */
export const TYPICAL = { laborPct: [25, 40], equipmentPct: [6, 15], overheadPct: [12, 30], profitPct: [10, 100], unbillablePct: [10, 30] } as const;

export function healthChecks(k: Computed): Check[] {
  const out: Check[] = [], b = k.budget, m = (c: number) => money(Math.round(c / 100) * 100).replace(/\.00$/, "");
  if (k.billableHours <= 0) return [{ level: "fix", title: "No field hours yet", text: "Add at least one person in the field so the budget can work out an hourly price." }];
  if (k.goalGapCents > k.neededSalesCents * 0.03) out.push({ level: "fix", title: "Your sales goal is more than this crew can bill", text: `At budget prices this team brings in about ${m(k.neededSalesCents)} a year. Your goal is ${m(b.salesGoalCents)}. Add field hours, cut unbillable time, or lower the goal.` });
  else if (k.goalGapCents < -k.neededSalesCents * 0.03) out.push({ level: "watch", title: "Your sales goal doesn't cover costs plus profit", text: `You need about ${m(k.neededSalesCents)} in sales to pay every cost and keep ${b.profitPct}%. Your goal is ${m(b.salesGoalCents)}, which leaves ${m(k.netAtGoalCents)} (${k.netPctAtGoal}%).` });
  else out.push({ level: "good", title: "Sales goal and crew size line up", text: `This team can bill about ${m(k.neededSalesCents)} a year at budget prices, right at your goal.` });
  const range = (label: string, v: number, [lo, hi]: readonly [number, number], lowText: string, highText: string) => {
    if (v > hi) out.push({ level: "watch", title: `${label} is high (${v}% of sales)`, text: `${highText} Typical is ${lo} to ${hi}%.` });
    else if (v < lo) out.push({ level: "watch", title: `${label} is low (${v}% of sales)`, text: `${lowText} Typical is ${lo} to ${hi}%.` });
  };
  range("Field labor", k.share.laborPct, TYPICAL.laborPct, "Check that every field person and their real wage is in the budget.", "Prices may be too low for what the crew costs, or there's a lot of unbillable time.");
  range("Equipment", k.share.equipmentPct, TYPICAL.equipmentPct, "Check that truck, fuel, repairs and replacing worn-out machines are all in.", "A lot of machine for the sales. Make sure each one earns its keep.");
  range("Overhead", k.share.overheadPct, TYPICAL.overheadPct, "Did you include your own pay for office time, insurance and software?", "Overhead is heavy for the sales. More billable hours would spread it thinner.");
  if (b.unbillablePct > TYPICAL.unbillablePct[1]) out.push({ level: "watch", title: `${b.unbillablePct}% of paid time isn't billable`, text: "Drive time, loading and shop time. Tighter routes bring this down, and every point lowers your hourly price." });
  if (b.profitPct < TYPICAL.profitPct[0]) out.push({ level: "watch", title: `Profit goal is ${b.profitPct}%`, text: "Under 10% leaves little room for a bad month or a broken mower." });
  return out;
}

// ---- Budget against what really happened

export type Actuals = { salesCents: number; fieldHours: number; billableHours: number; materialsCents: number; /** From filed receipts; left out when receipts are off. */ equipmentCents?: number; overheadCents?: number };
/** Compares the year so far with the budget, pro-rated by how much of the year has passed (0 to 1). */
export function budgetVsActual(k: Computed, a: Actuals, yearFraction: number) {
  const f = Math.min(1, Math.max(0, yearFraction));
  const row = (label: string, budget: number, actual: number, higherIsGood: boolean, unit: "money" | "hours") => {
    const diffPct = budget > 0 ? Math.round(((actual - budget) / budget) * 1000) / 10 : 0;
    return { label, budget: Math.round(budget), actual: Math.round(actual), diffPct, good: higherIsGood ? actual >= budget * 0.97 : actual <= budget * 1.03, unit };
  };
  return {
    rows: [
      row("Sales", k.budget.salesGoalCents * f, a.salesCents, true, "money"),
      row("Billable hours", k.billableHours * f, a.billableHours, true, "hours"),
      row("Materials", k.materialsCents * f, a.materialsCents, false, "money"),
      ...(a.equipmentCents != null ? [row("Trucks and equipment", k.equipmentCents * f, a.equipmentCents, false, "money")] : []),
      ...(a.overheadCents != null ? [row("Overhead", k.overheadCents * f, a.overheadCents, false, "money")] : []),
    ],
    salesPerBillableHourCents: a.billableHours > 0 ? Math.round(a.salesCents / a.billableHours) : 0,
    unbillablePct: a.fieldHours > 0 ? Math.round((1 - a.billableHours / a.fieldHours) * 1000) / 10 : null,
  };
}

/** The quick start: six answers make a whole budget (LMN calls this an express budget). The rest comes from the starter. */
export function expressBudget(a: { salesGoalCents: number; people: number; wageCents: number; hoursPerWeek: number; weeksPerYear: number; equipmentYearCents: number; materialsYearCents: number; overheadYearCents: number; profitPct: number }): Budget {
  const s = STARTER_BUDGET;
  return cleanBudget({ ...s, salesGoalCents: a.salesGoalCents, profitPct: a.profitPct,
    staff: [{ role: "Field crew", count: Math.max(1, a.people), hoursPerYear: Math.round(a.hoursPerWeek * a.weeksPerYear), wageCents: a.wageCents, otHoursPerYear: 0 }],
    equipment: [{ name: "Trucks, equipment, fuel and repairs", yearCents: a.equipmentYearCents }], materialsCents: a.materialsYearCents,
    overhead: [{ name: "Overhead (insurance, office, marketing, your office pay)", yearCents: a.overheadYearCents }] });
}
