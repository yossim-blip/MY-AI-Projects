# ShelvX

Phone-first PWA for home storage, items, receipts and warranty expiry. Also used on tablet and desktop.
Hebrew (RTL) and English first. Invite-only beta.

**Status: Stage 6 of 7 (administration).** Stage 1 gave sign-up, sign-in, beta allowlist, personal household, security
rules, responsive shell, settings and PWA. Stage 2 adds the location tree, items, instant search and filters,
trash with undo, offline use and low-cost sync, and a safe sign-out. Stage 3 adds one photo and up to five
receipts or documents per item. Stage 4 adds invitations, members and several households per person. Stage 5 adds the
warranty page and alerts. Stage 6 adds administration, account and household deletion, and problem reports. The cloud comes in Stage 7 (see `docs/superpowers/plans/2026-12-17-shelvx-roadmap.md`). Everything runs on **local emulators only**
(project `demo-shelvx`); there is no cloud project yet.

## Prerequisites

- Node 22 or newer (developed on 24).
- Java 21 or newer for the Firebase emulators. Firebase CLI 15 is used (CLI 16 needs Java 25).
  Project scripts add Java to PATH for their own process only. They look in `SHELVX_JAVA_HOME`, then
  `JAVA_HOME`, then `~/tools/jdk-21` (a portable install). Nothing is changed system-wide.
- Playwright's Chromium for end-to-end tests: `npx playwright install chromium`.
- Storage emulator rules runtime (53 MB, one-time download into `~/.cache/firebase/emulators`): `npx firebase setup:emulators:storage`.

### Corporate proxy (TLS inspection)

If Node downloads fail with certificate errors, trust the Windows certificate store:

```powershell
$env:NODE_OPTIONS = "--use-system-ca"
```

Never disable certificate verification.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Install all workspaces |
| `npm run dev` | Build functions, start Auth/Firestore/Functions/Storage emulators and the app at http://localhost:5173. Local accounts and data are kept in `.emulator-data/` (git-ignored) and restored on the next start. Stop with Ctrl+C (it exports on exit); delete the folder to reset |
| `npm run invite -- you@example.com` | Add an email to the allowlist of the running emulators |
| `npm run demo -- you@example.com` | Add Hebrew and English sample locations and 40 items (varied warranty dates) to an existing local user. Refuses to run outside the `demo-shelvx` emulators; running it twice updates instead of duplicating |
| `npm run alerts` | Run the warranty alert job once on the running emulators, as if it were this morning, and print the messages (`-- --at 2027-01-05T07:30:00Z` for another time) |
| `npm run admin -- you@example.com` | Make an existing local account an administrator (`--remove` withdraws it). Sign out and in again afterwards |
| `npm run typecheck` | TypeScript checks for every workspace |
| `npm test` | Unit tests (scripts, shared, app) |
| `npm run test:rules` | Firestore and Cloud Storage security rules tests on the emulators |
| `npm run test:functions` | Account setup, invitations, members, `deleteLocation`, purge, warranty alert, deletion and administration tests on the emulator |
| `npm run build` | Build functions and the app |
| `npm run test:e2e` | Playwright against emulators and the production build: 3 screen sizes x Hebrew/English (includes offline, sync and sign-out) |
| `npm run check` | All of the above, in order. Must pass before a stage is done |

## Try it locally

1. `npm run dev` and wait for "All emulators ready".
2. In a second terminal: `npm run invite -- you@example.com`.
3. Open http://localhost:5173 and create an account with that email. The app asks you to verify the email
   first (an unverified address cannot claim an invitation). The emulator prints the verification link in the
   `npm run dev` terminal; open it, then press "I verified, continue". An email that is not invited sees the
   "not on the beta list" page and no data is created.
4. For sample data: `npm run demo -- you@example.com`. The open page fills in by itself.
5. To try offline use, switch the browser to offline in DevTools (Network tab). Changes show as waiting to
   sync and upload when the connection returns.

## Inventory, offline use and sync (Stage 2)

- **Data:** `households/{hid}/locations` (a tree through `parentId`) and `households/{hid}/items`. Types, limits and
  validation are in `shared/src/inventory.ts`; the same limits are enforced by `firestore.rules`.
  Nothing is hard-deleted by clients: a trashed item has `deletedAt`; a location is deleted by the
  `deleteLocation` function (only when empty). The hourly `maintenance` function purges records deleted
  over 30 days ago.
- **Reads come from the device cache.** Firestore keeps a persistent, multi-tab cache of the active household's whole
  inventory. The screens listen only to that cache (`source: "cache"`), so they cost no server reads and work offline.
  Search and filters run on the device (`shared/src/search.ts`).
- **Low-cost sync** (`app/src/inventory/sync.ts`, rules in `syncPolicy.ts`): a second listener asks the server only for
  records with `updatedAt` newer than the last one seen (minus a 60 s overlap), so a repeat launch reads only what
  changed. A device with no cursor, or idle for over 30 days, does a full sync. Every write sets `updatedAt` to server
  time, which is what the cursor relies on. If the cache was cleared while the cursor survived, a server count that
  differs from the cached count triggers one full sync.
- **Writes never wait for the network.** `inventoryApi.ts` starts the write and returns at once; offline, the screen
  shows the result immediately, marks it "waiting to sync", and reports a later rejection in an alert.
- **Conflicts:** edits send only the changed fields, so two people editing different fields both win. For the same
  field the last write to reach the server wins. An item whose location was deleted, or a location cycle created by
  two offline moves, is shown under "No location" instead of disappearing.
- **Sign-out** warns about unsynced changes, then deletes the device copy (IndexedDB data and sync cursors) and reloads,
  so the next person on the device sees none of it. The chosen language is kept.
- Under emulators, `window.__shelvxSync` exposes `{ fullSyncs, serverDocs }` for tests.

## Files: photos, receipts and documents (Stage 3)

- **What:** each item has at most one photo and five documents (PDF or image). Types are detected from the file's
  bytes, never from its name: JPEG, PNG, WebP, PDF. Limits live in `shared/src/files.ts`; Storage and Firestore rules
  enforce the same ones (10 MB per stored file, `storage.rules`, `firestore.rules`).
- **Prepared on the device** (`app/src/files/prepareFile.ts`): images are decoded and re-encoded through a canvas, which
  applies the EXIF rotation and **removes all metadata, including GPS location**. Photos shrink to 1600 px, document
  scans to 2400 px. A source image up to 50 MB is accepted; the stored result must be under 10 MB. A PDF is stored as it is.
- **Storage layout:** `households/{hid}/items/{itemId}/{fileId}` with a random id, never overwritten. The item document
  holds `photo` and `documents` (`FileRef`: path, type, size, original name). Storage rules read Firestore for
  household membership, so only members can read or add files; nobody can list or overwrite.
- **Order of writes:** upload first, then the item update; a file whose update was refused is deleted again. A replaced
  or removed file is deleted only after the server accepted the change. The hourly purge deletes an item's files with it.
- **Documents change one at a time** (add one or remove one): this keeps the Firestore rule within its 1,000-expression
  limit. Two members adding a fifth document at once: the second is refused and sees an error.
- **Offline:** photos viewed once are kept in Cache Storage (`shelvx-photos`, the 200 newest) and wiped on sign-out,
  on switching and when access to a household ends. A photo never viewed on this device says a connection is needed. Documents are never
  cached. Adding or replacing needs a connection (the controls say so); an upload cut by going offline fails at once.
- **Camera:** touch devices get a "take photo" button next to "choose file".
- Needs the Storage emulator on port 9199 (`npm run dev` starts it).

## Sharing a household (Stage 4)

- **Invitations:** the owner creates a link under Settings, "Household and members". It works once, for one person, for
  seven days; at most ten wait at a time. The code follows `#` in the link, so it never reaches server logs, and only its
  SHA-256 is stored (`invites/{hash}`, closed to all clients). The app keeps an opened link in `localStorage`
  (`shelvx.invite`) until it is accepted, declined or found unusable, so signing up and verifying an email do not lose it.
- **An invited person needs no place on the beta list:** accepting creates their profile, a household of their own and an
  allowlist entry. Their email must be verified.
- **Roles:** every member manages items and locations. Only the owner invites, removes, renames and hands over. An owner
  with other members must hand over before leaving; handing over cancels waiting invitations. A person left without a
  household gets a new empty one.
- **All membership changes are callables** that run one transaction each (`functions/src/invites.ts`, `members.ts`).
- **Losing access clears the device:** `HouseholdsProvider` watches the person's own memberships. When the server confirms
  that a household with data on this device is gone, the app waits for unsent changes and restarts in every tab; the local copy is wiped at
  the start, before Firestore opens (`inventory/bootWipe.ts`).
  Files a removed member uploaded stay with the household.
- **Switching** is in the header once a person has two households. It needs a connection. The previous household's
  inventory stays on the device, so coming back reads only changes; cached photos are cleared.
- **Try it:** with `npm run dev` running, create a link, then open it in a private window and sign up with any address.
  The verification link is printed in the `npm run dev` terminal.

## Warranty alerts (Stage 5)

- **Warranty page:** items whose warranty ends within 30 days, nearest first, then ended ones. It works offline.
- **When:** 30, 14 and 7 days before the end, between 09:00 and 12:00 in the household's time zone (normally in the first hourly
  run). An item added late gets only the nearest alert; a changed date starts again (`shared/src/alerts.ts`).
- **Who:** every member, by their own switches under Settings and in their own language. One message lists all the items due.
- **How:** the hourly `maintenance` function records each threshold (`households/{id}/reminders`) and adds the messages to `outbox` in
  one atomic batch, then delivers them. Two parallel runs cannot alert twice. A failed message is tried three times and then kept as
  `failed`. One that was cut off in the middle is not repeated, because it may have been sent. The person, the
  device and the items are checked again when sending, so a trashed item or a changed date is left out. Each device has its own
  message. The outbox holds no item names, and is emptied after 30 days.
- **Local only for now:** no mail provider is chosen. Under the emulators emails and pushes are written to `devMessages`; elsewhere an
  email fails with `not_configured`. A provider needs one `MailSender` in `functions/src/alerts/senders.ts`. Real push also needs
  `VITE_FIREBASE_VAPID_KEY` and `VITE_FIREBASE_MESSAGING_SENDER_ID` in the app and `APP_URL` in the functions (Stage 7).
- **Push is per device** (`users/{uid}/devices`). Signing out ends it, also when the session was ended from
  elsewhere (the server skips devices not confirmed since a password reset), so the next person on a shared phone sees nothing. On iPhone and
  iPad it works only from the Home Screen, and Settings says so.
- **Several households:** an alert names its household, and its link offers to open that one.
- **Try it:** `npm run demo -- you@example.com`, then `npm run alerts`. Running it again sends nothing new.

## Administration, deletion and problem reports (Stage 6)

- **Administrators** have the custom claim `admin`, set only by `npm run admin`. The `admin` callable (`functions/src/admin/run.ts`) reads the
  account again on every call, so a withdrawn claim stops working at once. Outside the emulators the sign-in must be Google. The screens under
  `/admin` are downloaded only by administrators, and show counts and account details, never items, locations, files or household names.
- **Activity log:** every change and every look at one person's details is written to `adminAudit` before it runs.
- **Suspending** moves the person's memberships to `parked/{uid}` (`functions/src/access.ts`). All rules ask for a membership, so access ends at
  once, also for a token that is still valid, and the person's devices clear themselves. Releasing gives the memberships back.
  Changes that had not synced are lost.
- **Deletion** of an account (Settings) or a household (members page) is a request. It needs a sign-in from the last five minutes. A waiting account has
  no access and can only cancel; a waiting household keeps working. Someone who owns a household with other members hands it over first.
  Administrators are mailed at once and after 7 and 21 days. Only an approval deletes (`functions/src/deletions.ts`); one that stops halfway is
  finished by the hourly `maintenance`. Once a household's deletion begins it is marked `closing`, and nobody can join or return to it. Items a deleted person added to other people's households stay there.
- **Savings mode** (`config/app`) refuses uploads and new people. Nothing else changes. Connecting it to a budget alert is Stage 7.
- **File volume** is measured once a day and on request, over the whole bucket, files without an item included.
- **Problem reports:** people can write one under Settings. Unexpected errors are reported by themselves, with a short code, the screen without
  ids, the app version and the device type, never the error's text. At most 20 a day per person, deleted after 90 days.
- **A session the server ended** (suspended or deleted account, password reset) clears the device, cached photos included.
- **Try it:** `npm run admin -- you@example.com`, sign out and in, then open Settings, "Administration". Use a second account to ask for a deletion.

## Layout

```text
shared/     language matching, email, document types, inventory validation, location tree, warranty status and alert rules, search
functions/  account setup, invitation, member and deleteLocation callables, administration, deletions and the hourly maintenance
app/        React + Vite PWA (i18n, auth, session gate, shell, settings, inventory sync, locations, items, files, account, admin)
tests/rules security rules tests      e2e/  Playwright tests and seeding
firestore.rules, storage.rules, firebase.json        scripts/  dev, java, invite, demo-data, alerts, admin and icon helpers
```

## Look and colors

- Dark "tech" theme only (`color-scheme: dark`). Every color is a token in `app/src/styles/tokens.css`; no other file
  holds a color value. `tokens.test.ts` checks each text and background pair for WCAG AA (4.5:1), so a new color
  pair needs a line there.
- Icons come from `lucide-react` (imported one by one). Category icons: `app/src/items/CategoryIcon.tsx`; they are
  decorative (`aria-hidden`), and the words stay the label.
- App icons: change the colors in `scripts/make-icons.mjs` and run `node scripts/make-icons.mjs`.

## Add a language

1. Copy `app/src/i18n/en.json` to `app/src/i18n/<code>.json` and translate every value
   (a test fails if keys or `{{placeholders}}` differ).
2. Add the code to `SUPPORTED_LOCALES` and `LOCALE_META` in `shared/src/locale.ts`, and import the file in
   `app/src/i18n/index.ts`.

No screen or database change is needed.

## Rules for contributors

- No hard-coded user-visible text; CSS uses logical properties (`margin-inline-start`, never `left`/`right`).
- Every change updates this README and `CHANGELOG.md`, and ships with tests.
