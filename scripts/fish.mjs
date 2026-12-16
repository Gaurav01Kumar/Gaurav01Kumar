#!/usr/bin/env node
// Generates an animated SVG of a fish swimming through your REAL GitHub
// contribution graph and eating every commit square it passes.
//
// Usage:  node scripts/fish.mjs <username> [outDir]
// Data:   GitHub GraphQL API when GITHUB_TOKEN is set (as in GitHub Actions),
//         otherwise your public contributions page (handy for local testing).
// Output: <outDir>/fish-dark.svg and <outDir>/fish-light.svg
// No dependencies; needs Node 18+.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const user = process.argv[2] || process.env.GITHUB_REPOSITORY_OWNER;
const outDir = process.argv[3] || "dist";
if (!user) throw new Error("Usage: node scripts/fish.mjs <username> [outDir]");

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

// ---------- data ----------
async function fromGraphQL(token) {
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{
    totalContributions weeks{contributionDays{date contributionCount contributionLevel weekday}}}}}}`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "contribution-fish" },
    body: JSON.stringify({ query, variables: { login: user } }),
  });
  const json = await res.json();
  if (json.errors || !json.data?.user) throw new Error("GraphQL error: " + JSON.stringify(json.errors || json));
  const cal = json.data.user.contributionsCollection.contributionCalendar;
  const days = [];
  cal.weeks.forEach((w, x) =>
    w.contributionDays.forEach((d) =>
      days.push({ x, y: d.weekday, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0, date: d.date })));
  return { days, total: cal.totalContributions };
}

async function fromPublicPage() {
  const res = await fetch(`https://github.com/users/${user}/contributions`, { headers: { "User-Agent": "contribution-fish" } });
  if (!res.ok) throw new Error(`Could not load contributions page: ${res.status}`);
  const html = await res.text();
  const days = [];
  const re = /<td[^>]*?data-date="([\d-]+)"[^>]*?id="contribution-day-component-(\d+)-(\d+)"[^>]*?data-level="(\d)"[^>]*>/g;
  for (const m of html.matchAll(re)) {
    days.push({ date: m[1], y: +m[2], x: +m[3], level: +m[4], count: +m[4] });
  }
  if (!days.length) throw new Error("No contribution cells found on the public page");
  const total = Number((html.match(/([\d,]+)\s+contributions?\s+in the last year/) || [, "0"])[1].replace(/,/g, ""));
  return { days, total };
}

// ---------- svg ----------
const CELL = 11, GAP = 4, STEP = CELL + GAP, PAD_X = 30, PAD_TOP = 46, PAD_BOTTOM = 44;
const SEC_PER_CELL = 0.05, PAUSE = 2.5;

const THEMES = {
  dark: {
    bgTop: "#06263a", bgBottom: "#020c16", empty: "#0f2a3d", border: "#123349",
    levels: ["#0f2a3d", "#0e4429", "#006d32", "#26a641", "#39d353"],
    text: "#9ad8ff", sub: "#4f86a8", fish: ["#ffb347", "#ff7a1a"], fin: "#ff5e3a", bubble: "#7fd4ff", weed: "#0d5a4a",
  },
  light: {
    bgTop: "#e6f6ff", bgBottom: "#bfe5fb", empty: "#d6ebf7", border: "#c2dcec",
    levels: ["#d6ebf7", "#9be9a8", "#40c463", "#30a14e", "#216e39"],
    text: "#0b4f75", sub: "#4f86a8", fish: ["#ffb347", "#ff7a1a"], fin: "#e8501f", bubble: "#ffffff", weed: "#4fb39b",
  },
};

function render({ days, total }, t) {
  const cols = Math.max(...days.map((d) => d.x)) + 1;
  const W = PAD_X * 2 + cols * STEP - GAP;
  const H = PAD_TOP + 7 * STEP - GAP + PAD_BOTTOM;
  const cx = (x) => PAD_X + x * STEP + CELL / 2;
  const cy = (y) => PAD_TOP + y * STEP + CELL / 2;

  // Serpentine route: down column 0, up column 1, down column 2 ...
  const route = [];
  for (let x = 0; x < cols; x++) {
    const ys = x % 2 === 0 ? [0, 1, 2, 3, 4, 5, 6] : [6, 5, 4, 3, 2, 1, 0];
    for (const y of ys) route.push({ x, y });
  }
  // start/finish just outside the grid so the fish swims in and out
  const pts = [{ px: cx(0) - STEP * 3, py: cy(0) }, ...route.map((r) => ({ px: cx(r.x), py: cy(r.y) }))];
  const last = route[route.length - 1];
  pts.push({ px: cx(last.x) + STEP * 3, py: cy(last.y) });

  const swim = (pts.length - 1) * SEC_PER_CELL;
  const T = +(swim + PAUSE).toFixed(2);
  const k = (sec) => +(sec / T).toFixed(5);
  const path = "M" + pts.map((p) => `${p.px},${p.py}`).join(" L");

  const cells = days
    .map((d) => {
      const x = PAD_X + d.x * STEP, y = PAD_TOP + d.y * STEP;
      const base = `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5"`;
      if (!d.level) return `${base} fill="${t.empty}"/>`;
      const idx = route.findIndex((r) => r.x === d.x && r.y === d.y) + 1; // +1 for the entry point
      const at = k(idx * SEC_PER_CELL);
      const col = t.levels[d.level];
      return `${base} fill="${col}"><title>${d.count} on ${d.date}</title>` +
        `<animate attributeName="fill" values="${col};${t.empty};${t.empty}" keyTimes="0;${at};1" dur="${T}s" calcMode="discrete" repeatCount="indefinite"/>` +
        `</rect>`;
    })
    .join("\n    ");

  // ambient bubbles + seaweed
  const bubbles = Array.from({ length: 14 }, (_, i) => {
    const bx = PAD_X + ((i * 97) % (W - PAD_X * 2));
    const r = 1.5 + (i % 3);
    const d = 5 + (i % 5);
    return `<circle cx="${bx}" cy="${H}" r="${r}" fill="none" stroke="${t.bubble}" stroke-opacity=".55">
      <animate attributeName="cy" values="${H + 5};-10" dur="${d}s" begin="-${(i * 1.3) % d}s" repeatCount="indefinite"/>
      <animate attributeName="cx" values="${bx};${bx + 6};${bx - 4};${bx}" dur="${d / 2}s" repeatCount="indefinite"/></circle>`;
  }).join("\n  ");
  const weeds = Array.from({ length: 9 }, (_, i) => {
    const wx = 14 + i * ((W - 28) / 8);
    const h = 18 + (i % 3) * 8;
    return `<path d="M${wx},${H} q-6,-${h / 2} 0,-${h} q6,-${h / 3} 0,-${h * 1.4}" stroke="${t.weed}" stroke-width="3" fill="none" stroke-linecap="round">
      <animateTransform attributeName="transform" type="rotate" values="-4 ${wx} ${H};4 ${wx} ${H};-4 ${wx} ${H}" dur="${3 + (i % 3)}s" repeatCount="indefinite"/></path>`;
  }).join("\n  ");

  const fish = `
  <g>
    <animateMotion path="${path}" dur="${T}s" repeatCount="indefinite" rotate="auto"
      keyPoints="0;1;1" keyTimes="0;${k(swim)};1" calcMode="linear"/>
    <g transform="scale(0.95)">
      <path d="M-10,0 L-21,-9 L-18,0 L-21,9 Z" fill="${t.fin}">
        <animateTransform attributeName="transform" type="rotate" values="-14 -10 0;14 -10 0;-14 -10 0" dur="0.35s" repeatCount="indefinite"/>
      </path>
      <path d="M-2,-7 Q2,-15 7,-7 Z" fill="${t.fin}"/>
      <ellipse rx="13" ry="8" fill="url(#fishBody)"/>
      <path d="M-3,-7 Q-6,0 -3,7" stroke="#fff" stroke-opacity=".35" stroke-width="1.5" fill="none"/>
      <circle cx="6" cy="-2.5" r="2.6" fill="#fff"/><circle cx="6.8" cy="-2.5" r="1.4" fill="#111"/>
      <path d="M13,0 L7,-3 L7,3 Z" fill="${t.bgBottom}">
        <animateTransform attributeName="transform" type="scale" values="1 1;1 0.1;1 1" dur="0.25s" repeatCount="indefinite"/>
      </path>
    </g>
  </g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="A fish eating ${user}'s ${total} GitHub contributions">
  <defs>
    <linearGradient id="water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.bgTop}"/><stop offset="1" stop-color="${t.bgBottom}"/></linearGradient>
    <linearGradient id="fishBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.fish[0]}"/><stop offset="1" stop-color="${t.fish[1]}"/></linearGradient>
    <clipPath id="tank"><rect width="${W}" height="${H}" rx="14"/></clipPath>
  </defs>
  <g clip-path="url(#tank)">
  <rect width="${W}" height="${H}" fill="url(#water)"/>
  ${weeds}
  ${bubbles}
  <text x="${PAD_X}" y="28" font-family="Consolas, Menlo, monospace" font-size="13" font-weight="700" fill="${t.text}">🐟 ${user} · ${total.toLocaleString("en-US")} contributions in the last year — chomp chomp</text>
    ${cells}
  ${fish}
  </g>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="13" fill="none" stroke="${t.border}" stroke-width="2"/>
</svg>
`;
}

// ---------- main ----------
const token = process.env.GITHUB_TOKEN;
const data = token ? await fromGraphQL(token) : await fromPublicPage();
await mkdir(outDir, { recursive: true });
for (const [name, theme] of Object.entries(THEMES)) {
  await writeFile(join(outDir, `fish-${name}.svg`), render(data, theme));
}
console.log(`fish: ${data.days.length} days, ${data.total} contributions -> ${outDir}/fish-{dark,light}.svg (source: ${token ? "GraphQL" : "public page"})`);
