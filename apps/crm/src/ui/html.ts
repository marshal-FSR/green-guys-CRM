/** Safe HTML building: everything put into html`...` is escaped unless it's already html (or raw()). */
export class Html { constructor(public s: string) {} toString() { return this.s; } }
export const raw = (s: string) => new Html(s);
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function part(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return "";
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map(part).join("");
  return esc(v);
}
export function html(strings: TemplateStringsArray, ...vals: unknown[]): Html {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Html(out);
}
/** JSON for a <script> tag, safe from "</script>". */
export const jsonScript = (v: unknown) => raw(JSON.stringify(v).replace(/</g, "\\u003c"));
export const when = (cond: unknown, h: () => Html | string) => (cond ? h() : "");
