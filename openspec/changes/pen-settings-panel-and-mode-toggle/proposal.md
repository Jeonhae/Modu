# Proposal

## Why

The top-bar Pen button currently conflates two actions: opening the annotation settings panel and activating Pen drawing mode. Users who want Pen mode to behave like a persistent tool toggle (click once to keep it active and highlighted, click again to exit) lose the obvious way to reopen the panel. The annotation panel also uses a centered, wide, toolbar-like layout that is visually and spatially inconsistent with the Reading Settings and PDF View Settings panels.

## What Changes

- Replace the single top-bar Pen toggle with a split control: the main tool button toggles the active annotation tool on/off (defaulting to Pen when none is active), while a separate settings control opens or closes the annotation settings panel without changing the active tool and shows its active state while the panel is open.
- Use distinct accessible names so top-bar controls, panel Mode controls, and menu entries never collide: the primary top-bar control is named `Pen tool` / `Eraser tool` / `Highlight tool` / `Text tool` and stays highlighted while its tool is active; the settings control and panel dialog are named `Annotation settings`; the mobile menu entry shows `Annotation settings` with accessible name `Open annotation settings`; panel Mode controls keep `Pen` / `Eraser` / `Highlight` / `Text`. Add right-click/long-press and mobile-menu fallback entries for opening annotation settings; the More menu is treated as a transient overlay and does not change `panelOpen` or `activeTool` by itself. Within the More menu, `Open annotation settings` toggles the panel without changing the tool; TOC, Search, Settings, Bookmarks, Info, Immersion Reading, Speed Read, and Present close the annotation panel and exit the active tool; Fullscreen and Print preserve annotation panel and active-tool state.
- Decouple `panelOpen` from `activeTool`: selecting a tool or toggling a tool no longer forces the panel open/closed, and opening/closing the panel does not exit the current tool. With no active tool and the panel open, the Color and Thickness groups are disabled while History and fixed-layout Page navigation remain usable.
- Change close semantics: the close control (X with `aria-label="Close annotation settings"`) closes the panel only while keeping the current tool; the first Escape/Android back with the panel open closes the panel only; after the panel and any color/note/selection popovers are dismissed, the next Escape/back exits the active tool to no tool; opening another reader panel or mode closes the panel and exits the active tool. The More menu itself is not a reader panel/mode; its `Open annotation settings` item toggles the panel without changing the active tool, while its panel/mode items follow the exit rule and Fullscreen/Print preserve annotation state. Window Escape, iframe Escape, Android back, and the top-bar Back action dismiss one layer per activation using the same precedence.
- Restyle the annotation panel as a non-modal dialog built on the shared `FloatingPanel` / `reader-sheet` presentation used by Reading Settings: desktop top-right floating panel at the floating-panel width/top tokens, mobile bottom sheet that leaves the reflowable `ReaderNavbar` reachable during drawing mode, opaque reader tokens, border-2, no rounded corners or shadow. Do not add an interactive full-screen Backdrop, and do not advertise modal trapping (`aria-modal` omitted), so the page remains usable for drawing and selection while the panel is open.
- Reorganize panel content into ordered groups: Mode, Color, Thickness, followed by History and format-specific Page navigation. Use Reading Settings-style bordered grid controls for Mode, Color, Thickness, and History, preserving format-specific tool visibility, eraser color disabling, non-ink width disabling, no-tool disabling, persisted ink/highlight colors, undo/redo, and PDF/comic Prev/Next controls.
- Pin reader chrome whenever the annotation panel is open or any annotation tool (including Highlight and Text) is active, so viewport taps or auto-hide cannot strand an active tool without its exit control.
- Preserve existing ink/highlight behavior, selection commit lifecycle, persistence, sync, backup formats, and PDF Highlight/Text semantics.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reader-ink`: top-bar tool activation/settings entry split, independent panel visibility, Reading Settings-consistent non-modal annotation panel presentation and group layout, revised close/back precedence, no-tool control states, and updated accessibility/visibility scenarios.
- `reader-highlighting`: annotation panel availability scenarios updated for the grouped panel and close control.

## Impact

- Reader annotation controller/hook: `src/features/reader/hooks/useReaderAnnotationController.ts` for independent panel/tool transitions and tool toggle APIs.
- Top bar: `src/features/reader/components/WindowTitlebar.tsx` for the split tool/chevron control, distinct accessible names, active tool presentation, right-click/long-press shortcuts, and mobile-menu fallback entry.
- Reader wiring: `src/features/reader/Reader.tsx` for separate panel/tool handlers, unified Escape/back/top-bar Back precedence, and closing/exiting rules when other panels or modes open (excluding the transient More menu).
- Panel and shared UI: `src/features/reader/components/ReaderAnnotationPanel.tsx` for non-modal FloatingPanel presentation, section groups, responsive layout, mobile navigation clearance, and control styling; `src/ui/Panel.tsx` for optional non-modal semantics, panel ids, and data passthrough while preserving default modal behavior for existing panels.
- Related reader helpers: `src/features/reader/lib/annotation-panel.ts` and `src/features/reader/lib/ink-reader.ts` for back-action precedence, chrome visibility, and iframe Escape forwarding.
- Tests and docs: `tests/reader-annotation-panel.test.tsx`, `tests/reader-window-titlebar.test.tsx`, `tests/annotation-controller.test.ts`, `tests/reader-ink-wiring.test.tsx`, `tests/reader-text-selection.test.ts`, `tests/pdf-pen-color.test.tsx`, `tests/a11y-shell.test.tsx`, `e2e/lib/flows.mjs`, `e2e/specs/reader-text-selection.test.mjs`, `e2e/specs/reflow-ink-scaling.test.mjs`, `docs/reader.md`, `docs/annotations.md`, `docs/testing-e2e.md`, `docs/user/annotate-pdfs.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`, and `GLOSSARY.md`.
- No persisted annotation, ink, settings, sync, or backup format changes.
