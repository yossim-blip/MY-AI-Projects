/** Alert texts in the person's language. Adding a language means adding an entry to `TEXT`. */
import { isLocale, type Locale } from "@shelvx/shared";
import type { MailMessage, PushMessage } from "./senders";

/** An item of an alert, with the days left on the day it is delivered. */
export interface AlertItem { name: string; expiresOn: string; days: number }
export interface AlertContent { locale: string; household: string; items: AlertItem[]; total: number; appUrl: string }

const MAIL_ITEMS = 10;
const PUSH_ITEMS = 3;
/** Most items stored with one message: more are only counted. */
export const STORED_ITEMS = MAIL_ITEMS;

interface Text {
  one(name: string): string; many(n: number): string; line(name: string, date: string, left: string): string; left(days: number): string;
  more(n: number): string; household(name: string): string; open(url: string): string; off: string;
}
const TEXT: Record<Locale, Text> = {
  en: {
    one: (name) => `Warranty ends soon: ${name}`,
    many: (n) => `${n} warranties end soon`,
    line: (name, date, left) => `${name}: ends on ${date} (${left})`,
    left: (d) => (d <= 0 ? "today is the last day" : d === 1 ? "1 day left" : `${d} days left`),
    more: (n) => `and ${n} more`,
    household: (name) => `Household: ${name}`,
    open: (url) => `See all: ${url}`,
    off: "You can turn these emails off in ShelvX, under Settings.",
  },
  he: {
    one: (name) => `האחריות מסתיימת בקרוב: ${name}`,
    many: (n) => `ל-${n} פריטים נגמרת האחריות בקרוב`,
    line: (name, date, left) => `${name}: עד ${date} (${left})`,
    left: (d) => (d <= 0 ? "היום הוא היום האחרון" : d === 1 ? "נותר יום אחד" : `נותרו ${d} ימים`),
    more: (n) => `ועוד ${n}`,
    household: (name) => `משק בית: ${name}`,
    open: (url) => `לכל הפריטים: ${url}`,
    off: "אפשר לכבות את המיילים האלה ב-ShelvX, בהגדרות.",
  },
};

/** One line, without control or direction characters, so a name cannot add lines or reorder the message. */
export const cleanName = (v: unknown): string =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "?";

const formatDate = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

function build(c: AlertContent, max: number): { title: string; lines: string[] } {
  const locale = isLocale(c.locale) ? c.locale : "en";
  const t = TEXT[locale];
  const shown = c.items.slice(0, max);
  const lines = shown.map((i) => t.line(i.name, formatDate(i.expiresOn, locale), t.left(i.days)));
  if (c.total > shown.length) lines.push(t.more(c.total - shown.length));
  return { title: c.total === 1 ? t.one(c.items[0]!.name) : t.many(c.total), lines };
}

/** The email for one person. */
export function mailFor(c: AlertContent, to: string): MailMessage {
  const t = TEXT[isLocale(c.locale) ? c.locale : "en"];
  const { title, lines } = build(c, MAIL_ITEMS);
  return { to, subject: title, text: [...lines, "", t.household(cleanName(c.household)), t.open(`${c.appUrl}/warranty`), "", t.off].join("\n") };
}

/** The push for one person. */
export function pushFor(c: AlertContent): PushMessage {
  const { title, lines } = build(c, PUSH_ITEMS);
  return { title, body: lines.join("\n"), url: "/warranty" };
}
