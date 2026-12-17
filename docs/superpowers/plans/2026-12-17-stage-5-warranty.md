# ShelvX Stage 5: Warranty Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People see which warranties end soon or ended, and get one push or email at 30, 14 and 7 days before expiry, at about 09:00 in the household's time zone and in their own language.

**Architecture:** The hourly `maintenance` job finds households where it is now morning, records each due threshold once, and in the same write puts one message per person and channel into an outbox. A second step delivers the outbox through `MailSender` and `PushSender` interfaces. Locally both write to a Firestore collection that only tests and scripts read.

**Tech Stack:** Stage 4 stack plus `firebase/messaging` (part of the installed `firebase` package). No new library.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (Hebrew; sections 5, 6 "התראות" and "מצב אחריות", 7)

**Branch:** `stage-5-warranty`, from the tip of `stage-4-sharing`.

**Approval:** The product owner waived the per-stage stops on 2026-12-17. The mail provider and the sender address are still theirs to choose, so this stage has no provider code: mail is simulated locally and an unconfigured environment records a clear failure.

## Global Constraints

- All earlier constraints apply: phone first, `he` and `en`, no hard-coded text, logical CSS, emulators only, doc comments, one `CHANGELOG.md` line per task, never push.
- Thresholds are 30, 14 and 7 days. Each is sent once per item and expiry date. If several have passed, only the one nearest to expiry is sent. A changed date starts a new cycle.
- Push goes to members who turned it on, email to members with a verified address who did not turn it off.
- Alerts must not reach a person after they signed out on that device or left the household.

## Decisions made here

| Topic | Decision | Reason |
|---|---|---|
| Sending hours | Runs that fall at 09:00 to 11:59 household time | A missed or failed run is repeated the same morning, never at night |
| One message for several items | One message per person, channel and household, listing up to 10 items | Ten expiring items must not mean ten emails |
| Order of writes | Threshold records and outbox messages in one atomic batch, then delivery | A crash cannot send twice or lose an alert |
| Failed delivery | Tried up to 3 times in hourly runs, then kept as failed for the admin (Stage 6) | Spec section 6, admin "תקלות" |
| Crash during a delivery | Marked failed, not repeated automatically | It may have been sent; once is the rule |
| Cost | Only households where it is morning are read, and only their items expiring within 30 days | Stays in the free quota |
| Push switch | Per device. Signing out ends this device's subscription | A shared phone must not show the previous person's alerts |
| Message text | Built on the server in the person's language; item names only go to members | Admins do not see them |

## Review Focus

1. The job runs twice at the same moment, or crashes halfway: nobody gets an alert twice. (Task 2)
2. A household near a date line or a clock change: the right day and hour. (Tasks 1, 2)
3. An item is added with 5 days left, its date is changed, or it is trashed before the morning: one alert for the nearest threshold, a new cycle, or none. (Tasks 1, 2)
4. The push permission is denied, the browser has no push, or it is an iPhone browser tab: the page explains what to do. (Task 4)
5. Someone signs out, also offline, or is removed from the household: no further alerts on that device. (Tasks 2, 4)

## File Structure

```text
shared/src/alerts.ts                 thresholds, due threshold, sending hours
functions/src/alerts/{find,deliver,messages,senders,index}.ts
functions/src/alerts.emulator.test.ts
app/src/warranty/WarrantyPage.tsx
app/src/alerts/{pushClient,alertsApi}.ts, AlertSettings.tsx
app/public/push-sw.js                service worker part that shows a push
tests/rules/devices.test.ts, e2e/warranty.spec.ts, scripts/run-alerts.mjs
```

---

### Task 1: Shared rules and the warranty page

**Interfaces, produced:**

```ts
ALERT_THRESHOLDS = [7, 14, 30] as const; type Threshold = 7 | 14 | 30
daysLeft(expiresOn: string, today: string): number
dueThreshold(days: number): Threshold | null            // <0 null, 0..7 -> 7, 8..14 -> 14, 15..30 -> 30, >30 null
isAlertHour(timeZone: string, now: Date): boolean       // local hour 9, 10 or 11
reminderId(itemId: string, expiresOn: string, t: Threshold): string   // `${itemId}_${expiresOn}_${t}`
```

- [ ] Failing tests: every boundary (-1, 0, 7, 8, 14, 15, 30, 31); hours across Asia/Jerusalem, America/New_York on a clock change, Pacific/Kiritimati; the page lists soon (nearest first) and expired (latest first), uses household time, links to the item, shows today as the last day, and has an empty state.
- [ ] Implement, run `npm test`: PASS. Commit.

### Task 2: Find, record and deliver on the server

**Interfaces, produced:**

```ts
interface MailSender { send(m: { to: string; subject: string; text: string }): Promise<void> }
interface PushSender { send(token: string, m: { title: string; body: string; url: string }): Promise<"sent" | "gone"> }
queueAlerts(db, now): Promise<{ households: number; queued: number }>
deliverAlerts(db, deps: { mail; push; emails(uids): Promise<Map<string, string>> }, now): Promise<{ sent: number; failed: number }>
runAlerts(db, deps, now)                                 // both, and records `system/alerts { lastRunAt, sent, failed, error }`
// outbox/{id}: householdId, uid, channel, locale, items[{name, expiresOn, days}], total, status: pending|sending|sent|failed, attempts, code, createdAt, claimedAt
```

- [ ] Failing tests: each threshold once over 40 simulated days of hourly runs; two parallel runs queue once and deliver once; late start sends only the nearest; changed date; trashed item; no alert outside the hours; language per person; switched-off channels, unverified or disabled accounts and non-members get nothing; a person removed between queueing and delivery gets nothing; a dead push token is deleted; failure is retried up to 3 times; an interrupted delivery is marked failed; unconfigured mail fails with `not_configured`; one broken household does not stop the others; old records are purged.
- [ ] Implement; add to `maintenance`; `devRunAlerts` is exported only under the Functions emulator. Run `npm run test:functions`: PASS. Commit.

### Task 3: Rules for devices and server collections

- [ ] Failing tests: a person reads, writes and deletes only their own `users/{uid}/devices/{id}` with a token of 1 to 4096 characters and server time; `reminders`, `outbox`, `system` and `devMessages` are closed to clients.
- [ ] Implement, run `npm run test:rules`: PASS. Commit.

### Task 4: Alert settings and push on the device

**Interfaces, produced:** `pushSupport(): "ready" | "denied" | "needs_install" | "unsupported"`, `enablePush(uid)`, `disablePush(uid)`, `unsubscribeDevice()`, `isPushOnHere()`.

- [ ] Failing tests: each support state and its text; turning on asks for permission, stores the device and sets `pushEnabled`; refusing changes nothing; turning off removes the device; email switch; sign-out removes the device and the subscription, and still succeeds offline; the service worker shows the notification and opens its page.
- [ ] Implement, run `npm test`: PASS. Commit.

### Task 5: End to end, local run and docs

- [ ] `npm run alerts` runs the job once against the running emulators (`--at 2027-01-05T07:00:00Z` optional) and prints the simulated messages.
- [ ] E2E in all six projects: the warranty page after editing a date; alert settings saved; a due item gives one email and one push in the person's language and a second run gives none; a push shows a notification; no sideways scroll.
- [ ] `npm run check` from PowerShell: PASS. One Opus review, fix critical and important findings RED→GREEN, update the roadmap. Commit.

## Not in this stage

A real mail provider (waits for the product owner), real push delivery and iPhone or Android checks (Stage 7), the admin view of failures (Stage 6).
