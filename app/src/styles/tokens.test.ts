import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(__dirname, "tokens.css"), "utf8");

/** Reads `--name: #hex;` declarations from tokens.css. */
const tokens = Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2]]));

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("design tokens", () => {
  test("the theme is dark", () => {
    expect(css).toMatch(/color-scheme:\s*dark/);
    expect(luminance(tokens["color-bg"])).toBeLessThan(0.02);
  });

  // [text, background]: every pair the app draws must reach WCAG AA for normal text (4.5:1).
  const pairs: [string, string][] = [
    ["color-text", "color-bg"], ["color-text", "color-surface"],
    ["color-muted", "color-bg"], ["color-muted", "color-surface"],
    ["color-primary", "color-bg"], ["color-primary", "color-surface"],
    ["color-primary-contrast", "color-primary"],
    ["color-danger", "color-bg"], ["color-danger", "color-surface"],
    ["color-badge-text", "color-badge-bg"], ["color-warn-text", "color-warn-bg"], ["color-bad-text", "color-bad-bg"],
  ];
  test.each(pairs)("%s on %s reaches 4.5:1", (fg, bg) => {
    expect(tokens[fg], fg).toBeDefined();
    expect(tokens[bg], bg).toBeDefined();
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
