/**
 * Turns the numbers the CRM records into a short list of things worth doing, in plain words, most important first.
 * Pure: takes a snapshot (see lib/snapshot.ts), returns insights. The same snapshot is what Ask Claude reads.
 */
export type Snapshot = {
  today: string;
  revenueByMonth: { month: string; cents: number }[];
  mrrCents: number; activePlans: number;
  unpaidCents: number; aging: { currentCents: number; late30Cents: number; olderCents: number; overdueCount: number };
  quotes: { sent90: number; signed90: number; declined90: number; waitingOver7: number };
  services: { name: string; visits: number; plannedMin: number; actualMin: number; ratioPct: number }[];
  weeklyHours: { week: string; hours: number }[]; capacityHoursWeek: number;
  customers: { active: number; withPlan: number; onAutopay: number };
  failedPayments30: number; requestsNew: number; requestsOlderThan2Days: number; asksWaiting: number;
  thumbsUp30: number; thumbsDown30: number;
  costing: { waiting: number; costed30: number; losses30: number };
  learnedOpen: number;
  receipts: { toSort: number; oldestDays: number; spentThisMonthCents: number; byCategoryThisYear: { category: string; type: string; dollars: number }[] };
  budget: null | { salesGoalCents: number; salesToDateBudgetCents: number; salesYtdCents: number; sellHourCents: number; breakEvenHourCents: number; salesPerBillableHourCents: number; profitPct: number };
  priceBook: { belowBreakEven: number; underGoal: number; guesses: number };
};
export type Insight = { level: "fix" | "watch" | "good"; score: number; title: string; text: string; action?: { label: string; href: string } };

const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function buildInsights(s: Snapshot): Insight[] {
  const out: Insight[] = [];
  const add = (level: Insight["level"], score: number, title: string, text: string, action?: Insight["action"]) => out.push({ level, score, title, text, action });

  // Money that's owed
  if (s.aging.olderCents > 0) add("fix", 95, `${usd(s.aging.olderCents)} is more than 30 days late`, "Old invoices get harder to collect every week. Send a reminder today, then call.", { label: "See late invoices", href: "/invoices?status=overdue" });
  else if (s.aging.late30Cents > 0) add("watch", 70, `${usd(s.aging.late30Cents)} is past due`, `${plural(s.aging.overdueCount, "invoice")} past the due date. One tap sends reminders.`, { label: "See late invoices", href: "/invoices?status=overdue" });
  if (s.failedPayments30 > 0) add("fix", 90, `${plural(s.failedPayments30, "autopay charge")} failed`, "The customer gets a retry link, but a quick call usually settles it faster.", { label: "See payments", href: "/payments" });

  // Pricing against the budget
  if (s.priceBook.belowBreakEven > 0) add("fix", 92, `${plural(s.priceBook.belowBreakEven, "service")} priced below break-even`, "At today's price these lose money every time you sell them.", { label: "Check prices against the budget", href: "/budget/prices" });
  else if (s.priceBook.underGoal > 0 && s.budget) add("watch", 60, `${plural(s.priceBook.underGoal, "service")} under your ${s.budget.profitPct}% profit goal`, "They make money, just less than your budget calls for.", { label: "Check prices against the budget", href: "/budget/prices" });
  if (!s.budget) add("watch", 65, "No budget yet", "Nine quick answers work out what an hour of your crew must sell for, and every quote gets checked against it.", { label: "Make a budget", href: "/budget" });
  if (s.budget && s.budget.salesToDateBudgetCents > 0) {
    const diff = Math.round(((s.budget.salesYtdCents - s.budget.salesToDateBudgetCents) / s.budget.salesToDateBudgetCents) * 100);
    if (diff <= -10) add("watch", 75, `Sales are ${-diff}% behind budget`, `${usd(s.budget.salesYtdCents)} collected this year against ${usd(s.budget.salesToDateBudgetCents)} budgeted to date.`, { label: "Open the budget", href: "/budget" });
    else if (diff >= 5) add("good", 20, `Sales are ${diff}% ahead of budget`, `${usd(s.budget.salesYtdCents)} collected this year against ${usd(s.budget.salesToDateBudgetCents)} budgeted to date.`, { label: "Open the budget", href: "/budget" });
    if (s.budget.salesPerBillableHourCents > 0 && s.budget.salesPerBillableHourCents < s.budget.breakEvenHourCents) add("fix", 88, `You're earning ${usd(s.budget.salesPerBillableHourCents)} per hour on site; break-even is ${usd(s.budget.breakEvenHourCents)}`, "Either visits take longer than priced or prices are too low. The under-quoting list below shows where.", { label: "See what the CRM learned", href: "/learned" });
  }

  // Estimating
  const worst = s.services.filter((x) => x.visits >= 3 && x.ratioPct >= 115).sort((a, b) => b.ratioPct - a.ratioPct)[0];
  if (worst) add("watch", 72, `${worst.name} takes ${worst.ratioPct - 100}% longer than you plan`, `${worst.actualMin} minutes on average against ${worst.plannedMin} planned, over ${worst.visits} visits. Raise the price or the time.`, { label: "See the visits", href: `/visits?q=${encodeURIComponent(worst.name)}&when=past` });
  if (s.learnedOpen > 0) add("watch", 68, `The CRM learned ${plural(s.learnedOpen, "new time")} from finished work`, "Real times from the field, ready to put in your price book with one tap.", { label: "Review", href: "/learned" });
  if (s.costing.waiting > 0) add("watch", 55, `${plural(s.costing.waiting, "finished job")} waiting for costing`, "Two quick questions each. Without them the CRM can't tell you which jobs made money.", { label: "Answer now", href: "/costing" });
  if (s.costing.costed30 >= 3 && s.costing.losses30 / s.costing.costed30 >= 0.3) add("fix", 80, `${s.costing.losses30} of your last ${s.costing.costed30} costed jobs lost money`, "Look at what they have in common: the service, the estimate, or the crew time.", { label: "Open job costing", href: "/costing" });
  if (s.receipts.toSort > 0) add(s.receipts.oldestDays >= 7 ? "fix" : "watch", s.receipts.oldestDays >= 7 ? 77 : 52, `${plural(s.receipts.toSort, "receipt")} waiting to be sorted`, s.receipts.oldestDays >= 7 ? "Some are over a week old. Unsorted receipts don't count against any job or the budget, so your numbers look better than they are." : "Two taps each: job or overhead, then the category.", { label: "Sort receipts", href: "/receipts" });
  if (s.priceBook.guesses >= 5) add("watch", 35, `${s.priceBook.guesses} prices are still starter guesses`, "Replace them with your real prices so quotes and the budget check mean something.", { label: "Open the price book", href: "/price-book" });

  // Selling
  if (s.quotes.waitingOver7 > 0) add("watch", 66, `${plural(s.quotes.waitingOver7, "quote")} sent over a week ago with no answer`, "A short follow-up closes more than a new lead does.", { label: "See waiting quotes", href: "/quotes?status=sent" });
  const decided = s.quotes.signed90 + s.quotes.declined90;
  if (s.quotes.sent90 >= 5 && decided >= 4) {
    const rate = Math.round((s.quotes.signed90 / s.quotes.sent90) * 100);
    if (rate >= 70) add("watch", 50, `You win ${rate}% of your quotes`, "That's high. When nearly everyone says yes, there's usually room to raise prices.", { label: "Check prices against the budget", href: "/budget/prices" });
    else if (rate < 25) add("watch", 50, `Only ${rate}% of quotes get signed`, "Follow up faster, or lead with the middle option. Check that prices match what the budget says, not more.", { label: "See quotes", href: "/quotes" });
  }
  if (s.requestsOlderThan2Days > 0) add("fix", 78, `${plural(s.requestsOlderThan2Days, "work request")} waiting more than two days`, "The first company to answer usually wins the job.", { label: "Open requests", href: "/requests" });
  else if (s.requestsNew > 0) add("watch", 45, `${plural(s.requestsNew, "new work request")}`, "One tap turns each into a quote.", { label: "Open requests", href: "/requests" });
  if (s.asksWaiting > 0) add("watch", 58, `${plural(s.asksWaiting, "customer")} asked to skip or move a visit`, "They're waiting on your yes or no.", { label: "Answer", href: "/skips" });

  // Customers
  if (s.thumbsDown30 > 0) add("fix", 85, `${plural(s.thumbsDown30, "customer")} reported a problem this month`, "A same-day call turns most complaints into loyal customers.", { label: "Open requests", href: "/requests" });
  else if (s.thumbsUp30 >= 3) add("good", 15, `${s.thumbsUp30} thumbs up from customers this month`, "A good moment to ask those customers for a review or a referral.");
  if (s.customers.withPlan >= 5) {
    const share = Math.round((s.customers.onAutopay / s.customers.withPlan) * 100);
    if (share < 50) add("watch", 40, `Only ${share}% of plan customers are on autopay`, "Autopay customers pay on time and stay longer. Mention it on the next invoice.", { label: "See customers", href: "/customers" });
  }

  // Capacity
  const recent = s.weeklyHours.slice(-4), avg = recent.length ? recent.reduce((a, w) => a + w.hours, 0) / recent.length : 0;
  if (s.capacityHoursWeek > 0 && recent.length >= 3) {
    const used = Math.round((avg / s.capacityHoursWeek) * 100);
    if (used >= 95) add("watch", 62, `The crew is ${used}% booked`, "You're at capacity. Raise prices on new work, or it's time to think about help.", { label: "Open the schedule", href: "/schedule" });
    else if (used > 0 && used < 55) add("watch", 48, `The crew is only ${used}% booked on site`, `About ${Math.round(s.capacityHoursWeek - avg)} open hours a week. Offer add-ons to current customers first.`, { label: "Send add-on offers", href: "/enhancements" });
  }
  const m = s.revenueByMonth;
  if (m.length >= 2) {
    const cur = m[m.length - 1].cents, prev = m[m.length - 2].cents;
    if (prev > 0 && cur >= prev * 1.15) add("good", 10, `Collected ${usd(cur)} this month, up ${Math.round(((cur - prev) / prev) * 100)}% on last month`, "Nice work.");
  }
  if (!out.some((i) => i.level !== "good")) add("good", 5, "Nothing needs fixing right now", "Money, quotes, requests and prices all look healthy.");
  return out.sort((a, b) => b.score - a.score);
}
