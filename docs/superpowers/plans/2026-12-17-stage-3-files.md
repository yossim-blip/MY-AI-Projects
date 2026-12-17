# ShelvX Stage 3: Photos and Documents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A household member can attach one photo and up to five receipts or warranty documents to an item, and nobody outside the household can read them.

**Architecture:** Files live in Cloud Storage under the item's path, and the item document holds a `FileRef` for each. Storage rules check household membership in Firestore. The client checks and shrinks files, uploads them under a new random id, then updates the item. The hourly purge deletes an item's files before its document.

**Tech Stack:** Stage 2 stack plus `firebase/storage` and the Storage emulator. Both libraries are already installed. Add no image, upload or PDF library.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (Hebrew; sections 5, 6 and 8)

## Global Constraints

- All Stage 1 and 2 constraints still apply: phone first (390x844, 820x1180, 1440x900), `he` and `en`, no hard-coded text, logical CSS, emulators only, doc comments, one `CHANGELOG.md` line per task, commit trailer `Co-Authored-By: Claude <noreply@anthropic.com>`, never push.
- One photo and at most 5 documents per item. Photo: JPEG, PNG, WebP. Document: those or PDF. At most 10 MB (10,485,760 bytes) per stored file.
- Images are shrunk on the device before upload. Uploading and removing files need a network; without one the controls are disabled with an explanation.
- A photo is available offline only if already viewed on this device. Documents always need a network and are never kept on the device.
- The UI never awaits a Firestore write. Uploads are awaited.
- Never use `getDownloadURL`: its link works for anyone who has it, even after removal from the household. Read with `getBlob`.

## Decisions made here

| Topic | Decision | Reason |
|---|---|---|
| Where files are added | On the item page, which opens right after Save. The add form is unchanged | An upload needs an item the server already knows, while the form must keep working offline |
| Image size | Longest side 1600 px (photo) or 2400 px (document), JPEG quality 0.8 or 0.85, never enlarged, white behind transparency | Keeps receipts readable and storage free |
| Metadata | Images are always re-encoded, which removes EXIF and GPS | The home's location must not leak |
| 10 MB limit | Applies to the stored file. Source images up to 50 MB are accepted and shrunk; a PDF is not shrunk, so its limit is 10 MB | Modern phone photos can exceed 10 MB |
| Replacing a file | New random id each time, never overwritten | Cached copies never become stale |
| Leftover files | Removed by the client when possible, otherwise by the purge of the item, which deletes its whole folder | No extra function or scan to pay for |
| Items list | No thumbnails in this stage | Not in the spec, and each would be a paid download. Can be added later |

## Review Focus

1. A portrait phone photo with rotation and GPS data: it is shown upright and stored without metadata. (Tasks 3, 6)
2. A HEIC, empty, damaged or renamed file (`page.html` saved as `photo.jpg`): refused with a clear message, nothing uploaded. (Tasks 2, 3)
3. The connection drops during an upload: the page shows an error and allows another try, and the item is unchanged. (Tasks 4, 6)
4. Two members each add a document to an item that has four: one succeeds, the other gets an error, no existing document is lost. (Tasks 1, 4)
5. Sign-out on a shared device: the next user cannot find a cached photo. (Tasks 4, 6)

## File Structure

```text
storage.rules                        Storage access rules
shared/src/files.ts                  limits, types, content detection, names and paths
app/src/files/prepareFile.ts         validation and image shrinking
app/src/files/filesApi.ts            upload, attach, remove, read
app/src/files/photoCache.ts          viewed photos kept for offline use
app/src/files/useFileUrl.ts          blob URL for a stored file
app/src/files/FileButtons.tsx        "take photo" and "choose file" controls
app/src/files/ItemPhoto.tsx          photo section of the item page
app/src/files/ItemDocuments.tsx      documents section and viewer
tests/rules/storage.test.ts, tests/rules/files.test.ts, e2e/files.spec.ts
```

---

### Task 1: Storage emulator and access rules

**Files:** Create `storage.rules`, `tests/rules/storage.test.ts`, `tests/rules/files.test.ts`; modify `firebase.json`, `firestore.rules`, `package.json`, `scripts/dev.mjs`, `README.md`, `CHANGELOG.md`, `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md`.

**Interfaces, produced:** Storage path `households/{hid}/items/{itemId}/{fileId}`; emulator at `127.0.0.1:9199`; bucket `demo-shelvx.appspot.com` (the emulator's default).

- [ ] **Step 1:** From `main`, create the branch `stage-3-files` and commit this plan with the roadmap change.
- [ ] **Step 2: Get the emulator part.** Only after the user approved the download (53 MB, from Google): `$env:NODE_OPTIONS = "--use-system-ca"; npx firebase setup:emulators:storage`. Expected: `cloud-storage-rules-runtime-v1.1.3.jar` in `~/.cache/firebase/emulators`.
- [ ] **Step 3: Configure.** In `firebase.json` add `"storage": { "rules": "storage.rules" }` and the emulator port `9199`. Add `storage` to `--only` in `test:rules`, `test:functions`, `test:e2e` and `scripts/dev.mjs`.
- [ ] **Step 4: Write the failing Storage tests.** Seed `h1` with members `alice` (owner) and `bob`, a live item `i1`, a trashed item `trashed`, and `h2` with member `eve`. Cases:

```ts
test.each(["alice", "bob"])("%s uploads, reads and deletes a file of a live item");
test.each(["image/jpeg", "image/png", "image/webp", "application/pdf"])("%s is accepted");
test.each(["text/html", "image/svg+xml", "image/heic", "application/octet-stream"])("%s is refused");
test("exactly 10485760 bytes is accepted, one more is refused; an empty file is refused");
test("eve (another household) and a signed-out visitor cannot read, upload or delete");
test("a removed member cannot read a file that bob could read before");   // delete members/bob, then read
test("upload to a missing or trashed item is refused; reading a file of a trashed item is allowed");
test("an existing file cannot be overwritten and its metadata cannot be changed");
test("listing a folder is refused, also for a member");
test("a path outside households/{hid}/items/{itemId}/{fileId} is refused");
test("20 parallel reads by a member all succeed and 20 by a stranger all fail");  // the old emulator problem
```

- [ ] **Step 5:** Run `npm run test:rules` with a deny-all `storage.rules`. Expected: the "accepted" cases FAIL.
- [ ] **Step 6: Write `storage.rules`:**

```text
rules_version = '2';
// Default deny. Membership comes from Firestore. A rule may read at most two Firestore documents.
service firebase.storage {
  match /b/{bucket}/o {
    function isMember(hid) {
      return request.auth != null
        && firestore.exists(/databases/(default)/documents/households/$(hid)/members/$(request.auth.uid));
    }
    function itemIsLive(hid, itemId) {
      return firestore.get(/databases/(default)/documents/households/$(hid)/items/$(itemId)).data.deletedAt == null;
    }
    function fileOk() {
      return request.resource.size > 0 && request.resource.size <= 10 * 1024 * 1024
        && request.resource.contentType in ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    }
    match /households/{hid}/items/{itemId}/{fileId} {
      allow get: if isMember(hid);
      allow create: if resource == null && fileOk() && isMember(hid) && itemIsLive(hid, itemId);
      allow delete: if isMember(hid);
    }
  }
}
```

- [ ] **Step 7:** Run `npm run test:rules` three times in a row. Expected: PASS each time. **Stop point:** if the Firestore lookup fails or is unstable on Windows, diagnose it. If it is an emulator defect, stop and bring the evidence to the user. Never loosen the rules to pass.
- [ ] **Step 8: Write the failing Firestore tests** in `files.test.ts`:

```ts
const ref = (over = {}) => ({ path: "households/h1/items/i1/f1", contentType: "image/jpeg", size: 1000, originalName: "a.jpg", ...over });
test("a member sets, replaces and clears the photo");
test("a member adds documents with arrayUnion up to 5 and removes one with arrayRemove; a 6th is refused");
test.each([
  { path: "households/h2/items/i1/f1" }, { path: "households/h1/items/i2/f1" }, { path: "households/h1/items/i1/a/b" },
  { contentType: "text/html" }, { size: 0 }, { size: 10485761 }, { size: 1.5 },
  { originalName: "" }, { originalName: "x".repeat(201) }, { extra: 1 },
])("a photo with %j is refused");                  // and the same list for an entry of `documents`
test("a FileRef with a missing key is refused");
test("a PDF is refused as a photo and accepted as a document");
test("creating an item that already has a photo or documents is refused");
test("the largest valid item (all texts at their limit, 10 tags, photo, 5 documents) can be edited and can get its 5th document");
```

The last test guards the limit of 1,000 expressions per rules check.

- [ ] **Step 9: Implement in `firestore.rules`.** Move the `photo == null && documents == []` check from `itemShapeOk` to item `create`. Add `fileRefOk(f, hid, id, types)` and `documentsOk(d, hid, id)` (checked by index, like `tagsOk`), and require on `update`:

```text
(d.photo == resource.data.photo || d.photo == null || fileRefOk(d.photo, hid, id, ['image/jpeg','image/png','image/webp']))
&& (d.documents == resource.data.documents || documentsOk(d.documents, hid, id))
```

`fileRefOk`: exactly the four keys; `path` has five segments and equals `'households/' + hid + '/items/' + id + '/' + f.path.split('/')[4]`; integer size 1 to 10485760; name of 1 to 200 characters.

- [ ] **Step 10:** Run `npm run test:rules`; expected: PASS. Start `npm run dev` with an existing `.emulator-data` folder that has no Storage export, confirm it starts, stop it with Ctrl+C and confirm the export.
- [ ] **Step 11:** Record the 10 MB clarification (see Decisions) in section 6 of the spec, marked `[עודכן בשלב 3]`. Update README commands. Commit: `feat: storage emulator and file access rules`.

---

### Task 2: Shared file logic

**Files:** Create `shared/src/files.ts`, `shared/src/files.test.ts`; modify `shared/src/index.ts`, `shared/src/inventory.ts` (comment on `FileRef`).

**Interfaces, produced from `@shelvx/shared`:**

```ts
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const DOCUMENT_TYPES = [...PHOTO_TYPES, "application/pdf"] as const;
export type FileType = (typeof DOCUMENT_TYPES)[number];
export const FILE_LIMITS = { bytes: 10_485_760, sourceImageBytes: 52_428_800, documents: 5, originalName: 200 } as const;
export function detectFileType(head: Uint8Array): FileType | null;        // from the first 16 bytes, ignores name and declared type
export function cleanFileName(name: string, type: FileType): string;
export function itemFilePath(householdId: string, itemId: string, fileId: string): string;
export function fitWithin(width: number, height: number, max: number): { width: number; height: number };
```

- [ ] **Step 1: Write the failing tests:**

```ts
// detectFileType: JPEG FF D8 FF; PNG 89 50 4E 47 0D 0A 1A 0A; WebP "RIFF"...."WEBP"; PDF "%PDF-"
// null for: empty, 2 bytes, "<!doctype html>", HEIC ("....ftypheic"), "RIFF....WAVE", GIF89a
expect(cleanFileName("receipt.PNG", "image/jpeg")).toBe("receipt.jpg");
expect(cleanFileName("קבלה מקרר.pdf", "application/pdf")).toBe("קבלה מקרר.pdf");
expect(cleanFileName("C:\\x\\a/b.pdf", "application/pdf")).toBe("b.pdf");
expect(cleanFileName("in\u202Efdp.exe\n.pdf", "application/pdf")).toBe("infdp.exe.pdf"); // direction and control characters removed
expect(cleanFileName("", "image/jpeg")).toBe("file.jpg");
expect(cleanFileName("x".repeat(300) + ".pdf", "application/pdf")).toHaveLength(200);     // still ends with .pdf
expect(itemFilePath("h1", "i1", "f1")).toBe("households/h1/items/i1/f1");
expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
expect(fitWithin(10000, 2, 1600)).toEqual({ width: 1600, height: 1 });
```

- [ ] **Step 2:** Run `npm test -w @shelvx/shared`; expected: FAIL, module not found.
- [ ] **Step 3:** Implement the functions. Extensions are `.jpg`, `.png`, `.webp` and `.pdf`.
- [ ] **Step 4:** Run the tests again; expected: PASS. Commit: `feat: shared file limits, type detection and names`.

---

### Task 3: Prepare a file on the device

**Files:** Create `app/src/files/prepareFile.ts`, `app/src/files/prepareFile.test.ts`.

**Interfaces:**
- Consumes: Task 2.
- Produces:

```ts
export type FileErrorCode = "empty" | "unsupported" | "tooLarge" | "unreadable" | "network" | "denied" | "unknown";
export class FileError extends Error { constructor(readonly code: FileErrorCode) }
export type FileUse = "photo" | "document";
export interface PreparedFile { blob: Blob; contentType: FileType; originalName: string }
export type Reencode = (file: Blob, maxSide: number, quality: number) => Promise<Blob>;  // default: canvas
export function prepareFile(file: File, use: FileUse, reencode?: Reencode): Promise<PreparedFile>;
```

- [ ] **Step 1: Write the failing tests** with a fake `reencode` (jsdom has no canvas):

```ts
test("a JPEG photo is re-encoded at 1600 / 0.8 and named .jpg");
test("a PNG document is re-encoded at 2400 / 0.85 and becomes image/jpeg");
test("a PDF document passes through byte for byte; as a photo it is 'unsupported'");
test("an HTML file named photo.jpg with type image/jpeg is 'unsupported' and reencode is not called");
test("HEIC is 'unsupported'; a 0-byte file is 'empty'");
test("a PDF of 10485761 bytes is 'tooLarge'; an image of 12 MB is accepted; an image over 50 MB is 'tooLarge'");
test("a re-encoded result over 10 MB is 'tooLarge'");
test("a failing reencode (damaged image) is 'unreadable'");
```

- [ ] **Step 2:** Run `npm test -w app -- prepareFile`; expected: FAIL.
- [ ] **Step 3: Implement.** The default `reencode` uses `createImageBitmap(file, { imageOrientation: "from-image" })`, a canvas sized by `fitWithin` with a white background, and `toBlob("image/jpeg", quality)`. Always close the bitmap. A null blob is `unreadable`.
- [ ] **Step 4:** Run again; expected: PASS. Real decoding and rotation are tested in Task 6. Commit: `feat: validate and shrink files on the device`.

---

### Task 4: Upload, remove, read and cache

**Files:** Create `app/src/files/{filesApi,photoCache,useFileUrl}.ts` and tests for `filesApi` and `photoCache`; modify `app/src/firebase.ts`, `app/src/inventory/bootWipe.ts`, `app/src/inventory/localData.ts`, `app/src/inventory/localData.test.ts`, `app/.env.{development,e2e,example}`.

**Interfaces:**
- Consumes: `PreparedFile`, `FileError` (Task 3), `itemFilePath` (Task 2), `WriteContext` from `inventoryApi`.
- Produces:

```ts
// firebase.ts
export const storage: FirebaseStorage;  // VITE_FIREBASE_STORAGE_BUCKET; maxUploadRetryTime 30_000, maxOperationRetryTime 15_000
// filesApi.ts
export function setPhoto(ctx: WriteContext, itemId: string, current: FileRef | null, file: PreparedFile, onProgress: (fraction: number) => void): Promise<void>;
export function addDocument(ctx: WriteContext, itemId: string, file: PreparedFile, onProgress: (fraction: number) => void): Promise<void>;
export function removePhoto(ctx: WriteContext, itemId: string, current: FileRef): void;
export function removeDocument(ctx: WriteContext, itemId: string, ref: FileRef): void;
export function readFile(ref: FileRef): Promise<Blob>;       // blob type is always ref.contentType
// photoCache.ts (no Firebase import)
export const PHOTO_CACHE = "shelvx-photos";
export function cachedPhoto(path: string): Promise<Blob | null>;
export function cachePhoto(path: string, blob: Blob): Promise<void>;  // keeps the newest 200
export function clearPhotoCache(): Promise<void>;
// useFileUrl.ts
export type FileUrl = { status: "loading" } | { status: "ready"; url: string } | { status: "offline" } | { status: "missing" } | { status: "error" };
export function usePhotoUrl(ref: FileRef | null): FileUrl;
```

- [ ] **Step 1: Write the failing tests** (mock `firebase/storage` and `firebase/firestore`):

```ts
test("setPhoto uploads to a new id, then updates photo, updatedAt and updatedBy");
test("the replaced photo is deleted only after the server accepted the update");
test("addDocument uses arrayUnion and removeDocument uses arrayRemove");
test("a rejected item update deletes the uploaded file and reaches ctx.onError");
test("setPhoto resolves once the item update has started, without waiting for it");
test("a failed upload rejects with 'network' or 'denied' and the item is not written");
test("going offline during an upload cancels it and rejects with 'network' at once");
test("a failed file deletion after a removal is silent");             // the purge collects it
test("readFile returns a blob typed image/jpeg even if the server says text/html");
test("the photo cache returns what was stored, drops the oldest beyond 200, and is empty after clear");
test("a browser without Cache Storage still loads photos");            // every cache function is a safe no-op
test("wipeLocalData and wipeIfFlagged also delete the photo cache");
```

- [ ] **Step 2:** Run `npm test -w app -- files localData`; expected: FAIL.
- [ ] **Step 3: Implement.** Use `uploadBytesResumable` with the prepared `contentType` and `cacheControl: "private, no-store"`, and `crypto.randomUUID()` for the file id. `usePhotoUrl` reads the cache first, then the network, stores the result, and retries when the connection returns. It revokes blob URLs on change and unmount. `storage/object-not-found` is `missing`.
- [ ] **Step 4:** Run again; expected: PASS. Commit: `feat: upload, remove and read item files`.

---

### Task 5: Permanent deletion also deletes files

**Files:** Modify `functions/src/purge.ts`, `functions/src/inventory.emulator.test.ts`.

**Interfaces, produced:** `purgeDeleted(db: Firestore, bucket: PurgeBucket, now: Date): Promise<{ items: number; locations: number; failed: number }>` with `PurgeBucket = { deleteFiles(q: { prefix: string }): Promise<unknown> }`.

- [ ] **Step 1: Write the failing tests** (pass the new argument in the existing ones):

```ts
test("an item trashed 31 days ago is deleted together with its photo, documents and leftover files");
test("purging item i1 keeps the files of item i10 and of i1 in another household");
test("files of an item trashed 29 days ago, and of a live item, stay");
test("if deleting one item's files fails, its document stays, the others are purged, the run ends and failed is 1; the next run completes it");
```

- [ ] **Step 2:** Run `npm run test:functions`; expected: FAIL.
- [ ] **Step 3: Implement.** For each item, call `deleteFiles({ prefix: doc.ref.path + "/" })`, at most 10 at a time, and delete only documents whose files are gone. Page with `startAfter`, because documents that failed still match the query and would loop forever. Log the failed count without names. The scheduled job passes `getStorage().bucket()` and gets `timeoutSeconds: 540`.
- [ ] **Step 4:** Run again; expected: PASS, including the existing 450-item test. Commit: `feat: purge deletes item files`.

---

### Task 6: Item page screens and end-to-end tests

**Files:** Create `app/src/files/{FileButtons,ItemPhoto,ItemDocuments}.tsx`, `app/src/files/ItemFiles.test.tsx`, `app/src/files/files.module.css`, `e2e/files.spec.ts`; modify `app/src/items/ItemPage.tsx`, `app/src/i18n/{he,en}.json`, `app/src/test/fakeInventory.ts` (add `photo`, `documents`), `e2e/seed.ts`, `e2e/helpers.ts`.

**Interfaces:**
- Consumes: Tasks 3 and 4, `useOnline`, `useInventory`, `useWriteContext`.
- Produces: `<ItemPhoto item={ItemRow} />`, `<ItemDocuments item={ItemRow} />`, `<FileButtons use={FileUse} disabled={boolean} describedBy?: string onFile={(file: File) => void} />`.

**Behavior:**
- Photo directly under the item name: whole image visible, at most 320 px high. Without a photo, only the add buttons show.
- "Take photo" (`capture="environment"`) shows only for `(pointer: coarse)`. "Choose file" always shows. Both list exact types in `accept`, never `image/*`, so an iPhone converts HEIC to JPEG.
- Documents show name, type, size and a count such as 2/5. At five, adding is replaced by a short explanation. A document taken with the camera is named "מסמך YYYY-MM-DD" / "Document YYYY-MM-DD", because cameras name every file `image.jpg`.
- Opening a document loads it into a `<dialog>`: an image is shown there. Every document has "Open" (new tab) and "Download" links. The links are real anchors, because iPhone blocks windows opened after a wait.
- Upload shows progress and disables the file controls. An error message is translated, and the same file can be picked again.
- Remove asks for confirmation in place, because it cannot be undone.
- Offline, and while the item waits to sync, the controls are disabled with the reason. A photo not yet viewed says it needs a connection.

- [ ] **Step 1: Write the failing component tests:**

```ts
test("choosing a photo prepares it, uploads it and shows progress; the controls are disabled meanwhile");
test.each(["empty", "unsupported", "tooLarge", "unreadable", "network", "denied", "unknown"])("error %s shows its own translated alert and a second try works");
test("offline: add, remove and open are disabled and the reason is linked with aria-describedby");
test("an item waiting to sync cannot receive files and says why");
test("with five documents there is no add button and the limit is explained");
test("removing a document asks first; Cancel keeps it, confirming calls removeDocument with that FileRef");
test("a document named with mixed Hebrew and English is isolated with <bdi>");
```

- [ ] **Step 2:** Run `npm test -w app -- ItemFiles`; expected: FAIL. Implement the components and translations. Run `npm test`; expected: PASS.
- [ ] **Step 3: Write the E2E tests.** Create images in the browser with a canvas. Add a helper `withExif(jpeg, { orientation: 6, gps: true })` that inserts an APP1 segment, and a seed helper `storedFiles(hid, itemId)` that returns name, content type and bytes.

```ts
test("add an item, then a photo: it appears and survives a reload");
test("a 3000x2000 photo with EXIF orientation 6 is stored as 1067x1600 JPEG without an Exif segment");
test("a photo viewed once is shown after an offline reload; one never viewed explains that a connection is needed");
test("add a PDF and an image document, open both, remove one: its file is gone from storage");
test("an HTML file renamed to .jpg is refused and storage stays empty");
test("the connection drops during an upload: an error shows, the item is unchanged, and retrying online works"); // hold the upload with page.route, then setOffline
test("two members add a fifth document at the same time: five remain, one sees an error, no extra file remains");
test("replacing a photo shows the new one and removes the old file");
test("a member of another household cannot read the file by its path");
test("after sign-out the photo cache is gone");
test("the item page with a photo and five long-named documents has no sideways scrolling");
```

- [ ] **Step 4:** Run `npm run test:e2e`; expected: PASS in all six projects. Inspect the item page at all three sizes in both languages.
- [ ] **Step 5:** Commit: `feat: item photo and documents`.

---

### Task 7: Close the stage

- [ ] **Step 1:** Update `README.md` (status, commands, a "Files" section covering limits, privacy and offline behavior, layout) and `CHANGELOG.md`.
- [ ] **Step 2:** Run `npm run check` from PowerShell; expected: everything passes. Save the output to a file and read its end.
- [ ] **Step 3:** One Opus review of the whole branch against the spec and this plan. Fix what it confirms and run the affected tests.
- [ ] **Step 4:** Let the user try it with demo data: add a photo and a PDF, go offline, replace, remove, sign out.
- [ ] **Step 5:** Update the roadmap's current state. Add to the Stage 7 notes: bucket in `us-east1`; CORS on the bucket, which `getBlob` needs; permission for Storage rules to read Firestore; camera, PDF and offline photo checks on a real iPhone and Android. Add to the Stage 4 notes: clear the photo cache when a member is removed or switches household. Add to the Stage 6 notes: saving mode must block uploads in `storage.rules`, and a member can upload files that no item refers to, so total volume needs monitoring.
- [ ] **Step 6:** Merge into local `main` only when the user says so.
