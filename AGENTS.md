# Agent Refactoring Protocol — SiKeu Maritim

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

## Stop conditions

Stop and reassess before continuing if any of these occur:

- A move requires changing a public signature.
- Behavior must be “fixed” to make extraction compile.
- State updates, listener timing, audit-chain ordering, or transaction/batch boundaries would change.
- Tests cannot distinguish old behavior from new behavior.
- The extraction creates circular imports or a pass-through abstraction with no responsibility.
- The only way to reach a line-count target is to fragment cohesive code.

## Preferred architecture direction

Prefer feature-oriented slices over a rigid universal layer diagram:

- presentation components for a feature;
- pure rules/helpers for that feature;
- data/subscription helpers;
- domain mutation helpers;
- shared utilities only when genuinely reused.

Keep `FinanceContext` as the compatibility facade while domain pieces are extracted behind it. Remove facades only through a separate, explicit compatibility decision.
