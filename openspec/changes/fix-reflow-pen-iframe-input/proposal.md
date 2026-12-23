# Proposal

## Why

On Windows with WebView2/Chromium and a Wacom pen using Windows Ink, reflowable EPUB pen input initially works and then stops completely inside the Foliate section iframe. After it fails, the rest of Modu remains responsive: mouse input, main-document toolbar pen clicks, and PDF pen drawing still work, but Pen, Eraser, Highlighter, and ordinary text selection all stop responding to the pen in the reflow content until Modu restarts. Reflow currently routes pen events and pointer capture through the section iframe, where Chromium/WebView2 stylus routing and iframe pointer capture are fragile; PDF works because its annotation layer lives in the main document.

## What Changes

- Add a runtime-managed **reflow input surface** inside Foliate's main-document content layer over the current section iframe/overlayer for reflowable formats, owning pointer capture, pointer routing, gesture lifecycle, effective `touch-action: none` touch arbitration, pointer-driven scrolling, and the single commit path for reflow pointer selection without delivering pen events to or capturing pointers inside the section iframe. A spike SHALL verify Wacom/WebView2 pen isolation and scrollbar/cursor/selection/touch foundations (and may evaluate native-scroll coexistence); if the shadow-tree spike fails, artifacts must be updated with a concrete light-DOM fallback before implementation migration.
- Expose a unified reader-runtime content-input bridge for the current reflow content view layer/surface lifecycle, viewport geometry, section-local coordinate mapping, overlayer hit-testing, hover cursor/auto-hide updates, interactive activation (links, buttons, footnotes, existing highlights), scrollbar/pan-scrollbar ordering, and existing paginator gesture/selection/wheel/pointer-driven-scroll behavior so the parent document does not reach into Foliate closed shadow roots or rely on `window.frameElement`.
- Route reflow Pen and Eraser input through the reflow input surface into the existing ink gesture state machine and overlayer rendering, preserving stroke preview, reflow v2 anchoring, erasing, history, persistence, and sync; remove reflow iframe pen pointer listeners and iframe `setPointerCapture`.
- Route reflow Highlighter and ordinary text selection through the same surface with a shared selection adapter that resolves text carets in the section document, builds forward/backward selections with standard Selection/Range APIs, owns pointer-selection committing, suppresses duplicate iframe auto-commit during external gestures, and feeds the existing selection payload, CFI, highlight creation/merge, popup, and dictionary flows.
- Preserve mouse, touch, keyboard, tap, link, footnote, existing-highlight activation, context-menu suppression, hover cursor/cursor auto-hide, wheel, pointer-driven scrolling/momentum, scrollbar/pan-scrollbar dragging, auto-pan, touch selection with long-press and selection-handle behavior (including a parent-document reader-provided handle layer fallback), and zoom behavior while the surface owns reflow content pointer input; make the reflow input surface pointer router the single touch gesture arbiter with effective `touch-action: none`, track all active touch pointers for multi-touch classification while allowing one active drawing/selection pointer, and remove/gate duplicate reflow touch listeners.
- Layer the runtime-managed reflow input surface inside the current content layer above Foliate iframe/overlayer and below native/pan scrollbars, reader chrome, annotation panels, popovers, and navigation controls; keep the surface out of accessibility/tab order and inactive during loading/error states.
- Add coordinate-mapping, runtime-hook, pointer-routing, selection-single-commit, activation, scrollbar, touch-gesture/handle, ink, lifecycle, and regression coverage, including WebView2 + Wacom and touch/browser/Android mobile verification; update `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `CHANGELOG.md`, and Foliate runtime patches as needed.

## Capabilities

### New Capabilities

- `reflow-input`: parent-document pointer input ownership for reflowable reader content, including runtime-provided content geometry and interaction hooks, pointer capture and cancellation lifecycle, tool/pointer-type routing, interactive affordance activation, scrollbar and touch parity, UI layering, and isolation from iframe pen input.

### Modified Capabilities

- `reader-ink`: reflow Pen/Eraser drawing and erasing use the parent-document reflow input surface instead of section-iframe pen listeners/capture while preserving drawing, erasing, preview, anchoring, history, and cancellation behavior.
- `reader-highlighting`: reflow Highlighter pen selection runs through the parent-document selection input path and remains usable after drawing; existing-highlight activation and context-menu suppression remain effective through the parent input surface.
- `reader-text-selection`: reflow ordinary mouse/pen/touch selection runs through the parent-document selection input path with a single pointer-selection commit owner, preserved selection settling, CFI/payload, focus, cancellation, touch-handle semantics, and commit-once behavior.

## Impact

- Reader UI/input: `ReaderViewport`, the runtime-managed reflow input surface, pointer router, target resolver, activation/cursor/touch/scroll adapters, reader-provided selection handle layer, tool state integration, z-index and pointer/touch/cursor policy, and single-arbiter cleanup of duplicate reflow touch listeners.
- Reader engines/runtime: `FoliateInkInteractionController`, `FoliateSelectionController`, `FoliateEngine`, reflow coordinate mapping, selection payload/CFI consumers, focus handoff, and the runtime content-input bridge/surface hosting inside the current view content layer.
- Foliate runtime: `paginator`/`view` content-view geometry, overlayer hit-testing, link/footnote activation, scrollbar/pan-scrollbar handling, and selection/gesture/touch hooks; owned runtime patches and `pnpm foliate:check`.
- Tests/docs: Vitest input/routing/selection/ink/lifecycle/touch tests, e2e reader flows, `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `CHANGELOG.md`, and the WebView2 + Wacom / mobile touch manual verification checklist.
- No changes to persisted ink/selection formats, sync protocol, PDF annotation input, or Wacom/Windows Ink settings.
