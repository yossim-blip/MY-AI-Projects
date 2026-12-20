# ShelvX Stage 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An invited user can sign up, sign in and reach their own household in a responsive Hebrew/English app running entirely on local emulators.

**Architecture:** A React client talks directly to Firebase Auth and Firestore. One callable function, `bootstrapUser`, checks the beta allowlist and creates the profile and personal household in a transaction. Security rules deny by default.

**Tech Stack:** npm workspaces, TypeScript, React, Vite, React Router, i18next, Firebase JS SDK, firebase-functions v2, Vitest, Testing Library, `@firebase/rules-unit-testing`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md` (in Hebrew; sections 4, 5, 6, 7 and 8 apply here)

## Global Constraints

- Phone first. Tested viewports: phone 390x844, tablet 820x1180, desktop 1440x900.
- Languages: `he` (RTL) and `en` (LTR). Adding a language means one translation file and one registry entry.
- No user-visible string is hard-coded in a component. CSS uses logical properties (`margin-inline-start`), never left/right.
- Local Firebase project ID is `demo-shelvx`. No cloud project, credentials or billing in this stage.
- Functions region is `us-east1`, runtime Node 22.
- Clients cannot write roles, `plan`, `ownerUid`, `allowlist` or membership documents.
- Every exported function and component has a short doc comment. Each task adds a line to `CHANGELOG.md`.
- Each commit message ends with `Co-Authored-By: Claude <noreply@anthropic.com>`. Never push.
- This machine is behind a TLS-inspecting proxy. If Node downloads fail certificate checks, set `NODE_OPTIONS=--use-system-ca`. Never disable certificate verification.

## Review Focus

1. Sign-up submitted twice, or from two tabs: exactly one household exists. (Task 4)
2. Email typed as ` Dana@Example.COM `: matches allowlist entry `dana@example.com`. (Task 4)
3. Connection lost after the account is created but before setup finishes: a retry screen appears and retry completes setup. (Task 5)
4. Browser language `he-IL` or legacy `iw` gives Hebrew; unsupported `es-ES` gives English. (Task 1)
5. Google popup closed, or email already registered: a translated message, never a raw Firebase code. (Task 5)

## File Structure

```text
package.json, tsconfig.base.json, firebase.json, firestore.rules, firestore.indexes.json
shared/src/locale.ts        supported languages and language matching
shared/src/model.ts         Firestore document types
shared/src/email.ts         email normalization
functions/src/index.ts      exports only
functions/src/bootstrapUser.ts
app/src/firebase.ts         SDK setup and emulator connection
app/src/i18n/               i18next setup, he.json, en.json
app/src/session/            auth state, bootstrap, session gate
app/src/auth/               sign-in, sign-up, reset, pending screens
app/src/shell/              navigation and layout
app/src/settings/           settings page
tests/rules/                security rules tests
e2e/                        Playwright tests and seeding
```

---

### Task 1: Workspace and shared language logic

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`, `.gitattributes`, `README.md`, `CHANGELOG.md`
- Create: `shared/package.json`, `shared/src/{index,locale,email,model}.ts`
- Test: `shared/src/locale.test.ts`, `shared/src/email.test.ts`

**Interfaces:**
- Produces, from `@shelvx/shared`:

```ts
export const SUPPORTED_LOCALES = ["he", "en"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const LOCALE_META: Record<Locale, { dir: "rtl" | "ltr"; nativeName: string }>;
export function resolveLocale(candidates: readonly string[]): Locale; // first supported, else "en"
export function normalizeEmail(email: string): string;                // trim + lowercase

export interface MarketingOptIn<T> { granted: boolean; changedAt: T | null; textVersion: string }
export interface UserProfile<T> {
  displayName: string; locale: Locale; activeHouseholdId: string;
  pushEnabled: boolean; emailEnabled: boolean; marketingOptIn: MarketingOptIn<T>;
}
export interface Household<T> {
  name: string; ownerUid: string; timeZone: string; createdAt: T;
  country: string | null; plan: "free";
}
export interface Member<T> { uid: string; role: "owner" | "member"; displayName: string; joinedAt: T }
export type BootstrapRequest = { displayName: string; locale: Locale; timeZone: string };
export type BootstrapResult =
  | { status: "ready"; activeHouseholdId: string }
  | { status: "not_invited" };
```

- [ ] **Step 1: Check tools.** Run `java -version` and `node --version`. Expected: Java 21+ and Node 22+. If Java is missing, ask the user before installing Temurin JDK 21.
- [ ] **Step 2: Create the npm workspace** with members `shared`, `functions`, `app`. TypeScript is `strict`. `.gitignore` covers `node_modules`, `dist`, `.env*.local`, emulator logs and Playwright output. `.gitattributes` contains `* text=auto eol=lf`.
- [ ] **Step 3: Write the failing tests**

```ts
test.each([
  [["he-IL"], "he"], [["iw"], "he"], [["en-US"], "en"],
  [["es-ES"], "en"], [["es-ES", "he"], "he"], [[], "en"],
])("resolveLocale(%j) is %s", (input, expected) => {
  expect(resolveLocale(input)).toBe(expected);
});
test("normalizeEmail trims and lowercases", () => {
  expect(normalizeEmail(" Dana@Example.COM ")).toBe("dana@example.com");
});
```

- [ ] **Step 4: Run** `npm test -w shared`. Expected: FAIL, functions not defined.
- [ ] **Step 5: Implement** the shared interfaces. Native names are `עברית` and `English`.
- [ ] **Step 6: Run** `npm test -w shared`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: add workspace and shared language logic`

### Task 2: React app with translation and direction

**Files:**
- Create: `app/` Vite React TypeScript app, `app/src/i18n/{index.ts,he.json,en.json}`, `app/src/styles/{tokens,global}.css`
- Test: `app/src/i18n/i18n.test.ts`

**Interfaces:**
- Consumes: `Locale`, `LOCALE_META`, `resolveLocale`
- Produces: `initI18n(): Promise<void>`, `setLocale(locale: Locale): Promise<void>`, `getLocale(): Locale`. `setLocale` updates i18next, `<html lang dir>` and `localStorage["shelvx.locale"]`. Initial order: stored value, then `navigator.languages`.

- [ ] **Step 1: Write the failing tests**

```ts
test("he and en have the same keys and placeholders, none empty", () => {
  expect(shapeOf(he)).toEqual(shapeOf(en)); // flattened key -> sorted {{placeholders}}
  expect(Object.values(flatten(he)).every((v) => v.trim() !== "")).toBe(true);
  expect(Object.values(flatten(en)).every((v) => v.trim() !== "")).toBe(true);
});
test("setLocale switches direction and is remembered", async () => {
  await setLocale("he");
  expect(document.documentElement).toHaveAttribute("dir", "rtl");
  expect(document.documentElement).toHaveAttribute("lang", "he");
  expect(localStorage.getItem("shelvx.locale")).toBe("he");
  await setLocale("en");
  expect(document.documentElement).toHaveAttribute("dir", "ltr");
});
test("an invalid stored locale is ignored", async () => {
  localStorage.setItem("shelvx.locale", "xx");
  await initI18n();
  expect(["he", "en"]).toContain(getLocale());
});
```

`flatten` and `shapeOf` are helpers inside the test file.

- [ ] **Step 2: Run** `npm test -w app`. Expected: FAIL.
- [ ] **Step 3: Implement** with `i18next` and `react-i18next`. Use the newest Vite major supported by `vite-plugin-pwa`, which Task 8 needs.
- [ ] **Step 4: Run** `npm test -w app && npm run build -w app`. Expected: PASS, build succeeds.
- [ ] **Step 5: Commit** `feat: add app with Hebrew and English`

### Task 3: Security rules

**Files:**
- Create: `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`, `tests/rules/firestore.test.ts`
- Modify: `package.json` (`test:rules`)

**Interfaces:**
- Produces: emulator ports Auth 9099, Firestore 8080, Functions 5001; `npm run test:rules`, which wraps `firebase emulators:exec --project demo-shelvx`.

Rules to implement; everything else is denied:

| Path | Read | Write |
|---|---|---|
| `users/{uid}` | self, `get` only | self may update `displayName`, `locale`, `activeHouseholdId`, `pushEnabled`, `emailEnabled`, `marketingOptIn` |
| `households/{hid}` | members, `get` only | owner may update `name`, `timeZone`, `country` |
| `households/{hid}/members/{uid}` | members of that household | none |
| collection group `members` | documents whose `uid` is the caller | none |
| `allowlist/{hash}` | none | none |

Validation: `displayName` 1-80 characters; household `name` 1-80; `locale` matches `^[a-z]{2}$`; the two channel flags are booleans; `activeHouseholdId` must be a household the caller belongs to. `marketingOptIn` has exactly `granted` (boolean), `changedAt == request.time` and `textVersion` (1-20 characters), checked only when that field changes.

- [ ] **Step 1: Write the failing tests.** Seed owner Alice, member Bob, stranger Eve and household `h1` with rules disabled. Use `assertSucceeds` and `assertFails`:

```text
succeeds: Alice gets users/alice; Alice and Bob get households/h1; Alice and Bob list h1 members
succeeds: Alice updates locale to "en"; Alice renames h1
succeeds: Bob runs collectionGroup("members").where("uid","==","bob")
succeeds: Alice sets marketingOptIn with serverTimestamp()
fails:    Eve or a signed-out user gets users/alice, households/h1 or h1 members
fails:    Alice lists users; Eve runs collectionGroup("members") without a filter
fails:    Bob renames h1; Alice changes h1.plan or h1.ownerUid
fails:    Bob sets his member role to "owner"; Eve creates members/eve in h1
fails:    Eve creates users/eve or households/h2; Alice deletes users/alice
fails:    Eve sets activeHouseholdId to "h1"; Alice sets displayName to ""
fails:    Alice backdates marketingOptIn.changedAt; Alice reads allowlist/x
```

- [ ] **Step 2: Run** `npm run test:rules` against deny-all rules. Expected: every `succeeds` case FAILS.
- [ ] **Step 3: Implement** `firestore.rules` and the collection-group index on `members.uid`.
- [ ] **Step 4: Run** `npm run test:rules`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add household security rules`

### Task 4: Invited-user setup function

**Files:**
- Create: `functions/package.json`, `functions/src/{index,bootstrapUser}.ts`, `functions/build.mjs`
- Test: `functions/src/bootstrapUser.emulator.test.ts`
- Modify: `package.json` (`test:functions`), `firebase.json`

**Interfaces:**
- Consumes: `BootstrapRequest`, `BootstrapResult`, `normalizeEmail`, model types
- Produces: callable `bootstrapUser`, and testable core
  `bootstrap(db: Firestore, user: { uid: string; email: string }, req: BootstrapRequest): Promise<BootstrapResult>`;
  `allowlistId(email: string): string`, the SHA-256 hex of the normalized email.

`functions/build.mjs` bundles with esbuild so `@shelvx/shared` is included in the deployable output. The Firebase packages stay external.

- [ ] **Step 1: Write the failing tests** against the emulator:

```ts
test("uninvited user gets no data", async () => {
  expect(await bootstrap(db, eve, req)).toEqual({ status: "not_invited" });
  expect((await db.doc("users/eve").get()).exists).toBe(false);
  expect((await db.collection("households").get()).size).toBe(0);
});
test("invited user gets a profile and an owned household", async () => {
  await invite("dana@example.com");
  const result = await bootstrap(db, { uid: "dana", email: " Dana@Example.COM " }, req);
  if (result.status !== "ready") throw new Error("expected ready");
  const home = await db.doc(`households/${result.activeHouseholdId}`).get();
  expect(home.data()).toMatchObject({ name: "הבית שלי", ownerUid: "dana", plan: "free", country: null });
  expect((await home.ref.collection("members").doc("dana").get()).data())
    .toMatchObject({ uid: "dana", role: "owner" });
  expect((await db.doc("users/dana").get()).data()).toMatchObject({
    locale: "he", pushEnabled: false, emailEnabled: true,
    marketingOptIn: { granted: false, changedAt: null, textVersion: "" },
  });
});
test("parallel calls create one household", async () => {
  await invite("dana@example.com");
  const results = await Promise.all([1, 2, 3].map(() => bootstrap(db, dana, req)));
  expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
  expect((await db.collection("households").get()).size).toBe(1);
});
test("existing user stays ready after removal from the allowlist", async () => {
  await invite("dana@example.com");
  const first = await bootstrap(db, dana, req);
  await db.doc(`allowlist/${allowlistId("dana@example.com")}`).delete();
  expect(await bootstrap(db, dana, req)).toEqual(first);
});
test("unknown time zone falls back to UTC", async () => {
  await invite("dana@example.com");
  const r = await bootstrap(db, dana, { ...req, timeZone: "Mars/Base" });
  if (r.status !== "ready") throw new Error("expected ready");
  expect((await db.doc(`households/${r.activeHouseholdId}`).get()).get("timeZone")).toBe("UTC");
});
```

`req` is `{ displayName: "Dana", locale: "he", timeZone: "Asia/Jerusalem" }`. `invite` writes `{ email, addedBy: "test", addedAt }`. Clear Firestore before each test.

- [ ] **Step 2: Run** `npm run test:functions`. Expected: FAIL.
- [ ] **Step 3: Implement** `bootstrap` as one transaction that reads `users/{uid}` first, then the allowlist. The English household name is `My home`. The callable rejects signed-out callers with `unauthenticated`, and a missing email, unsupported locale or a `displayName` outside 1-80 characters after trimming with `invalid-argument`.
- [ ] **Step 4: Add callable tests** for those rejections, then run `npm run test:functions`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: create household for invited users`

### Task 5: Sign-in screens and session gate

**Files:**
- Create: `app/src/firebase.ts`, `app/.env.example`
- Create: `app/src/session/{SessionProvider,SessionGate}.tsx`, `app/src/session/bootstrapClient.ts`
- Create: `app/src/auth/{SignInPage,SignUpPage,ResetPasswordPage,NotInvitedPage,SetupErrorPage}.tsx`, `app/src/auth/authErrors.ts`
- Modify: `app/src/i18n/{he,en}.json`
- Test: `app/src/session/SessionGate.test.tsx`, `app/src/auth/{authErrors.test.ts,SignUpPage.test.tsx}`

**Interfaces:**
- Consumes: `bootstrapUser`, `getLocale`, `setLocale`
- Produces:

```ts
export type Session =
  | { status: "loading" } | { status: "signed_out" }
  | { status: "not_invited"; email: string } | { status: "setup_error" }
  | { status: "ready"; uid: string; email: string; emailVerified: boolean;
      profile: UserProfile<Timestamp>; household: Household<Timestamp> };
export function useSession(): {
  session: Session; retrySetup(): Promise<void>; signOut(): Promise<void>;
};
export function authErrorKey(code: string): string; // translation key
```

Error keys: `auth/invalid-credential`, `auth/user-not-found` and `auth/wrong-password` map to `auth.error.invalidCredentials`; `auth/email-already-in-use` to `auth.error.emailInUse`; `auth/weak-password` to `auth.error.weakPassword`; `auth/popup-closed-by-user` and `auth/cancelled-popup-request` to `auth.error.cancelled`; `auth/network-request-failed` to `auth.error.network`; `auth/too-many-requests` to `auth.error.tooMany`; anything else to `auth.error.generic`.

- [ ] **Step 1: Write the failing tests**

```ts
test("unknown errors map to the generic key", () =>
  expect(authErrorKey("auth/something-new")).toBe("auth.error.generic"));
test("closing the Google popup is a cancellation", () =>
  expect(authErrorKey("auth/popup-closed-by-user")).toBe("auth.error.cancelled"));
```

```text
SessionGate, with bootstrapClient mocked:
  signed_out           -> sign-in heading is shown, children are not
  not_invited          -> user's email and a sign-out button are shown
  bootstrap rejects    -> retry button is shown; click, bootstrap resolves ready -> children are shown
SignUpPage:
  submitting twice quickly -> createUserWithEmailAndPassword is called once
  email-already-in-use     -> role="alert" shows the translation, and no text contains "auth/"
```

- [ ] **Step 2: Run** `npm test -w app`. Expected: FAIL.
- [ ] **Step 3: Implement.** `firebase.ts` reads `VITE_FIREBASE_*` and connects to emulators when `VITE_USE_EMULATORS=true`. Sign-up collects name, email and password, sends a verification email and then runs setup. Google uses `signInWithPopup`; its display name falls back to the part of the email before `@`. When setup is ready, `profile.locale` is applied with `setLocale`. Password reset always shows the same confirmation, whether or not the account exists. Every field has a visible label and the correct `autocomplete` value.
- [ ] **Step 4: Run** `npm test -w app`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add sign-in and session setup`

### Task 6: Responsive app shell

**Files:**
- Create: `app/src/shell/{AppShell.tsx,AppShell.module.css,EmptyPage.tsx}`, `app/src/routes.tsx`
- Modify: `app/src/App.tsx`, `app/src/i18n/{he,en}.json`
- Test: `app/src/shell/AppShell.test.tsx`

**Interfaces:**
- Consumes: `useSession`
- Produces: signed-in routes `/items`, `/locations`, `/warranty`, `/settings`; signed-out routes `/sign-in`, `/sign-up`, `/reset-password`. `/` and unknown signed-in paths redirect to `/items`.

Navigation labels: `פריטים / Items`, `מיקומים / Locations`, `אחריות / Warranty`, `הגדרות / Settings`. Bottom navigation below 768px; side navigation from 768px, at the inline start.

- [ ] **Step 1: Write the failing tests**

```text
renders one <nav> with four links, and /items has aria-current="page"
shows the household name in the header
/unknown redirects to /items
emailVerified=false shows a banner with a resend button; true shows none
```

- [ ] **Step 2: Run** `npm test -w app`. Expected: FAIL.
- [ ] **Step 3: Implement** one nav element positioned by CSS. Touch targets are at least 44px, and bottom navigation respects `env(safe-area-inset-bottom)`. The first three pages show a translated empty state without buttons that do nothing.
- [ ] **Step 4: Run** `npm test -w app`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add responsive app shell`

### Task 7: Settings

**Files:**
- Create: `app/src/settings/{SettingsPage.tsx,settingsApi.ts}`
- Modify: `app/src/routes.tsx`, `app/src/i18n/{he,en}.json`
- Test: `app/src/settings/SettingsPage.test.tsx`

**Interfaces:**
- Produces: `saveLocale(uid: string, locale: Locale)`, `saveMarketingOptIn(uid: string, granted: boolean)`, `renameHousehold(householdId: string, name: string)`, each returning `Promise<void>`; `CONSENT_TEXT_VERSION = "2026-12-v1"`.

Consent copy, off by default:
- he: `אני רוצה לקבל הצעות לרכישה ולהארכת אחריות. אפשר לבטל בכל עת.`
- en: `I want to receive purchase and warranty extension offers. I can turn this off at any time.`

- [ ] **Step 1: Write the failing tests**

```text
choosing English -> saveLocale("dana","en") is called and <html dir> becomes "ltr"
consent switch starts off; turning it on -> saveMarketingOptIn("dana", true)
failed consent save -> switch returns to off and role="alert" is shown
household name field is editable for the owner and read-only otherwise
household name of only spaces -> validation message, renameHousehold is not called
sign-out button calls signOut once
```

- [ ] **Step 2: Run** `npm test -w app`. Expected: FAIL.
- [ ] **Step 3: Implement.** `saveMarketingOptIn` writes `changedAt: serverTimestamp()` and the text version. Language options come from `SUPPORTED_LOCALES`. Notification settings arrive in Stage 5 and account deletion in Stage 6; do not show placeholders for them.
- [ ] **Step 4: Run** `npm test -w app && npm run test:rules`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: add language, consent and household settings`

### Task 8: Installable app and end-to-end tests

**Files:**
- Modify: `app/vite.config.ts`, `package.json`, `README.md`, `CHANGELOG.md`
- Create: `app/public/icons/` (192px, 512px, 512px maskable), `playwright.config.ts`, `e2e/{seed.ts,auth.spec.ts,layout.spec.ts}`

**Interfaces:**
- Produces: `npm run dev` (emulators and app), `npm run test:e2e`, and `npm run check`, which runs type checking, unit, rules, functions, build and E2E in that order.

- [ ] **Step 1: Write the E2E tests.** Run six Playwright projects: phone, tablet and desktop, each in `he-IL` and `en-US`. `seed.ts` uses the Admin SDK against emulators only and throws unless the project ID is `demo-shelvx`. Each test uses a unique `@example.test` address.

```text
invited user signs up -> lands on /items and sees "הבית שלי" or "My home"
same user reloads, signs out and signs in -> same household name, and one household in Firestore
uninvited user signs up -> not-invited page, and no users document
user changes language in settings -> text and direction change, and persist after reload
wrong password -> translated alert without "auth/"
every page -> document.scrollingElement.scrollWidth <= window.innerWidth
navigation -> at the bottom on phone; at the inline start on tablet and desktop
```

- [ ] **Step 2: Run** `npm run test:e2e`. Expected: tests run against the real app and emulators. Fix product defects that they expose; do not weaken assertions.
- [ ] **Step 3: Add the manifest** with `vite-plugin-pwa`: name `ShelvX`, `display: standalone`, `start_url: /`. Precache the app shell and prompt before activating an update. Add an E2E test, run against the production preview build, that the manifest loads and the shell opens after `context.setOffline(true)` and reload.
- [ ] **Step 4: Update `README.md`** with prerequisites, the proxy note, commands, how to add a language, and how to invite a local test user.
- [ ] **Step 5: Run** `npm run check`. Expected: every suite PASSES with no skipped tests.
- [ ] **Step 6: Open the app** at all three sizes in both languages and inspect it visually.
- [ ] **Step 7: Commit** `feat: make app installable and add end-to-end tests`

## Not in this stage

Household invites count toward the allowlist in Stage 4. Admin management of the allowlist is in Stage 6. App Check and deployment are in Stage 7. Until then, only the emulators use this code.
