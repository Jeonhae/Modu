# Spec Delta

## ADDED Requirements

### Requirement: Parent-document reflow selection input

Reflowable ordinary mouse, pen, or touch selection SHALL use the parent-document reflow input surface without pen pointer events or pointer capture in section iframes. Ranges SHALL resolve in the section document and feed existing payload, CFI, bubble, dictionary, focus, cancellation, and commit-once behavior. The parent path SHALL be the sole commit owner for reflow pointer selection; iframe observers SHALL NOT independently commit during an external pointer gesture.

#### Scenario: Ordinary pen drag works after drawing

- **WHEN** the user finishes a Pen or Eraser session, exits drawing mode, and drags over reflowable text with a pen
- **THEN** selection feedback follows the drag through the parent-document input surface without pen pointer events or pointer capture in the section iframe
- **AND** no highlight is created and no selection bubble is shown during the drag
- **AND** the Copy/Define selection bubble appears once after release for an eligible selection
- **AND** Modu does not need to be restarted

#### Scenario: Pen selection commits only through the parent-document path

- **WHEN** a pen drag updates the section selection and releases
- **THEN** the selection commits at most once on release using the existing dedup and payload rules
- **AND** iframe selectionchange observation does not create an early or duplicate commit during the drag
- **AND** starting a new pen drag dismisses an earlier selection bubble and does not commit until the new drag releases

#### Scenario: Pen selection cancellation discards the unfinished drag

- **WHEN** a pen selection drag is cancelled by pointercancel or lost pointer capture
- **THEN** the pending drag state is cleared and no selection is committed
- **AND** trailing events from that cancelled gesture are ignored until a new selection gesture starts

#### Scenario: Selection across page or column turns and section changes follows existing rules

- **WHEN** a pen selection drag crosses a same-section page or column turn or auto-pan, or the section unloads or is replaced before release
- **THEN** same-section turns preserve the drag and commit once on release
- **AND** section unload, replacement, or invalidation cancels the drag without a cross-section commit

#### Scenario: Touch and keyboard selection behavior remains available

- **WHEN** the user selects reflowable text with touch handles, touch dragging, or keyboard selection keys while the parent-document input surface is active
- **THEN** touch settle, keyboard modifier release, focus-transfer preservation, and real-deactivation cancellation behavior continue to follow the existing selection lifecycle

#### Scenario: Selection focus transfer from reader UI remains safe

- **WHEN** focus is on a toolbar or annotation panel control and the user performs the first pen or mouse drag selection in reflowable text
- **THEN** focus movement into the reading surface does not cancel the gesture
- **AND** the gesture settles and commits once without requiring a second drag

## MODIFIED Requirements

### Requirement: Selection lifecycle parity between attached and injected iframe paths

The parent-document reflow selection path SHALL be the sole pointer-driven selection commit owner for reflowable content; attached iframe listeners and the fallback injected script SHALL NOT handle reflow pointer gestures, and where still used for non-reflow/fallback contexts SHALL apply the same gesture, settle, cancel, and one-shot rules, including touch settle, compatibility mouse-event handling, keyboard modifiers, and unload/navigation cancel. During an external parent-document pointer gesture the iframe observer SHALL suppress automatic pointer-selection commits while retaining keyboard selection and non-gesture selectionchange synchronization. All paths SHALL carry a required non-negative integer `sectionIndex` in the in-memory payload (missing/invalid rejects payload creation) and deduplicate using explicit section index, CFI, and text.

#### Scenario: Fallback injected path matches gesture lifecycle

- **WHEN** a reflow selection is handled by the parent-document input path or by a fallback injected script in a non-reflow/fallback context and the user performs mouse, pen, touch, or keyboard selection
- **THEN** the same deferral, settle, cancel, and single-commit behavior applies
- **AND** reflow pointer gestures are not handled by attached or injected iframe pointer listeners
- **AND** during a parent-document pointer drag the iframe observer does not auto-commit or schedule a duplicate selection capture
- **AND** selection UI/popovers are not shown or cleared mid-drag

#### Scenario: Repeated text in another location is not deduplicated

- **WHEN** the user commits a selection with some text and later commits identical text at a different CFI or section
- **THEN** the dedup key includes the explicit section index, CFI, and text and treats the later selection as a new commit
- **AND** no path suppresses the later message merely because the text string matches, and both paths carry the section index in the internal selection payload

#### Scenario: Missing or invalid section index is rejected

- **WHEN** a selection payload would be created without a finite non-negative integer `sectionIndex`
- **THEN** payload creation fails or skips the selection rather than producing an identity-less selection
- **AND** no dedup key or action guesses the section by parsing CFI text

### Requirement: Focus transfer into the section iframe preserves selection gestures

Moving focus from parent reader UI into the section text surface, including an iframe nested in shadow-root hosts, SHALL NOT be treated as owner-window deactivation or cancel any active mouse, pen, or touch selection gesture. Focus handoff from the parent-document reflow input surface through runtime hooks SHALL preserve the active gesture and settle/commit once on its normal path. The parent-document selection path, and attached/fallback injected paths only where still used for non-reflow/legacy contexts, SHALL apply the same rule.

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

- **WHEN** a section uses the fallback injected selection script in a non-reflow/legacy context and focus moves from parent UI into a shadow-root-hosted iframe without real application deactivation
- **THEN** the fallback path does not treat that focus transfer as a cancellation
- **AND** its mouse, pen, touch, and keyboard selection behavior remains consistent with the attached iframe path

#### Scenario: Fallback path handles a missing frameElement

- **WHEN** a section uses the fallback injected selection script in a non-reflow/legacy context, `window.frameElement` is unavailable, the reader page is not hidden, and the iframe document reports focus during a parent window blur
- **THEN** the fallback path does not require `frameElement` to recognize that focus moved into the section
- **AND** the active selection gesture is not cancelled and settles normally

#### Scenario: Fallback path receives parent document blur events

- **WHEN** a section uses the fallback injected selection script in a non-reflow/legacy context and the parent document dispatches a deactivation blur event rather than only a parent-window blur
- **THEN** the fallback path observes the same parent document blur coverage as the attached iframe path
- **AND** applies the same focus-transfer preservation and real-deactivation cancellation rules
