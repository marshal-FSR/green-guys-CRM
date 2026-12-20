import { describe, expect, it } from "vitest";
import { parseCsv, toCsv, normPhone, normEmail, normAddress, guessColumns } from "../src/lib/csv";
import { fill, sendAfter, DEFAULT_TEMPLATES } from "../src/lib/messages";

describe("CSV import and export", () => {
  it("reads quoted cells, commas, quotes and line breaks", () => {
    expect(parseCsv('\uFEFFName,Address\r\n"Whitfield, Dana","5512 22nd Ave NW\nSeattle"\n"Say ""hi""",x\n\n')).toEqual([["Name", "Address"], ["Whitfield, Dana", "5512 22nd Ave NW\nSeattle"], ['Say "hi"', "x"]]);
  });
  it("round-trips", () => {
    const rows = [{ a: 'x,"y"', b: 2, c: null }];
    const back = parseCsv(toCsv(rows));
    expect(back).toEqual([["a", "b", "c"], ['x,"y"', "2", ""]]);
  });
  it("normalizes for duplicate checks", () => {
    expect(normPhone("+1 (206) 555-0100")).toBe("2065550100");
    expect(normEmail("  Dana@Example.COM ")).toBe("dana@example.com");
    expect(normAddress("5512 22nd Avenue Northwest, Seattle")).toBe(normAddress("5512 22nd Ave NW"));
  });
  it("guesses columns from a header", () => {
    expect(guessColumns(["Client Name", "Mobile", "E-mail", "Street Address"])).toEqual({ name: 0, phone: 1, email: 2, address: 3 });
  });
});

describe("messages", () => {
  it("fills templates and leaves unknown blanks visible", () => {
    expect(fill("Hi {first}, {amount} is due. {missing}", { first: "Dana", amount: "$55.00" })).toBe("Hi Dana, $55.00 is due. {missing}");
  });
  it("quiet hours hold texts until morning", () => {
    const q = { start: 20, end: 8 };
    expect(sendAfter(new Date("2027-05-04T12:00:00Z"), 12, q)).toBeNull();
    const at = sendAfter(new Date("2027-05-04T22:30:00Z"), 21, q)!;
    expect((at.getTime() - new Date("2027-05-04T22:30:00Z").getTime()) / 3_600_000).toBeCloseTo(10.5, 5);
    expect(sendAfter(new Date("2027-05-04T10:00:00Z"), 3, q)).not.toBeNull();
    expect(sendAfter(new Date("2027-05-04T10:00:00Z"), 8, q)).toBeNull();
  });
  it("every template the code uses exists", () => {
    const keys = DEFAULT_TEMPLATES.map((t) => t.key);
    for (const k of ["quote_sent", "sign_reminder", "sign_code", "visit_tomorrow", "on_my_way", "rain_delay", "invoice", "invoice_reminder", "receipt", "autopay_failed", "renewal", "offer", "thank_you", "signed_copy"]) expect(keys).toContain(k);
  });
});
