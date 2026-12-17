import { getLocale } from "../i18n";

/** File size for people: kilobytes below 1 MB, otherwise megabytes (unit names follow the current language). */
export function formatSize(bytes: number): string {
  const mb = bytes >= 1_048_576;
  return new Intl.NumberFormat(getLocale(), { style: "unit", unit: mb ? "megabyte" : "kilobyte", maximumFractionDigits: 1 })
    .format(mb ? bytes / 1_048_576 : Math.max(1, Math.round(bytes / 1024)));
}
