# Agent Refactoring Protocol — SiKeu Maritim

## Hard constraints (repo-wide, do not violate)

Before changing business rules, security logic, or UI, consult `TECH-STACK.md` (architecture, dependencies, build/test pipeline), `KONTEKS.md` + `PRD.md` (domain workflows, product requirements), `security_spec.md` (security contract, RBAC, `firestore.rules`), `DESAIN.md` (UI/UX and layout standards).

- **Forbidden additions:** no Cloud Functions, SQL/ORM, `react-router`, `redux`, `zustand`, `vitest`, `jest`, Tailwind CDN, or Google Fonts CDN. Keep runtime dependencies at 8 (`firebase`, `jspdf`, `jspdf-autotable`, `lucide-react`, `react`, `react-dom`, `react-is`, `recharts`); no new package without explicit user approval.
- **Pure utility boundary:** `src/utils/financeRules.ts`, `src/utils/cadetImport.ts`, and `src/services/cadetContacts.ts` must never import Firebase, so unit and property tests run without an emulator.
- **Navigation & state:** navigation stays as state in `src/App.tsx`; state and mutations stay in React Context under `src/context/` (`FinanceContext.tsx`, `use*Mutations.ts`, `useFinanceData.ts`).
- **Client write ↔ Rules parity:** all write logic runs on the client; any change to schemas, collections, mutations, counters, audit trails, or RBAC (`users/{uid}`: `admin`, `bendahara`, `auditor`) must stay in sync with `firestore.rules` and `firestore.indexes.json`.
- **Demo mode isolation:** data or mutation changes must not break local demo mode (`localStorage` seeded from `src/data/seedData.ts`) or trigger Firestore calls while demo mode is active.
- **CSS, fonts & bundle budget:** Tailwind CSS 4 CSS-first in `src/index.css` (no `tailwind.config.js`), fonts self-hosted in `public/fonts/`, bundle `<= 1100 KiB`.
- **Never weaken guard tests:** do not delete, skip, or relax guard or property tests just to make tests pass (see "Test gate before cutting code" above).

## Mandatory verification before finishing

Run the relevant checks after every code change:

1. **Always:** `npm run lint` (`tsc --noEmit` strict + ESLint for `src` and `firestore.rules`) and `npm test` (unit, property, guard).
2. **Touching UI, assets, config, or dependencies:** `npm run build` (`check-appcheck-key.mjs` → `vite build` → `check-bundle-size.mjs` → `stamp-version.mjs`).
3. **Touching `firestore.rules`, RBAC, or Firestore write patterns:** Firestore Emulator rules suite (`src/firestore/rulesEmulator.test.ts`, requires Java 21).
4. **Touching core user flows, navigation (`src/App.tsx`), or responsive layouts:** `npm run test:e2e` (Playwright against the production build, 3 viewports).

If a check cannot be run in the current environment (e.g. missing Java 21 or browser binaries), report it explicitly — never claim a check passed without running it.

## Coding, bug-fix & code review discipline

- **Tight scope:** edit only files directly relevant to the task; do not mix unrelated refactors into bug fixes.
- **Prevent recurring bugs:** every bug fix must add or update at least one test case (unit, property, rules, or E2E) that reproduces the bug.
- **Code review checklist:** verify impact on (1) `firestore.rules` & RBAC, (2) counter & audit log consistency, (3) `localStorage` demo mode, (4) purity of `src/utils/*`, (5) TypeScript strictness, and (6) the 1100 KiB bundle limit.
- **No autonomous deploys:** never run `npx --yes firebase-tools@15.37.0 deploy --only hosting,firestore:rules` without explicit user permission.

## Purpose

Use this protocol for any refactoring of large files in this repository, especially:

- `src/context/FinanceContext.tsx`
- `src/components/CashflowView.tsx`
- `src/components/CadetDuesView.tsx`

The goal is smaller, clearer responsibilities **without changing behavior**.

## Non-negotiable rules

1. **Do not rewrite whole files or modules from scratch.** Extract incrementally.
2. **Preserve business behavior, public function signatures, and backward compatibility.**
   - Keep exported names, parameter order/types, defaults, return types, component props, and context APIs stable.
   - Keep Firestore document IDs and field shapes stable.
   - Temporary facade/re-exports from the old path are required when a public symbol moves.
3. **Do not change business logic or add features during refactoring.**
   - Move code; do not “improve” formulas, validation, messages, or ordering in the same slice.
   - Bug fixes, new logging, new abstractions for future features, and behavior changes belong in separate, explicitly requested work.
4. **Identify side effects, global state, and tight coupling before moving code.**
   - A move is not safe merely because TypeScript compiles.

“100% behavior preserved” is an acceptance gate. Do not claim it from compilation alone; use tests, smoke checks, and diffs that show moves rather than logic changes.

## Evidence rules — no claim without an artifact

Hallucinated status is a recurring failure in this repo: counts copied from memory, report wording diverging from code, and “review complete” declared before all sites were examined. These rules apply to refactoring slices, reviews, and every HANDOFF/status report.

1. **Every factual claim needs an artifact produced in this session**: command output, diff, grep/list result, or file:line read directly. Memory, previous sessions, and other documents are leads, never evidence.
2. **Numbers are generated, never recalled.** Test counts, ahead/behind, site counts, and line references come from running the tool in the same session and copying its output. If a check was not run, write “not run / not checked” — never estimate, round, or reuse a previous number.
3. **Label uncertainty per claim**: `verified` (artifact cited), `inferred` (reasoned from a cited artifact), or `not checked`. Local-repo inspection never verifies production state (deployed stamp, live rules, database contents); say so instead of implying it.
4. **Ban unscoped completion claims.** Do not write “review complete”, “no other bugs”, “all safe/verified” without naming scope, method, and artifact. Replace with a scoped claim, e.g. “No X found in inventory Y by method Z (artifact: …)”.
5. **Doc–code drift check before finishing any report:** re-read the code behind each bullet. A bullet that cannot be traced to file:line or command output is deleted or marked `not checked`.
6. **Self-reference trap:** a status doc that cites HEAD, ahead count, or build stamp changes those numbers when its own commit lands. Recompute after the docs commit; if the doc is made stale by its own commit, fix and amend before declaring done.
7. **Line numbers drift.** Cite file + symbol, treat line numbers as a snapshot at the cited commit, and recompute them at write time instead of copying them from earlier documents.

## Review completeness protocol

Bugs survive review here when the review reads the happy path and pattern-matches, without enumerating sites or walking error paths. Therefore:

1. **Inventory before judgment.** Mechanically enumerate *all* sites of the pattern under review (every `await` mutation, every `catch`, every transaction guard — via grep/find/list) and record the count and site table first. Only then judge per site. Never sample, and never judge from remembered locations. A review is not complete while any inventoried site is unexamined or unexplained.
2. **Check control flow per site, not mere presence:** inside vs. outside `try`; error path notifies the user and returns a failure value; audit-chain rollback/head handling; ordering of guard checks vs. idempotency replay; reads-before-writes inside transactions; behavior when offline or permission-denied.
3. **The happy path is not a review.** Explicitly walk error paths: failure before commit, failure after commit (lost response → idempotent retry), permission denied, offline, missing/empty documents, closed period. For payment/idempotent flows, reason through or test the commit-succeeded-but-response-lost retry.
4. **Two passes.** Pass 1: inventory + presence. Pass 2: adversarial — error paths, retries, ordering. Finding bugs in Pass 2 after Pass 1 was declared clean is a process failure: re-run the full inventory, do not just patch the newly found site.
5. **Negative-claim gate.** “Clean / nothing remaining” is allowed only when the inventory has zero unexplained sites *and* Pass 2 is done. Otherwise list the open sites/findings explicitly.
6. **Convert every escaped bug into a permanent check.** Any bug found after a review was declared complete must (a) become a named item in this protocol or a guard test, and (b) trigger a repo-wide re-scan for the same bug class, not only the reported site — prefer repo-wide class guards (`src/context/regressionClassGuard.test.ts`) over per-function patches so new functions cannot repeat the pattern silently. Bug classes recorded so far: await-claim outside `try`; freshness check before idempotent replay; status-document numbers stale by their own commit; report wording diverging from code; batch chunk counted per document instead of per write or loop `writeBatch` left unchunked (450 cadets with guardian contacts = ±900 writes, 167 bank-reconciliation pairs = 501 writes > the 500-write Firestore batch limit — chunk by writes via `chunkByWrites`, cap 449 + audit entry; see KONTEKS.md invariant 9); demo state mutated via `set*` without passing that key to `persistDemo` (or calling `set*` before `await` in a demo block, or adding a `SeedBundle` field without restore/backfill in `FinanceContext.tsx`; see KONTEKS.md invariant 7); unreachable recovery/notification code placed after `never`-returning `handleFirestoreError` (partial-progress info must be included in its argument). For audit-chain changes, re-scan all audit writers and add a guard for concurrent commits, commit-success with lost response, retry replay, offline recovery, stale listener snapshots, and commit failure after entry construction.
7. **Verify after the last edit.** Re-run the relevant checks after the final code or doc edit, not before it; earlier green results do not cover later edits. Recompute `git status`/ahead after the last commit.

## Required preflight for every slice

Before editing, record or inspect:

- All callers/importers of the affected symbols.
- Public exports and signatures that must remain stable.
- React state and related state in `FinanceContext`:
  - current user, mode, selected month, loading/error/status state;
  - loaded collection windows and truncation state;
  - demo-mode persistence.
- Side effects:
  - Firebase Auth and Firestore listeners;
  - write batches, transactions, and `serverTimestamp()`;
  - audit-chain module state/locking and previous-entry selection;
  - `localStorage` demo persistence;
  - PDF generation/downloads;
  - seed initialization and App Check configuration;
  - user notifications and error handling.
- Tight coupling:
  - components calling `useFinance()`;
  - context methods depending on multiple collections and setters;
  - helpers reading current state instead of receiving explicit inputs;
  - rules-guard tests that assert source patterns or paths.
- Existing behavior quirks that tests should encode before the move.

Do not proceed with a slice if its side effects cannot be named or tested.

## Test gate before cutting code

1. Run the relevant existing checks first and note the baseline.
2. Add characterization tests for pure or decision-making logic that is not covered yet.
3. For money/audit-critical behavior, protect at least:
   - closed-period guards;
   - income/expense balance calculations;
   - exclusion of cadet-fee categories from general cashflow;
   - invoice payment and remaining-balance behavior;
   - audit hash/previous-hash chain behavior;
   - major rename propagation;
   - role restrictions.
4. Preserve old behavior in tests even if it looks imperfect. Fix bugs separately.

## Safe extraction order

1. Constants and types with no runtime behavior.
2. Pure utility/helper functions with explicit inputs and outputs.
3. Presentational subcomponents: tables, tabs, modals, panels, and forms with unchanged props.
4. Isolated audit-chain helpers.
5. Firestore subscription/data-loading units.
6. Domain mutation groups, one domain at a time:
   - cashflow;
   - invoices/cadet dues;
   - advances/calendar;
   - monthly closing;
   - master data;
   - settings.
7. Reduce `FinanceContext.tsx` only after the smaller seams above are proven.

For large views, split by user-facing region first (tab, modal, table, panel), not by arbitrary line ranges.

## File-size guidance

Line count is a soft signal, not the objective.

- Pure utility/service modules: aim for roughly 150–400 lines.
- Data/mutation hooks: aim for roughly 250–500 lines.
- View components: split by tab/modal/table responsibility; review carefully above ~800 lines.
- Any file above ~1,000 lines needs an explicit extraction plan.

Do not create many tiny pass-through files only to satisfy a line count. Cohesion and one clear responsibility matter more than hitting a number.

## Compatibility rules

- Keep old import paths working with facade re-exports during migration.
- Do not rename public symbols while moving them.
- Do not change parameter names/types/defaults or return shapes.
- Do not change Firestore collection names, document IDs, field names, or timestamp semantics.
- Do not weaken characterization tests to make a move pass.
- If a source-pattern guard test needs a path update because code moved, update the path without weakening the assertion.

## Logging and observability

- Do not add new production structured logging as part of a behavior-preserving refactor.
- Use the existing audit trail and existing error handling.
- If logging is requested as separate work, log only operational metadata such as operation, collection, error code, role, and correlation ID.
- Never log personal or secret data such as emails, names, phone numbers, account numbers, tokens, or unnecessary financial details.

## Konteks & progres — anti putaran (wajib)

- At slice start, read `KONTEKS.md` (stable context: architecture, invariants, commands) and `PROGRES.md` (living state) before preflight. If either contradicts the code or `git status`, trust the code and fix the doc in the same slice.
- Update `PROGRES.md` in every slice that changes code, findings, or next steps — before the final report. Record HEAD/live stamp, working-tree state, what changed, checks run with counts, and the next step. No slice ends with `PROGRES.md` stale.
- Change `KONTEKS.md` only when architecture, invariants, or commands change. `HANDOFF.md` is a historical archive, not the live status source.
- A new write path or mutation type must extend the matching guard test in the same slice. Guards only cover what they assert; a presence-only assertion ("symbol exists somewhere") is not coverage of per-path behavior.

## Verification and commits

For each completed slice, run at minimum:

```bash
npm run lint
npm test
npm run build
```

When Firestore rules or write-path semantics are touched, also run:

```bash
npm run test:rules:emulator
```

- Stop if a check fails; do not hide the failure by changing behavior.
- Make one logical commit per completed slice **only when committing has been explicitly authorized for the task**. Otherwise, leave the working tree for review and report the exact checks run.
- Never push or deploy unless explicitly instructed.

## Definition of done for a slice

A slice is done only when all are true:

- Public signatures and import paths remain compatible (directly or via facade).
- The diff is primarily movement/extraction, not logic editing.
- Side effects and state ownership are unchanged or explicitly inventoried.
- Relevant tests pass, including characterization tests added before the move.
- Lint and build pass.
- Any manual smoke-check area is named in the handoff.
- Remaining coupling/risks are stated plainly.
- Every claim in the handoff/report traces to an artifact from this session or is labeled `inferred`/`not checked`; all counts are copied from commands run in this session.
- For review slices: the site inventory is complete with zero unexplained sites (or open findings listed), and the adversarial Pass 2 was done.
- Verification was re-run after the last edit; counts come from that final run, and git status/ahead were recomputed after the last commit.
- `PROGRES.md` updated (snapshot, checks with counts, next step) and consistent with `git status`.

## Stop conditions

Stop and reassess before continuing if any of these occur:

- A move requires changing a public signature.
- Behavior must be “fixed” to make extraction compile.
- State updates, listener timing, audit-chain ordering, or transaction/batch boundaries would change.
- Tests cannot distinguish old behavior from new behavior.
- The extraction creates circular imports or a pass-through abstraction with no responsibility.
- The only way to reach a line-count target is to fragment cohesive code.
- A count or status cannot be reproduced by a command or direct read in this session.
- The review inventory still has unexplained sites while completion is being claimed.
- Verification results predate the last edit.

## Preferred architecture direction

Prefer feature-oriented slices over a rigid universal layer diagram:

- presentation components for a feature;
- pure rules/helpers for that feature;
- data/subscription helpers;
- domain mutation helpers;
- shared utilities only when genuinely reused.

Keep `FinanceContext` as the compatibility facade while domain pieces are extracted behind it. Remove facades only through a separate, explicit compatibility decision.
