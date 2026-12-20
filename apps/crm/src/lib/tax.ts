/**
 * Washington sales tax rate by address. All landscaping and lawn maintenance is a taxable retail sale in Washington, at
 * the rate where the work is done. The state's free lookup gives the rate; only street, city and zip are sent, never a name.
 */
export type TaxHit = { pct: number; code: string | null; exact: boolean };

/** Pure. The state answers like "LocationCode=1726 Rate=0.1035 ResultCode=0". Codes 0 to 2 carry a rate. */
export function parseDor(text: string): TaxHit | null {
  const rate = Number((text.match(/Rate=\s*([0-9.]+)/i) ?? [])[1]);
  const result = Number((text.match(/ResultCode=\s*(\d+)/i) ?? [])[1]);
  if (!(rate > 0 && rate < 0.2) || !(result >= 0 && result <= 2)) return null;
  return { pct: Math.round(rate * 10000) / 100, code: (text.match(/LocationCode=\s*(\d+)/i) ?? [])[1] ?? null, exact: result === 0 };
}

/** Pure. "5512 22nd Ave NW, Seattle, WA 98107" into street, city, zip. */
export function splitAddress(address: string | null | undefined) {
  const a = String(address ?? "").trim();
  const zip = (a.match(/\b(9[89]\d{3})\b/) ?? [])[1] ?? "";
  const parts = a.replace(/\b9[89]\d{3}(-\d{4})?\b/, "").split(",").map((x) => x.trim()).filter(Boolean);
  const street = /^\d/.test(parts[0] ?? "") ? parts[0] : "";
  const city = (street ? parts[1] : parts[0] ?? "")?.replace(/\bWA\b\.?/i, "").trim() ?? "";
  return { street, city, zip };
}

export async function lookupTax(address: string | null | undefined, f: typeof fetch = fetch): Promise<TaxHit | null> {
  const { street, city, zip } = splitAddress(address);
  if (!zip) return null;
  try {
    const u = `https://webgis.dor.wa.gov/webapi/AddressRates.aspx?output=text&addr=${encodeURIComponent(street)}&city=${encodeURIComponent(city)}&zip=${zip}`;
    const r = await f(u, { signal: AbortSignal.timeout(5000) });
    return r.ok ? parseDor(await r.text()) : null;
  } catch { return null; }
}
