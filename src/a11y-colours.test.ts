/**
 * Colour guard (WCAG 2.2 AA, 1.4.3 and 1.4.11). Green and amber at 500 / 600 are
 * 2.0-3.3:1 on the light card and page, so small text in them fails 4.5:1 and
 * most icons fail 3:1. The tokens replace them: text-(--brand-text) for success,
 * text-warning for a warning, text-destructive for an error, text-primary-text
 * for a link or accent. A dark: variant is fine (green-500 is 7:1 on the dark
 * card). A genuine exception carries `a11y-colour-ok: <reason>` on its line or
 * the line above.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RSVP_DOT_TOKENS } from "./components/calendar-viewer";

const SRC = resolve(__dirname);
const MARK = /a11y-colour-ok:\s*\S/;
// Any variant prefix except dark: (hover:, group-hover:, data-[x]: still render on light).
const BANNED = /(?<![\w\-[:])((?:[\w-]+(?:-\[[^\]]*\])?:)*)((?:text|ring)-(?:green|amber|yellow)-[56]00)(?![\w-])/g;

function offendingClasses(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(BANNED)) {
    if (m[1].split(":").includes("dark")) continue;
    out.push(m[1] + m[2]);
  }
  return out;
}

function scanSource(file: string, text: string): string[] {
  const lines = text.split("\n");
  const errors: string[] = [];
  lines.forEach((line, i) => {
    const bad = offendingClasses(line);
    if (!bad.length) return;
    if (MARK.test(line) || (i > 0 && MARK.test(lines[i - 1]))) return;
    errors.push(`${file}:${i + 1} ${bad.join(" ")}`);
  });
  return errors;
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : tsxFiles(p);
    return e.name.endsWith(".tsx") && !e.name.includes(".test.") ? [p] : [];
  });
}

describe("a11y colour guard", () => {
  it("flags light-mode green / amber 500-600 and passes dark: variants and tokens", () => {
    expect(offendingClasses('className="text-xs text-green-600"')).toEqual(["text-green-600"]);
    expect(offendingClasses("'text-amber-500 hover:text-amber-600'")).toEqual(["text-amber-500", "hover:text-amber-600"]);
    expect(offendingClasses('"ring-2 ring-green-500"')).toEqual(["ring-green-500"]);
    expect(offendingClasses('"text-yellow-600"')).toEqual(["text-yellow-600"]);
    expect(offendingClasses('"text-green-700 dark:text-green-500 dark:hover:text-amber-600"')).toEqual([]);
    expect(offendingClasses('"text-(--brand-text) text-warning bg-green-500/10 fill-amber-500"')).toEqual([]);
  });

  it("names file and line, and honours the marker on the line or the line above", () => {
    expect(scanSource("a.tsx", 'const a = 1;\n<p className="text-amber-600" />')).toEqual(["a.tsx:2 text-amber-600"]);
    expect(scanSource("a.tsx", '<p className="text-amber-600" /> {/* a11y-colour-ok: on a dark scrim */}')).toEqual([]);
    expect(scanSource("a.tsx", '// a11y-colour-ok: on a dark scrim\n<p className="text-amber-600" />')).toEqual([]);
    expect(scanSource("a.tsx", '// a11y-colour-ok:\n<p className="text-amber-600" />')).toHaveLength(1);
  });

  it("keeps low-contrast green and amber text out of src/**/*.tsx", () => {
    const errors = tsxFiles(SRC).flatMap((f) => scanSource(relative(SRC, f), readFileSync(f, "utf8")));
    expect(errors).toEqual([]);
  });
});

// ── Token contrast for the calendar RSVP dots (1.4.11, 3:1) ─────────────────
// Every theme x light/dark, resolved through the cascade the browser applies
// (:root, .dark, [data-theme], [data-theme].dark) from index.css itself.
const css = readFileSync(join(SRC, "index.css"), "utf8");
const THEMES = ["default", "mono", "claude", "amber", "ocean", "bubblegum", "vercel", "neo-brutal"] as const;
type Vars = Record<string, string>;

function cssBlocks(src: string): Map<string, Vars> {
  const blocks = new Map<string, Vars>();
  for (const m of src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].split(";").pop()!.trim().replace(/\s+/g, " ");
    const vars: Vars = {};
    for (const v of m[2].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) vars[v[1]] = v[2].trim();
    if (Object.keys(vars).length) blocks.set(selector, { ...(blocks.get(selector) ?? {}), ...vars });
  }
  return blocks;
}
const blocks = cssBlocks(css);
function cascade(id: string, dark: boolean): Vars {
  const get = (sel: string) => blocks.get(sel) ?? {};
  const theme = id === "default" ? {} : get(`[data-theme="${id}"]`);
  const themeDark = id === "default" ? {} : get(`[data-theme="${id}"].dark`);
  return dark ? { ...get(":root"), ...get(".dark"), ...theme, ...themeDark } : { ...get(":root"), ...theme };
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** Relative luminance of a #rrggbb or oklch() value, after the browser clips to sRGB. */
function luminance(value: string, vars: Vars, depth = 0): number {
  const v = value.trim();
  const ref = /^var\(\s*--([a-z0-9-]+)\s*\)$/i.exec(v);
  if (ref) {
    if (depth > 10 || vars[ref[1]] == null) throw new Error(`cannot resolve ${v}`);
    return luminance(vars[ref[1]], vars, depth + 1);
  }
  let rgb: number[];
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  const lch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(v);
  if (hex) {
    const n = parseInt(hex[1], 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => toLinear(c / 255));
  } else if (lch) {
    const L = +lch[1] / (lch[2] ? 100 : 1);
    const h = (+lch[4] * Math.PI) / 180;
    const a = +lch[3] * Math.cos(h);
    const b = +lch[3] * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((c) => toLinear(clamp(toGamma(c))));
  } else throw new Error(`cannot read colour "${v}"`);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(fg: string, bg: string, vars: Vars = {}): number {
  const [hi, lo] = [luminance(fg, vars), luminance(bg, vars)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("calendar RSVP dots", () => {
  it("measures known pairs correctly", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    // Tailwind v4 amber-500, the old "maybe" dot: about 2:1 on the light page.
    expect(contrast("oklch(76.9% 0.188 70.08)", "#f5f5f5")).toBeCloseTo(1.97, 1);
  });

  it("draws every RSVP dot in a theme token", () => {
    expect(RSVP_DOT_TOKENS).toEqual({ accepted: "--brand-text", tentative: "--warning", declined: "--destructive", "needs-action": "--muted-foreground" });
    // The classes the dots render with must be those same tokens, and the dot stays out
    // of the accessibility tree (the RSVP word beside it carries the status).
    const src = readFileSync(join(SRC, "components/calendar-viewer.tsx"), "utf8");
    const map = /const RSVP_DOT: [^=]*=\s*\{([^}]*)\}/.exec(src)?.[1] ?? "";
    for (const [status, token] of Object.entries(RSVP_DOT_TOKENS)) {
      expect(map).toContain(`'${status}': 'bg-(${token})'`.replace(/^'(\w+)'/, "$1"));
    }
    expect(src).toMatch(/<span aria-hidden="true"[^>]*\$\{RSVP_DOT\[status\]\}/);
  });

  for (const id of THEMES) {
    for (const dark of [false, true]) {
      it(`${id} ${dark ? "dark" : "light"}: each dot clears 3:1 on the page and on a card`, () => {
        const vars = cascade(id, dark);
        for (const token of Object.values(RSVP_DOT_TOKENS)) {
          for (const bg of ["--background", "--card"]) {
            const r = contrast(`var(${token})`, `var(${bg})`, vars);
            expect({ pair: `${token} on ${bg}`, ok: r >= 3 }).toEqual({ pair: `${token} on ${bg}`, ok: true });
          }
        }
      });
    }
  }
});
