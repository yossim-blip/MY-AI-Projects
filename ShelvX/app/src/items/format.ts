import { getLocale } from "../i18n";

/** Formats an ISO date (`YYYY-MM-DD`) for the current language, without time zone shifts. */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}
