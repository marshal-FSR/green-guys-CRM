# Green Guys CRM

A small, phone-first CRM for Green Guys, a one-crew lawn care and landscaping company in Seattle.

- **The owner** signs in with one email and password. He sees Today, the schedule, customers, quotes, invoices and payments.
- **Customers** get a private link (no password) where they see their next visit, sign quotes, pay, set up autopay, see photos, ask for work and ask to skip a visit.
- **Every feature has an on/off switch** (Settings → Features). Off means it disappears; nothing is deleted.
- **Nothing costs money or messages a customer without his tap.** The CRM drafts and suggests; he approves.

The demo runs at https://green-guys-crm.marshal-e47.workers.dev with sample Seattle customers. A yellow banner on every page says it's a demo: test payments only, nothing is sent to real customers.

## What's inside

| Area | What it does |
|---|---|
| Today | Today's route with Start, weather and rain warnings, money due, quotes waiting, new requests, hours booked this week |
| Schedule | Day, week, month and map views; drag to move; **Plan my week** groups the week by neighborhood and orders stops |
| Rain check | Real forecast (Open-Meteo). Days over the rain rule get a proposed reshuffle he accepts with one tap |
| Customers and properties | Records, contacts, notes, timeline, gate codes, dogs, parking; **measure lawns and beds on the satellite map** |
| Quotes | Good / better / best options, filled in from measured areas; margin shown only to him; built-in e-signing with a 6-digit code and a locked, fingerprinted PDF |
| Service plans | Weekly / every 2 weeks / monthly by month (Seattle season preset), per-visit or flat monthly billing, skips and pauses, renewals |
| Jobs | One-time work with days on the schedule, materials, dump fees, deposit and final invoice, real profit |
| Money | Invoices (per visit, monthly roll-up, deposit + final), Washington sales tax by address, Stripe card and bank payments, autopay, refunds, reports |
| Budget and pricing | A yearly budget (people, wages, equipment, overhead, profit goal) works out what an hour must sell for and the break-even. It checks every price-book price and walks each quote step by step: labor, equipment, materials, overhead, break-even, profit, price |
| Job costing | The crew taps the line item they're on; after the work two quick questions; estimate against actual; the CRM learns real times and suggests them for the price book |
| Receipts | Snap a photo of a receipt; it asks "a job that's going on, or overhead?" and then the category. Job receipts count against that job's profit, overhead is compared with the budget, and the year downloads as a spreadsheet for the bookkeeper. With Ask Claude connected, the shop, total and date are read off the photo |
| Reports | "What to do next" suggestions with a button each, then charts: money collected, hours on site, quotes, money owed |
| Ask Claude | A question box that answers from the CRM's own numbers. Needs an Anthropic key (Settings → Connections). Sends totals only, never customer names or contact details; it advises and changes nothing |
| Customer page | One private link per customer: to-do list, schedule with calendar feed, move or skip a visit, add-on services with prices, billing, account details, thumbs up or down after each visit, refer a friend |
| Messages | Outbox (everything waits for his OK), inbox, templates, quiet hours |
| Make it yours | Features, Customize (rename anything, reorder the menu, home cards, custom fields, pipeline stages), Brand, Business settings, contract terms, data import/export and backups |
| Off until needed | Email and text sending, chemical log, irrigation, reviews and referrals, equipment, inventory, crew logins with a time clock, snow mode, Spanish customer pages, QuickBooks export, two-step login, card fee |

## How it's built (for whoever looks after it)

Cloudflare Workers + Hono, server-made pages with a little plain JavaScript, D1 database, R2 file storage, hourly and nightly jobs, pdf-lib for signed PDFs, Leaflet maps with Esri satellite imagery. All in `apps/crm`. Read `CLAUDE.md` first: it has the standing rules.

```
cd apps/crm
npm install
npm test            # 84 tests: money, tax, scheduling, signing, payments, switches, secrets
npx tsc             # type check
```

Run it on your computer: create `apps/crm/.dev.vars` (never committed) with `OWNER_PASSWORD=something`, then `npx wrangler d1 migrations apply green-guys-crm --local` and `npm run dev`.

Put a new version live: `npm run db:migrate` (only when there's a new file in `migrations/`) then `npm run deploy`.

Note for the demo account: its Cloudflare token can deploy the Worker and set secrets but can't manage D1 or R2, so the database (`green-guys-crm`) and file bucket (`green-guys-crm-files`) were created with the Cloudflare dashboard tools and the migrations were run as SQL there (they're recorded in the `d1_migrations` table, so `npm run db:migrate` with a full-access token picks up from 0003).

**Secrets** are set with `npx wrangler secret put NAME`, never written in a file: `OWNER_PASSWORD`, and when he's ready `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM`. Settings → Connections in the app walks through each one.

## Going live (from demo to real)

1. Stripe account and live keys (Settings → Connections shows the steps and the webhook address).
2. An email sender with his own domain (Resend), and optionally a Seattle text number (Twilio, needs carrier registration).
3. His real budget (Budget page: nine questions to start) so prices come from his costs, not the starter numbers.
4. His logo and colors (Settings → Brand) and his real prices (Price book).
5. Contract terms read by a Washington lawyer (Settings → Contract terms).
6. A custom domain, his own Cloudflare account, and this GitHub repo shared with or transferred to him.
7. Optional: an Anthropic key for Ask Claude (`wrangler secret put ANTHROPIC_API_KEY`).
8. Settings → Data → **Wipe sample data**, then set `DEMO_MODE` to `off` in `apps/crm/wrangler.jsonc` and deploy.

Where I had to guess (prices, hours, rain rule, deposit and more), it's written down in `GUESSES.md`.
