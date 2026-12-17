# ShelvX Stage 2: Inventory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in user can manage a location tree and items, search them instantly, undo deletions, and keep working without a network.

**Architecture:** Firestore's persistent cache holds the active household's whole inventory. The UI reads only from a cache listener. A second, server-side listener brings in only records changed since the last sync. Two server functions handle location deletion and the 30-day purge.

**Tech Stack:** Stage 1 stack, unchanged. Add no UI or state library.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (Hebrew; sections 5, 6 and 8)

## Global Constraints

- All Stage 1 constraints still apply: phone first (390x844, 820x1180, 1440x900), `he` and `en`, no hard-coded text, logical CSS, `us-east1`, emulators only, doc comments, one `CHANGELOG.md` line per task, commit trailer `Co-Authored-By: Claude <noreply@anthropic.com>`, never push.
- Target: 5,000 items per household. Items keep unknown location references visible under "No location".
- The UI never awaits a Firestore write: offline, its promise does not settle. Show the cached result at once and report a later rejection.
- Clients never hard-delete. Every client write to an item or location sets `updatedAt: serverTimestamp()`.
- Photos and documents are Stage 3: `photo` stays `null` and `documents` stays `[]`.
- Run npm scripts from PowerShell at least once per stage, because users do. Emulator ports must be free first.

## Review Focus

1. Cache cleared or evicted while the sync cursor survives: the inventory must reload fully, never look empty. (Task 4)
2. Item saved offline into a location that someone else deleted: it syncs and appears under "No location". (Tasks 2, 7)
3. Two offline moves create a location cycle: no page hangs and every record is reachable. (Task 1)
4. Hebrew search with niqqud, mixed-language text or extra spaces finds the item. (Task 1)
5. Signing out with unsynced changes: the user is warned, and the next user of the device sees none of the data. (Task 7)

## File Structure

```text
shared/src/inventory.ts      item and location types, fixed values, field limits, validation
shared/src/tree.ts           location tree, paths, descendants
shared/src/warranty.ts       household date and warranty status
shared/src/search.ts         text normalization and filtering
functions/src/deleteLocation.ts, functions/src/purge.ts
app/src/inventory/sync.ts               cursor, delta listener, full sync
app/src/inventory/InventoryProvider.tsx live cached data
app/src/inventory/inventoryApi.ts       writes
app/src/locations/           tree page, location form, location picker
app/src/items/               list, filters, form, details, trash
app/src/shell/SyncStatus.tsx offline and pending indicator
```

---

### Task 1: Shared inventory logic

**Files:** Create `shared/src/{inventory,tree,warranty,search}.ts` and a `.test.ts` for each; modify `shared/src/index.ts`.

**Interfaces, produced from `@shelvx/shared`:**

```ts
export const LOCATION_KINDS = ["building","room","yard","storage","cabinet","shelf","box","other"] as const;
export const CONDITIONS = ["new","good","worn","broken"] as const;
export const CATEGORIES = ["tools","electronics","appliances","garden","home","furniture","sports","automotive","other"] as const;
export interface LocationDoc<T> { name: string; kind: LocationKind; parentId: string | null;
  createdAt: T; updatedAt: T; deletedAt: T | null }
export interface ItemDoc<T> { name: string; description: string; quantity: number; condition: Condition;
  locationId: string; category: Category; brand: string; model: string; tags: string[];
  purchaseDate: string | null; warrantyExpiresOn: string | null; photo: FileRef | null; documents: FileRef[];
  createdBy: string; updatedBy: string; createdAt: T; updatedAt: T; deletedAt: T | null }
export interface FileRef { path: string; contentType: string; size: number; originalName: string }
export type ItemInput = Pick<ItemDoc<never>, "name"|"description"|"quantity"|"condition"|"locationId"|"category"|"brand"|"model"|"tags"|"purchaseDate"|"warrantyExpiresOn">;
export type ItemErrors = Partial<Record<keyof ItemInput, "required"|"tooLong"|"invalid"|"beforePurchase">>;
export const LIMITS = { name: 120, description: 2000, brand: 80, model: 80, tag: 30, tags: 10, quantity: 9999, locationName: 80 } as const;
export function validateItem(input: ItemInput): ItemErrors;
export function isIsoDate(value: string): boolean; // real calendar date, YYYY-MM-DD

export interface TreeLocation { id: string; name: string; kind: LocationKind; parentId: string | null }
export interface LocationTree {
  roots: string[]; childrenOf(id: string): string[]; pathOf(id: string): string[]; // names, root first
  descendantsOf(id: string): Set<string>; canMove(id: string, newParentId: string | null): boolean;
  has(id: string): boolean }
export function buildTree(locations: readonly TreeLocation[]): LocationTree;

export type WarrantyStatus = "none"|"active"|"expiring_soon"|"expired";
export function todayIn(timeZone: string, now: Date): string; // YYYY-MM-DD
export function warrantyStatus(expiresOn: string | null, today: string): WarrantyStatus;

export interface ItemFilter { text: string; locationId: string | null | "unplaced"; category: Category | null; warranty: WarrantyStatus | null }
export function normalizeText(value: string): string; // lowercase, no diacritics or niqqud, single spaces
export function filterItems<I extends ItemInput>(items: readonly I[], filter: ItemFilter, tree: LocationTree, today: string): I[];
```

- [ ] **Step 1: Write the failing tests**, including exactly these cases:

```ts
test.each([[null,"none"],["2027-01-17","active"],["2027-01-16","expiring_soon"],
  ["2026-12-17","expiring_soon"],["2026-12-16","expired"]])("warranty %s is %s", (d, s) =>
  expect(warrantyStatus(d, "2026-12-17")).toBe(s));
test("today follows the household time zone", () => {
  const now = new Date("2026-12-17T22:30:00Z");
  expect(todayIn("Asia/Jerusalem", now)).toBe("2026-12-18");
  expect(todayIn("UTC", now)).toBe("2026-12-17");
});
test("search ignores niqqud, case and extra spaces, and matches all words", () => {
  expect(normalizeText("  מַקְדֵּחָה  BOSCH ")).toBe("מקדחה bosch");
  expect(find("bosch מקדחה")).toEqual(["drill"]); // name "מַקְדֵּחָה", brand "Bosch"
});
```

```text
tree: a <-> b cycle -> buildTree, pathOf and descendantsOf return; both ids are reachable from roots
tree: parent missing -> location becomes a root
tree: canMove(x, x) and canMove(x, descendant of x) are false; canMove(x, null) is true
filter: a location includes items in its descendants; "unplaced" returns items whose location is unknown
filter: text also matches brand, model, description, tags and location path
filter: 5,000 items in under 100 ms
validate: blank name, unknown location "", quantity 0, 1.5 and 10000, 11 tags, "2026-02-30" -> errors
validate: expiry before purchase -> warrantyExpiresOn: "beforePurchase"
```

- [ ] **Step 2: Run** `npm test -w shared`. Expected: FAIL. **Step 3: Implement.** Break a cycle by treating its lowest ID as a root. Results sort by name with `Intl.Collator(["he","en"])`; build the collator once.
- [ ] **Step 4: Run** again. Expected: PASS. **Step 5: Commit** `feat: add shared inventory logic`

### Task 2: Inventory security rules

**Files:** Modify `firestore.rules`, `firestore.indexes.json`; create `tests/rules/inventory.test.ts`.

| Path under `households/{hid}` | Read | Create and update | Delete |
|---|---|---|---|
| `items/{id}` | members | members, valid shape | none |
| `locations/{id}` | members | members, valid shape; `deletedAt` is always `null` from clients, and a deleted location cannot be edited | none |

Both require exactly the Task 1 fields, values and `LIMITS`, plus `updatedAt == request.time`. On create, `createdAt == request.time`; afterwards it is immutable. Items also require `updatedBy` to be the caller, an immutable `createdBy` equal to the creator, `photo == null`, `documents == []`, and `deletedAt` that is unchanged, `null` or `request.time`. `locationId` and `parentId` are checked only as strings of 1-128 characters (`parentId` may be `null`), because rejecting a missing location would discard an offline edit. A location cannot be its own parent.

- [ ] **Step 1: Write the failing tests**

```text
succeeds: owner and member create, list, edit, trash and restore an item; create, rename and move a location
succeeds: an item whose locationId does not exist
fails: a stranger or signed-out user reads, lists or writes either collection
fails: hard delete; client sets location.deletedAt; editing a deleted location; location as its own parent
fails: client-chosen updatedAt or createdAt; changed createdBy; another user's uid in updatedBy
fails: an extra or missing field; unknown category, condition or kind; quantity 0, 1.5 or "3"
fails: name as a list or 121 characters; a tag that is a number; 11 tags; photo set; a malformed date
```

- [ ] **Step 2: Run** `npm run test:rules`. Expected: the `succeeds` cases FAIL. **Step 3: Implement.** Rules have no loops, so validate up to 10 tags by index. Add collection-group indexes on `deletedAt` for `items` and `locations`.
- [ ] **Step 4: Run** again. Expected: PASS. **Step 5: Commit** `feat: add inventory security rules`

### Task 3: Server deletion and purge

**Files:** Create `functions/src/{deleteLocation,purge}.ts` and `functions/src/inventory.emulator.test.ts`; modify `functions/src/index.ts`.

**Interfaces, produced:** callable `deleteLocation({ householdId, locationId }) -> { status: "deleted" | "not_empty" }`; cores `removeLocation(db, uid, householdId, locationId)` and `purgeDeleted(db: Firestore, now: Date): Promise<{ items: number; locations: number }>`; scheduled `maintenance` (hourly), the one scheduled job for the whole product.

- [ ] **Step 1: Write the failing tests**

```text
empty location -> "deleted", deletedAt and updatedAt set, document still exists; repeating returns "deleted"
location with a live item or live child -> "not_empty", unchanged
location with only trashed items -> "deleted"
non-member -> permission-denied; signed out -> unauthenticated; ids empty or containing "/" -> invalid-argument
purge: deleted 31 days ago -> gone; 29 days ago -> kept; never deleted -> kept
purge: 450 expired items -> all gone in one run
```

- [ ] **Step 2: Run** `npm run test:functions`. Expected: FAIL. **Step 3: Implement.** `removeLocation` checks and writes in one transaction. The purge works in batches of 400.
- [ ] **Step 4: Run** again. Expected: PASS. **Step 5: Commit** `feat: add location deletion and trash purge`

### Task 4: Offline data and low-cost sync

**Files:** Modify `app/src/firebase.ts`, `app/src/session/bootstrapClient.ts`, `app/src/App.tsx`; create `app/src/inventory/{sync.ts,syncPolicy.ts,InventoryProvider.tsx,inventoryApi.ts}` and `app/src/inventory/{syncPolicy,inventoryApi}.test.ts`; create `e2e/sync.spec.ts`.

**Interfaces:**

```ts
// syncPolicy.ts (pure)
export interface SyncState { cursorMs: number; lastSyncMs: number }
export function chooseSync(state: SyncState | null, nowMs: number): { mode: "full" } | { mode: "delta"; sinceMs: number };
export function advance(state: SyncState | null, serverUpdatedMs: readonly number[], nowMs: number): SyncState;
// sync.ts
export function startSync(uid: string, householdId: string, onError: (e: Error) => void): () => void;
// InventoryProvider.tsx
export type WithId<D> = D & { id: string; pending: boolean };
export function useInventory(): { loaded: boolean; items: WithId<ItemDoc<Timestamp>>[]; trash: WithId<ItemDoc<Timestamp>>[];
  locations: WithId<LocationDoc<Timestamp>>[]; tree: LocationTree; today: string; pendingCount: number; writeError: string | null };
// inventoryApi.ts: start the write, return at once; failures go to onError
export function createItem(ctx: WriteContext, input: ItemInput): string; // new id
export function updateItem(ctx: WriteContext, id: string, changes: Partial<ItemInput>): void;
export function trashItem(ctx: WriteContext, id: string): void;
export function restoreItem(ctx: WriteContext, id: string): void;
export function createLocation(ctx: WriteContext, input: { name: string; kind: LocationKind; parentId: string | null }): string;
export function updateLocation(ctx: WriteContext, id: string, changes: Partial<{ name: string; kind: LocationKind; parentId: string | null }>): void;
export function deleteLocation(householdId: string, id: string): Promise<"deleted" | "not_empty">;
export interface WriteContext { uid: string; householdId: string; onError(e: Error): void }
```

Design, decided:
1. `initializeFirestore` with `persistentLocalCache`, `persistentMultipleTabManager()` and `CACHE_SIZE_UNLIMITED`.
2. The UI subscribes to the whole `items` and `locations` collections with `onSnapshot(..., { source: "cache", includeMetadataChanges: true })`. This costs no server reads.
3. For each collection, `startSync` also listens on the server with `where("updatedAt", ">", since)`. `since` is the cursor minus 60 seconds. The cursor is the newest server `updatedAt` seen and advances only from snapshots with `fromCache: false`, using documents without pending writes. It is stored in `localStorage["shelvx.sync.<uid>.<hid>.<collection>"]`.
4. Use a full sync, an unfiltered server listener kept until `fromCache` is false, when there is no cursor or the last sync was over 30 days ago.
5. After each online start with no pending writes, compare `getCountFromServer` with the cached count. On mismatch, run one full sync. This recovers from a cleared cache (Review Focus 1).
6. `loadReady` uses the cached profile and household first, so a returning user can open the app offline.
7. Only with emulators enabled, expose `window.__shelvxSync = { fullSyncs, serverDocs }` for tests.

- [ ] **Step 1: Write the failing unit tests**

```text
chooseSync: null -> full; 31 days old -> full; 1 day old -> delta from cursor - 60000
advance: keeps the newest timestamp; never moves backwards; an empty list only updates lastSyncMs
inventoryApi: createItem returns an id while the write promise never settles; a rejection reaches onError
inventoryApi: every write includes updatedAt; updateItem sends only changed fields plus updatedAt and updatedBy
```

- [ ] **Step 2: Run** `npm test -w app`. Expected: FAIL. **Step 3: Implement.**
- [ ] **Step 4: Write and run E2E tests** in `e2e/sync.spec.ts`, with Admin-seeded data and a minimal read through the items page:

```text
first load of 50 seeded items -> all shown; reload -> fullSyncs is 0 and serverDocs <= 5
another client edits one item -> the open page shows it without reload
Firestore's IndexedDB deleted while localStorage remains -> reload shows all 50 items
```

If a cache listener does not react to documents received by the server listener, stop and diagnose; do not replace this with a full server listener, because that defeats the approved cost design.

- [ ] **Step 5: Run** `npm test -w app && npm run test:e2e`. Expected: PASS. **Step 6: Commit** `feat: add offline inventory and delta sync`

### Task 5: Locations

**Files:** Create `app/src/locations/{LocationsPage,LocationForm,LocationPicker}.tsx` and `LocationsPage.test.tsx`; modify `app/src/routes.tsx`, translations.

**Interfaces, produced:** routes `/locations` and `/locations/:id`; `LocationPicker({ id, value, onChange, exclude? }: { id: string; value: string | null; onChange(id: string | null): void; exclude?: string })`, which shows full paths and excludes a location with its descendants.

Phone shows one level at a time with a breadcrumb. From 768px, the tree appears beside the selected location. A location page lists its sub-locations and items, with buttons to add either one there, already filled in.

- [ ] **Step 1: Write the failing tests**

```text
creating "מדף 1" inside "מחסן" -> appears under it immediately
picker for a location being moved excludes it and its descendants
deleting a non-empty location -> explains that it must be emptied first; nothing disappears
deleting offline -> button disabled with an explanation
no locations yet -> empty state offers one "add location" button
unplaced items exist -> a "No location" entry appears with their count
```

- [ ] **Step 2: Run, see FAIL. Step 3: Implement. Step 4: Run** `npm test -w app`. Expected: PASS. **Step 5: Commit** `feat: add location tree`

### Task 6: Items, search and trash

**Files:** Create `app/src/items/{ItemsPage,ItemFilters,ItemForm,ItemPage,TrashPage}.tsx`, `ItemForm.test.tsx`, `ItemsPage.test.tsx`; modify `app/src/routes.tsx`, `app/src/settings/SettingsPage.tsx`, translations.

**Interfaces, produced:** routes `/items`, `/items/new?location=<id>`, `/items/:id`, `/items/:id/edit`, `/trash` (linked from settings).

The form shows name, location, quantity (default 1) and category first. Everything else is under "More details", which opens automatically if it contains an error. Condition defaults to `good`. If there are no locations, the form lets the user create one by name without leaving. The last used location is preselected. Search and filters live in the URL query, so Back restores them.

- [ ] **Step 1: Write the failing tests**

```text
submitting without a name -> field error linked with aria-describedby, focus on the field, nothing saved
submitting twice quickly -> createItem called once
saving offline -> returns to the item at once, marked as waiting to sync
editing only quantity -> updateItem receives only quantity
typing "bosch מקדחה" -> only the matching item; no match -> "no results" with a clear-filters button
filters by location, category and warranty combine; active filters show as a count
300 items -> 100 rows rendered, and "show more" adds 100
trash -> item leaves the list and undo restores it; trash page lists it with the days left
/items/<unknown id> -> "not found" with a link back, not a blank page
```

- [ ] **Step 2: Run, see FAIL. Step 3: Implement. Step 4: Run** `npm test -w app`. Expected: PASS. **Step 5: Commit** `feat: add items, search and trash`

The `/warranty` page keeps its empty state until Stage 5. Item pages and filters already show warranty status.

### Task 7: Offline experience and sign-out

**Files:** Create `app/src/shell/{SyncStatus.tsx,useOnline.ts,SyncStatus.test.tsx}`, `e2e/{inventory,offline}.spec.ts`; modify `app/src/session/SessionProvider.tsx`, `app/src/settings/SettingsPage.tsx`, `AppShell.tsx`, translations.

**Interfaces:** `signOut(options?: { discardPending?: boolean }): Promise<"signed_out" | "has_pending">`. It signs out, terminates Firestore, clears its IndexedDB data and `shelvx.sync.*`, then reloads. It keeps `shelvx.locale`.

- [ ] **Step 1: Write the failing unit tests**

```text
offline -> "Offline. Changes are saved on this device."; 2 pending -> "2 changes waiting to sync"; synced -> nothing shown
write rejected -> role="alert" names the problem and can be dismissed
sign-out with pending changes -> warning with "Stay" and "Sign out and discard"; "Stay" keeps the session
```

- [ ] **Step 2: Run, see FAIL. Step 3: Implement. Step 4: Run. Expected: PASS.**
- [ ] **Step 5: Write E2E tests** in all six projects:

```text
add location -> add item -> find by brand -> edit -> trash -> restore
offline: reload, search, add an item and edit another -> pending shown; online -> pending clears and Firestore has both
offline edit to an item whose location is then deleted -> after sync it appears under "No location"
two household members edit different fields of one item, one offline -> both changes survive
sign out -> another user signs in on the same browser and finds no previous data in the page or IndexedDB
every new page -> no horizontal overflow; controls reachable by keyboard
```

- [ ] **Step 6: Run** `npm run test:e2e`. Expected: PASS. **Step 7: Commit** `feat: add sync status and safe sign-out`

### Task 8: Stage 1 polish, documentation and final check

**Files:** Modify the Stage 1 files involved, `firestore.rules`, `README.md`, `CHANGELOG.md`, `e2e/seed.ts`; create `scripts/demo-data.mjs`.

- [ ] **Step 1: Write failing tests, then fix:**

```text
language save fails -> the previous language returns and an alert is shown
double-click on "Continue with Google" -> one popup call
a failed sign-up does not leak its name into the next account
rules reject a displayName or household name made only of spaces
auth form errors set aria-invalid and aria-describedby
```

- [ ] **Step 2: Add** `npm run demo -- <email>`. For an existing local user it adds Hebrew and English sample locations and 40 items with varied warranty dates. It refuses to run outside the `demo-shelvx` emulators.
- [ ] **Step 3: Make local accounts survive restarts:** `npm run dev` imports from and exports on exit to git-ignored `.emulator-data/`. Verify by stopping with Ctrl+C in PowerShell and starting again. Document how to reset it.
- [ ] **Step 4: Update** `README.md` with the inventory, offline and sync design and the new commands.
- [ ] **Step 5: Run** `npm run check` from PowerShell, then `npm run test:e2e` once more. Expected: both PASS with no skipped or flaky tests.
- [ ] **Step 6: Start** `npm run dev` from PowerShell and inspect every new page with demo data, at three sizes in both languages. Stop it afterwards.
- [ ] **Step 7: Commit** `docs: complete stage 2`

## Not in this stage

Files are Stage 3, invitations and household switching Stage 4, the warranty page and alerts Stage 5, and permanent deletion by request Stage 6.
