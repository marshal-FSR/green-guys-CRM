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
