# Changelog

## Unreleased (Stage 1: Foundation)
- Task 1: npm workspace, shared language matching, email normalization and document types.
- Task 2: added app i18n, vite 8 via root npm override (vitest 5 pulled vite 7, type clash).
- Task 3: Firestore security rules (default deny, household membership) with emulator tests; `npm run test:rules`.
- Task 4: `bootstrapUser` callable (allowlist check, personal household, idempotent) with emulator tests; `npm run test:functions`.
