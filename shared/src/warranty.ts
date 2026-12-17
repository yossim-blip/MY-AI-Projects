/** Household date and warranty status. Same rule on client and server (spec section 5). */

export type WarrantyStatus = "none" | "active" | "expiring_soon" | "expired";

/** Today's date `YYYY-MM-DD` in an IANA time zone. An unknown zone falls back to UTC. */
export function todayIn(timeZone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** `none` without a date, `expired` after the day, `expiring_soon` for 0 to 30 days left, else `active`. */
export function warrantyStatus(expiresOn: string | null, today: string): WarrantyStatus {
  if (!expiresOn) return "none";
  const left = dayNumber(expiresOn) - dayNumber(today);
  return left < 0 ? "expired" : left <= 30 ? "expiring_soon" : "active";
}
