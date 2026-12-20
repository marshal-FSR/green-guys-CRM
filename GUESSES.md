# Guesses

Where the build prompt didn't say, I picked a sensible default and wrote it here. Almost all of these can be changed by the owner in Settings without touching code.

## The business (Settings → Business)
- **Hours:** Monday to Friday, 8:00 to 4:30 with a 30-minute lunch. One crew of one person.
- **Crew cost:** $45 an hour. Used only to show margin and job profit to the owner.
- **Margin floor:** 35%. The quote builder warns before sending anything below it.
- **Deposit:** 30% of the one-time work on a signed quote. Recurring work is billed as it happens, not in the deposit.
- **Invoices due in 15 days.** Quotes valid 30 days.
- **Add-ons under $500** can be approved with one tap, without the full contract.
- **Home base:** Ballard (47.6687, -122.3767). Days start and end there.
- **Closed days:** Christmas, New Year's Day, Memorial Day, July 4 (observed), Labor Day, Thanksgiving and the day after, Dec 24 and Dec 31 2027.
- **Rain rule:** mowing moves only if more than 0.25 inches of rain is forecast. Seattle drizzle doesn't cancel anything. Non-mowing work stays put.
- **Sales tax fallback:** 10.35% (Seattle) when the state's lookup can't be reached. Every customer's rate is looked up by address from the WA Department of Revenue.

## Seasons and prices
- **Seattle mowing year:** weekly mid-March to October, every 2 weeks in November, one monthly check December to February. About 40 visits.
- **Every 2 weeks** keeps its rhythm from the plan's first visit, not from the 1st of each month.
- **Flat monthly billing** splits the season total into 12 equal bills (the extra pennies go on the first months).
- **Price book:** 26 typical Seattle prices I made up (e.g. small-lawn mowing $55, spring cleanup $75 an hour, mulch $95 a yard installed, core aeration 2¢ a sq ft). **He must replace these with his real prices.**
- **Renewals:** suggests at least a 4% yearly increase, more if his real time on site is longer than quoted.
- **Time on site:** real minutes replace the estimate after 3 timed visits at a property.
- **Card fee pass-through** (off): 2.9% + 30¢, never more than 3% (card network cap).
- **Irrigation** start-up and blow-out: $95 each, 6 a day. **Snow** salting: $45 a stop.

## Scheduling
- **Drive time** is a straight-line distance × 1.35 for real roads, at 28 km/h, plus 2 minutes to park. No paid map service is needed. It's a rough guess; real Seattle traffic varies.
- **Plan my week** keeps regulars on their usual weekday, groups everything else by neighborhood, orders stops to avoid backtracking, and lists what doesn't fit instead of overbooking.
- A **second crew** works today: set Crews to 2 in Business settings. The "Google multi-crew routing" switch is a placeholder for Google's paid service and is **not connected** (it needs a Google Cloud project).

## Messages
- **Quiet hours:** no texts between 8 pm and 8 am; they wait until morning.
- **Email by Resend, texts by Twilio** (both cheap, simple). Until connected, everything waits in the outbox with the reason shown.
- Transactional messages the customer triggers (signing code, receipt, signed copy) go out on their own once a sender is connected. Anything he starts (invoices, reminders, renewals, offers, review requests) waits for his tap.
- **Review requests** go once per customer per 6 months, after a non-deposit invoice is paid, and wait for his OK.

## Signing and payments
- **Signing code** is 6 digits, good for 15 minutes. In demo mode it's shown on screen instead of sent.
- After a customer signs a quote with one-time work, the deposit invoice is created and shown to them right away (they just agreed to it), and they pay it themselves. It is never charged to a saved card automatically.
- **Autopay** charges only when he approves each invoice, never on its own schedule.
- **Without Stripe keys** every payment is a clearly labeled test ("Test payment: no money moved").
- **Contract terms:** a plain 11-section template I wrote. **A Washington lawyer must read it before real use.** It is not legal advice.
- **Spanish customer pages** (off): translated phrase by phrase by me; have a Spanish speaker check them.

## Logins and data
- **Remember this phone** keeps him signed in 90 days; otherwise 12 hours. After 10 wrong passwords in 15 minutes, sign-in pauses.
- **Crew logins** (off) see only today's stops with gate codes and notes, Start/Finish and a time clock. Never prices. Their passwords are stored only as a salted hash.
- **Nightly at 2 am Seattle time:** weather check, rain proposals, plan visits for the next weeks, monthly invoices on the 1st (as drafts), and a full backup to file storage.
- **Sample "today"**: on a weekend the sample week starts the next Monday so the demo always has a full day.
- **Photos** of sample visits are drawn illustrations, not real homes.
- **Weather** comes from Open-Meteo (free, no key). The demo also has a "simulate rain" switch so the rain check can be shown any day.

## Budget, pricing and job costing
- **The starter budget is made up.** One person in the field (the owner) at $30 an hour for 1,800 hours, 18% on top of wages for taxes and insurance, 25% of paid hours not billable (driving, loading, rain), $16,500 a year of truck, trailer, mowers, fuel and repairs, $18,000 of materials, $22,500 of overhead, a 12% profit goal and a $140,000 sales goal. It works out to about $84 per person-hour to sell and $74 to break even. His real numbers replace it on the Budget page; until then every "below break-even" flag is measured against a guess.
- **Overhead is spread the LMN way by default:** set markups on materials (15%), equipment (25%) and subcontractors (10%), and labor carries the rest. The Budget page can switch to "all on labor hours" or "one markup on everything".
- **Profit is a share of the price,** not a markup on cost: price = break-even ÷ (1 − profit %).
- **"Typical" ranges on the budget checks** (labor 25 to 40% of sales, equipment 6 to 15%, overhead 12 to 30%, unbillable time 10 to 30%) are common landscaping rules of thumb, not his numbers.
- **When the budget is on it sets the crew-hour price** used by new quotes. Old quotes and signed work never change.
- **Learning:** a new time is suggested for a price-book item after 3 timed jobs and only when it's 15% or more off. He taps to apply it; nothing changes on its own.
- **The costing questions are skipped** for a simple one-task visit with clock time and no materials, so routine mowing doesn't nag.
- **Budget to date** counts from the first payment recorded this year, so a CRM started mid-year doesn't look months behind.

## Customer page
- **Add-on prices shown to customers** are estimates from the measured lawn and bed sizes, labeled "about". Asking for one makes a request; he sends the real quote.
- **Seasonal picks** by month (mulch and moss in spring, hedges in summer, aeration and leaves in fall, and so on) are my guesses for Seattle.
- **Short service descriptions** are written by me when he hasn't typed one in the price book.
- **Moving a visit** is a request he approves. Customers can pick any day after today, up to 60 days out.

## Reports and Ask Claude
- **The "what to do next" list** uses fixed rules of thumb I picked (for example: winning 70% or more of quotes suggests prices are low; under 55% booked suggests selling add-ons).
- **Ask Claude** uses the Claude Opus 5.5 model, is limited to 40 questions a day to keep cost in check, and has not been tried against the real service from here (no key). The tests check what is sent and how answers are shown using a stand-in.

## Receipts
- **This is not accounting software.** It records what was spent and where it belongs. It does not track bank balances, payroll, loans, or sales tax paid on purchases, and it is not a tax record on its own. The spreadsheet download is meant for a bookkeeper or for typing into QuickBooks.
- **Overhead categories** come from the lines of his own budget (so receipts and budget match), plus Meals, Office supplies and Other overhead. Job categories are a fixed list: Materials, Plants, Dump fee, Equipment rental, Subcontractor, Other.
- **"A job that's going on"** means any job not finished, or with a day on the schedule in the last two weeks. Older jobs are in a drop-down.
- **In job costing, every receipt filed to a job counts as an extra cost** on top of the materials typed in the costing questions. The costing page warns about this so the same purchase isn't counted twice.
- **Reading the photo** (shop, total, date, likely category) only happens when Ask Claude is connected, and it has not been tried against the real service from here. He always checks the total and taps the category himself; nothing is filed for him.
- **Photos are shrunk** in the phone's browser to 1,600 pixels on the long side before uploading, to work on a weak signal. Only the owner can open them. Crew logins can't add receipts yet.
