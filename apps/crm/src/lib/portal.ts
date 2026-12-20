/**
 * The customer page's thinking, kept as plain functions so they can be tested:
 * what an upgrade would cost at this property, what's worth offering this time of year,
 * the calendar file for the customer's phone, the little month calendar, and the "to do" list.
 */
import { fmt } from "./money";

export type PortalItem = { id: number; name: string; category: string | null; unit: string; price_cents: number; measure: string | null; blurb?: string | null; recurring_default?: string | null };
export type Measured = { lawn_sqft?: number; beds_sqft?: number; hardscape_sqft?: number; hedge_ft?: number };

const measuredQty = (measure: string | null, p: Measured | null | undefined) =>
  !p ? 0 : measure === "lawn" ? p.lawn_sqft ?? 0 : measure === "beds" ? p.beds_sqft ?? 0 : measure === "hardscape" ? p.hardscape_sqft ?? 0 : measure === "hedge" ? p.hedge_ft ?? 0 : 0;

/**
 * What to show a customer for one price-book item. When the property is measured the price is worked out for their yard
 * (rounded to the dollar, never below one visit's worth); otherwise it's the unit price ("From $65 per shrub").
 * Always an estimate: the owner confirms with a quote before anything is charged.
 */
export function upgradeEstimate(item: PortalItem, prop?: Measured | null): { cents: number; forYard: boolean; text: string } {
  const qty = measuredQty(item.measure, prop);
  if (item.measure && qty > 0) {
    const cents = Math.max(100, Math.round((qty * item.price_cents) / 100) * 100);
    return { cents, forYard: true, text: `About ${fmt(cents)} for your yard` };
  }
  const unit = item.unit.replace(/^per /, "");
  const cents = Math.round(item.price_cents);
  if (item.unit === "per visit") return { cents, forYard: false, text: `${fmt(cents)} per visit` };
  if (item.unit === "per sq ft") return { cents, forYard: false, text: "Priced by the size of your yard" };
  return { cents, forYard: false, text: `From ${fmt(cents)} per ${unit}` };
}

/** Short plain-words descriptions for the starter price book. The owner can write his own on the Price book page. */
const BLURBS: [RegExp, string][] = [
  [/aerat/i, "Pulls small plugs so water and air reach the roots. Best in early fall."],
  [/overseed/i, "Fresh seed to thicken thin or patchy lawn. Pairs well with aeration."],
  [/moss/i, "Knocks back moss so grass can fill in. A Seattle classic."],
  [/fertiliz/i, "Slow-release feeding for a greener, thicker lawn."],
  [/mulch/i, "Fresh bark in the beds: fewer weeds, holds water, looks sharp."],
  [/compost/i, "A layer of compost to feed tired beds and lawn."],
  [/spade edge|edging/i, "A crisp cut edge between lawn and beds."],
  [/hedge/i, "Hedges shaped and tidied, clippings hauled away."],
  [/shrub prun/i, "Shrubs pruned for shape and health."],
  [/tree prun/i, "Small trees thinned and shaped (under 15 feet)."],
  [/spring clean/i, "Winter debris out, beds tidied, first cut ready."],
  [/leaf/i, "Leaves cleared from lawn and beds and hauled away."],
  [/blackberry|ivy/i, "Blackberry and ivy cut out and removed."],
  [/haul/i, "We load and haul your yard waste. Dump fee included."],
  [/start-up/i, "Sprinklers turned on, checked and adjusted for the season."],
  [/blow-out/i, "Sprinkler lines blown out so they don't freeze and crack."],
  [/pressure wash/i, "Patio and walks cleaned of moss and grime."],
  [/paver/i, "A new paver patio, built to last."],
  [/sod/i, "New lawn the same day, rolled out and watered in."],
  [/perennial|shrub/i, "New plants picked for Seattle, planted and watered in."],
  [/weed/i, "Beds weeded and kept tidy through the season."],
  [/winter/i, "A monthly look-in through winter with a leaf blow."],
  [/mow/i, "Mowed, edged and blown clean every visit."],
];
export const blurbFor = (item: { name: string; blurb?: string | null }) => item.blurb?.trim() || BLURBS.find(([re]) => re.test(item.name))?.[1] || "";

/** What's worth doing in each month in Seattle (1 = January). Used for "Good this time of year". */
const SEASON: Record<number, RegExp> = {
  1: /tree prun|shrub prun|blackberry|ivy|mulch/i, 2: /tree prun|shrub prun|moss|spring clean|mulch/i,
  3: /spring clean|moss|mulch|fertiliz|spade edge|start-up/i, 4: /mulch|fertiliz|start-up|spade edge|perennial|moss/i,
  5: /weed|perennial|shrub|pressure wash|start-up|compost/i, 6: /hedge|weed|pressure wash|shrub prun/i,
  7: /hedge|shrub prun|pressure wash|weed/i, 8: /hedge|pressure wash|aerat|overseed/i,
  9: /aerat|overseed|fertiliz|sod|compost/i, 10: /leaf|aerat|overseed|blow-out|moss/i,
  11: /leaf|blow-out|haul|winter/i, 12: /leaf|tree prun|blackberry|ivy|winter|mulch/i,
};
export function seasonalPicks<T extends { name: string }>(month: number, items: T[], max = 3): T[] {
  const re = SEASON[month];
  return re ? items.filter((i) => re.test(i.name)).slice(0, max) : [];
}

// ---- Calendar file (.ics) so visits show up in the customer's phone calendar

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
const compact = (date: string) => date.replace(/-/g, "");
function dayAfter(date: string) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }

/** All-day events (we promise a day, not a time). One event per visit; the id is stable so moved visits update in place. */
export function icsFeed(visits: { id: number; date: string; title: string; address?: string | null }[], brandName: string, host: string, stamp = new Date()): string {
  const ts = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${icsText(brandName)}//Visits//EN`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(brandName)} visits`];
  for (const v of visits) {
    lines.push("BEGIN:VEVENT", `UID:visit-${v.id}@${host}`, `DTSTAMP:${ts}`, `DTSTART;VALUE=DATE:${compact(v.date)}`, `DTEND;VALUE=DATE:${compact(dayAfter(v.date))}`,
      `SUMMARY:${icsText(`${brandName}: ${v.title}`)}`);
    if (v.address) lines.push(`LOCATION:${icsText(v.address)}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

/** Weeks of a month for the little calendar: each week is 7 cells, Sunday first; null pads the ends. */
export function monthGrid(ym: string): (string | null)[][] {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(first.getUTCDay()).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** A customer may ask to move a visit to a day from tomorrow up to 60 days out. Returns why not, or null when fine. */
export function moveProblem(today: string, visitDate: string, wanted: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wanted) || Number.isNaN(Date.parse(`${wanted}T12:00:00Z`))) return "Please pick a day.";
  if (wanted <= today) return "Please pick a day after today.";
  if (wanted === visitDate) return "That's the day it's already on.";
  const limit = new Date(`${today}T12:00:00Z`); limit.setUTCDate(limit.getUTCDate() + 60);
  if (wanted > limit.toISOString().slice(0, 10)) return "Please pick a day in the next 60 days.";
  return null;
}

/** The "to do" list at the top of the customer page: only things that need the customer. Most urgent first. */
export type Todo = { kind: "pay" | "sign" | "renew" | "addon"; label: string; href: string; cta: string };
export function todoList(t: string, x: { invoices: { id: number; number: string; balance: number; overdue: boolean }[]; quotes: { id: number; title: string; kind: string }[] }): Todo[] {
  const out: Todo[] = [];
  for (const i of [...x.invoices].sort((a, b) => Number(b.overdue) - Number(a.overdue))) if (i.balance > 0) out.push({ kind: "pay", label: `Invoice ${i.number}${i.overdue ? " is past due" : ""}`, href: `/c/${t}/invoice/${i.id}`, cta: `Pay ${fmt(i.balance)}` });
  for (const q of x.quotes) {
    if (q.kind === "renewal") out.push({ kind: "renew", label: "Next season's plan is ready", href: `/c/${t}/quote/${q.id}`, cta: "Review" });
    else if (q.kind === "addon") out.push({ kind: "addon", label: `Suggested: ${q.title}`, href: `/c/${t}/quote/${q.id}`, cta: "See price" });
    else out.push({ kind: "sign", label: q.title, href: `/c/${t}/quote/${q.id}`, cta: "Review and sign" });
  }
  return out;
}

/** "Weekly in spring and summer" style line for a plan, from visits done and visits still to come this year. */
export function planProgress(done: number, left: number): string {
  const total = done + left;
  if (!total) return "No visits on the calendar yet.";
  return left ? `${done} of ${total} visits done this year, ${left} to go.` : `All ${total} visits done this year.`;
}
