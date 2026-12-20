/**
 * Ask Claude: the owner asks a question in plain words and gets advice based on what the CRM has recorded.
 * Claude only reads a summary (totals, prices, times). It never gets customer names, addresses, phone numbers or
 * gate codes, and it can't change anything: it suggests, the owner presses the buttons.
 * The key lives in a Cloudflare secret (ANTHROPIC_API_KEY), never in the repo.
 */
import Anthropic from "@anthropic-ai/sdk";

export const ASK_MODEL = "claude-opus-5-5";
export const DAILY_LIMIT = 40;

/** Pages Claude may point to. Anything else in an answer stays plain text. */
export const ASK_PAGES: Record<string, string> = {
  "/budget": "Budget", "/budget/prices": "Check prices against the budget", "/price-book": "Price book", "/learned": "What the CRM learned",
  "/costing": "Job costing", "/reports": "Reports", "/quotes": "Quotes", "/invoices": "Invoices", "/payments": "Payments", "/requests": "Requests",
  "/schedule": "Schedule", "/plans": "Service plans", "/renewals": "Renewals", "/enhancements": "Add-on offers", "/customers": "Customers", "/skips": "Skip and move requests", "/receipts": "Receipts",
};

export const SUGGESTED = [
  "What should I work on this week?",
  "Where am I losing money?",
  "Should I raise my prices? On what?",
  "Which services take longer than I planned?",
  "How am I doing against my budget?",
  "How do I fill my open hours?",
];

export function systemPrompt(business: string): string {
  return `You are the business advisor built into the CRM of ${business}, a small landscaping company. The person asking is the owner. They run a crew, they are not an accountant or a developer, and they are usually reading this on a phone between jobs.

Each question comes with a snapshot of what the CRM has recorded: money collected, what's owed, quotes, the yearly budget and the hourly rates it produces, the price book, real time on site against planned time, job costing results, spending from receipts by category, things the CRM has already flagged, notes the owner asked you to remember, and your last few answers. That snapshot is everything you know about this business. Money values are in US dollars unless a field name ends in "Cents".

How to answer:
- Lead with the answer, then the two or three numbers from the snapshot that back it up. Say which numbers you used so the owner can check them.
- Be direct and honest. If the numbers say a service loses money or a price is too low, say so plainly. If the data is too thin to tell (few visits, a starter-guess price, no costed jobs), say that instead of guessing, and say what to record so you can tell next time.
- Give concrete next steps the owner can do today, most valuable first. Three is usually enough.
- When a step happens on a CRM page, name the page by its path exactly as written here so it becomes a button: ${Object.keys(ASK_PAGES).join(", ")}.
- Plain words. No jargon, no abbreviations like MRR or COGS; say "monthly plan income" or "cost of the work". Short paragraphs, and "- " bullets for lists. No headings, no tables, no bold.
- Keep it under about 180 words unless the owner asks for more detail.

You can't change anything in the CRM, send messages or charge anyone, and you don't see individual customers. If the owner asks for one of those, tell them which page does it. Never invent numbers that aren't in the snapshot; general landscaping-industry rules of thumb are fine when you label them as rules of thumb.`;
}

export type AskResult = { ok: true; answer: string; model: string } | { ok: false; reason: "no_key" | "bad_key" | "busy" | "offline" | "declined" | "error"; message: string };

export const ASK_ERRORS: Record<Exclude<AskResult, { ok: true }>["reason"], string> = {
  no_key: "Ask Claude isn't connected yet.",
  bad_key: "The Claude key isn't being accepted. It may have been typed wrong or turned off. Settings, Connections shows how to put in a new one.",
  busy: "Claude is busy right now. Give it a minute and ask again.",
  offline: "Couldn't reach Claude. Check your connection and ask again.",
  declined: "Claude couldn't answer that one. Try asking it a different way.",
  error: "Something went wrong asking Claude. Your question wasn't lost; try again in a minute.",
};
const fail = (reason: Exclude<AskResult, { ok: true }>["reason"]): AskResult => ({ ok: false, reason, message: ASK_ERRORS[reason] });

/** One question, one answer. `fetchFn` is only passed in by tests. */
export async function askClaude(o: { apiKey?: string; business: string; question: string; context: unknown; fetchFn?: typeof fetch }): Promise<AskResult> {
  if (!o.apiKey) return fail("no_key");
  const client = new Anthropic({ apiKey: o.apiKey, maxRetries: 1, timeout: 90_000, ...(o.fetchFn ? { fetch: o.fetchFn } : {}) });
  try {
    const res = await client.beta.messages.create({
      model: ASK_MODEL,
      max_tokens: 16000,
      // If the main model declines for a safety reason, the request is re-run on a fallback model in the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: systemPrompt(o.business),
      messages: [{ role: "user", content: `What the CRM has recorded (JSON):\n${JSON.stringify(o.context)}\n\nThe owner's question:\n${o.question}` }],
    });
    if (res.stop_reason === "refusal") return fail("declined");
    const answer = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    if (!answer) return fail("error");
    return { ok: true, answer, model: res.model };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return fail("bad_key");
    if (e instanceof Anthropic.RateLimitError) return fail("busy");
    if (e instanceof Anthropic.APIConnectionError) return fail("offline");
    if (e instanceof Anthropic.APIError) return e.status && e.status >= 500 ? fail("busy") : fail("error");
    return fail("error");
  }
}

/** Turns an answer into safe page pieces: paragraphs, bullets, and buttons for the CRM pages it names. Pure. */
export type AnswerBlock = { kind: "p" | "li"; parts: { text: string; href?: string }[] };
export function answerBlocks(answer: string): AnswerBlock[] {
  const paths = Object.keys(ASK_PAGES).sort((a, b) => b.length - a.length).map((p) => p.replace(/[/-]/g, "\\$&")).join("|");
  const re = new RegExp(`(?<![\\w/.])(${paths})(?![\\w/-])`, "g");
  const out: AnswerBlock[] = [];
  for (const rawLine of answer.replace(/\r/g, "").split("\n")) {
    let line = rawLine.replace(/\*\*|__|`/g, "").replace(/^#+\s*/, "").trim();
    if (!line) continue;
    const bullet = /^([-•*]|\d+[.)])\s+/.test(line);
    if (bullet) line = line.replace(/^([-•*]|\d+[.)])\s+/, "");
    const parts: AnswerBlock["parts"] = [];
    let last = 0;
    for (const m of line.matchAll(re)) {
      if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
      parts.push({ text: ASK_PAGES[m[1]], href: m[1] });
      last = m.index! + m[1].length;
    }
    if (last < line.length) parts.push({ text: line.slice(last) });
    out.push({ kind: bullet ? "li" : "p", parts });
  }
  return out;
}

/**
 * Reads a receipt photo: shop, total, date and a likely category. Only used when Ask Claude is connected.
 * Returns the raw reading (see cleanReading in lib/receipts.ts), or null when it couldn't be read. Never throws.
 */
export async function readReceipt(o: { apiKey?: string; image: ArrayBuffer; mediaType: string; categories: string[]; fetchFn?: typeof fetch }): Promise<unknown | null> {
  const types = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
  const mediaType = types.find((t) => t === o.mediaType);
  if (!o.apiKey || !mediaType || o.image.byteLength > 3_500_000) return null;
  let bin = "";
  const bytes = new Uint8Array(o.image);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const client = new Anthropic({ apiKey: o.apiKey, maxRetries: 0, timeout: 25_000, ...(o.fetchFn ? { fetch: o.fetchFn } : {}) });
  try {
    const res = await client.beta.messages.create({
      model: ASK_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: { type: "object", additionalProperties: false, required: ["vendor", "total", "date", "category"], properties: {
          vendor: { type: ["string", "null"], description: "The shop or company name printed on the receipt" },
          total: { type: ["number", "null"], description: "The final total paid, in dollars, including tax" },
          date: { type: ["string", "null"], description: "The purchase date as YYYY-MM-DD" },
          category: { type: ["string", "null"], description: "The best fitting category from the list given, or null if unsure" },
        } } },
      },
      system: "You read photos of receipts for a small landscaping company's bookkeeping. Report only what is printed on the receipt. If something can't be read clearly, give null for it rather than guessing.",
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: mediaType, data: btoa(bin) } },
        { type: "text", text: `Read this receipt. Categories to choose from: ${o.categories.join("; ")}.` },
      ] }],
    });
    if (res.stop_reason === "refusal") return null;
    const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return JSON.parse(text);
  } catch { return null; }
}
