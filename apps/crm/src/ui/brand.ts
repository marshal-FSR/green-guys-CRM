/** The Green Guys wordmark: a simple leaf plus the name. Colors come from the Brand page. */
import { esc } from "./html";

export const leafSvg = (green = "#1f5f3a", leaf = "#7bb661", size = 32) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` +
  `<circle cx="32" cy="32" r="31" fill="${esc(green)}"/>` +
  `<path d="M16 46c0-17 11-29 32-30-1 20-13 31-30 31z" fill="${esc(leaf)}"/>` +
  `<path d="M18 46c6-9 13-16 24-22" stroke="${esc(green)}" stroke-width="3" fill="none" stroke-linecap="round"/>` +
  `</svg>`;

export const wordmarkSvg = (name: string, green = "#1f5f3a", leaf = "#7bb661") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="72" viewBox="0 0 360 72" role="img" aria-label="${esc(name)}">` +
  `<g transform="translate(4 4)"><circle cx="32" cy="32" r="31" fill="${esc(green)}"/>` +
  `<path d="M16 46c0-17 11-29 32-30-1 20-13 31-30 31z" fill="${esc(leaf)}"/>` +
  `<path d="M18 46c6-9 13-16 24-22" stroke="${esc(green)}" stroke-width="3" fill="none" stroke-linecap="round"/></g>` +
  `<text x="84" y="48" font-family="Inter,Arial,sans-serif" font-size="34" font-weight="800" letter-spacing="-0.5" fill="${esc(green)}">${esc(name)}</text></svg>`;

/** Placeholder before/after illustrations for sample visits (generated, not real homes). */
export function samplePhotoSvg(kind: "before" | "after", seed: number): string {
  const r = (n: number) => { const x = Math.sin(seed * 999 + n * 77) * 10000; return x - Math.floor(x); };
  const grass = kind === "after" ? "#5fa043" : "#8a9a4a";
  const tufts = Array.from({ length: kind === "after" ? 0 : 40 }, (_, i) =>
    `<path d="M${Math.round(r(i) * 800)} ${330 + Math.round(r(i + 50) * 150)} l6 -${18 + Math.round(r(i + 9) * 22)} l6 ${18 + Math.round(r(i + 3) * 10)}" stroke="#6f7f32" stroke-width="3" fill="none"/>`).join("");
  const stripes = kind === "after" ? Array.from({ length: 8 }, (_, i) => `<rect x="${i * 100}" y="320" width="50" height="280" fill="#6db04d" opacity=".55"/>`).join("") : "";
  const leaves = kind === "before" ? Array.from({ length: 26 }, (_, i) => `<ellipse cx="${Math.round(r(i + 100) * 800)}" cy="${340 + Math.round(r(i + 200) * 220)}" rx="9" ry="5" fill="${["#c0712d", "#d9a334", "#9b4b22"][i % 3]}" transform="rotate(${Math.round(r(i) * 180)} ${Math.round(r(i + 100) * 800)} ${340 + Math.round(r(i + 200) * 220)})"/>`).join("") : "";
  const bed = kind === "after" ? "#5b3a24" : "#7b6a52";
  const house = 140 + Math.round(r(1) * 300);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">` +
    `<rect width="800" height="320" fill="${kind === "after" ? "#cfe3f1" : "#d9dde0"}"/>` +
    `<rect x="${house}" y="120" width="300" height="200" fill="#e9e1d3"/><path d="M${house - 20} 130 L${house + 150} 40 L${house + 320} 130Z" fill="#6b4f3a"/>` +
    `<rect x="${house + 125}" y="220" width="50" height="100" fill="#3f5b4b"/><rect x="${house + 30}" y="170" width="60" height="50" fill="#a9c6d6"/><rect x="${house + 210}" y="170" width="60" height="50" fill="#a9c6d6"/>` +
    `<rect y="320" width="800" height="280" fill="${grass}"/>${stripes}` +
    `<rect x="0" y="300" width="800" height="40" fill="${bed}"/>` +
    Array.from({ length: 7 }, (_, i) => `<circle cx="${60 + i * 115}" cy="${300 - (kind === "after" ? 18 : 28)}" r="${kind === "after" ? 26 : 38}" fill="${kind === "after" ? "#2f7d4a" : "#556b2f"}"/>`).join("") +
    tufts + leaves +
    `<rect x="16" y="16" rx="10" width="${kind === "after" ? 120 : 140}" height="44" fill="rgba(0,0,0,.55)"/><text x="32" y="46" font-family="Arial" font-size="24" font-weight="700" fill="#fff">${kind === "after" ? "AFTER" : "BEFORE"}</text>` +
    `<text x="784" y="584" text-anchor="end" font-family="Arial" font-size="16" fill="rgba(255,255,255,.8)">Sample illustration</text></svg>`;
}
