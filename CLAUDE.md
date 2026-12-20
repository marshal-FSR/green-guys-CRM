# Green Guys CRM: standing rules

Read these before changing anything, whether you're a person or Claude.

1. **Brand comes from `brand/`.** Deep green #1f5f3a, leaf #7bb661, sand #f4efe6, charcoal #1d2521, font Inter, leaf wordmark. The owner can change colors, name and logo on the Brand page; code reads them from settings, never hard-codes new colors.
2. **Secrets never go in the repo.** Use `wrangler secret put NAME` (production) or a gitignored `apps/crm/.dev.vars` (your computer). `test/secrets.test.ts` fails if anything key- or password-like is committed.
3. **A human approves every dollar.** The CRM suggests; the owner presses the button that charges money, sends an invoice, or messages a customer. Automations may draft, propose and hold, never send money or messages on their own. (Customers acting on their own page, like asking for a signing code or paying, is fine.)
4. **Every page belongs to a feature switch** (`src/lib/features.ts`). Off means gone from menus, home cards and automations; data is kept. `test/features.test.ts` fails if a page has no owner.
5. **No extra clicks.** Fill things in automatically, pick sensible defaults, one tap where one tap will do. Phone first: big buttons, one column on phones.
6. **The owner isn't a developer.** Every message, error and page uses plain words. No jargon, no codes.
7. **Never skip or weaken a test to make it pass.** Fix the code. If a test is truly wrong, explain why in the commit.
8. **Money is whole cents.** Washington sales tax is charged on the taxable part, at the rate where the work is done.
9. **Demo mode** (`DEMO_MODE=on`) shows the banner, sends nothing to real customers and only makes test payments. Search engines are kept out (robots.txt and noindex) on every page.

## Where things are

- `apps/crm/src/routes/`: pages, one file per area.
- `apps/crm/src/lib/`: the logic (money, scheduling, signing, payments). Pure functions have tests in `apps/crm/test/`.
- `apps/crm/src/ui/`: page frame, styles, the little bit of browser JavaScript.
- `apps/crm/migrations/`: database tables. Add a new numbered file; never edit an old one after it's deployed.

## Commands (in `apps/crm`)

- `npm test`: all tests. `npx tsc`: type check.
- `npm run dev`: run on your computer (needs `.dev.vars` with `OWNER_PASSWORD=...`).
- `npm run db:migrate` then `npm run deploy`: put a new version live.
