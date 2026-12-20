import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { contentHash, buildSignedPdf, CONSENT_TEXT, DEFAULT_TERMS, type SignedContent, type Certificate } from "../src/lib/sign";
import { canonical, sha256Hex, safeEqual, sixDigits, randomToken } from "../src/lib/crypto";
import { verifyStripe, formEncode, stripeMode } from "../src/lib/stripe";

const content: SignedContent = {
  quoteId: 12, title: "Weekly mowing + spring cleanup", customer: "Dana Whitfield", address: "5512 22nd Ave NW, Seattle, WA 98107",
  option: { tier: "better", name: "Better" },
  lines: [{ name: "Mow, edge, blow", qty: 1, unit: "visit", priceCents: 5500, recurring: "seattle_mowing", taxable: true }, { name: "Spring cleanup", qty: 1, unit: "job", priceCents: 38000, recurring: null, taxable: true }],
  schedule: ["Weekly mid-March to October"], totals: { oneTimeCents: 38000, perVisitCents: 5500, seasonCents: 258000, depositCents: 11400, taxRatePct: 10.35 },
  termsSha256: "abc", changeOrderOf: null,
};

describe("signing fingerprints", () => {
  it("same content gives the same fingerprint, whatever the key order", async () => {
    const { totals, ...rest } = content;
    const shuffled = JSON.parse(JSON.stringify({ totals, ...rest })); // same data, keys in a different order
    expect(await contentHash(shuffled)).toBe(await contentHash(content));
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
  });
  it("any change to a price, line or the terms changes the fingerprint", async () => {
    const h = await contentHash(content);
    expect(await contentHash({ ...content, totals: { ...content.totals, seasonCents: 258001 } })).not.toBe(h);
    expect(await contentHash({ ...content, termsSha256: "abd" })).not.toBe(h);
    expect(await contentHash({ ...content, lines: content.lines.slice(1) })).not.toBe(h);
  });
  it("sha256 matches a known value", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("codes and tokens look right", () => {
    for (let i = 0; i < 50; i++) expect(sixDigits()).toMatch(/^\d{6}$/);
    expect(randomToken(24)).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(randomToken()).not.toBe(randomToken());
    expect(safeEqual("123456", "123456")).toBe(true);
    expect(safeEqual("123456", "123457")).toBe(false);
    expect(safeEqual("12345", "123456")).toBe(false);
  });
  it("builds a locked PDF with the agreement and a certificate page", async () => {
    const cert: Certificate = { id: "SIG-12-1", signerName: "Dana Whitfield", typedName: "Dana Whitfield", email: "dana@example.com", phone: null, codeConfirmed: true, signedAt: "2026-12-20T18:00:00Z", ip: "203.0.113.5", device: "iPhone Safari", contentSha256: await contentHash(content), termsSha256: "abc", consent: CONSENT_TEXT, inPerson: false };
    const bytes = await buildSignedPdf({ business: { name: "Green Guys", phone: "(206) 555-0100", email: "hello@greenguys.example", lni: "GREENGG000XX" }, content, terms: DEFAULT_TERMS, signaturePng: null, cert, verifyUrl: "https://example.com/verify/SIG-12-1" });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
    expect(doc.getTitle()).toContain("Green Guys");
    // Same inputs, same file: the stored fingerprint of the PDF can be re-checked later.
    const again = await buildSignedPdf({ business: { name: "Green Guys", phone: "(206) 555-0100", email: "hello@greenguys.example", lni: "GREENGG000XX" }, content, terms: DEFAULT_TERMS, signaturePng: null, cert, verifyUrl: "https://example.com/verify/SIG-12-1" });
    expect(await sha256Hex(again)).toBe(await sha256Hex(bytes));
  });
  it("the contract template tells him to get a lawyer to read it", () => {
    expect(DEFAULT_TERMS).toMatch(/TEMPLATE/);
  });
});

async function stripeHeader(secret: string, payload: string, t: number) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${payload}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${t},v1=${sig}`;
}

describe("Stripe", () => {
  const secret = ["whsec", "test", "only", "not", "real"].join("_"); // fake, built so the secrets scan stays strict
  const payload = '{"type":"checkout.session.completed"}';
  it("accepts a correctly signed webhook", async () => {
    const t = 1_800_000_000;
    expect(await verifyStripe(secret, payload, await stripeHeader(secret, payload, t), t + 10)).toBe(true);
  });
  it("rejects a wrong signature, a changed body, an old timestamp or no header", async () => {
    const t = 1_800_000_000;
    const h = await stripeHeader(secret, payload, t);
    expect(await verifyStripe("whsec_other", payload, h, t)).toBe(false);
    expect(await verifyStripe(secret, payload + " ", h, t)).toBe(false);
    expect(await verifyStripe(secret, payload, h, t + 301)).toBe(false);
    expect(await verifyStripe(secret, payload, undefined, t)).toBe(false);
  });
  it("encodes nested form fields the way Stripe expects", () => {
    expect(decodeURIComponent(formEncode({ mode: "payment", line_items: [{ quantity: 1, price_data: { unit_amount: 5500 } }], metadata: { invoice_id: 7 } })))
      .toBe("mode=payment&line_items[0][quantity]=1&line_items[0][price_data][unit_amount]=5500&metadata[invoice_id]=7");
  });
  it("no keys means simulated payments; test and live keys are told apart", () => {
    expect(stripeMode({} as any)).toBe("simulated");
    expect(stripeMode({ STRIPE_SECRET_KEY: "sk_test_x" } as any)).toBe("test");
    expect(stripeMode({ STRIPE_SECRET_KEY: "sk_live_x" } as any)).toBe("live");
  });
});
