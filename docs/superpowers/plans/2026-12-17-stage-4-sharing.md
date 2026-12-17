# ShelvX Stage 4: Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A household owner invites people with a one-time link, manages members and hands over ownership, and everyone can move between the households they belong to.

**Architecture:** All membership changes are callable functions that run one Firestore transaction each. Clients never write memberships or read invitations. The client watches its own membership documents. When the server confirms that a household with data on this device is gone, the device copy is wiped and the app reloads.

**Tech Stack:** Stage 3 stack. No new library.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (Hebrew; sections 4, 5, 6 "משק בית" and 8)

**Branch:** `stage-4-sharing`, from `main` at `18dddfc`. Stage 3 was already merged: `main` and `stage-3-files` are the same commit.

**Approval:** The product owner waived the per-stage stops on 2026-12-17 and asked for self-review. Merging to `main` still needs their explicit instruction.

## Global Constraints

- All earlier constraints apply: phone first (390x844, 820x1180, 1440x900), `he` and `en`, no hard-coded text, logical CSS, emulators only, doc comments, one `CHANGELOG.md` line per task, never push.
- An invitation is a one-time link valid for seven days. Only a hash of its code is stored.
- Only the owner invites, removes members, renames or transfers. Every member manages items and locations.
- The owner of a household with other members must transfer ownership before leaving.
- Whoever is left without a household gets a new empty one.
- Invitations, member management and switching need a network; offline they are disabled with an explanation.

## Decisions made here

| Topic | Decision | Reason |
|---|---|---|
| Link format | `/invite#<token>`, token is 32 random bytes (base64url) | The part after `#` never reaches server logs |
| Invited person who is not on the beta list | Accepting creates the profile, a personal household and an allowlist entry; the shared household becomes active | Spec section 13: invited people are included in the beta |
| Unverified email | Cannot accept. The verify page comes first and then returns to the invitation | Same rule as Stage 1 |
| Waiting invitation | Kept in `localStorage` (`shelvx.invite`) until accepted, declined or found invalid | Sign-up and email verification may reload the page |
| Opening a used link again as a member | "Already a member", success | A lost network answer must not look like a failure |
| Removed member reopening the used link | "Used" | Removal must hold |
| Pending invitations | At most 10 per household; all are cancelled on ownership transfer | A former owner's links must not stay valid |
| A sole owner who wants to leave | Refused; deleting a household is Stage 6 | Otherwise the household is orphaned |
| Losing access | Firestore cache, sync cursors and photos on the device are wiped after pending writes settle | The copy must not outlive access, and edits in another household must not be lost |
| Switching by choice | Inventory cache is kept, photo cache is cleared (roadmap note) | Returning reads only changed records |

## Review Focus

1. Two people open the same link at the same moment: exactly one joins. (Task 1)
2. A member is removed while the app is closed, or while another household is active: at next launch the old data is gone from the device and the app opens normally. (Tasks 3, 5)
3. A new person opens the link, signs up, verifies the email and reloads on the way: they return to the invitation. (Tasks 4, 5)
4. A person has unsynced edits in one household while losing another: the edits reach the server before the wipe. (Task 3)
5. Ownership is transferred or the member leaves between opening the page and pressing a button: the server refuses, the page explains, nothing is half done. (Tasks 1, 2, 4)

## File Structure

```text
shared/src/sharing.ts                    callable names' request/result types, INVITE limits, link helpers
functions/src/accounts.ts                createHousehold/createProfile/parseSetup, shared with bootstrapUser
functions/src/invites.ts                 create, list, revoke, preview, accept, purge of old invitations
functions/src/members.ts                 remove, leave, transfer
functions/src/sharing.emulator.test.ts
app/src/households/pendingInvite.ts      invitation waiting on this device
app/src/households/householdsApi.ts      callables, member list, switch
app/src/households/HouseholdsProvider.tsx memberships, names, wipe on lost access
app/src/households/InvitePage.tsx        preview and accept
app/src/households/HouseholdPage.tsx     members, invitations, leave
app/src/households/HouseholdSwitcher.tsx header control
tests/rules/sharing.test.ts, e2e/sharing.spec.ts
```

---

### Task 1: Invitations on the server

**Files:** Create `shared/src/sharing.ts`, `shared/src/sharing.test.ts`, `functions/src/accounts.ts`, `functions/src/invites.ts`, `functions/src/sharing.emulator.test.ts`; modify `functions/src/{bootstrapUser,index,purge}.ts`, `shared/src/index.ts`.

**Interfaces, produced:**

```ts
// shared
INVITE_DAYS = 7; MAX_PENDING_INVITES = 10
isInviteToken(v: unknown): v is string                 // /^[A-Za-z0-9_-]{43}$/
inviteLink(origin: string, token: string): string      // `${origin}/invite#${token}`
type InviteProblem = "invalid" | "expired" | "used"
type CreateInviteResult = { status: "created"; token: string; id: string; expiresAtMs: number } | { status: "too_many" }
type PendingInvite = { id: string; createdAtMs: number; expiresAtMs: number }
type PreviewInviteResult = { status: "valid"; householdName: string; inviterName: string } | { status: "already_member"; householdId: string; householdName: string } | { status: InviteProblem }
type AcceptInviteResult = { status: "joined" | "already_member"; householdId: string } | { status: InviteProblem | "verify_email" }
// functions: callables createInvite, listInvites, revokeInvite {householdId[, inviteId]}, previewInvite {token}, acceptInvite {token, displayName, locale, timeZone}
// each has an inner function taking (db, ..., now: Date) for tests
```

- [ ] Write failing tests: only the hash is stored; member, stranger and signed-out callers are refused; the 11th pending invitation gives `too_many`; accepted once then `used` for another person; expired at exactly seven days; revoked and malformed give `invalid`; two parallel accepts give one `joined` and one `used`; a person with no profile gets a profile, an owned household, an allowlist entry and the shared household as active; an existing person keeps their household and the shared one becomes active; unverified gives `verify_email` and writes nothing; a member reopening gives `already_member` and does not use up a fresh invitation; revoke of another household's invitation is refused; old invitations are purged 30 days after expiry.
- [ ] Run `npm run test:functions`: the new file fails. Implement. Run again: PASS. Commit.

### Task 2: Members on the server, and rules

**Files:** Create `functions/src/members.ts`, `tests/rules/sharing.test.ts`; modify `functions/src/index.ts`, `sharing.emulator.test.ts`.

**Interfaces, produced:** callables `removeMember {householdId, uid} -> {status:"removed"}`, `leaveHousehold {householdId} -> {status:"left"|"must_transfer"|"sole_owner"}`, `transferOwnership {householdId, uid} -> {status:"transferred"|"not_member"}`.

- [ ] Write failing tests: owner removes a member, whose active household becomes another membership, or a new empty one when none is left; a member's active household elsewhere is untouched; a member cannot remove; the owner cannot remove themself; removing twice succeeds; leave as member, as owner with others (`must_transfer`), as sole owner (`sole_owner`); transfer swaps both roles and `ownerUid`, cancels pending invitations and is refused for non-members; two parallel transfers leave exactly one owner.
- [ ] Rules tests: no client reads or writes `invites`; a removed member loses the household, items, members and file reads; a new owner can rename and the former one cannot.
- [ ] Implement, run `npm run test:functions` and `npm run test:rules`: PASS. Commit.

### Task 3: Session, switching and losing access

**Files:** Create `app/src/households/{householdsApi.ts,HouseholdsProvider.tsx,HouseholdsProvider.test.tsx}`; modify `session/{SessionProvider.tsx,bootstrapClient.ts}`, `inventory/{InventoryProvider.tsx,localData.ts,bootWipe.ts,sync.ts}`, `files/{photoCache.ts,useFileUrl.ts}` and their tests.

**Interfaces, produced:**

```ts
localHouseholds(uid: string): string[]                       // bootWipe.ts, from the sync cursor keys
loadHousehold(hid: string): Promise<HouseholdDoc>            // bootstrapClient.ts
clearPhotoCache(): Promise<boolean>; photoEpoch(): string; cachePhoto(path, blob, epoch)
useHouseholds(): { households: { id: string; name: string }[]; switchTo(id: string): Promise<void> }
```

- [ ] Failing tests: profile change to another household replaces profile and household together; a household that cannot be read from a cached profile is retried with the server's profile; a server-confirmed membership list missing a household with local data waits for pending writes, wipes and reloads; a list from the cache never wipes; `hasPendingChanges` covers every household on the device; a failed photo wipe is retried at next start without deleting the inventory again; a photo whose download began before a wipe is not cached.
- [ ] Implement, run `npm test`: PASS. Commit.

### Task 4: Screens

**Files:** Create `pendingInvite.ts`, `InvitePage.tsx`, `HouseholdPage.tsx`, `HouseholdSwitcher.tsx` and tests; modify `main.tsx`, `routes.tsx`, `SessionGate.tsx`, `SessionProvider.tsx`, `bootstrapClient.ts`, `AppShell.tsx`, `SettingsPage.tsx`, `SignInPage.tsx`, `SignUpPage.tsx`, `en.json`, `he.json`.

**Interfaces, produced:** `captureInvite()`, `usePendingInvite(): string | null`, `clearInvite()`; session status `invited`; route `/household`.

- [ ] Failing tests: the link's token is stored and removed from the address bar; a malformed token is stored too, so the page can say it is invalid; each preview and accept result shows its text; a double press accepts once; Not now continues to the app; owner sees remove, transfer and invite, a member sees only leave; every destructive action asks for confirmation; controls are disabled offline; the link is shown once with Copy, and Share where the device supports it; the switcher appears only with two or more households.
- [ ] Implement, run `npm test` and `npm run typecheck`: PASS. Commit.

### Task 5: End to end, demo data and docs

**Files:** Create `e2e/sharing.spec.ts`; modify `e2e/seed.ts`, `scripts/demo-data.mjs` (second local user is not created; README explains a second browser profile), `README.md`, `CHANGELOG.md`, roadmap.

- [ ] Tests, in all six projects: owner creates a link, a new uninvited person signs up through it, verifies, accepts and sees the owner's item, and a third person gets "used"; owner removes a member whose app is open on a photo: the member lands in their own household, with no old item in the cache, no old cursor and no cached photo; removed while the app was closed; transfer then leave; switching back reads no full sync; no sideways scroll on the new pages.
- [ ] Run `npm run check` from PowerShell: PASS. One Opus review of the branch, fix critical and important findings RED→GREEN, update the roadmap. Commit.

## Self-review

Spec section 6 "משק בית" maps to Tasks 1 to 4, section 8 to the rules tests. Deleting a household or an account is Stage 6. Types above are used under the same names in later tasks. Each Review Focus line has a test in the named task.
