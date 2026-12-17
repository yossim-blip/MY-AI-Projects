# ShelvX

Phone-first PWA for home storage, items, receipts and warranty expiry. Also used on tablet and desktop.
Hebrew (RTL) and English first. Invite-only beta.

**Status: Stage 1 of 7 (foundation).** Sign-up, sign-in, beta allowlist, personal household, security rules,
responsive shell, settings, PWA and tests. Items, locations and warranties come in later stages
(see `docs/superpowers/plans/2026-12-17-shelvx-roadmap.md`). Everything runs on **local emulators only**
(project `demo-shelvx`); there is no cloud project yet.

## Prerequisites

- Node 22 or newer (developed on 24).
- Java 21 or newer for the Firebase emulators. Firebase CLI 15 is used (CLI 16 needs Java 25).
  Project scripts add Java to PATH for their own process only. They look in `SHELVX_JAVA_HOME`, then
  `JAVA_HOME`, then `~/tools/jdk-21` (a portable install). Nothing is changed system-wide.
- Playwright's Chromium for end-to-end tests: `npx playwright install chromium`.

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
| `npm run dev` | Build functions, start Auth/Firestore/Functions emulators and the app at http://localhost:5173 |
| `npm run invite -- you@example.com` | Add an email to the allowlist of the running emulators |
| `npm run typecheck` | TypeScript checks for every workspace |
| `npm test` | Unit tests (shared, app) |
| `npm run test:rules` | Firestore security rules tests on the emulator |
| `npm run test:functions` | `bootstrapUser` tests on the emulator |
| `npm run build` | Build functions and the app |
| `npm run test:e2e` | Playwright against emulators and the production build: 3 screen sizes x Hebrew/English |
| `npm run check` | All of the above, in order. Must pass before a stage is done |

## Try it locally

1. `npm run dev` and wait for "All emulators ready".
2. In a second terminal: `npm run invite -- you@example.com`.
3. Open http://localhost:5173 and create an account with that email. The app asks you to verify the email
   first (an unverified address cannot claim an invitation). The emulator prints the verification link in the
   `npm run dev` terminal; open it, then press "I verified, continue". An email that is not invited sees the
   "not on the beta list" page and no data is created.

## Layout

```text
shared/     language matching, email normalization, Firestore document types
functions/  bootstrapUser callable (allowlist check, profile and household creation)
app/        React + Vite PWA (i18n, auth, session gate, shell, settings)
tests/rules security rules tests      e2e/  Playwright tests and seeding
firestore.rules, firebase.json        scripts/  dev, java, invite and icon helpers
```

## Add a language

1. Copy `app/src/i18n/en.json` to `app/src/i18n/<code>.json` and translate every value
   (a test fails if keys or `{{placeholders}}` differ).
2. Add the code to `SUPPORTED_LOCALES` and `LOCALE_META` in `shared/src/locale.ts`, and import the file in
   `app/src/i18n/index.ts`.

No screen or database change is needed.

## Rules for contributors

- No hard-coded user-visible text; CSS uses logical properties (`margin-inline-start`, never `left`/`right`).
- Every change updates this README and `CHANGELOG.md`, and ships with tests.
