# ShelvX Stage 6: Administration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The administrator manages users, the beta list, deletion requests, failures and savings mode without seeing anyone's inventory. People can ask to delete their account or household, and report a problem.

**Architecture:** One callable, `admin`, checks the administrator on the server, runs one named action and writes the audit log. Suspending someone moves their memberships to a server-only document, so every existing Firestore and Storage rule blocks them at once and their devices wipe themselves (Stage 4). Deletions are requests that only the administrator can approve, and they continue from the hourly job if interrupted.

**Tech Stack:** Stage 5 stack. No new library.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (Hebrew; sections 4 "מצב חיסכון", 5, 6 "מחיקה באישור אדמין" and "ממשק אדמין", 7, 8)

**Branch:** `stage-6-admin`, from the tip of `stage-5-warranty`. The product owner waived the per-stage stops on 2026-12-17.

## Global Constraints

- All earlier constraints apply: phone first, `he` and `en`, no hard-coded text, logical CSS, emulators only, doc comments, one `CHANGELOG.md` line per task, never push.
- Someone who is not an administrator is refused on the server. Nothing is deleted without an approval.
- The administrator never sees item names, locations, photos, receipts or household names.
- Every administrator action is logged with who, what, whom and when.

## Decisions made here

| Topic | Decision | Reason |
|---|---|---|
| Who is an administrator | Custom claim `admin`, set only by a script, read fresh from the account on every call. Outside the emulators the sign-in must be Google | Removing the claim works at once. Firebase does not report Google's two-step verification, so whoever grants the claim checks it (Stage 7 checklist) |
| Suspension and a waiting account deletion | Memberships are parked in `parked/{uid}`; a suspended account is also disabled in Auth | Works at once, also with a token that is still valid, and needs no extra read per rule |
| Unsynced edits on a suspended device | Lost | The server refuses them |
| Household deletion | Members keep access until the approval, and the page says a request is waiting. The owner can cancel | The spec suspends access for accounts; other members should not lose theirs before a review |
| Deleting a household with members | Allowed for the owner. Each member moves to another household or gets a new one | Same as being removed |
| Deleting an account that owns a shared household | Refused until ownership is handed over | Spec, "משק בית" |
| Recent sign-in | The server requires a sign-in from the last 5 minutes | Spec, "התחברות" |
| Deleted person's beta place | Removed | It holds their address |
| Savings mode in `storage.rules` | Replaces the check that the item exists | A Storage rule may read two documents. Files without an item were already possible and are counted in the total volume |
| Automatic savings mode | The switch is built; connecting it to the budget alert is Stage 7 | Needs the cloud |
| Volume | The whole bucket is measured once a day and on request | Listing is a paid operation |
| Mails to people and to administrators | Through `MailSender` | Local until a provider is chosen |

## Review Focus

1. A request is approved while the person cancels it, or twice at the same time: one clear result. (Task 2)
2. A deletion stops halfway (Storage fails, timeout): access stays closed, the next run finishes it, and nothing of other people is deleted. (Task 2)
3. A suspended or waiting person tries old tokens, invitations, owner actions or a second device. (Tasks 1, 2)
4. A normal member opens `/admin` or calls the function directly, or an administrator's claim was just removed. (Task 3)
5. Error reports: item names leaking through error text, or a loop that sends hundreds. (Tasks 3, 4)

## File Structure

```text
shared/src/admin.ts                       action, result and report types, limits
functions/src/access.ts                   park and restore memberships
functions/src/deletions.ts                request, cancel, approve, carry out, reminders
functions/src/admin/{index,users,failures,system}.ts, functions/src/reports.ts, functions/src/savings.ts
scripts/make-admin.mjs                    npm run admin -- you@example.com
app/src/admin/*                           five pages, loaded only by administrators
app/src/account/{DeleteAccountPage,DeletionPendingPage,ReportPage,ErrorReporter}.tsx, accountApi.ts
tests/rules/admin.test.ts, e2e/admin.spec.ts
```

---

### Task 1: Parking access

**Produces:** `park(db, tx-safe, uid, reason: "suspended" | "deletion")`, `restore(db, uid, reason)`; `parked/{uid} = { reasons[], memberships[{ householdId, joinedAt }] }`.

- [x] Failing tests: parking removes every membership at once and keeps it; a second reason keeps access closed until both are gone; restoring gives back roles and joining dates, skips deleted households, and creates a new one when none is left; a parked person cannot accept an invitation, invite, remove or rename.
- [x] Implement, `npm run test:functions`, commit.

### Task 2: Deletion requests

**Produces:** callables `requestDeletion { type, householdId? } -> { status: "requested" | "must_transfer" | "reauth" }`, `cancelDeletion { type, householdId? }`; `approveDeletion(db, deps, id, adminUid)`, `continueDeletions(db, deps)`, `remindAdmins(db, deps, now)`; `deletionRequests/{account_uid | household_id}`; flag `deletionRequestedAt` on the profile or the household.

- [x] Failing tests: the Review Focus lines 1 to 3; files, items, locations, reminders, invitations, outbox, reports, devices, beta place and Auth account are gone and other households are untouched; items stay in a shared household; handing a household over cancels its request; mails at once and after 7 and 21 days, each once.
- [x] Implement, `npm run test:functions`, commit.

### Task 3: Administrator actions, reports, savings mode

**Produces:** callable `admin { action, ...input }` with `overview, users, user, suspend, unsuspend, sendReset, sendVerify, allowlist, allow, disallow, deletions, approve, failures, resolve, retry, runAlerts, setSavings, measure, audit`; callable `reportError`; `config/app { savings }`; `system/storage`.

- [x] Failing tests: refusal for everyone else and for a removed claim; each action and its audit entry; no item or household name in any answer; savings blocks uploads, sign-up and a new person's invitation, and not existing people; 20 reports a day per person.
- [x] Implement with rules, `npm run test:functions`, `npm run test:rules`, commit.

### Task 4: Screens for everyone

- [x] Delete account (signs in again first), waiting page with cancel, delete household, report a problem, automatic error reports without content, "sign-up is paused", "uploads are paused". A session the server ended wipes the device, photos included.
- [x] Failing tests first, `npm test`, commit.

### Task 5: Administrator screens

- [x] `/admin` with users, beta, deletion requests, failures and system. Loaded only for administrators. Every approval and suspension asks first.
- [x] Failing tests first, `npm test`, commit.

### Task 6: End to end and docs

- [x] `npm run admin`; E2E in six projects: non-administrator refused; suspend and release; account deletion requested, cancelled, requested again and approved; household deletion; savings mode; problem report; no sideways scroll.
- [x] `npm run check` from PowerShell. One Opus review, fix critical and important findings RED→GREEN, update README and the roadmap, commit.

## Not in this stage

The budget trigger, granting the claim in the cloud, App Check and a real mail provider (Stage 7).
