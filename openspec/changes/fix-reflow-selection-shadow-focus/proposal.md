# Proposal

## Why

In reflowable reading, switching from another annotation tool (for example Pen) to Highlighter and then dragging text for the first time can leave the text selected without creating a highlight; only the second drag highlights. The same flaw can suppress the first ordinary selection bubble after focus returns from a toolbar or panel button. The parent window emits a `blur` when focus moves from a toolbar control into the section iframe inside the foliate shadow DOM, and the selection controller mistakes it for application deactivation because `document.activeElement` is a shadow host rather than the iframe. The first drag is cancelled before release, so Highlighter never receives the committed selection.

## What Changes

- Treat focus moving from parent UI into the section iframe, including through closed/open shadow-root host chains, as focus remaining inside the reader rather than as owner-window deactivation. A parent `window` blur during this transfer SHALL NOT cancel an in-progress mouse, pen, or touch selection gesture, even if the parent document transiently reports `hasFocus() === false` while the iframe document reports focus and the page is visible.
- Recognize iframe ownership through an ordered composed-focus rule: hidden visibility cancels; inner iframe focus preserves the gesture; a parent `hasFocus() === false` with no inner focus still cancels even if `activeElement` remains on the iframe or shadow host; composed shadow-host ownership preserves the gesture only when real deactivation signals are absent.
- Preserve real interruption semantics: actual application/window focus loss or hidden page visibility, `pointercancel`, Escape, section unload/replacement, navigation, and layout invalidation still clear pending selection state and never commit stale selections. Keyboard focus loss keeps its existing pending-commit cancellation rule.
- Apply identical focus-transfer rules and parent window/document blur listener coverage to both the attached same-origin iframe selection path and the fallback injected selection script, including fallback operation when `window.frameElement` is unavailable.
- Add regression coverage for first-drag selection after switching tools from toolbar/panel UI, ordinary first-drag SelectionBubble, shadow-host active-element focus transfer, parent-has-no-focus/iframe-has-focus transfer, real deactivation cancellation including stale activeElement/composed focus, fallback parentDocument blur coverage, and attached/fallback parity. Verify real browser behavior and assert committed highlights/bubbles rather than only native selection text.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reader-text-selection`: clarify that focus transfer from parent UI into the section iframe/shadow-host tree is not an interrupted/owner-deactivated gesture; first-drag mouse/pen/touch selection SHALL settle and commit normally while real focus loss or hidden visibility still cancels even when the active element remains on the iframe or shadow host, with attached and fallback path parity and existing keyboard focus-loss behavior unchanged.

## Impact

- Reader selection engine: `src/features/reader/engines/foliate-selection.ts` focus classification for owner blur in both attached iframe listeners and the injected fallback script, plus fallback parent document blur listener parity.
- Tests: `tests/reader-text-selection.test.ts`, `tests/reflow-highlight-tool.test.tsx` (if needed), and `e2e/specs/reader-text-selection.test.mjs` for real browser/WebView behavior.
- Documentation: `docs/annotations.md`, `docs/reader.md`, and `CHANGELOG.md`.
- No persisted annotation, ink, settings, sync protocol, backup format, or schema changes.
