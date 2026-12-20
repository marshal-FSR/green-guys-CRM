/** CSV in and out (Excel and Google Sheets style quoting). Pure; tested. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

export const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map((r) => cols.map((k) => csvCell(r[k])).join(","))].join("\n");
};

/** For duplicate checks: digits of a phone, lowercased email, a simplified address. */
export const normPhone = (p: string | null | undefined) => String(p ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
export const normEmail = (e: string | null | undefined) => String(e ?? "").trim().toLowerCase();
export const normAddress = (a: string | null | undefined) => String(a ?? "").toLowerCase().split(",")[0].replace(/\b(avenue|ave)\b/g, "ave").replace(/\b(street|st)\b/g, "st").replace(/\b(north|n)\b/g, "n").replace(/\b(northwest|nw)\b/g, "nw").replace(/[^a-z0-9]/g, "");

/** Guess which column is which from the header row. */
export function guessColumns(header: string[]) {
  const find = (...words: string[]) => header.findIndex((h) => words.some((w) => h.toLowerCase().includes(w)));
  return { name: find("name", "customer", "client"), phone: find("phone", "mobile", "cell"), email: find("email", "e-mail"), address: find("address", "street") };
}
