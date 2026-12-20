# Reflowable Highlighter Tool Design

Date: 2026-12-20

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/reflow-highlight-tool/`

Normative product behavior, specs, technical design, and task breakdown live in the
OpenSpec change:

- `openspec/changes/reflow-highlight-tool/proposal.md`
- `openspec/changes/reflow-highlight-tool/specs/reader-highlighting/spec.md`
- `openspec/changes/reflow-highlight-tool/specs/reader-ink/spec.md`
- `openspec/changes/reflow-highlight-tool/design.md`
- `openspec/changes/reflow-highlight-tool/tasks.md`

This document captures the approved Superpowers design rationale, implementation approach,
and planning boundaries. Where this document and the OpenSpec change disagree, fix the
disagreement rather than diverging silently.

## Context

Reflowable books currently create text highlights from an automatic popup whenever text is
selected. The annotation panel (opened by the top-bar Pen button) exposes only Pen and
Eraser for reflowable formats; only PDFs have Highlight and Text tools. Existing highlights
are activated by a primary click through the Foliate overlay hit-test and `show-annotation`
path, which currently reuses the selection callback to open the highlight popover.

Relevant existing pieces:

- `ReaderAnnotationPanel` renders the shared annotation tools and color swatches; its
  `Highlight`/`Text` tools are currently gated to PDFs, and its six swatches route to
  `inkColor` except PDF Highlight.
- `useReaderAnnotationController` owns `panelOpen`, one active tool, ink color/width, and
  drawing mode. Pen/Eraser are the only drawing-mode tools.
- `FoliateSelectionController` -> `FoliateEngine` -> `Reader` reports text selections;
  `View`/`Overlayer` primary-click hit-testing emits `show-annotation` for existing
  highlights. The iframe context menu is already suppressed.
- `ReaderSettings` persists `inkColor`/`inkWidth` (optional, defaulted, accepted by
  `ReaderSettingsSchema`), while `pdfHighlightColor` is local Reader state.
- PDF already has the desired ordinary-selection pattern: `usePdfTextSelection` shows a
  lightweight Copy/Define bubble while annotation mode is `none`, and the PDF Highlight
  tool captures text selection directly.
- Existing reflow highlighting uses CFI anchors, adjacent/overlapping selection merging,
  store persistence, sync tombstones, and the existing `HighlightColorPicker` popover for
  color/Copy/Add Note/Define/Delete.

The project design system and accessibility rules apply; no new dependencies or persisted
annotation/sync format versions are needed. The only persisted addition is an optional
`highlightColor` reader setting.

## Scope

### In scope

- Add a Highlighter tool to the annotation panel for EPUB, MOBI, AZW, AZW3, FB2, and RSS
  articles, using the existing `Highlight` button label and `Highlight text` title.
- Direct highlight creation on selection while Highlighter is active, reusing existing CFI
  anchoring, merge, persistence, sync, and deletion-entry behavior.
- Replace the reflowable selection-triggered highlight color popup with a PDF-consistent
  lightweight `Copy / Define` selection bubble (`SelectionBubble`), including touch/keyboard
  settling and the 2000-character selection-length cap.
- Primary-click/touch-tap management of existing reflow highlights through the existing
  popover (`HighlightPopover`), including color, Copy, Add Note, Define, and Delete.
- Shared six-swatch palette with separate remembered/persisted ink and highlight color
  categories; optional `readerSettings.highlightColor` defaulting to yellow.
- Preserve PDF Highlight/Text tools and flows apart from the shared persisted
  `highlightColor` preference and component rename.
- Pure behavior-preserving renames: `HighlightColorPicker` -> `HighlightPopover`, and the
  PDF selection bubble -> `SelectionBubble`.
- Tests, docs (`docs/annotations.md`, `docs/reader.md`), and `CHANGELOG.md` updates.

### Out of scope

- Right-click highlight management, native context-menu redesign, or removing iframe
  context-menu suppression.
- A Text note tool for reflowable formats (Text remains PDF-only).
- New annotation/ink/sync/payload formats, backup schema changes, or sync protocol changes.
- Highlight undo/redo history (existing history remains ink-only).
- Highlighter for CBZ/CBR comics or pre-paginated fixed-layout changes.
- Replacing the reader engine or broadly refactoring reader panels unrelated to this flow.

## Approved Implementation Approach

Choose **Approach 1: targeted layered extension of the existing reader architecture**.

Alternatives considered:

1. Targeted layered extension: keep `ReaderAnnotationPanel`,
   `useReaderAnnotationController`, `useReaderAnnotationsAndDictionary`, and the Foliate
   bridge; add a shared explicit-selection payload/positioning helper and split selection
   vs existing-highlight callbacks. Smallest safe change and preserves existing annotation,
   sync, and PDF behavior. **Selected.**
2. Extract a standalone `ReaderHighlightController`/hook for all selection/popover state:
   cleaner long-term boundary but a larger refactor with duplicate-state and regression
   risk for this change.
3. Push more interaction logic into `foliate-js-runtime`: closest to runtime events but
   touches runtime patches, `foliate:check`, and cross-platform behavior for application
   concerns.

## Architecture and Module Boundaries

```text
UI components
  ReaderAnnotationPanel
  HighlightPopover          (renamed from HighlightColorPicker)
  SelectionBubble           (renamed/generalized from PdfSelectionBubble)

Interaction/state
  useReaderAnnotationController (active tool, ink color/width, drawing mode)
  useReaderAnnotationsAndDictionary (selection creation/merge/edit/dictionary)
  Shared explicit-selection payload and positioning helper

Foliate bridge
  FoliateSelectionController
  FoliateEngine
  Separate selection-completed and existing-highlight-activated intents

Persistence
  ReaderSettings + settings store + ReaderSettingsSchema
  Optional highlightColor (default yellow)
```

Component responsibilities:

- **`ReaderAnnotationPanel`**: show Highlighter for reflowable text formats using label
  `Highlight` / title `Highlight text`; preserve PDF Highlight/Text; omit Highlighter for
  CBZ/CBR. Shared swatches route to ink or highlight category; Eraser disables swatches;
  Highlight disables width controls.
- **`HighlightPopover`**: behavior-preserving rename of the existing popover; retains
  color, Copy, Add Note, Define, Delete, and dictionary view. Dictionary Back behavior is
  origin-specific:
  - ordinary-selection Define: Back/close dismiss the popover without exposing color/Add
    Note actions;
  - existing-highlight Define: Back returns to highlight actions, close dismisses.
- **`SelectionBubble`**: generalized Copy/Define bubble shared by PDF and reflow
  selections; no color swatches, highlight creation, or Add Note.
- **Shared explicit-selection payload/positioning helper**: carries `text`, selection
  `position`, CFI/range/event anchor, iframe offset and `viewScale`; supports Copy/Define,
  dictionary positioning, and Highlighter direct creation/merge without stale async state.
- **`FoliateSelectionController` / `FoliateEngine`**: keep existing `view.js` primary-click
  hit-testing and `show-annotation`; convert it into an existing-highlight activation intent
  separate from text-selection completion. Avoid runtime changes unless required (if
  `foliate-js-runtime` changes, refresh patches and run `pnpm foliate:check`).
- **`useReaderAnnotationsAndDictionary`**: reuse CFI, merge, persistence, sync, and delete
  paths while accepting explicit selection payloads; preserve PDF behavior and distinguish
  dictionary origin.
- **Settings layer**: `readerSettings.highlightColor` optional with yellow default; preserve
  in `ReaderSettingsSchema`; old peers may omit/strip it without affecting annotations.

## Data Flows and State Transitions

### Panel and color state

```text
click top-bar Pen -> openPanel() -> activeTool defaults to pen (existing behavior)
select Highlight -> activeTool = "highlight"

swatch click:
  pen/text  -> update persisted inkColor
  highlight -> update persisted highlightColor
  eraser    -> swatches disabled; highlight width controls disabled
```

Pen/PDF Text share `inkColor`; PDF Highlight and reflow Highlighter share
`highlightColor`. Switching color updates only the active category's remembered value.

### Reflow selection completion

`FoliateSelectionController` reports selection completion with an explicit payload
(`text`, `cfi`, position/range/event anchor). Reader branches on tool state:

```text
Pen/Eraser active
  -> selection remains suppressed by drawing mode

Highlighter active
  -> empty/collapsed/whitespace selection: no highlight, no popover
  -> selection wholly inside existing highlight:
       no duplicate; keep/open HighlightPopover for the existing highlight
  -> other valid selection:
       create/merge directly with active highlightColor
       reuse CFI/merge/store/sync/delete paths
       clear selection, keep Highlighter active
       no selection color popup
       touch selection settle creates exactly one highlight
       Highlighter creation is not limited by the 2000-character bubble cap

No Highlighter/Pen/Eraser active
  -> valid selection <= 2000 chars:
       show SelectionBubble (Copy / Define); no color popup, no highlight creation
  -> selection > 2000 chars:
       no SelectionBubble, no highlight creation
```

### Selection bubble and dictionary

- `Copy`: write explicit `payload.text` to clipboard, dismiss bubble.
- `Define`: open dictionary view inside `HighlightPopover` with origin
  `selection-bubble`; Back/close dismiss popover and never reveal color/Add Note actions.
- Position calculations account for iframe offset and `viewScale` in zoomed, scrolled, and
  paged layouts.
- Existing-highlight `Define` uses origin `existing-highlight`: Back returns to the
  highlight actions view, close dismisses.

### Existing highlight activation

```text
primary click / touch tap existing highlight
  -> view.js Overlayer hitTest -> show-annotation -> FoliateEngine intent
  -> Pen/Eraser drawing mode: no popover
  -> otherwise (including Highlighter active):
       set editingHighlightId/activeAnnotation/selectedCfi/selectedText
       open HighlightPopover at existing anchor; do not create a highlight
```

Drag selection across a highlight does not open the popover; current pointer-movement and
non-collapsed-selection guards remain. Recolor/Copy/Add Note/Define/Delete keep existing
popover behavior; recoloring edits the existing highlight rather than changing the global
preference.

### Right-click and transient state

Existing iframe `contextmenu` suppression remains; no right-click highlight popover and no
native platform menu is added. Page/chapter changes, resize, and selection loss clear
transient bubble/popover state as today.

## Error Boundaries and Compatibility

- Empty, collapsed, whitespace, or overlong ordinary selections never create highlights or
  expose highlight actions; primary click on an existing highlight still opens existing
  highlight management.
- Touch settle/dedup and explicit payloads prevent duplicate highlights and stale state;
  selection clear and short creation guard cover rapid consecutive actions.
- Partially overlapping/touching selections keep existing merge rules; wholly inside
  existing highlights do not duplicate.
- Existing copy failure toast, dictionary errors, note editor, delete confirmation, and
  sync tombstones are reused; no new error classes or payload formats.
- PDF keeps existing Highlight/Text tools and behavior apart from shared persisted
  `highlightColor` and component renaming.
- `highlightColor` is optional with default yellow and migration compatibility; old peers
  may strip it safely. No annotation/ink/sync/backup payload change.
- Renames are behavior-preserving commits: update component files, imports, shared style
  constants, tests, and docs references. Keep `HighlightPopover` for existing actions and
  dictionary view; keep `SelectionBubble` for Copy/Define.

## Testing and Verification Strategy

- Pure helper tests: color-category routing, explicit selection payload/cap/position,
  dictionary origin callbacks, settings defaults/migration/schema.
- Component tests: `ReaderAnnotationPanel` format visibility and label/title;
  `HighlightPopover` recolor/Copy/Add Note/Define/Delete and both dictionary origins;
  `SelectionBubble` Copy/Define and positioning.
- Interaction/integration tests: direct Highlighter creation, consecutive highlights,
  merge, inside-highlight selection, empty/collapsed/whitespace/overlong selections, touch
  settle, Pen/Eraser suppression, existing-highlight primary click/tap, drag guard, explicit
  payload behavior, PDF/comic preservation.
- Update existing tests affected by renames and behavior (`reader-annotation-panel.test.tsx`,
  `pdf-pen-color.test.tsx`, `pdf-text-selection.test.ts`,
  `highlight-note-editing.test.tsx`, `reader-html-xss.test.tsx`, etc.) without weakening
  PDF/ink/selection assertions.
- Final verification:
  - `pnpm gates` (or equivalent typecheck/design/test/build/Rust checks)
  - If `foliate-js-runtime` changed: refresh patches with
    `bash scripts/sync-foliate-js.sh --refresh-patches` and run `pnpm foliate:check`
  - Real WebView/Tauri smoke where available: EPUB Highlighter drag, existing-highlight
    primary click/tap, ordinary Copy/Define bubble, right-click suppression
  - On Windows, record that Linux `pnpm e2e` was not run rather than claiming it passed.

## Migration Plan

No annotation, ink, sync, or backup data migration is required. Existing settings receive
the optional `highlightColor` value with default yellow; existing ink preferences and
other reader settings remain intact. Rollback is a normal code revert with no data
conversion.

## Open Questions

None. All interaction decisions were confirmed during brainstorming; remaining work is
implementation and verification per the OpenSpec tasks.
