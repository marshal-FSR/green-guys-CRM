import { describe, expect, it } from "vitest";
import { ASK_PAGES, answerBlocks, askClaude, systemPrompt } from "../src/lib/ask";

describe("Ask Claude: reading an answer", () => {
  it("splits paragraphs and bullets and drops markdown marks", () => {
    const b = answerBlocks("**Short answer:** raise mowing.\n\n- First thing\n2. Second thing\n\n## Then\nDone.");
    expect(b.map((x) => x.kind)).toEqual(["p", "li", "li", "p", "p"]);
    expect(b[0].parts[0].text).toBe("Short answer: raise mowing.");
    expect(b[2].parts[0].text).toBe("Second thing");
    expect(b[3].parts[0].text).toBe("Then");
  });
  it("only links pages on the list, longest match first", () => {
    const b = answerBlocks("Open /budget/prices, then /budget. Not /settings/data or https://evil.example/budget or /budgets.");
    const links = b[0].parts.filter((p) => p.href).map((p) => p.href);
    expect(links).toEqual(["/budget/prices", "/budget"]);
    expect(b[0].parts.find((p) => p.href === "/budget/prices")!.text).toBe(ASK_PAGES["/budget/prices"]);
  });
  it("the instructions name the business and every page it may point to", () => {
    const s = systemPrompt("Green Guys");
    expect(s).toContain("Green Guys");
    for (const p of Object.keys(ASK_PAGES)) expect(s).toContain(p);
  });
  it("without a key nothing is sent", async () => {
    let called = false;
    const r = await askClaude({ business: "Green Guys", question: "Hi", context: {}, fetchFn: (async () => { called = true; return new Response("{}"); }) as any });
    expect(r).toMatchObject({ ok: false, reason: "no_key" });
    expect(called).toBe(false);
  });
});
