/**
 * The feature registry: one list, in code, of every switch on the Features page.
 * Each feature owns its pages, home cards and automations. Turning one off hides its pages, menu items, cards and
 * automations; its data stays. test/features.test.ts fails if any page isn't owned by a feature.
 */

export type FeatureDef = {
  key: string; name: string; group: string; description: string;
  pages: string[]; // route patterns: "/quotes/*" covers everything under /quotes
  cards?: string[]; automations?: string[]; dependsOn?: string[];
  needs?: string; needsEnv?: string[]; defaultOn: boolean; locked?: boolean;
};

export const GROUPS = [
  "Basics (always on)",
  "1. Recurring service (the core)",
  "2. Property",
  "3. Selling",
  "4. Jobs (one-time work)",
  "5. Money",
  "6. Customer page",
  "7. Make it yours",
  "8. Built but off until he needs it",
];
const [BASICS, RECUR, PROP, SELL, JOBS, MONEY, CPAGE, MINE, LATER] = GROUPS;

export const FEATURES: FeatureDef[] = [
  // Basics: the app itself. These can't be turned off.
  { key: "core", group: BASICS, name: "Sign in, Today and search", description: "The login, the Today page and search.", defaultOn: true, locked: true,
    pages: ["/login", "/logout", "/", "/search", "/static/*", "/robots.txt", "/sw.js", "/manifest.webmanifest", "/photo/*", "/demo/*", "/health"] },
  { key: "customers", group: BASICS, name: "Customers", description: "Customer list, records, contacts, notes, timelines and the customer link.", defaultOn: true, locked: true,
    pages: ["/customers", "/customers/*", "/views/*"] },
  { key: "schedule", group: BASICS, name: "Schedule and visits", description: "Day, week, month and map views; the visit screen with Start / Finish.", defaultOn: true, locked: true,
    pages: ["/schedule", "/schedule/day", "/schedule/week", "/schedule/month", "/schedule/map", "/schedule/move", "/schedule/reorder", "/schedule/reorder-day", "/schedule/accept-proposed", "/visits/*"], cards: ["today_route", "week_hours"] },
  { key: "messages", group: BASICS, name: "Messages", description: "Outbox and inbox. Everything the CRM would send, with preview. Templates and quiet hours.", defaultOn: true, locked: true,
    pages: ["/messages", "/messages/*"] },
  { key: "settings", group: BASICS, name: "Settings", description: "Business, contract terms, connections and data.", defaultOn: true, locked: true,
    pages: ["/settings", "/settings/business", "/settings/business/*", "/settings/contract", "/settings/contract/*", "/settings/connections", "/settings/data", "/settings/data/*"] },

  // 1. Recurring service
  { key: "service_plans", group: RECUR, name: "Service plans", description: "Weekly / every 2 weeks / monthly, with a season (Seattle default: weekly mid-March to October, every 2 weeks in November, monthly winter check). Frequency can change by month.", defaultOn: true,
    pages: ["/plans", "/plans/*"], automations: ["Adds each plan's visits to the schedule"] },
  { key: "flat_monthly", group: RECUR, name: "Per-visit or flat monthly billing", description: "Bill each visit, or an even monthly amount (season total / 12) so winter still brings in money. Picked per customer.", defaultOn: true, dependsOn: ["service_plans", "invoices"],
    pages: [], automations: ["Monthly roll-up invoices on the 1st (as drafts he approves)"] },
  { key: "skips", group: RECUR, name: "Skip, pause and vacation holds", description: "One tap skips a visit or pauses a plan. Billing follows; the route closes the gap. Customers can ask from their page.", defaultOn: true, dependsOn: ["service_plans"],
    pages: ["/skips", "/skips/*", "/c/:token/skip"] },
  { key: "route_days", group: RECUR, name: "Route days", description: "Each recurring property has a home weekday; nearby properties share a day. New customers get a suggested day.", defaultOn: true, dependsOn: ["service_plans"], pages: [] },
  { key: "plan_week", group: RECUR, name: "Plan my week + route order", description: "Groups the week into tight zones, orders stops, flags overbooking. He taps Accept.", defaultOn: true,
    pages: ["/schedule/plan", "/schedule/plan/*", "/route", "/route/*"] },
  { key: "rain_check", group: RECUR, name: "Rain check", description: "Nightly forecast check. Rainy days get a proposed reshuffle (mowing moves, other work stays).", defaultOn: true,
    pages: ["/schedule/rain", "/schedule/rain/*"], cards: ["weather"], automations: ["Nightly forecast check"] },
  { key: "time_learning", group: RECUR, name: "Time on site learning", description: "Real minutes per property replace the estimate after 3 timed visits.", defaultOn: true, pages: [] },
  { key: "renewals", group: RECUR, name: "Renewals and price increases", description: "Each winter: real vs quoted time per plan, a suggested price, and one-tap renewals he approves.", defaultOn: true, dependsOn: ["service_plans"],
    pages: ["/renewals", "/renewals/*", "/c/:token/renew", "/c/:token/renew/*"] },

  // 2. Property
  { key: "property_record", group: PROP, name: "Property record", description: "Gate code, dog, parking, irrigation, areas not to mow, customer preferences. Shown at the top of every visit.", defaultOn: true, locked: true,
    pages: ["/properties/:id", "/properties/:id/edit", "/properties/:id/tax", "/properties/new"] },
  { key: "map_measuring", group: PROP, name: "Map measuring", description: "Draw lawn, beds, hedges and hardscape on the satellite map; square and linear feet feed the quote.", defaultOn: true,
    pages: ["/properties/:id/map", "/properties/:id/areas"] },
  { key: "photos", group: PROP, name: "Before/after photos", description: "Per visit, shown to the customer. Also proof the work was done.", defaultOn: true,
    pages: ["/properties/:id/photos"] },
  { key: "plant_notes", group: PROP, name: "Plant and material notes", description: "What was planted where and when (for plant warranty questions).", defaultOn: false,
    pages: ["/properties/:id/plants", "/properties/:id/plants/*"] },

  // 3. Selling
  { key: "quotes", group: SELL, name: "Quotes with 3 options", description: "Good / better / best, one-time and recurring lines together. Includes the price book.", defaultOn: true,
    pages: ["/quotes", "/quotes/*", "/price-book", "/price-book/*", "/c/:token/quote/:id"], cards: ["quotes_waiting"] },
  { key: "enhancements", group: SELL, name: "Enhancements", description: "One-tap add-on quotes for existing customers (Found extra work). Small add-ons skip the full contract.", defaultOn: true, dependsOn: ["quotes"],
    pages: ["/enhancements", "/enhancements/*", "/c/:token/addon/*"] },
  { key: "offers", group: SELL, name: "Seasonal offers", description: "Pre-built offers for the Seattle year. Drafts each offer to customers who don't have it; he approves the send.", defaultOn: false, dependsOn: ["quotes"], needs: "Needs email or text sending to reach customers",
    pages: ["/offers", "/offers/*"] },
  { key: "signing", group: SELL, name: "Built-in signing, change orders", description: "Customers sign on their phone with a code. Locked PDF + certificate. Changes become change orders.", defaultOn: true, dependsOn: ["quotes"],
    pages: ["/c/:token/quote/:id/*", "/c/:token/doc/:id", "/c/:token/doc/:id/*", "/verify/:sigId", "/verify/:sigId/*", "/docs/*", "/sign-now/*"] },
  { key: "pipeline", group: SELL, name: "Pipeline", description: "Board for new customers and bigger install jobs. Cards that sit too long turn amber.", defaultOn: true,
    pages: ["/pipeline", "/pipeline/*"] },
  { key: "requests", group: SELL, name: "Work requests + public form", description: "Requests from customer pages and the public form on his website. One tap turns one into a customer + quote.", defaultOn: true,
    pages: ["/requests", "/requests/*", "/request", "/request/*", "/c/:token/request"], cards: ["new_requests"] },

  // 4. Jobs
  { key: "jobs", group: JOBS, name: "One-time jobs", description: "Cleanups, mulch, planting, small hardscape: days on the schedule, materials list, deposit, final invoice.", defaultOn: true,
    pages: ["/jobs", "/jobs/*"] },
  { key: "materials", group: JOBS, name: "Materials and dump fees", description: "The quote's materials become his shopping list; log what was used and dump fees so profit is real.", defaultOn: true, dependsOn: ["jobs"], pages: [] },
  { key: "job_costing", group: JOBS, name: "Clock in to tasks and job costing", description: "The crew taps the line item they're working on. When the work is done you answer two questions, see estimate against actual, and the CRM learns better times for your price book.", defaultOn: true,
    pages: ["/visits/:id/clock", "/visits/:id/costing", "/costing", "/costing/*", "/learned", "/learned/*"], cards: ["costing_waiting"] },
  { key: "job_profit", group: JOBS, name: "Job profit", description: "Price minus real hours, materials and dump fees, per job and per recurring customer.", defaultOn: true, dependsOn: ["jobs"], pages: [] },

  // 5. Money
  { key: "invoices", group: MONEY, name: "Invoices", description: "Per visit, monthly roll-up, deposit + final. Bulk send and remind.", defaultOn: true,
    pages: ["/invoices", "/invoices/*", "/c/:token/invoice/:id", "/c/:token/invoice/:id/*", "/c/:token/billing"], cards: ["money_due"], automations: ["Overdue reminders (drafted)"] },
  { key: "payments", group: MONEY, name: "Online payments (Stripe)", description: "Card and US bank payments on Stripe's page; the CRM never sees card numbers.", defaultOn: true, dependsOn: ["invoices"], needs: "Needs Stripe keys (until then: clearly marked test payments)",
    pages: ["/payments", "/payments/*", "/stripe/webhook", "/c/:token/pay/*"] },
  { key: "autopay", group: MONEY, name: "Autopay", description: "Card or bank on file, charged when he approves each visit or monthly invoice. Failures alert him and send a retry link.", defaultOn: true, dependsOn: ["payments"],
    pages: ["/c/:token/autopay", "/c/:token/autopay/*"] },
  { key: "wa_tax", group: MONEY, name: "Washington sales tax", description: "Landscaping is a taxable retail sale in Washington, at the rate where the work is done. Looked up by address.", defaultOn: true, pages: [] },
  { key: "budget", group: MONEY, name: "Budget and budget pricing", description: "A yearly budget (crew, equipment, materials, overhead, profit goal) that works out your hourly price and checks every quote and price against it, step by step.", defaultOn: true,
    pages: ["/budget", "/budget/*", "/quotes/:id/pricing", "/quotes/:id/pricing/*"] },
  { key: "reports", group: MONEY, name: "Reports", description: "Revenue, signed vs quoted, monthly recurring revenue, where he under-quotes, margins, unpaid total.", defaultOn: true,
    pages: ["/reports", "/reports/*"], cards: ["insights"] },
  { key: "receipts", group: MONEY, name: "Receipts and basic bookkeeping", description: "Snap a photo of a receipt, say if it's for a job or for running the business, and pick a category. Job receipts count against that job's profit; overhead is compared with your budget. Download the year for your bookkeeper.", defaultOn: true,
    pages: ["/receipts", "/receipts/*"] },
  { key: "ask_claude", group: MONEY, name: "Ask Claude", description: "Ask a question in plain words and get advice based on your own numbers: budget, prices, real time on site and job costing. It reads totals, never customer names or contact details, and it only suggests.", defaultOn: true, needs: "Needs a Claude key from Anthropic", needsEnv: ["ANTHROPIC_API_KEY"], dependsOn: ["reports"],
    pages: ["/ask", "/ask/*"] },

  // 6. Customer page
  { key: "customer_page", group: CPAGE, name: "Customer page", description: "Private link (no password): see, sign, pay, autopay, photos, request work, ask to skip.", defaultOn: true,
    pages: ["/c/:token", "/c/:token/visit/:id", "/c/:token/receipt/:id"] },
  { key: "portal_schedule", group: CPAGE, name: "Customer schedule and calendar", description: "Customers see every upcoming visit on a calendar, add them to their phone calendar, and ask to move a visit (you approve).", defaultOn: true, dependsOn: ["customer_page"],
    pages: ["/c/:token/schedule", "/c/:token/calendar.ics", "/c/:token/move"] },
  { key: "portal_upgrades", group: CPAGE, name: "Upgrades menu", description: "Customers browse your services with a price worked out for their yard and tap to ask for one. It lands in your work requests; you send the quote.", defaultOn: true, dependsOn: ["customer_page", "requests"],
    pages: ["/c/:token/services", "/c/:token/services/*"] },
  { key: "portal_account", group: CPAGE, name: "Customers update their own details", description: "Phone, email, gate code, pets, parking and notes for the crew, changed by the customer on their page.", defaultOn: true, dependsOn: ["customer_page"],
    pages: ["/c/:token/account", "/c/:token/account/*"] },
  { key: "portal_feedback", group: CPAGE, name: "Thumbs up or down on visits", description: "After each visit the customer can say it looked great or report a problem. Problems land in your work requests.", defaultOn: true, dependsOn: ["customer_page"],
    pages: ["/c/:token/visit/:id/feedback"] },

  // 7. Make it yours
  { key: "features", group: MINE, name: "Feature switches", description: "This page.", defaultOn: true, locked: true, pages: ["/settings/features", "/settings/features/*"] },
  { key: "customize", group: MINE, name: "Customize", description: "Rename anything, reorder and hide menu items, choose home cards, custom fields, pipeline stages.", defaultOn: true,
    pages: ["/settings/customize", "/settings/customize/*"] },
  { key: "saved_views", group: MINE, name: "Saved views", description: "Save a list's search, filters and sort as a one-tap view.", defaultOn: true, pages: [] },
  { key: "brand", group: MINE, name: "Brand", description: "Logo, colors, business name and contact details, L&I registration number.", defaultOn: true,
    pages: ["/settings/brand", "/settings/brand/*", "/brand/*"] },
  { key: "backups", group: MINE, name: "Nightly backups", description: "A copy of everything saved every night.", defaultOn: true, pages: [], automations: ["Nightly backup"] },

  // 8. Built but off
  { key: "email", group: LATER, name: "Email sending", description: "Sends emails for real. Until then messages wait in the outbox.", defaultOn: false, needs: "Needs an email sender (Resend) with his domain", needsEnv: ["RESEND_API_KEY", "EMAIL_FROM"], pages: [] },
  { key: "sms", group: LATER, name: "Text messages", description: "Sends texts for real. Until then texts wait in the outbox.", defaultOn: false, needs: "Needs a Twilio number", needsEnv: ["TWILIO_SID", "TWILIO_TOKEN", "TWILIO_FROM"], pages: [] },
  { key: "chemical_log", group: LATER, name: "Chemical application log", description: "Only if he sprays or fertilizes. Product, rate, area, weather, date and WSDA license # per application.", defaultOn: false, needs: "Washington requires a WSDA license to apply pesticides commercially",
    pages: ["/chemicals", "/chemicals/*"] },
  { key: "irrigation", group: LATER, name: "Irrigation start-up / blow-out", description: "Twice-a-year batch scheduling for customers with sprinklers.", defaultOn: false, pages: ["/irrigation", "/irrigation/*"] },
  { key: "reviews", group: LATER, name: "Review requests, referral tracking", description: "Asks for a review after a job is paid; tracks who referred whom.", defaultOn: false, dependsOn: ["invoices"], pages: ["/referrals", "/referrals/*", "/c/:token/refer"] },
  { key: "equipment", group: LATER, name: "Equipment log", description: "Mower, blade and oil hours with service reminders.", defaultOn: false, pages: ["/equipment", "/equipment/*"] },
  { key: "inventory", group: LATER, name: "Materials inventory", description: "Only worth it with a shop or yard.", defaultOn: false, pages: ["/inventory", "/inventory/*"] },
  { key: "staff", group: LATER, name: "Staff logins and timesheets", description: "For when he hires: a crew member sees their own day, never prices.", defaultOn: false, pages: ["/settings/staff", "/settings/staff/*", "/crew", "/crew/*"] },
  { key: "multi_crew", group: LATER, name: "Multi-crew routing (Google)", description: "Plan my week already splits work across crews (Business settings, Crews). This adds Google's Route Optimization for bigger fleets; it needs a Google Cloud project and is not connected yet.", defaultOn: false, needs: "Needs a Google Cloud key", needsEnv: ["GOOGLE_ROUTES_KEY"], dependsOn: ["plan_week"], pages: [] },
  { key: "snow", group: LATER, name: "Snow and ice mode", description: "Rare in Seattle: a quick list of who gets sidewalks salted.", defaultOn: false, pages: ["/snow", "/snow/*"] },
  { key: "spanish", group: LATER, name: "Spanish customer pages", description: "Customer pages in Spanish when the customer prefers it.", defaultOn: false, pages: [] },
  { key: "quickbooks", group: LATER, name: "QuickBooks export", description: "Invoices and payments as a QuickBooks-ready file.", defaultOn: false, pages: ["/quickbooks", "/quickbooks/*"] },
  { key: "two_step", group: LATER, name: "Two-step login", description: "A 6-digit code on top of the password.", defaultOn: false, pages: ["/login/code"] },
  { key: "card_fee", group: LATER, name: "Card fee pass-through", description: "Adds the card processing fee (capped at 3%) to card payments. Bank payments never have a fee.", defaultOn: false, dependsOn: ["payments"], pages: [] },
];

export const FEATURE = Object.fromEntries(FEATURES.map((f) => [f.key, f])) as Record<string, FeatureDef>;

export const PRESETS: Record<string, { name: string; on: string[] }> = {
  starting: {
    name: "Just starting",
    on: ["service_plans", "flat_monthly", "skips", "route_days", "plan_week", "rain_check", "time_learning", "map_measuring", "photos", "quotes", "signing", "requests", "jobs", "materials", "invoices", "payments", "autopay", "wa_tax", "customer_page", "portal_schedule", "portal_upgrades", "portal_account", "portal_feedback", "customize", "brand", "backups"],
  },
  everything: { name: "Everything", on: FEATURES.map((f) => f.key) },
};

/** A route pattern as a regular expression. ":x" is one path part, "*" is anything. */
export function patternRe(p: string): RegExp {
  const esc = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/:[A-Za-z]+/g, "[^/]+");
  return new RegExp("^" + esc.replace(/\/\*$/, "\u0000").replace(/\*/g, ".*").replace("\u0000", "(/.*)?") + "$");
}
const COMPILED = FEATURES.flatMap((f) => f.pages.map((p) => ({ f, p, re: patternRe(p), spec: p.replace(/\*$/, "").length })));

/** Which feature owns a path. The most specific pattern wins ("/c/:token/quote/:id/sign" beats "/c/:token"). */
export function ownerOf(path: string): FeatureDef | null {
  let best: { f: FeatureDef; spec: number } | null = null;
  for (const c of COMPILED) if (c.re.test(path) && (!best || c.spec > best.spec)) best = { f: c.f, spec: c.spec };
  return best?.f ?? null;
}

/** Is a feature usable: switched on, and everything it depends on is too. Locked features are always on. */
export function isOn(key: string, state: Record<string, boolean>, seen = new Set<string>()): boolean {
  const f = FEATURE[key];
  if (!f) return false;
  if (f.locked) return true;
  if (seen.has(key)) return false;
  seen.add(key);
  const on = state[key] ?? f.defaultOn;
  return on && (f.dependsOn ?? []).every((d) => isOn(d, state, seen));
}

/** Features that would also go dark if this one were turned off (for the warning on the Features page). */
export const dependents = (key: string) => FEATURES.filter((f) => f.dependsOn?.includes(key)).map((f) => f.key);
