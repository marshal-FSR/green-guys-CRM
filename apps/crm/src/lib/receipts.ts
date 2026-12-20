/**
 * Receipts, the basic bookkeeping: every receipt is either for a job or for running the business (overhead), and has a
 * category. Job receipts count against that job's profit; overhead receipts are compared with the budget.
 * Pure helpers here; pages are in routes/receipts.ts.
 */
import type { Budget } from "./budget";

export type Bucket = "job" | "equipment" | "overhead";
export type Category = { name: string; bucket: Bucket };

export const JOB_CATEGORIES = ["Materials", "Plants", "Dump fee", "Equipment rental", "Subcontractor", "Other job cost"];
const DEFAULT_OVERHEAD: Category[] = [
  { name: "Fuel", bucket: "equipment" }, { name: "Truck and trailer", bucket: "equipment" }, { name: "Mowers and hand tools", bucket: "equipment" }, { name: "Repairs and blades", bucket: "equipment" },
  { name: "Business insurance", bucket: "overhead" }, { name: "Phone and software", bucket: "overhead" }, { name: "Marketing", bucket: "overhead" }, { name: "Licenses and bookkeeping", bucket: "overhead" }, { name: "Storage", bucket: "overhead" },
];
const ALWAYS: Category[] = [{ name: "Meals", bucket: "overhead" }, { name: "Office supplies", bucket: "overhead" }, { name: "Other overhead", bucket: "overhead" }];
/** Lines in a budget that aren't things you get a receipt for. */
const NOT_RECEIPTS = /owner'?s pay|office time|everything else/i;

/** The overhead categories offered: the lines of the owner's own budget when there is one, so receipts and budget match. */
export function overheadCategories(b: Budget | null): Category[] {
  const fromBudget: Category[] = b ? [...b.equipment.map((l) => ({ name: l.name, bucket: "equipment" as const })), ...b.overhead.map((l) => ({ name: l.name, bucket: "overhead" as const }))].filter((c) => c.name.trim() && !NOT_RECEIPTS.test(c.name)) : [];
  const base = fromBudget.length ? fromBudget : DEFAULT_OVERHEAD;
  const seen = new Set<string>();
  return [...base, ...ALWAYS].filter((c) => { const k = c.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Where a category lands. Anything not recognized under overhead counts as overhead. */
export function bucketFor(category: string, isJob: boolean, cats: Category[]): Bucket {
  if (isJob) return "job";
  return cats.find((c) => c.name.toLowerCase() === category.trim().toLowerCase())?.bucket ?? "overhead";
}

export type ReceiptRow = { amount_cents: number | null; bucket: string | null; category: string | null; status: string };
/** Totals by category for a list of filed receipts, biggest first. */
export function byCategory(rows: ReceiptRow[]): { category: string; bucket: string; cents: number; count: number }[] {
  const m = new Map<string, { category: string; bucket: string; cents: number; count: number }>();
  for (const r of rows) {
    if (r.status !== "filed" || !r.amount_cents) continue;
    const k = `${r.bucket}|${r.category}`, cur = m.get(k) ?? { category: r.category ?? "Other", bucket: r.bucket ?? "overhead", cents: 0, count: 0 };
    cur.cents += r.amount_cents; cur.count++; m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => b.cents - a.cents);
}

/** Checks what was typed before a receipt is filed. Returns a plain-words problem, or null when it's fine. */
export function receiptProblem(x: { amountCents: number | null; category: string; date: string }, today: string): string | null {
  if (x.amountCents == null || x.amountCents <= 0) return "Type the total on the receipt first.";
  if (x.amountCents > 50_000_00) return "That total looks too big. Check the amount.";
  if (!x.category.trim()) return "Pick a category.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return "Pick the date on the receipt.";
  if (x.date > today) return "That date is in the future. Check the date.";
  return null;
}

/** Makes sense of what Claude read off a receipt photo. Anything doubtful is dropped so the owner types it instead. */
export function cleanReading(raw: unknown, today: string, allowed: string[]): { vendor: string | null; amountCents: number | null; date: string | null; category: string | null } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const total = typeof o.total === "number" ? o.total : Number.NaN;
  const amountCents = Number.isFinite(total) && total > 0 && total <= 50_000 ? Math.round(total * 100) : null;
  const date = typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date) && o.date <= today && o.date >= `${Number(today.slice(0, 4)) - 2}-01-01` ? o.date : null;
  const vendor = typeof o.vendor === "string" && o.vendor.trim() ? o.vendor.trim().slice(0, 80) : null;
  const cat = typeof o.category === "string" ? allowed.find((a) => a.toLowerCase() === (o.category as string).trim().toLowerCase()) ?? null : null;
  return { vendor, amountCents, date, category: cat };
}
