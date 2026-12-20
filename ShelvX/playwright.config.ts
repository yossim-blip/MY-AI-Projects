import { defineConfig, devices, type Project } from "@playwright/test";

const sizes = {
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
} as const;
const locales = ["he-IL", "en-US"] as const;

const ALONE = /savings\.spec\.ts/;
const PROJECTS = Object.keys(sizes).flatMap((size) => locales.map((locale) => `${size}-${locale}`));

// Six projects: phone, tablet and desktop, each in Hebrew and English.
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 4,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4173", ...devices["Desktop Chrome"] },
  projects: (Object.keys(sizes) as (keyof typeof sizes)[]).flatMap((size) =>
    locales.map((locale): Project => ({
      name: `${size}-${locale}`,
      testIgnore: ALONE,
      use: { ...devices["Desktop Chrome"], ...sizes[size], locale, timezoneId: "Asia/Jerusalem" },
    })),
  ).concat({
    // Savings mode is one switch for everyone and would refuse the other tests' sign-ups, so it runs after all of them.
    name: "alone", testMatch: ALONE, dependencies: PROJECTS, use: { ...devices["Desktop Chrome"], ...sizes.phone, locale: "he-IL", timezoneId: "Asia/Jerusalem" },
  }),
  // Production build against the emulators (mode "e2e"), served by vite preview.
  webServer: {
    command: "npm run build:e2e -w app && npm run preview -w app -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
