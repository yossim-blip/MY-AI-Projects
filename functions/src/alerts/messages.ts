/** Alert texts in the person's language. Adding a language means adding an entry to `TEXT`. */
import { LOCALE_META, isLocale, type Locale } from "@shelvx/shared";
import type { MailMessage, PushMessage } from "./senders";

/** An item of an alert, with the days left on the day it is delivered. */
export interface AlertItem { name: string; expiresOn: string; days: number }
export interface AlertContent { locale: string; household: string; householdId: string; items: AlertItem[]; appUrl: string }

/** Starts a Hebrew line, so that one beginning with a Latin name is still laid out right to left. */
const RLM = "\u200f";
/** Keeps a name of either direction from reordering the text around it. */
const isolate = (name: string) => `\u2068${name}\u2069`;
const MAIL_ITEMS = 10;
const PUSH_ITEMS = 3;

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
    line: (name, date, left) => `${RLM}${name}: עד ${date} (${left})`,
    left: (d) => (d <= 0 ? "היום הוא היום האחרון" : d === 1 ? "נותר יום אחד" : d === 2 ? "נותרו יומיים" : `נותרו ${d} ימים`),
    more: (n) => `ועוד ${n}`,
    household: (name) => `משק בית: ${name}`,
    open: (url) => `לכל הפריטים: ${url}`,
    off: "אפשר לכבות את המיילים האלה ב-ShelvX, בהגדרות.",
  },
};

/** One line, without control or direction characters, so a name cannot add lines or reorder the message. */
export const cleanName = (v: unknown): string =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "?";

const formatDate = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

/** The warranty page, told which household the alert is about. */
const pageOf = (c: AlertContent) => `/warranty?home=${encodeURIComponent(c.householdId)}`;

function build(c: AlertContent, max: number): { title: string; lines: string[]; locale: Locale } {
  const locale = isLocale(c.locale) ? c.locale : "en";
  const t = TEXT[locale];
  const lines = c.items.slice(0, max).map((i) => t.line(isolate(i.name), formatDate(i.expiresOn, locale), t.left(i.days)));
  if (c.items.length > max) lines.push(t.more(c.items.length - max));
  return { title: c.items.length === 1 ? t.one(c.items[0]!.name) : t.many(c.items.length), lines, locale };
}

/** The email for one person. */
export function mailFor(c: AlertContent, to: string): MailMessage {
  const { title, lines, locale } = build(c, MAIL_ITEMS);
  const t = TEXT[locale];
  return { to, subject: title, text: [...lines, "", t.household(isolate(cleanName(c.household))), t.open(`${c.appUrl}${pageOf(c)}`), "", t.off].join("\n") };
}

/** The push for one device. */
export function pushFor(c: AlertContent): PushMessage {
  const { title, lines, locale } = build(c, PUSH_ITEMS);
  return { title, body: [...lines, TEXT[locale].household(cleanName(c.household))].join("\n"), url: pageOf(c), lang: locale, dir: LOCALE_META[locale].dir };
}
