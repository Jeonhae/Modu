# Pen Settings Panel and Mode Toggle Design

Date: 2026-12-21

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/pen-settings-panel-and-mode-toggle/`

Normative product behavior, specs, technical design, and task breakdown live in the OpenSpec change:

- `openspec/changes/pen-settings-panel-and-mode-toggle/proposal.md`
- `openspec/changes/pen-settings-panel-and-mode-toggle/specs/reader-ink/spec.md`
- `openspec/changes/pen-settings-panel-and-mode-toggle/specs/reader-highlighting/spec.md`
- `openspec/changes/pen-settings-panel-and-mode-toggle/design.md`
- `openspec/changes/pen-settings-panel-and-mode-toggle/tasks.md`

This document captures the approved Superpowers design rationale, implementation approach,
and planning boundaries. Where this document and the OpenSpec change disagree, fix the
disagreement rather than diverging silently.

## Context

The reader's top-bar Pen button currently conflates two actions: opening the unified
annotation panel and activating Pen drawing mode. `useReaderAnnotationController` couples
them (`openPanel` sets both `panelOpen = true` and `activeTool = "pen"`; `closePanel` sets
both `panelOpen = false` and `activeTool = "none"`), so a second Pen click cannot behave as
a persistent tool toggle while still providing an obvious way to reopen settings.

`ReaderAnnotationPanel` is a centered, wide, fixed overlay (up to `--container-width-md`
48rem) with a single toolbar-style header. `ReaderSettings` and `PDFViewSettingsPanel`
instead use the shared `FloatingPanel` / `reader-sheet` presentation: desktop top-right
floating sheet, narrow-viewport bottom sheet, opaque reader surface, 2px border, square
corners, no shadow. `FloatingPanel` is currently modal (`aria-modal="true"` when visible),
and Reading Settings relies on a full-screen `Backdrop` that would intercept drawing and
selection if reused unchanged.

Other relevant facts:

- The mobile More menu is represented as `activePanel === "menu"` and currently closes the
  annotation panel through `Reader.togglePanel`.
- The reflowable `ReaderNavbar` uses `--z-reader-bar` (140), below `--z-reader-sheet` (150),
  so an unmodified bottom sheet covers it.
- E2E helpers and selector docs assume `role="region"`, a centered panel, the top-bar Pen
  button as the panel opener, and `Done` as the exit control.
- Unit tests cover `FloatingPanel` modal semantics, panel geometry, titlebar state,
  controller state, ink wiring, PDF color routing, and reflow selection style restoration.
- User guides under `docs/user/` document the old top-bar Pen and `Done` workflow.

The change is UI/state interaction only. Ink/highlight data, persistence, sync, backups,
selection/drawing commit lifecycle, and PDF Highlight/Text behavior stay unchanged.

## Scope

### In scope

- Split top-bar annotation control:
  - Primary tool button toggles the active annotation tool (`none -> pen`, active -> none)
    with distinct accessible names `Pen tool`, `Eraser tool`, `Highlight tool`, `Text tool`.
  - Adjacent `Annotation settings` disclosure control toggles the panel without changing the
    active tool, exposes `aria-expanded` / `aria-controls`, and shows an active visual state
    while the panel is open.
  - Right-click/long-press auxiliary settings toggle and mobile More menu entry visible as
    `Annotation settings` with accessible name `Open annotation settings`.
- Decouple `panelOpen` from `activeTool` in the controller and reader wiring.
- Define the no-tool panel state: Color and Thickness disabled, History and fixed-layout
  Page controls usable.
- Define transient More menu behavior and reader panel/mode transition invariants.
- Unified one-layer-per-activation dismissal order across window Escape, iframe Escape,
  Android back, and top-bar Back.
- Non-modal `FloatingPanel` dialog presentation for `ReaderAnnotationPanel` with no
  interactive Backdrop, closed `aria-hidden`/`inert`, and Reading Settings-consistent
  desktop top-right / narrow bottom-sheet placement.
- Mobile bottom-sheet clearance for the reflowable `ReaderNavbar` during Pen/Eraser drawing
  mode.
- Reorganize panel content into ordered Mode, Color, Thickness, History, and final Page
  groups with Reading Settings-style bordered grid controls.
- Chrome pinning whenever the panel is open or any annotation tool is active.
- Unit/E2E test updates, docs, user guides, glossary, and changelog.

### Out of scope

- No changes to ink/highlight payloads, sync protocol, backups, or persisted settings.
- No changes to drawing/selection gesture lifecycle or style restoration logic.
- No compact floating style strip or click-outside dismissal behavior.
- No right-click/native context-menu redesign inside book content.
- No redesign of Reading Settings, PDF View Settings, or other existing modal `FloatingPanel`
  sheets.
- No persisted migration.

## Approved Implementation Approach

Choose **Approach 1: split controls + independent panel/tool state + non-modal shared
floating panel**, as captured in the OpenSpec change.

Alternatives considered:

1. **Selected: split top-bar controls, independent `panelOpen`/`activeTool`, and a non-modal
   `FloatingPanel`.** Preserves direct drawing and selection while the panel is open, makes
   the tool toggle predictable, and reuses the visual language of Reading Settings.
2. **Reuse Reading Settings' full-screen Backdrop.** Simpler outside-click dismissal, but it
   intercepts page pointer events and makes drawing/selecting while the panel is open
   impossible. Rejected.
3. **Keep one Pen button to open the panel and use long-press/right-click or an extra click
   for settings.** Smaller UI delta, but conflicts with "second click exits Pen" and makes
   settings undiscoverable. Rejected.
4. **Keep the centered wide overlay and only restyle its controls.** Avoids geometry/E2E
   changes but does not resolve the requested Reading Settings placement/style consistency.
   Rejected.

## Architecture and Module Boundaries

```text
Top bar
  WindowTitlebar
    primary Annotation tool control (activeTool -> toggle tool)
    Annotation settings disclosure control (panelOpen -> toggle panel)
    More menu item "Open annotation settings"

Reader orchestration
  Reader.tsx
    annotationController: independent panelOpen / activeTool / history / preferences
    overlay invariants and panel/mode transitions
    unified Escape / Android back / top-bar Back precedence
    chrome visibility / viewport tap behavior

Panel and shared UI
  ReaderAnnotationPanel.tsx
    non-modal FloatingPanel dialog, header, grouped controls
  src/ui/Panel.tsx
    FloatingPanel modal?: boolean (default true), id / data selector support

Pure helpers
  reader/lib/annotation-panel.ts
    back-action precedence, chrome visibility, tool/format/color helpers
  reader/lib/ink-reader.ts
    iframe Escape forwarding for panel close and active-tool exit
```

### State model and invariants

```text
activeTool: none | pen | eraser | highlight | text
panelOpen : true | false
```

- `openPanel` / `closePanel` / `togglePanel` change only `panelOpen`.
- `selectTool` changes only `activeTool`; selecting the active Mode button is a no-op.
- Primary top-bar toggle: `none -> pen`; any active tool -> `none`, without changing
  `panelOpen`.
- Selecting another Mode tool keeps the panel open.
- Opening another reader panel or mode (TOC, Search, Settings, Bookmarks, Info, Immersion
  Reading, Speed Read, Present/PDF presentation) or changing books/documents closes the
  panel and resets `activeTool` to `none`.
- Activating a tool from the top-bar primary control closes other open reader panels while
  leaving panel visibility unchanged.
- Opening/toggling annotation settings closes other reader panels while preserving
  `activeTool`.
- `activePanel === "menu"` is a transient overlay: opening/closing it does not close the
  annotation panel or change `activeTool`. Inside it:
  - `Open annotation settings` toggles the panel without changing `activeTool`.
  - TOC, Search, Settings, Bookmarks, Info, Immersion Reading, Speed Read, Present close
    the panel and exit the active tool.
  - Fullscreen and Print leave annotation panel and active-tool state unchanged.
- `panelOpen` and `activePanel` may coexist only with the transient More menu.

### Close / back precedence

One shared one-layer-per-activation order is used by window Escape, iframe-forwarded Escape,
Android back, and the top-bar Back action:

1. Annotation settings panel open -> close panel only; keep `activeTool`.
2. Color picker open -> close color picker.
3. Note editor open -> close note editor.
4. Selection bubble open -> close selection bubble.
5. Any active annotation tool -> exit to `none`, restoring drawing-mode selection,
   touch-action, pointer listeners, and pre-existing inline styles.
6. Existing reader panel / speed read / history / reader-exit behavior in its current order.

The panel's X close control (`aria-label="Close annotation settings"`) closes only the
panel and keeps `activeTool`. The drawing-mode cleanup contract remains attached to
`activeTool` transitions away from `pen`/`eraser`, not to `panelOpen`.

### Top bar and accessible naming

- Primary control: `Pen tool`, `Eraser tool`, `Highlight tool`, `Text tool`; `aria-pressed`
  reflects `activeTool !== "none"`.
- Settings disclosure control and panel dialog: `Annotation settings`; control uses
  `aria-expanded` and `aria-controls` linked to the panel id and shows an active visual
  state while open.
- Mobile menu item: visible text `Annotation settings`, accessible name
  `Open annotation settings`, distinct from the top-bar control and `Annotations & Notes`.
- Panel Mode buttons retain short labels `Pen`, `Eraser`, `Highlight`, `Text`.
- Panel header: Reading Settings-style icon block + visible title `Pen` + X control
  `Close annotation settings`; no Reset and no visible `Done`.
- Right-click/long-press on the primary tool control toggle annotation settings without
  changing `activeTool`; suppress native context menu, cancel long-press on movement/pointer
  cancel/leave, and suppress the trailing click after a long-press.

### Panel presentation and groups

- `FloatingPanel` gains optional `modal?: boolean` defaulting to `true`; existing panels
  retain `aria-modal="true"`. Annotation panel passes non-modal semantics, uses no
  interactive Backdrop, and is hidden/inert while closed.
- Preserve `data-reader-annotation-panel` on the panel element; provide an `id` for
  `aria-controls`.
- Desktop (`sm+`): top-right at `--layout-floating-panel-top-offset` /
  `--layout-floating-panel-width`, max-height desktop token.
- Narrow viewport: bottom sheet (`left-0 right-0`) with `--layout-floating-panel-max-height`;
  during reflowable Pen/Eraser drawing mode, offset/max-height must leave the bottom
  `ReaderNavbar` visible and clickable.
- Surface: `reader-sheet`, 2px border, opaque reader surface tokens, square corners, no
  shadow.
- Scrollable body group order:
  1. **Mode** — format-available tools, icon + label, bordered grid; PDF has Text, CBZ/CBR
     omit Highlight, reflowable formats include Highlight.
  2. **Color** — six swatches; disabled for Eraser and no active tool; no selected swatch in
     those states; existing ink/highlight routing.
  3. **Thickness** — Thin/Medium/Thick with previews; disabled for Highlight/Text and no
     active tool.
  4. **History** — Undo/Redo with existing session-history availability; usable regardless
     of active tool.
  5. **Page** (PDF/CBZ/CBR) — Prev/page indicator/Next at the bottom of the scrollable body
     after History; always reachable on narrow viewports.

### Chrome visibility

Reader chrome remains visible and does not auto-hide whenever `panelOpen` is true or
`activeTool !== "none"`, including Highlight/Text with the panel closed. Viewport taps do
not hide the open panel or active tool's top-bar controls.

## Error Handling and Edge Cases

- Unavailable tools remain hidden by format and are rejected by `handleAnnotationToolChange`
  if invoked externally.
- No active tool: Mode buttons unpressed, Color/Thickness disabled, no selected swatch;
  History and fixed-layout Page still operate.
- Closing the panel does not exit Pen/Eraser; cleanup only runs when the tool changes away
  from a drawing tool.
- Opening another panel/mode or changing the book/document exits the tool and closes the
  panel; the More menu itself does not.
- A failed/in-progress stroke cancellation contract is unchanged; tool exit still discards
  unfinished strokes through existing lifecycle paths.
- Closed non-modal panel controls are not focusable or announced; reopening restores them
  without stale tab stops.
- Mobile bottom-sheet offset must not push controls off-screen; body remains scrollable in
  the remaining viewport.

## Testing and Verification

- `tests/annotation-controller.test.ts`: independent state, toggle, no-tool, close
  preservation.
- `tests/reader-annotation-panel.test.tsx`: non-modal dialog semantics, no `aria-modal` /
  backdrop, closed inert/aria-hidden, data selector, grouped controls, disabled states,
  color routing, history, page navigation, mobile nav clearance, helper precedence.
- `tests/reader-window-titlebar.test.tsx`: split control names/state, settings active visual
  state and aria attributes, More menu item naming/preservation, right-click/long-press.
- `tests/reader-ink-wiring.test.tsx`: revised `closeReaderInkPanelOnEscape` contract.
- `tests/pdf-pen-color.test.tsx`: no-tool disabled swatches and existing color routing.
- `tests/a11y-shell.test.tsx`: existing modal assertions plus non-modal FloatingPanel case
  and annotation panel label source checklist.
- E2E: update shared `e2e/lib/flows.mjs` and affected specs (`reader-text-selection`,
  `reflow-ink-scaling`) for dialog role/name, settings opener, explicit Mode selection,
  close control, and reset tool state; run full `pnpm e2e` on the E2E host because the
  helper is shared.
- Docs: `docs/reader.md`, `docs/annotations.md`, `docs/testing-e2e.md`,
  `docs/user/annotate-pdfs.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`,
  `GLOSSARY.md`, and `reader-highlighting` delta.
- Gates: `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`,
  `node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs`,
  `openspec validate pen-settings-panel-and-mode-toggle --strict`.

## Risks and Trade-offs

- Narrower desktop panel requires scrolling/wrapping; keep header fixed and body
  `overscroll-contain`.
- Mobile sheet may cover page content; retain non-modal page interaction and reserve
  `ReaderNavbar` clearance during reflowable drawing mode.
- Non-modal `FloatingPanel` change touches shared UI; keep `modal` default `true`, add
  explicit tests, and update the a11y source checklist.
- Top-bar space at 320/360px is tight; verify compact split controls and mobile fallback.
- State/precedence changes break existing tests/specs/E2E assumptions; update deliberately
  and cover More menu, no-tool, and Back layers.
- No persisted compatibility risk; rollback is a normal code revert.

## Open Questions

None. All behavior decisions are captured in the OpenSpec change; a compact active-tool
style strip remains a possible follow-up enhancement.
