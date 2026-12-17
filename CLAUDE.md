# ShelvX

Phone-first PWA for home storage, items, receipts and warranties. Reply to the user in Hebrew.

## Start here

1. Current state and next stage: `docs/superpowers/plans/2026-12-17-shelvx-roadmap.md`, section "מצב נוכחי".
2. Approved design: `docs/superpowers/specs/2026-12-17-shelvx-mvp-design.md`. Do not reopen its decisions without a reason.
3. Commands and architecture: `README.md`. History: `CHANGELOG.md`.

## Working rules

- One conversation and one branch (`stage-N-name`) per stage. Write a short plan in `docs/superpowers/plans/`, then build.
- Plan and review with Opus; build with Sonnet, inline, without a subagent per task. One Opus review at the end of a stage.
- Test first. Run relevant tests while working and `npm run check` from PowerShell at the end. Diagnose intermittent failures; do not rerun until green.
- Before merging, let the user try the app with demo data. Merge into local `main` only when the user says so.
- Update the roadmap's current state at the end of every stage.

## Limits

- Local emulators only (`demo-shelvx`) until Stage 7. Ask before creating cloud resources, pushing, adding a remote or installing system-wide tools.
- Keep the app free to run until growth. Repeat launches must read only changed records.
- The parent folder is a separate company repository. Do not touch it.
- Company TLS proxy: use `NODE_OPTIONS=--use-system-ca`; never disable certificate checks. Java 21 is in `~/tools/jdk-21`.
