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
