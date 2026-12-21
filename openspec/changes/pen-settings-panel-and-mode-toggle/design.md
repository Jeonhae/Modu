# Design

## Context

See `proposal.md` for motivation. The current annotation flow couples two concerns in `useReaderAnnotationController` and `Reader`:

- `openPanel()` sets both `panelOpen = true` and `activeTool = "pen"`.
- `closePanel()` sets both `panelOpen = false` and `activeTool = "none"`.
- The top-bar `WindowTitlebar` renders one `Pencil` `ToolbarButton` whose active state is `annotationPanelOpen`; clicking it runs `handleToggleAnnotationPanel`.
- The reader's mobile More menu is also represented as `activePanel === "menu"`, and `Reader.togglePanel("menu")` currently closes the annotation panel.
- `ReaderAnnotationPanel` is a custom centered fixed overlay (`left-1/2`, `-translate-x-1/2`, width up to `--container-width-md` 48rem) with a toolbar header and inline rows of tools, colors, widths, history, and page navigation.
- `ReaderSettings` and `PDFViewSettingsPanel` instead use the shared `FloatingPanel` and `reader-sheet` styles: desktop top-right at `--layout-floating-panel-top-offset` / `--layout-floating-panel-width`, mobile bottom sheet, opaque reader surface, 2px border, square corners, no shadow. `FloatingPanel` currently sets `aria-modal="true"` whenever visible, and `ReaderSettings` adds a transparent click-catching `Backdrop`.
- The reflowable bottom `ReaderNavbar` uses `--z-reader-bar` (140), below `--z-reader-sheet` (150), so an unmodified bottom sheet covers it.
- E2E flows and the E2E selector documentation currently assume `role="region"`, a centered panel, the top-bar `Pen` button as the panel opener, and `Done` as the exit control.

The change is UI/state interaction only. Ink/highlight persistence, sync, backup, selection lifecycle, and PDF annotation behavior stay unchanged.

## Goals / Non-Goals

**Goals:**

- Make the top bar expose distinct controls for "activate/deactivate the current annotation tool" and "open/close annotation settings".
- Keep accessible names unambiguous: top-bar primary control `Pen tool` / `Eraser tool` / `Highlight tool` / `Text tool`; settings control and panel dialog `Annotation settings`; mobile menu item visible `Annotation settings` with accessible name `Open annotation settings`; panel Mode controls `Pen` / `Eraser` / `Highlight` / `Text`.
- Make the active tool independent from panel visibility, including top-bar highlighted/icon state, close controls, Escape/Android back/top-bar Back precedence, and navigation to other panels/modes.
- Treat the mobile More menu as a transient overlay that does not change annotation panel or active-tool state by itself.
- Match the Reading Settings floating-panel presentation and placement with non-modal semantics, while keeping the page interactive for drawing and text selection and keeping the reflowable bottom navigation reachable in drawing mode on narrow viewports.
- Organize the panel into Mode, Color, Thickness, History, and optional Page groups with Reading Settings-consistent bordered grid controls, including explicitly defined disabled states when no tool is active.
- Preserve existing format-specific tool availability, color/width persistence routing, history, page navigation, drawing-mode suppression, and remaining accessibility semantics.

**Non-Goals:**

- No changes to ink/highlight data models, sync protocol, backups, or persisted settings.
- No changes to selection/drawing gesture lifecycle or style restoration logic.
- No new compact floating style strip or click-outside dismissal behavior.
- No right-click/native context-menu redesign inside the book content.
- No general redesign of Reading Settings, PDF View Settings, or other modal FloatingPanels.
- No persisted migration.

## Decisions

### 1. Split top-bar tool button and settings control

Render a split annotation control in `WindowTitlebar`:

- **Primary tool button:** toggles the active annotation tool. When `activeTool === "none"`, click sets `activeTool = "pen"`. When any annotation tool is active, click resets it to `"none"`. It stays visually and semantically active (`aria-pressed="true"`) while a tool is active. Its icon, title, and `aria-label` use a distinct tool-control name: `Pen tool`, `Eraser tool`, `Highlight tool`, or `Text tool` (when none is active it shows the inactive `Pen tool` affordance).
- **Adjacent settings control:** opens or closes the annotation settings panel and exposes `aria-expanded` and `aria-controls` pointing at the panel id; it never changes `activeTool`. It shows the same visual active treatment as other open reader controls while `panelOpen` is true and clears it when the panel closes. Its title and `aria-label` are `Annotation settings`.
- **Accessible naming contract:** panel Mode buttons retain the short labels `Pen`, `Eraser`, `Highlight`, and `Text`, so no top-bar control duplicates a panel control's accessible name. The panel dialog is labelled `Annotation settings`, and its visible header title remains `Pen` with a close control named `Close annotation settings`. The mobile menu item shows `Annotation settings` (not `Pen settings`) with accessible name `Open annotation settings`, so it stays distinct from both the top-bar `Annotation settings` control and the separate `Annotations & Notes` list.
- **Responsive placement:** keep both controls reachable on desktop and narrow layouts. The mobile menu item `Open annotation settings` is an alternate settings entry; right-click/long-press on the primary control is an auxiliary shortcut.
- **Auxiliary gesture behavior:** right-click opens/toggles annotation settings without changing the active tool and prevents the native context menu. Long-press recognizes a hold, cancels on pointer movement/cancel/leave, prevents the native context menu, and suppresses the trailing click so one gesture never both opens settings and toggles the tool.
- **Tooltip/help copy:** communicate the split: primary control toggles the tool; `Annotation settings` opens mode/color/thickness settings.

Alternative considered: re-clicking the active Pen icon opens settings. Rejected because the user wants a second click to exit Pen, and overloading click/toggle/settings hurts predictability. Alternative: long-press/right-click only as the settings entry. Rejected as undiscoverable and inaccessible as a sole path.

### 2. Decouple panel visibility from active tool and define overlay invariants

Change `useReaderAnnotationController` to own two independent states:

```text
activeTool: none | pen | eraser | highlight | text
panelOpen : true | false
```

Behavior and invariants:

- `openPanel` / `closePanel` / `togglePanel` update only `panelOpen`.
- Selecting a Mode control updates only `activeTool` (panel stays open). Choosing the already active Mode control is a no-op single-select button behavior; the top-bar primary control is the explicit exit toggle.
- Primary top-bar toggle: `none -> pen`; any active tool `-> none`.
- With `activeTool === "none"` and `panelOpen === true`, Mode is selectable, Color and Thickness are disabled, History remains available from session history, and fixed-layout Page navigation remains usable.
- `Reader.tsx` wires separate handlers: `handleToggleAnnotationTool` and `handleToggleAnnotationPanel`.
- Opening another reader panel or mode (TOC, Search, Settings, Bookmarks, Info, immersion, Speed Read, PDF presentation) and changing books/documents closes the panel and resets `activeTool` to `none`.
- **Transient More menu exception:** `activePanel === "menu"` is a menu overlay, not a reader side panel. Opening or closing the More menu MUST NOT close the annotation panel or change `activeTool`. Within the More menu: `Open annotation settings` toggles the settings panel without changing `activeTool`; TOC, Search, Settings, Bookmarks, Info, Immersion Reading, Speed Read, and Present close the annotation panel and exit the active tool; Fullscreen and Print leave annotation panel and active-tool state unchanged.
- Activating a tool from the top-bar primary control closes any other open reader panel (`activePanel`) so the page is immediately interactive while keeping the panel's own open/closed state unchanged.
- Opening/toggling the annotation settings panel closes any other reader panel (`activePanel`) while preserving `activeTool`.
- `panelOpen` and `activePanel` may coexist only with the transient More menu; normal reader side panels and the annotation settings panel are mutually exclusive.

Alternative considered: keep `openPanel` implying Pen and add a separate settings-only open path while leaving close symmetrical. Rejected because closing the panel would still exit drawing mode and break "set tool, close panel, draw" workflows.

### 3. Close, back, and Escape precedence

Use one shared dismissal precedence across window Escape, iframe-forwarded Escape, Android back, and the top-bar Back action:

1. Annotation settings panel open -> close the panel only; keep `activeTool`.
2. Color picker open -> close the color picker.
3. Note editor open -> close the note editor.
4. Selection bubble open -> close the selection bubble.
5. Any active annotation tool -> exit the active tool to `none`; restore normal reading gestures and drawing-mode suppression/listeners.
6. Existing reader-panel / speed-read / history / reader-exit behavior continues in its current order.

Details:

- **Close control (X) in the panel:** `aria-label="Close annotation settings"`; closes the panel only and keeps `activeTool` and drawing-mode suppression.
- **Escape / Android back / top-bar Back:** with the panel open, the first action closes the panel only and keeps the tool; with the panel closed and no blocking popover, the next action exits the active tool to `none` before ordinary reader navigation/exit.
- **Primary top-bar tool toggle:** exiting an active tool returns to `none` and restores selection/reading immediately; panel visibility is unchanged.
- **Opening another panel/mode:** closes the panel and exits any active tool, preserving existing style/listener restoration on exit from Pen/Eraser.
- **Iframe forwarding:** `closeReaderInkPanelOnEscape` (or its replacement) must handle both panel close and active-tool exit and return `true` whenever it consumes Escape.
- **Top-bar Back action:** follows the same one-layer-per-activation dismissal order as Escape and Android back (panel -> popovers -> active tool); each Back activation consumes only the current annotation layer, and a subsequent activation continues toward closing a reader panel or leaving the reader, so it cannot leave drawing mode unexpectedly active.
- The existing drawing-mode style/listener cleanup contract remains attached to `activeTool` transitioning away from a drawing tool (`pen`/`eraser` -> `none` or another tool), not to panel visibility alone.
- The spec scenarios for Escape, Android back, and top-bar Back explicitly distinguish the panel-open stage from the panel-closed-with-active-tool stage.

### 4. Use the shared FloatingPanel/reader-sheet presentation as a non-modal dialog

`ReaderAnnotationPanel` will use `FloatingPanel` (with the shared `reader-sheet` presentation) instead of its custom centered fixed container:

- **FloatingPanel API:** add an optional non-modal mode (`modal?: boolean`, defaulting to `true`) so existing Reading Settings/PDF View/search/bookmarks panels keep `aria-modal="true"` when visible. Add optional `id` support (and preserve the annotation panel's `data-reader-annotation-panel` selector) so the settings control's `aria-controls` points at the panel. Closed non-modal panels keep `aria-hidden` and `inert` so hidden controls are neither announced nor tabbable.
- **Annotation panel semantics:** non-modal dialog (`role="dialog"`, `aria-label="Annotation settings"`, no `aria-modal="true"` while visible, no interactive Backdrop). The panel remains in the DOM for shared floating-panel transitions if using FloatingPanel; closed state must be `inert`/`aria-hidden`. Update the existing "renders nothing while closed" expectations and `tests/a11y-shell.test.tsx` accordingly, including adding `ReaderAnnotationPanel.tsx` to the FloatingPanel label source list.
- **Desktop (`sm+`):** top-right position at `--layout-floating-panel-top-offset` and right spacing, width `--layout-floating-panel-width` (`min(22rem, 100vw - 2.5rem)`), max-height desktop floating token.
- **Narrow/mobile:** bottom sheet (`left-0 right-0`) with `--layout-floating-panel-max-height`, scrollable body, close control always reachable. For reflowable formats during Pen/Eraser drawing mode, the sheet's bottom offset and/or max-height MUST leave the bottom `ReaderNavbar` visible and reachable rather than covering it with `--z-reader-sheet`; expose this through a narrow-viewport offset/class on FloatingPanel if needed.
- **Surface:** `reader-sheet`, 2px border, reader surface tokens, no shadow, square corners.
- **Header:** Reading Settings-style icon block + visible title `Pen` + X close control with `aria-label="Close annotation settings"`; no Reset button and no visible `Done` button.
- **No interactive Backdrop:** `ReaderSettings` uses a transparent full-screen backdrop to close on outside click, but the annotation panel must remain non-modal so users can draw/select/highlight while the panel is open. Explicit top-bar settings control, X close control, Escape, and Android back close the panel.
- Keep the `data-reader-annotation-panel` attribute available on the panel element for E2E/debug selectors.

Alternative considered: reuse `ReaderSettings`' `Backdrop` directly. Rejected because it intercepts pointer events on the book content and would make the open panel incompatible with active drawing and text selection. Alternative considered: leave FloatingPanel modal (`aria-modal="true"`). Rejected because the panel does not trap focus or block page interaction and must not claim modal behavior to assistive technology. Alternative considered: keep centered top position and only restyle inner groups. Rejected because it does not resolve the requested placement/style inconsistency.

### 5. Panel content groups and controls

Inside the scrollable body, render groups in this order:

1. **Mode** — bordered grid of available tools:
   - Reflowable (EPUB/MOBI/AZW/AZW3/FB2/RSS): Pen, Eraser, Highlight
   - PDF: Pen, Eraser, Highlight, Text
   - CBZ/CBR: Pen, Eraser
   - Each cell shows icon + label and uses selected primary border/text state like Reading Settings' Layout grid. Buttons are single-select-style with `aria-pressed`; selecting the already active tool is a no-op. When `activeTool === "none"`, no Mode button is pressed.
2. **Color** — six-color swatch grid using existing highlight/ink color tokens and accessible `"<Color> colour"` names; selected border/check state; **disabled for Eraser AND when no tool is active**, with no selected swatch in those states; routing preserved via existing ink/highlight preference helpers.
3. **Thickness** — Thin / Medium / Thick bordered cells with stroke-width previews; **disabled for Highlight/Text and when no tool is active**; Pen/Eraser active.
4. **History** — Undo / Redo bordered controls preserving existing disabled/session-history behavior; remains usable regardless of active tool.
5. **Page** (PDF/CBZ/CBR) — Prev / page indicator / Next controls in the bottom Page group inside the scrollable body after History, preserving current page navigation while drawing; always reachable on narrow viewports.

Controls keep the design-system rules: shared `src/ui` primitives where suitable, tokens, 0 radius, DM Sans/Mono weights, safe-area spacing, `content-visibility: auto`, `overscroll-contain`, accessible labels/current state. Existing tool/color/width behavior helpers in `src/features/reader/lib/annotation-panel.ts` remain the source of routing decisions, with explicit handling for `activeTool === "none"`.

### 6. Chrome visibility and panel state

`isReaderChromeVisible` and viewport tap handling pin reader chrome whenever the annotation panel is open **or any annotation tool is active** (`activeTool !== "none"`), including Highlight and Text with the panel closed. Viewport taps do not auto-hide the open panel or hide the active tool's top-bar controls; explicit tool toggle, settings control, close control, Escape, and Android back remain available. Chrome visibility depends on `panelOpen || activeTool !== "none" || activePanel !== null || showToolbar`.

### 7. Testing and documentation approach

- Update `tests/annotation-controller.test.ts` for independent `panelOpen`/`activeTool`, toggle behavior, none state, and close preservation.
- Update `tests/reader-ink-wiring.test.tsx` for the revised `closeReaderInkPanelOnEscape` contract, including panel-close and active-tool-exit stages and the handled return value.
- Extend `tests/reader-annotation-panel.test.tsx` for group order/labels, Mode/Color/Thickness/History/Page rendering, disabled states (including no active tool), non-modal dialog/accessibility semantics, FloatingPanel classes/tokens, no backdrop, inert closed state, mobile navigation clearance, and revised helper precedence.
- Extend `tests/reader-window-titlebar.test.tsx` for split-button controls, distinct accessible names, active tool icon/label, settings toggle independent of tool, settings active visual state while the panel is open, mobile menu entry, right-click/long-press shortcut behavior (including no trailing click), and `aria-controls`/`aria-expanded`.
- Update `tests/pdf-pen-color.test.tsx` and `tests/a11y-shell.test.tsx` for no-tool disabled swatches and the FloatingPanel non-modal contract.
- Update E2E helpers/specs: `e2e/lib/flows.mjs` (dialog/name, settings opener, explicit Mode selection, close control, reset tool state), `e2e/specs/reader-text-selection.test.mjs` (new close/exit semantics), `e2e/specs/reflow-ink-scaling.test.mjs` (role and panel geometry assumptions), and any flow that assumed opening the panel activates Pen. Because `flows.mjs` is shared, run the full `pnpm e2e` suite on the E2E host after updating it.
- Update documentation: `docs/reader.md`, `docs/annotations.md`, `docs/testing-e2e.md`, `docs/user/annotate-pdfs.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`, and the `reader-highlighting` spec delta for the grouped panel/close-control wording. In the user guides, explain the split `Pen tool` / `Annotation settings` controls, `Close annotation settings`, no-tool Color/Thickness disabling, close-keeps-tool semantics, and two-stage Escape/Back exit; also correct the stale "Highlight and Text are PDF-only" wording where reflowable Highlighter applies.
- Run `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`, `node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs`, the full `pnpm e2e` suite on the E2E host, and `openspec validate pen-settings-panel-and-mode-toggle --strict`.

## Risks / Trade-offs

- **Narrower desktop panel requires wrapping/scrolling** → Use Reading Settings-style vertical groups with responsive grids; keep the close control in the fixed header and body scrollable with `overscroll-contain`.
- **Mobile bottom sheet covers lower page content and navigation** → Keep no interactive backdrop so the visible upper page remains interactive; reserve bottom `ReaderNavbar` clearance for reflowable drawing mode; allow body scrolling and keep close/exit controls reachable.
- **FloatingPanel non-modal change touches shared UI** → Keep `modal` defaulting to `true` so existing panels retain `aria-modal="true"`, add explicit non-modal tests, and update the a11y source checklist.
- **Top-bar space on small screens** → Use compact split controls and a mobile-menu fallback; preserve distinct accessible labels and 44px-friendly touch targets; verify at 320px/360px widths.
- **State change breaks existing tests/spec/E2E assumptions** → Update related tests, E2E flows, docs, and delta specs deliberately; keep style/listener cleanup tied to active tool exit and add regression coverage for edge transitions.
- **More menu exception could be easy to regress** → Add focused tests asserting opening/closing the mobile More menu leaves `panelOpen` and `activeTool` unchanged, while choosing another menu panel still exits annotation mode.
- **No persisted migration risk** → No stored annotation, ink, settings, sync, or backup format changes; rollback is a normal code revert.

## Migration Plan

Code-only UI/state change. No persisted data or settings migration. Update the relevant reader components/controller/shared UI/tests/E2E/docs and verify the full quality gates. Rollback is a normal revert of the implementation commits.

## Open Questions

None blocking; all decided. A compact active-tool style strip beside the top-bar toggle remains a possible follow-up enhancement.
