# Changelog

## Unreleased (Stage 1: Foundation)
- Task 1: npm workspace, shared language matching, email normalization and document types.
- Task 2: added app i18n, vite 8 via root npm override (vitest 5 pulled vite 7, type clash).
- Task 3: Firestore security rules (default deny, household membership) with emulator tests; `npm run test:rules`.
- Task 4: `bootstrapUser` callable (allowlist check, personal household, idempotent) with emulator tests; `npm run test:functions`.
- Task 5: sign-in, sign-up (double-submit guard), Google, password reset, not-invited and setup-retry screens, session gate.
- Task 6: responsive app shell (bottom nav on phone, inline-start nav from 768px), routes, verification banner.
- Task 7: settings page (language, marketing consent, household rename, sign-out).
- Task 8: installable PWA (manifest, precache, update prompt), Playwright E2E (6 projects), `npm run dev`, `npm run invite`, `npm run check`.
- Review fixes: unverified emails cannot claim an allowlist entry (new `verify_email` step), returning users no longer call the callable on every launch, household timeZone/country validated in rules, service worker skips `/__/` paths, RTL-correct active nav indicator.
- Fix: `npm run dev` from PowerShell lost the `Path` variable and could not find `firebase`; a failed start now returns its exit code.
- Fix: the verification page now explains when the email is still not verified instead of appearing to do nothing.

## Unreleased (Stage 2: Inventory)
- Task 1: shared inventory logic: item and location types, validation, location tree (cycle-safe), warranty status, normalized search.
- Task 2: Firestore rules for items and locations (members only, no hard delete, server timestamps, field limits); rules tests now run file by file.
- Task 3: `deleteLocation` callable (transactional soft delete, refuses non-empty) and hourly `maintenance` purge of items/locations trashed over 30 days.
- Task 4: persistent multi-tab Firestore cache, cache-only UI listeners, delta sync by `updatedAt` cursor with count-check recovery, offline-first profile load, write API that never awaits.
- Task 5: location tree page (one level on phone, tree beside from 768px), form, path picker excluding descendants, guarded delete, "No location" entry.
- Task 6: items list with instant search and URL-backed filters (100 rows at a time), add/edit form (offline-safe, one-shot submit, More details), item page, trash with undo and days left.
- Task 7: sync/offline indicator and write-error alert, sign-out that warns about unsynced changes and wipes the device cache and sync cursors (with a boot-time retry flag), E2E for inventory, offline, concurrent edits, orphaned items, sign-out wipe and keyboard/overflow.
- Task 8: Stage 1 polish (language save rollback, one Google popup, no leaked sign-up name, trimmed-name rules, aria-invalid on auth forms), `npm run demo`, persistent emulator data, README.
- Docs/polish: every new page inspected at phone, tablet and desktop in Hebrew and English; names use `<bdi>` so alignment follows the UI direction.
- Stage 2 review fixes: a surviving sync cursor is trusted only while the device cache holds documents (otherwise the full sync runs and the UI waits, no empty-inventory flash); the count check retries when the connection returns; signing out in one tab reloads other open tabs.
- Stage 2 minors: search folds hyphens/maqaf/slashes and ignores quotes, geresh and direction marks; write errors are translated by Firebase code; Settings saves offline without waiting ("saved on this device") and restores on later rejection; sign-out also checks pending profile/household writes and arms the wipe flag before signing out; demo data is stamped now; clearer message when a location cannot be deleted because of a hidden cycle; Restore buttons name their item, ItemForm location error linked; location edits send only changed fields.

## Unreleased (Stage 3: Files)
- Task 1: Cloud Storage emulator and `storage.rules` (members only, create-once files, JPEG/PNG/WebP/PDF up to 10 MB, no listing); Firestore rules validate `photo` and `documents` (one document added or removed per write, paths must belong to the item); rules tests for both.
- Task 2: shared file logic: limits, content detection from the first bytes, safe file names (no folders or hidden direction characters, real extension), storage paths, size fitting.
- Task 3: files are checked by their own bytes and images are shrunk on the device (photo 1600 px, document 2400 px, JPEG, upright, no metadata); PDFs pass through unchanged.
- Task 4: Cloud Storage client (emulator on 9199, short retry times), upload with progress and instant cancel when offline, photo/document attach and remove with cleanup of orphaned files, blob reads typed from the FileRef (never `getDownloadURL`), device photo cache (200 newest) wiped at sign-out.
- Task 5: the purge deletes an item's whole file folder before its document (a failed item stays for the next run and is counted, others continue); the scheduled job gets a 9-minute limit.
- Task 6: item page shows the photo (at most 320 px high) and a receipts/documents list with add (camera on touch devices), open (dialog with real new-tab and download links), confirmed removal, progress, translated errors, and disabled controls with the reason when offline or while the item waits to sync; 11 end-to-end tests (EXIF/GPS removal, offline cache, aborted upload, concurrent fifth document, other-household read refused, cache wiped at sign-out, no sideways scroll). Hebrew sizes isolated with bdi.
- Review fixes: an upload or download with no progress now times out (30 s / 60 s) instead of hanging; a failed upload after leaving the item page is reported in the global alert; a refused fifth document is explained where the user is looking.

## Unreleased (Stage 4: Sharing)
- Task 1: one-time invitation links valid for seven days (`createInvite`, `listInvites`, `revokeInvite`, `previewInvite`, `acceptInvite`); only a hash of the code is stored, at most ten wait per household, old ones are purged; account setup code moved to `accounts.ts`.
- Task 2: `removeMember`, `leaveHousehold` and `transferOwnership` callables; a person left without a household gets a new empty one; rules tests for invitations, removed members and new owners.
- Task 3: switching households replaces profile and household together; the device copy (inventory, cursors, photos) is wiped when the server confirms a household was lost, after waiting writes are sent; sign-out checks every household on the device for unsynced changes; a failed photo wipe is retried at the next start; a photo still downloading during a wipe is not stored.
- Task 4: invitation page (survives sign-up, email verification and reload), "Household and members" page (remove, hand over, leave, invitations with copy and share), household menu in the header.
- Review fixes: a shared household shows its owner's name in the household menu; edits made while a wipe waits are sent first; the wipe runs at app start, under a lock shared by all tabs, and every open tab restarts for it; the invitation page names the account that will join and offers another one; a second tab no longer stays on "Loading".
- Task 5: end-to-end tests for joining, removal with the app open and closed, handing over, leaving, switching and offline.

## Unreleased (Stage 5: Warranty alerts)
- Task 1: alert rules shared by the server and the app (thresholds, days left, sending hours), and the warranty page: ending within 30 days, then ended.
- Task 2: hourly alert job: thresholds and messages are recorded in one batch and then delivered by email and push in each person's language; three attempts, no repeats, local stand-ins for both channels; `maintenance` moved to its own file and runs each part even when another fails.
- Task 3: rules for `users/{uid}/devices`; reminders, outbox and job records are closed to clients.
- Task 4: alert switches in Settings (notifications on this device, email) with an explanation when the browser cannot notify; `push-sw.js` shows alerts; signing out ends this device's subscription.
- Task 5: `npm run alerts`, and end-to-end tests for the warranty page, settings, delivery once per person and sign-out.
- Review fixes: an alert is not repeated when its result cannot be saved; items are checked again when sending; each device has its own message; disabled accounts and devices from before a password reset get no push; a session that ended without the sign-out button also ends this device's alerts; a failed or unanswered "turn on" is undone; alerts name their household and offer to open it; Hebrew lines keep their direction; standing explanations in Settings are no longer announced as a result.

## Unreleased (Stage 6: Administration)
- Task 1: closing a person's access parks their memberships in `parked/{uid}` and gives them back later; a closed account cannot invite, accept, rename or remove.
- Task 2: `requestDeletion` and `cancelDeletion` callables for an account or a household, approval, carry-out that continues after a failure, reminders to administrators after 0, 7 and 21 days.
- Task 3: `admin` callable with 19 actions and an activity log, `reportError` callable, savings mode in `storage.rules`, sign-up and invitations, daily file volume. An upload is no longer checked against its item in `storage.rules`: a rule may read two documents.
- Task 4: delete account and household, waiting page, "paused" messages, problem reports and automatic error reports without content, crash screen; a session the server ended now wipes the device, photos included.
- Task 5: administration screens for users, beta list, deletion requests, problems and system, loaded only by administrators.
- Task 6: `npm run admin`, E2E for administration in six projects and for savings mode alone after them. Fix: a files test read the server before the local write reached it.
- Stage 6 review fixes: a deletion that fails while records are deleted no longer loses track of the rest; nobody joins or returns to a household that is being deleted; a suspended or deleted person cannot set up an account with a token that still works; removing someone whose access is closed lasts; cancelling twice gives the same answer; a suspended owner cannot get around handing over; a waiting household request ends with its household or its former owner.
- From trying it out: the item page says "The item was saved." after saving and links back to the list.

## Unreleased (Stage 7: Cloud)
- Phone-size review fixes: a newly opened page starts at the top (`ScrollToTop`; back and forward keep their place), collapsible sections ("Filters", "More details") show a direction-aware arrow, and the item details and the location list keep their spacing below the action buttons. E2E in `layout.spec.ts`.
- Dark "tech" look (owner's choice, plan `2026-12-18-design-dark-tech.md`): night background, cyan accent, all colors as tokens with a WCAG AA contrast test, category icons on item and warranty rows and the item page, icons in the navigation, dark PWA theme color and regenerated app icons. Adds `lucide-react`.
