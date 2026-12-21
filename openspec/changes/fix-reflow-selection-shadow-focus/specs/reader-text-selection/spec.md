# Spec Delta

## ADDED Requirements

### Requirement: Focus transfer into the section iframe preserves selection gestures

Moving focus from parent reader UI into the section text surface, including an iframe nested in shadow-root hosts, SHALL NOT be treated as owner-window deactivation or cancel any active mouse, pen, or touch selection gesture. The first drag after returning from toolbar or annotation panel UI SHALL settle and commit on release. Attached and fallback injected paths SHALL apply the same rule.

#### Scenario: First Highlighter drag after switching tools commits a highlight

- **WHEN** focus is on the annotation settings panel with Pen or another annotation tool active, the user switches to Highlighter, and then performs the first primary mouse or pen drag selection inside the section text
- **THEN** the focus transfer into the section surface does not cancel that gesture
- **AND** exactly one highlight is created for the settled selection on release without requiring a second drag

#### Scenario: First ordinary drag after focus leaves the text surface shows the selection bubble

- **WHEN** focus is on a toolbar or panel control and the user performs the first primary mouse or pen drag selection in ordinary mode
- **THEN** the focus transfer into the section surface does not cancel that gesture
- **AND** the Copy/Define SelectionBubble appears once for the settled selection after release

#### Scenario: Parent window blur during focus transfer into a shadow-root iframe preserves the drag

- **WHEN** a selection gesture is active and the browser emits a parent-window blur because focus moves from parent UI into an iframe hosted inside a shadow-root chain, while the reader page is not hidden and either the section iframe reports focus or the parent document does not report `hasFocus() === false` and the composed active element lies within the iframe's shadow-host chain
- **THEN** the active pointer and selection state remain intact
- **AND** the gesture commits at most once on its normal release or settle path

#### Scenario: Focus transfer remains preserved when only the iframe reports focus

- **WHEN** a selection gesture is active, the reader page is not hidden, the parent window emits a blur, and the parent document reports `hasFocus() === false` while the section iframe document reports `hasFocus() === true`
- **THEN** the iframe focus is treated as sufficient evidence that focus moved into the reader
- **AND** the active selection gesture is not cancelled and commits at most once on its normal release or settle path

#### Scenario: Fallback injected selection path matches focus-transfer handling

- **WHEN** a section uses the fallback injected selection script and focus moves from parent UI into a shadow-root-hosted iframe without real application deactivation
- **THEN** the fallback path does not treat that focus transfer as a cancellation
- **AND** its mouse, pen, touch, and keyboard selection behavior remains consistent with the attached iframe path

#### Scenario: Fallback path handles a missing frameElement

- **WHEN** a section uses the fallback injected selection script, `window.frameElement` is unavailable, the reader page is not hidden, and the iframe document reports focus during a parent window blur
- **THEN** the fallback path does not require `frameElement` to recognize that focus moved into the section
- **AND** the active selection gesture is not cancelled and settles normally

#### Scenario: Fallback path receives parent document blur events

- **WHEN** a section uses the fallback injected selection script and the parent document dispatches a deactivation blur event rather than only a parent-window blur
- **THEN** the fallback path observes the same parent document blur coverage as the attached iframe path
- **AND** applies the same focus-transfer preservation and real-deactivation cancellation rules

### Requirement: Real window deactivation still cancels selection gestures

Actual application/window deactivation or hidden page visibility, where the reader page is hidden or neither the parent document nor the section iframe retains focus, SHALL still cancel unfinished or pending selection state without committing a stale selection, even when the active element remains on the iframe or a shadow-host ancestor. The controller SHALL remain ready to accept and commit the next selection gesture.

#### Scenario: Real window deactivation still cancels selection state

- **WHEN** the application window truly loses focus during a pending or active selection gesture, so the reader page is hidden or neither the parent document nor the section iframe retains focus
- **THEN** the unfinished gesture is cancelled without committing a stale selection
- **AND** a later selection gesture starts cleanly and can commit normally

#### Scenario: Stale active element does not preserve a gesture during real deactivation

- **WHEN** a selection gesture is active, the reader page is visible, the parent document reports `hasFocus() === false`, the section iframe document reports `hasFocus() === false`, and the composed active element still points to the section iframe or a shadow-host ancestor
- **THEN** composed active-element ownership does not override the lack of focus
- **AND** the unfinished gesture is cancelled without committing a stale selection and the next gesture starts cleanly

## MODIFIED Requirements

### Requirement: Interrupted gestures clear state without stray commits

An in-progress selection gesture SHALL continue across page/column turns or auto-pan within the same valid section document. It SHALL be cancelled when the section unloads/is replaced, a layout rebuild invalidates the document/selection, or navigation makes the surface invalid, with no cross-section commit. Release outside, pointer cancellation, or actual application/window deactivation SHALL clear pending state and accept the next gesture. A browser window blur event caused only by focus moving from parent UI into the section iframe/shadow-root tree is not application/window deactivation and SHALL NOT cancel the gesture.

#### Scenario: Same-section page or column turn preserves the drag

- **WHEN** a mouse or pen selection drag is in progress and a page/column turn or auto-pan occurs within the same still-loaded section document before pointer release
- **THEN** the active drag state and valid selection range remain alive and the user can continue selecting across the page/column break
- **AND** one final selection action commits on release for the final selection in that same document

#### Scenario: Mid-drag section unload or replacement cancels the pending commit

- **WHEN** a mouse or pen selection drag is in progress and the section unloads or is replaced, layout rebuild invalidates the document/selection, or navigation makes the surface invalid before pointer release
- **THEN** the pending drag state is cleared and no selection is committed from the old or unloaded document
- **AND** no highlight spans spine sections and a late pointerup from the old gesture does not commit or re-enter drag state

#### Scenario: Mouse/pen pointer cancellation discards the unfinished drag

- **WHEN** a primary mouse or pen selection drag is cancelled by a `pointercancel` event
- **THEN** the pending drag state is cleared and the cancellation commits nothing
- **AND** any trailing `mouseup` or selectionchange fallback belonging to that cancelled gesture is ignored until a new selection gesture starts
- **AND** only a later explicit selection gesture, normal primary release, mouseup fallback, or outside-release fallback may commit a valid final selection at most once

#### Scenario: Drag release outside the text frame still settles at most once

- **WHEN** a mouse or pen selection drag ends outside the section iframe or app window, or the application window truly loses focus so neither the parent document nor the section iframe retains focus
- **THEN** the pending drag state is cleared so the next gesture is not treated as still dragging
- **AND** a valid final selection from the same document is committed at most once, or nothing is committed if no settled selection remains

#### Scenario: Late events after cancellation are ignored

- **WHEN** pointerup, mouseup, touchend, or keyup events arrive after a gesture was cancelled by navigation or actual application/window deactivation
- **THEN** those late events do not commit a selection, reopen a popup, or restore stale gesture flags
