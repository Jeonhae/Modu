# Fix Reflow Selection After Pen Design

Date: 2026-12-20

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/fix-reflow-selection-after-pen/`

Normative product behavior, specs, technical design, and task breakdown live in the
OpenSpec change:

- `openspec/changes/fix-reflow-selection-after-pen/proposal.md`
- `openspec/changes/fix-reflow-selection-after-pen/design.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-text-selection/spec.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-ink/spec.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-highlighting/spec.md`
- `openspec/changes/fix-reflow-selection-after-pen/tasks.md`

This document captures the approved Superpowers design rationale, implementation approach,
module boundaries, state transitions, and verification strategy. Where this document and
the OpenSpec change disagree, fix the disagreement rather than diverging silently.

## Context

On Windows WebView2, opening the reader annotation panel (which starts in Pen drawing mode)
and then closing it or switching to Highlight leaves reflowable EPUB text unselectable by
mouse drag. `FoliateInkInteractionController` snapshots inline `user-select` and
`-webkit-user-select` separately and restores them in order. Chromium treats both names as
aliases of one property, so the second snapshot can capture the just-written `none` and
restore it permanently on exit.

A second, independent problem is in `FoliateSelectionController`: reflow selection capture
uses a 12 ms `selectionchange` debounce without checking whether the primary pointer is
still down. Slow or paused drags can therefore commit a partial selection, render a popup
mid-drag, or create a partial highlight and call `clearSelection()` while the pointer is
still held.

The surrounding selection paths also have related edge cases that must be made coherent
when moving to one-shot commits:

- Touch pointer events and browser compatibility mouse events can reach the mouse/pen
  paths; Android long-press emits `pointercancel`/`touchcancel` while native selection
  handles later emit only `selectionchange`.
- Keyboard selection needs modifier-aware commit timing so releasing an arrow key while
  Shift remains held does not fragment highlights.
- Async highlight creation and merge need explicit `{section, cfi, text}` identity and
  stale guarding so older completion or failure cannot clear or close a newer interaction.
- `paginator.js` has its own pointer selection state, auto-pan, same-section auto-page-turn,
  and keyboard selection handling; thresholds currently differ from the TS selection
  controller (`10 px / 400 ms` in `view.js` versus `12 px / 350 ms` in
  `foliate-selection.ts`).

Relevant existing pieces:

- `src/features/reader/engines/foliate-ink-interaction.ts` owns drawing styles, listeners,
  gesture lifecycle, and style restore for reflowable books and comics.
- `src/features/reader/engines/foliate-selection.ts` owns iframe selection listeners,
  postMessage fallback injection, selection payload creation, tap notification, and
  `clearSelection()`.
- `src/features/reader/lib/selection-payload.ts` defines the internal explicit
  `ReaderTextSelection` payload and visual positioning.
- `src/features/reader/engines/foliate-engine.ts`, `useDocumentReader`, and
  `ReaderViewport` bridge selection callbacks and expose viewport commands.
- `useReaderAnnotationsAndDictionary.ts` and `Reader.tsx` own bubble/popover state,
  highlight creation/merge, dictionary actions, and in-flight dedup.
- `src/features/reader/foliate-js-runtime/view.js` already suppresses click activation of
  existing highlights after pointer movement (`TAP_MAX_DISTANCE = 10`,
  `TAP_MAX_DURATION = 400`).
- `src/features/reader/foliate-js-runtime/paginator.js` already handles pointer selection,
  auto-pan, and mouse/pen auto-page-turn toward page edges.

No annotation, ink, settings, sync, or backup payload format changes are needed.
`sectionIndex` is internal in-memory payload data only. The prerequisite OpenSpec change
`reflow-highlight-tool` is archived as `2026-12-20-reflow-highlight-tool`, so
`reader-highlighting` is the base capability this change builds on.

## Scope

### In scope

- Restore drawing-mode suppression completely on Pen/Eraser exit, including Chromium
  `user-select` alias handling, original inline effective values and priorities,
  `touch-action`, repeated apply, `Pen <-> Eraser` switches, newly loaded sections, and
  listener cleanup.
- Replace selection-change-triggered commits with one-shot selection commits:
  - primary mouse/pen pointer release;
  - touch settle including Android long-press cancellation and native handle drags after
    `touchend`;
  - keyboard commit after selection-extension modifiers are released and selection settles,
    or debounce for selections without a held extension key.
- Establish unified selection interaction state and stale-async protection:
  - explicit internal required non-negative integer `sectionIndex` plus `{section, cfi, text}`
    identity/dedup;
  - live selection lookup through the engine/viewport handle;
  - gesture-start callback/notification that advances `selectionInteractionSeqRef` and hides
    old `SelectionBubble`;
  - failure retention and retry on next gesture or touch handle-drag start.
- Preserve highlighter and ordinary selection behavior:
  - Highlighter creates/merges at most one complete highlight on commit, stays active, and
    never shows a selection bubble/popover for the new selection;
  - ordinary mode shows Copy/Define `SelectionBubble` only after a qualifying commit;
  - existing-highlight click/tap, drag-across-highlight, inside-existing popover,
    right-click/context-menu suppression, PDF Highlight/Text, and comic/ink behavior remain
    intact.
- Preserve active mouse/pen drags across same-section page/column turns and auto-pan while
  the same document and selection range remain valid; cancel only when the section unloads
  or is replaced, layout invalidates the document/selection, or navigation makes the surface
  invalid. Do not commit across spine sections.
- Keep attached same-origin iframe listeners and injected fallback script behaviorally
  identical.
- Add unit, integration, E2E, real WebView2, and local quality-gate coverage as specified
  below.

### Out of scope

- Annotation, ink, sync, backup, or settings schema/payload changes.
- Transactional rollback of partial annotation/engine mutations when existing merge
  operations fail mid-flight. This change guarantees selection retention, in-flight/retry
  state reset, and no false success state; transactional merge remains a documented residual
  risk.
- Highlight undo/redo history or new annotation tools.
- Annotation-panel layout compaction or overlap redesign.
- Right-click native context-menu redesign.
- A requirement that a live drag persists incremental highlights; visual selection preview
  remains transient UI feedback.
- Any expected `paginator.js` behavior change. Preserve its auto-pan and same-section
  page/column auto-turn behavior; only touch runtime code if verification proves its
  keyboard or cross-section state conflicts with the lifecycle, in which case refresh
  patches and run `pnpm foliate:check`.

## Approved Implementation Approach

Choose **Approach 1: existing controllers plus small pure helpers**.

Alternatives considered:

1. **Existing controllers plus small pure helpers.** Implement the drawing-style fix in
   `FoliateInkInteractionController`; implement the selection lifecycle in
   `FoliateSelectionController` with small pure helpers for thresholds, selection identity,
   and dedup key; bridge gesture-start/live-selection lookup through
   `FoliateEngine`/`useDocumentReader`/`ReaderViewport`; update
   `useReaderAnnotationsAndDictionary`/`Reader` for stale-safe commit output. Keep
   `paginator.js`/`view.js` unchanged unless tests prove necessary. **Selected.** Smallest
   change that satisfies the spec and preserves existing patterns.
2. **New standalone selection gesture state machine module.** Extract a pure TS state
   machine plus adapters for attached iframe and injected script. Easier to test in
   isolation, but a larger refactor; the injected fallback script cannot import the TS
   module directly, so a mirrored implementation and parity tests are still needed.
3. **Runtime-centric changes in `paginator.js`/`view.js`.** Move selection gesture and tap
   guard handling into runtime code. Closest to runtime events, but touches vendored runtime
   patches, `foliate:check`, and cross-platform behavior for application-level selection UI
   and async stale protection. Larger blast radius and higher regression risk.

## Architecture and Module Boundaries

```text
Reader UI/state
  Reader.tsx
  useReaderAnnotationsAndDictionary
    - selectionInteractionSeqRef / interaction token
    - SelectionBubble & HighlightPopover lifecycle
    - token/key stale-safe commit cleanup and failure retention

Engine bridge
  FoliateEngine / useDocumentReader / ReaderViewport
    - explicit ReaderTextSelection callbacks (with internal sectionIndex)
    - selection-interaction-start notification
    - live selection snapshot/lookup for conditional cleanup

Selection controller
  FoliateSelectionController
    - mouse/pen, touch, keyboard, interrupted gesture state machine
    - touchInputContext separate from interaction token/dedup
    - attached iframe listeners + injected fallback script parity
    - cancellable timers, dedup, compatibility-mouse guard, pointercancel guard

Pure helpers
  selection-payload.ts
    - required non-negative integer sectionIndex validation
    - explicit selection identity key/dedup helpers
  small lifecycle/rules helper
    - shared tap/drag thresholds (10 px / 400 ms)
    - gesture/interaction helpers as needed

Drawing mode
  FoliateInkInteractionController
    - canonical logical user-select snapshot/restore
    - touch-action independent snapshot/restore
    - listener/style session cleanup
```

Responsibilities:

- **`Reader`/`useReaderAnnotationsAndDictionary`**: owns UI state and annotation actions.
  It must not manipulate DOM selection internals. It receives gesture-start notifications,
  advances the interaction token, dismisses old bubbles, handles popover closing after drag
  threshold/keyboard selection change, performs one-shot Highlighter/ordinary commit output,
  and applies stale-safe success/failure cleanup.
- **`FoliateEngine`/`useDocumentReader`/`ReaderViewport`**: bridges callbacks and exposes a
  live selection snapshot (with explicit section index) for matching submitted
  `{section, cfi, text}`. Payload semantics otherwise remain intact.
- **`FoliateSelectionController`**: owns DOM event handling and does not touch annotations,
  stores, or Reader UI state. It emits gesture-start/cancel notifications and at most one
  selection callback per committed selection. It handles the attached same-origin path and
  the injected fallback script with equivalent lifecycle and identity dedup.
- **Pure helpers and `selection-payload.ts`**: hold deterministic validation/identity/
  threshold rules so attached and fallback paths cannot diverge in key semantics. No
  persisted shape changes.
- **`FoliateInkInteractionController`**: owns drawing-mode style/listener suppression and
  cleanup only. Exiting Pen/Eraser restores the pre-existing effective inline values and
  priorities and detaches all drawing listeners/styles.
- **Runtime boundary**: keep `view.js`/`paginator.js` unchanged unless verification proves
  a conflict. TS selection controller aligns to existing runtime tap/drag thresholds
  (`10 px` distance, `400 ms` duration).

## Data Flows and State Transitions

### Core state concepts

- **Selection interaction token**: held in `selectionInteractionSeqRef` in the Reader hook.
  It advances once at a new selection gesture start or when a new touch handle-drag begins
  changing selection after a prior commit/attempt. It invalidates pending async highlight
  creation/merge and protects newer selection UI.
- **Touch input context (`touchInputContext`)**: input-modality state established by actual
  touch selection/long-press. It persists after `touchend` so native handle drags that emit
  only `selectionchange` remain on the touch settle path. It is separate from the
  interaction token.
- **Per-gesture dedup**: controller resets its `lastSelectionKey`/equivalent at gesture or
  handle-drag interaction start. The hook retains its own in-flight/cooldown guard for
  duplicate callbacks within an attempt and after success. No hook-to-controller failure
  callback is required; retry relies on the next interaction start resetting dedup.

### Drawing-mode style lifecycle

```text
configure Pen/Eraser on loaded + newly loaded sections
  -> snapshot per element once:
       touch-action (independent)
       logical user-select (standard if supported, else -webkit- fallback)
       original inline effective value + priority
  -> set suppression with important priority
  -> repeated apply / Pen <-> Eraser stays idempotent (does not overwrite snapshot with none)
  -> exit to none/Highlight/another panel:
       detach all session listeners
       restore touch-action and logical user-select effective value/priority
       if original inline value absent: remove both alias declarations
  -> listener/style cleanup occurs in same teardown path
```

Chromium alias rule: `user-select` and `-webkit-user-select` are one logical property. Only
the canonical property is written/restored. Original prefixed-only inline declarations
restore the original effective value/priority; canonical spelling is acceptable. No alias
value of `none` may remain after exit.

### Mouse and pen selection

```text
primary non-touch pointerdown in reflow text
  -> gesture-start notification: bump token, reset dedup, hide old SelectionBubble
  -> pointerdown alone does NOT close existing-highlight HighlightPopover
  -> while pointer down:
       selectionchange only maintains nav lock + live engine overlay
       no selection action callback, no bubble/popover, no clearSelection
       pointermove > 10 px confirms drag -> close transient popover/dictionary
       (press > 400 ms without movement is not a tap)
  -> primary pointerup / mouseup:
       clear drag state
       schedule one final capture (next microtask/frame or short 0-16 ms)
       dedup by {section, cfi, text}
       double/triple-click commits on final release
  -> mouseup without tracked pointerdown:
       fallback still commits at most once, unless compatibility guard suppresses it
  -> pointercancel:
       clear drag state, set cancelled-gesture guard, commit nothing
       ignore trailing mouseup/selectionchange fallback for that cancelled gesture
       until a new selection gesture starts
  -> touch compatibility mouse events:
       ignored only by selection release/fallback commit when no corresponding
       non-touch pointerdown exists and a recent touch sequence ended
  -> any real mouse/pen pointerdown immediately clears compatibility guard and ends
     touchInputContext
```

Existing-highlight click remains intact: a primary click without drag follows
`view.js` `show-annotation` -> `openHighlightPopover`; a drag across an existing highlight
does not open the popover.

### Touch selection

```text
touch interaction without formed/changed selection (bare touchstart, scroll, pan,
page turn, pinch):
  -> does NOT establish/refresh touchInputContext
  -> does NOT bump token, reset dedup, or re-commit an older selection

actual touch selection/long-press forms or changes a non-collapsed selection:
  -> establish/refresh touchInputContext
  -> gesture-start notification once for this selection interaction
  -> pointerup/touch compatibility mouse events never schedule mouse/pen release commit
  -> touchend / pointercancel / touchcancel schedule touch settle (~260 ms)
  -> every selectionchange while handle moves resets settle; no commit mid-move
  -> Android long-press cancel is processed only when touch movement stayed within
     tap/scroll threshold; scroll/pan cancel is not long-press
  -> native handle drag after touchend (selectionchange only):
       context persists
       first selection change starting after prior commit/attempt bumps token/resets
       dedup and invalidates pending async
       later continuous handle changes only reset settle, no per-event token bump
       one commit after quiet settle
  -> touch selection settles:
       commit once; pointerup/touchend/compat-mouse/late selectionchange duplicates
       collapse via {section, cfi, text} dedup
```

`touchInputContext` ends on real mouse/pen pointerdown, keyboard selection input, selection
collapse/clear, or navigation/section unload. A later new touch selection starts fresh and
resets dedup. Touch tap/`onViewportTap` notification and existing-highlight click/tap
activation remain preserved; compatibility filtering is scoped to selection commit handling
only.

### Keyboard selection

```text
keydown/keyup in section document
  -> keyboard selection input ends touchInputContext
  -> while Shift/extension modifier or selection movement key held:
       selectionchange only updates nav/overlay and does not schedule commit
       Arrow keyup while Shift remains held does NOT commit
  -> extension modifier released:
       schedule one commit after ~150-250 ms debounce/settle
       further selectionchange resets timer while modifier remains held
  -> Ctrl+A/accessibility/programmatic selectionchange with no held extension key:
       same debounce/settle; commit at most once per {section, cfi, text}
  -> Escape / window or section blur / focus loss / navigation:
       clear pending keyboard state/timer; ignore late keyup/selectionchange
```

Keep compatibility with `paginator.js` Shift+Arrow scrolling and `ReaderViewport`
Shift+Arrow pan rules; do not intercept or duplicate their navigation/scroll actions.

### Interrupted gestures, navigation, outside release

- Same-section page/column turns and auto-pan while the same section `Document` and
  selection range remain valid preserve active mouse/pen drag state; the user can continue
  selecting across page/column break and one final same-document selection commits on
  release. `paginator.js` `#scrollToPage`/within-document auto-turn does not replace the
  iframe.
- Section unload/replacement (`paginator.js` `#goTo` to another section), layout rebuild
  that invalidates the document/selection, or navigation that makes the surface invalid
  cancels pending mouse/touch/keyboard state, `touchInputContext`, and timers; no commit
  from the unloaded document and no cross-section commit. Late events are ignored.
- Parent/owner-window `pointerup`, `pointercancel`, `blur`, visibility/focus cleanup, and
  reset-on-next-pointerdown clear pointer state when release happens outside the iframe or
  app; a valid settled final selection in the same document may commit at most once, or
  nothing if none remains. Controller never stays stuck in an active drag.

### Fallback injected script parity

- `injectSelectionScript` mirrors mouse/touch/keyboard/cancel/compatibility-mouse rules,
  persistent touch input context separate from per-handle-drag interaction/token, and
  pointercancel trailing-event guard.
- Both attached and fallback paths carry explicit required `sectionIndex` and dedup using
  `{section, cfi, text}` (not text alone). For the fallback path, compute/dedup the key on
  the parent side where CFI is computed; the injected script must not suppress a later
  message solely because the text string matches.
- Existing explicit `ReaderTextSelection` payload semantics otherwise stay intact; add
  internal `sectionIndex` and interaction-start/cancel notifications as needed, not a new
  persisted selection shape.

### Selection identity and live selection lookup

- `ReaderTextSelection` and `CreateReaderTextSelectionInput` gain required non-negative
  integer `sectionIndex`. Payload creation rejects/skips missing, non-finite, negative, or
  non-integer values; no CFI regex guessing for canonical identity.
- Populate `sectionIndex` on attached iframe path from `content.index`, fallback
  postMessage from existing `sectionIndex`, and engine `show-annotation` selections where
  section index is available.
- Expose live selection lookup from `FoliateEngine`/`useDocumentReader`/
  `ReaderViewportHandle` for conditional cleanup matching `{section, cfi, text}`.

### Commit output, stale async, and failure handling

- **Highlighter active**
  - gesture start advances token/resets dedup; create/merge at most one highlight with the
    active persisted highlight color; keep Highlighter active; never show
    `SelectionBubble`/`HighlightPopover` for the new selection.
  - on success, clear native selection only if interaction token is current AND live
    selection still matches submitted `{section, cfi, text}`. If a newer gesture/selection/
    popover changed token, do nothing.
  - selection wholly inside an existing highlight: open that existing `HighlightPopover` as
    editing target on commit; clear committed selection only if token remains current.
  - on failure or null result: check attempt token/key first; only when still current may
    it leave live selection intact for retry, release its own in-flight guard, and show no
    false success state. Older failure must not affect newer selection, bubble/popover/
    dictionary, newer in-flight guard, or current dedup. Controller dedup resets on next
    gesture or touch handle-drag start; no cross-layer failure callback.
  - repeated identical touch press/long-press that produces no observable
    `selectionchange`/commit event: no hidden polling/retry timer, error toast, or automatic
    commit.
- **Ordinary mode**
  - only after commit and within 2000-character limit show Copy/Define `SelectionBubble`;
    previous bubble dismissed at gesture start; empty/collapsed/whitespace no commit.
  - transient popovers/dictionary close once gesture exceeds drag threshold or keyboard
    selection changes, before new selection commits.
- **Stale popover cleanup**
  - replace generic `closeHighlightPopover()` on async completion with token-aware,
    selection-matching cleanup; `openHighlightPopover`/`closeHighlightPopover` continue to
    advance interaction token when user opens/closes newer UI.
- **Merge residual risk**
  - existing `mergeSelectionIntoHighlights` is non-transactional (removes/updates before
    `addAnnotation`); late failure can leave partial merge mutations. This change documents
    that residual risk and only guarantees selection retention, guard release/retry, and no
    false success UI.

### Threshold and runtime alignment

- Canonical selection drag/tap thresholds: **10 px distance and 400 ms duration**, matching
  existing `view.js` `TAP_MAX_DISTANCE`/`TAP_MAX_DURATION`.
- `FoliateSelectionController` tap/drag classification, HighlightPopover/transient UI
  closure, and tap notification use these thresholds; test below/at/above boundaries
  (9/10/11 px, 399/400/401 ms).
- Do not modify `paginator.js`/`view.js` unless verification shows keyboard or cross-section
  auto-turn conflicts; preserve paginator auto-pan and same-section page/column auto-turn.
  If runtime files change, run `bash scripts/sync-foliate-js.sh --refresh-patches` and
  `pnpm foliate:check`.

## Testing and Verification

### Real-browser pre-fix reproduction

- Before implementing the alias fix, verify in actual Chromium/WebView2 (or a Tauri
  WebView2/headless Edge probe) that Pen suppression followed by exit to `none`/`highlight`
  leaves lingering `user-select: none` / selection blocking; record the observed pre-fix
  failure.
- Keep jsdom alias simulation as the fast regression test, not the only evidence.

### Unit tests

- **Style suppression/restoration** (`tests/foliate-ink-engine-modules.test.ts`):
  - standard `user-select` supported path writes/restores only canonical property;
  - unsupported standard path uses prefixed fallback only;
  - Chromium alias simulation: after Pen -> Done/Pen -> Highlight inline/computed
    `user-select` not `none` and no lingering alias declaration;
  - pre-existing inline `user-select`/`-webkit-user-select`/`touch-action` effective values
    and `!important` priorities restored; prefixed-only declaration restores effective value
    and priority (canonical spelling accepted);
  - repeated apply and `Pen -> Eraser -> Pen -> none` preserve original snapshot;
  - newly loaded section while Pen active is suppressed and cleaned on exit;
  - `selectstart`, `dragstart`, click, pointer, and touch listeners detached on exit.
- **Selection lifecycle** (feature-named file, e.g. `tests/reader-text-selection.test.ts`):
  - mouse/pen pointerdown + selectionchange held >12 ms no commit; pointerup exactly one
    callback with final text/CFI; pointerup/mouseup/selectionchange duplicates collapse;
  - mouseup without pointerdown settles at most once; double/triple-click commits once on
    final release; threshold boundaries 9/10/11 px and 399/400/401 ms agree with `view.js`;
  - mouse/pen `pointercancel` clears drag and commits nothing; trailing mouseup/
    selectionchange fallback ignored until new gesture;
  - compatibility mouseup/click/mousedown after touch ignored only by selection release/
    fallback commit, no touch settle bypass; existing touch tap/onViewportTap and
    existing-highlight click/tap still work; real mouse/pen pointerdown after touch clears
    guard and commits normally on hybrid device;
  - touch pointerup does not commit before settle; native handle drag after touchend
    (selectionchange only) persists in `touchInputContext`, uses touch settle, starts one new
    interaction/token+dedup reset on first selection-changing movement after prior
    commit/attempt, resets settle without per-event token bump, commits once after quiet
    settle;
  - first handle-drag change during pending A invalidates A even if handle later returns to
    A's range; touch failure retry via handle-drag selectionchange resets dedup and commits
    once; identical touch repeat with no selectionchange creates no hidden timer/toast/commit;
  - touch context ends on real mouse/pen pointerdown, keyboard selection input, collapse/
    clear, navigation/section unload; new touch selection starts fresh/reset dedup; actual
    touch input works when coarse media query is false; Android long-press cancel settles
    once; bare touchstart/scroll/page-turn cancel never establishes/refreshes context, bumps
    token, resets dedup, or re-commits old selection even when older selection remains;
  - keyboard Shift+Arrow hold/repeat/pause no commit; Arrow keyup while Shift held no
    commit; modifier release/debounce one commit; Ctrl+A/accessibility debounce; Escape/
    blur cancels pending;
  - same-section page/column turn or auto-pan during mouse/pen drag keeps drag/range alive
    and commits once on release; section unload/replacement, range-invalidating layout, or
    navigation cancels state and ignores late pointerup; release outside iframe/window/blur
    clears state and commits at most once or nothing; state not stuck after OS-level outside
    release;
  - required non-negative integer `sectionIndex` validation (missing/negative/non-finite/
    non-integer rejected/skipped); dedup key `{section, cfi, text}`; identical text at
    different CFI/section commits as new;
  - fallback injected script parity for mouse/touch/keyboard/cancel/compatibility-mouse,
    touch context, explicit `sectionIndex`, and dedup;
  - stale async: gesture start during pending creation prevents `clearSelection` touching
    new drag; first touch-handle change after pending attempt starts new interaction and
    invalidates A even if handle returns to A range; older completion/failure does not close
    or alter newer selection, popover/dictionary, in-flight guard, or dedup; failed creation
    keeps selection and releases own in-flight guard; next gesture/handle-drag start resets
    dedup and repeating selection commits once for retry; no hidden retry for no-event touch
    repeat.

### Integration tests

- Reuse/extend `tests/reflow-highlight-tool.test.tsx`:
  - slow Highlighter drag with pause >12 ms creates no partial highlight/`clearSelection`
    until release, then exactly one final highlight;
  - ordinary slow drag shows `SelectionBubble` only after release; previous bubble gone at
    drag start;
  - pointerdown alone does not close existing-highlight popover; drag threshold/keyboard
    selection change closes transient popover;
  - release outside iframe; stale pending creation completing/failing after newer selection
    or existing-highlight popover does not clear/alter newer interaction/guard/dedup;
  - failed/null creation keeps live selection, releases own guard, retry via next gesture/
    handle-drag reset;
  - live-selection matching uses explicit `{section, cfi, text}`; inside-existing popover,
    drag across highlight, existing-highlight click/tap, context-menu suppression, PDF/
    comic/ink regressions intact.

### E2E and manual WebView2 verification

- Extend `app.drag`/pointer helper with a real pause >12 ms between moves; extend
  `e2e/lib/flows.mjs` and/or add feature-named reader selection spec covering:
  - EPUB restart -> drag selection works;
  - open Pen panel -> Done -> drag selection works;
  - Highlight -> slow drag with pause -> release creates exactly one complete highlight;
  - ordinary drag -> SelectionBubble appears only after release and old bubble does not
    persist;
  - click-vs-drag existing highlight behavior.
- Run `node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs`; Linux `pnpm e2e`
  still required on Linux host and documented as not run on Windows.
- Windows WebView2 manual smoke: pre-fix probe result, restart mouse drag, Pen -> Done,
  Pen -> Highlight slow/paused drag (no fragment highlights, one final highlight), ordinary
  bubble after release and dismissed old bubble, click existing highlight vs drag,
  right-click suppression, PDF/comic regressions; record unverified touch/keyboard/Linux E2E
  steps. Android/iOS touch behavior must be verified on device/emulator or recorded
  unverified.

### Quality gates

- `openspec validate "fix-reflow-selection-after-pen" --type change --strict --json`
- `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`
- `pnpm foliate:check` via Git Bash on Windows if runtime files change; refresh patches
  with `bash scripts/sync-foliate-js.sh --refresh-patches` first if runtime touched
- Rust checks when Rust files change: `cargo fmt --check`,
  `cargo clippy --all-features --all-targets -- -D warnings`,
  `cargo test --workspace --lib --tests`
- `node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs`
- `git diff --check`; never weaken/delete existing tests

## Risks and Trade-offs

- **Perceived latency:** commit only on pointer/key release/touch settle delays highlight or
  bubble slightly. Mitigation: live selection overlay remains visible during drag; no
  persistent writes mid-drag.
- **Lost release outside iframe/window or during navigation:** state could stick or commit
  against unloaded section; conversely cancelling on every page/column turn breaks existing
  same-section cross-page selection. Mitigation: preserve drag across same-document
  page/column auto-turn/auto-pan; cancel on section unload/replacement/range-invalidating
  layout/navigation; parent window release/cancel/blur, visibility/focus cleanup,
  reset-on-next-pointerdown; explicit tests; no cross-section commit.
- **Touch/hybrid/Android long-press/compatibility-mouse/scroll/native-handle regressions:**
  pointerup routing, compatibility mouse events, coarse-only detection, bare touchstart,
  missing touch input context after touchend, or conflating input context with interaction
  sessions could bypass settle, lose handle drags, fail to invalidate pending async during
  handle drag, suppress touch retry dedup reset, discard long-press selections, reset dedup
  during scroll, or re-commit old selection; a broad guard could ignore real mouse after
  touch. Mitigation: route by actual pointerType/touch events plus persistent
  `touchInputContext` separate from per-handle-drag interaction/token; scope compatibility
  filtering to no-non-touch-pointerdown + recent touch; clear guard/context on real mouse/
  pen pointerdown; preserve touch tap/existing-highlight click; distinguish long-press from
  scroll/pan cancellation; add Android-like cancel/compatibility/hybrid/scroll/native-handle/
  pending-invalidated/retry tests.
- **Threshold mismatch:** previously distance 10 px vs 12 px and duration 400 ms vs 350 ms.
  Mitigation: single canonical 10 px / 400 ms in selection controller/design; test boundaries.
- **Retry dedup stuck after failure / stale failure cleanup:** keeping dedup set across
  failed attempt swallows retry; older failure cleanup could affect newer state. Mitigation:
  reset controller dedup at gesture/handle-drag start; release only matching attempt's hook
  guard on failure; stale-guard failure cleanup by token/key; retain hook in-flight/cooldown;
  no hidden retry timers/toasts for unobservable identical touch repeats; tests.
- **Cancelled gesture trailing events:** mouseup/selectionchange after mouse/pen
  `pointercancel` could look like valid fallback release. Mitigation: cancelled-gesture guard
  ignores trailing events until new gesture starts; test `pointercancel -> mouseup`.
- **Keyboard modifier timing regressions:** committing on arrow keyup while Shift held would
  fragment highlights/clear selections. Mitigation: track extension modifiers explicitly;
  commit on modifier release/settle or non-extension debounce; preserve paginator/
  ReaderViewport keyboard pan/scroll behavior.
- **Stale popovers/bubbles during drag:** deferring selectionchange commits could leave old
  UI visible or let old async completion dismiss new UI. Mitigation: explicit gesture-start
  signal/token, bubble dismissal at start, threshold/changed-selection closure for popovers,
  matching-selection conditional clear, tests for old bubble/async cases.
- **Alias differences across engines:** Chromium/WebView2 aliases `user-select`; WebKitGTK/
  jsdom differ. Mitigation: canonical property selection, real Chromium/WebView2 pre-fix
  probe/smoke, alias-simulation/prefixed-only unit tests; never rely on jsdom alone.
- **Partial merge mutation on failure:** existing merge non-transactional; documented
  residual risk; future change may make merge transactional.
- **Overlay invisibility:** native selection intentionally transparent only while custom
  overlay can draw. Mitigation: keep conditional enablement/fallback and test selection
  visibility after pen exit.
- **No data migration risk:** persisted formats unchanged; `sectionIndex` validated
  in-memory only; rollback is normal code revert.

## Migration and Rollback

Code-only runtime interaction fix. No persisted annotation/ink/settings/sync/backup
migration is needed. Internal `ReaderTextSelection` gains non-persisted `sectionIndex`, and
the viewport handle exposes live selection lookup; no stored/exported/synced shape changes.
Prerequisite `reflow-highlight-tool` is archived as `2026-12-20-reflow-highlight-tool`, so
`reader-highlighting` is the base capability with a MODIFIED delta for Highlighter commit
timing. Rollback is a normal revert of implementation commit(s). Docs
(`docs/annotations.md`, `docs/reader.md`, `CHANGELOG.md`) update with fix and verification
record.

## Open Questions

None blocking. Panel layout compaction and optional highlight-color drag preview remain
follow-up UX enhancements.
