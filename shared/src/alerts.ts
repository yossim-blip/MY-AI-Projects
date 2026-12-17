/** When a warranty alert is due. Same rules for the server job and the warranty page. */

/** Days before expiry at which an alert is sent, nearest first. */
export const ALERT_THRESHOLDS = [7, 14, 30] as const;
export type Threshold = (typeof ALERT_THRESHOLDS)[number];
/** Furthest threshold: items that expire later than this need no attention. */
export const ALERT_WINDOW_DAYS = 30;
/** Alerts go out in runs between these local hours (the end is excluded), so a failed run is repeated the same morning. */
const FIRST_HOUR = 9;
const END_HOUR = 12;

/** Whole days from `today` to `expiresOn` (both `YYYY-MM-DD`). 0 is the last day, negative means expired. */
export const daysLeft = (expiresOn: string, today: string): number =>
  (Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;

/** The date `days` after an ISO date. */
export const addDays = (iso: string, days: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The threshold an item is at: the nearest one to expiry that has passed, or null when it expired or is far away. */
export function dueThreshold(days: number): Threshold | null {
  if (days < 0) return null;
  return ALERT_THRESHOLDS.find((t) => days <= t) ?? null;
}

/** Whether alerts may go out now in this time zone (about 09:00). An unknown zone counts as UTC, as in `todayIn`. */
export function isAlertHour(timeZone: string, now: Date): boolean {
  let hour: number;
  try { hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now)); } catch { hour = now.getUTCHours(); }
  return hour >= FIRST_HOUR && hour < END_HOUR;
}

/** Id of the record that a threshold was handled. A changed date gives new ids, which starts a new cycle. */
export const reminderId = (itemId: string, expiresOn: string, t: Threshold): string => `${itemId}_${expiresOn}_${t}`;

/** Items that need attention: ending within 30 days (nearest first) and already ended (latest first). */
export function warrantyLists<I extends { warrantyExpiresOn: string | null }>(items: readonly I[], today: string): { soon: I[]; expired: I[] } {
  const limit = addDays(today, ALERT_WINDOW_DAYS);
  const dated = items.filter((i): i is I & { warrantyExpiresOn: string } => i.warrantyExpiresOn !== null && i.warrantyExpiresOn <= limit)
    .sort((a, b) => (a.warrantyExpiresOn < b.warrantyExpiresOn ? -1 : a.warrantyExpiresOn > b.warrantyExpiresOn ? 1 : 0));
  return { soon: dated.filter((i) => i.warrantyExpiresOn >= today), expired: dated.filter((i) => i.warrantyExpiresOn < today).reverse() };
}

