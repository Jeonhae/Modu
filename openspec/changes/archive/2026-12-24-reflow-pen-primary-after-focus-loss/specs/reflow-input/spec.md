# Spec Delta

## ADDED Requirements

### Requirement: Reflow pointer router accepts an idle non-primary pen pointer
When idle (no active pointer, no multi-touch, and the same `pointerId` not already tracked), the reflow pointer router SHALL accept a `pen` pointerdown with `button` 0 even when the browser reports `isPrimary: false`, and SHALL carry `isPrimary: true` on every down, move, up, or cancel input it emits for that gesture. Mouse, touch, and unknown non-pen acceptance, secondary buttons, and additional pointers while a gesture is active SHALL remain unchanged.

#### Scenario: Pen stays usable after Alt+Tab focus return
- **WHEN** the reader window loses focus while a pen is hovering, focus returns, and the first subsequent reflow pen contact arrives with `pointerType: "pen"`, `isPrimary: false`, `button: 0`, and an idle router
- **THEN** the router accepts the pointer as its single active pointer
- **AND** with Pen or Eraser active the gesture draws or erases normally, with the Highlight tool active it highlights normally, and with no tool active ordinary selection and page interaction work normally
- **AND** every down, move, up, or cancel input emitted for the accepted gesture carries `isPrimary: true`
- **AND** later pen gestures continue to work without leaving the reader or restarting the app

#### Scenario: Another non-touch pointer while a gesture is active remains ignored
- **WHEN** a reflow gesture is active and another non-touch pointerdown arrives (for example a mouse or pen pointerdown, including a pen reported with `isPrimary: false`)
- **THEN** the additional pointer does not draw, erase, highlight, or start another selection
- **AND** the active gesture continues under the existing capture and cancellation lifecycle
- **AND** touch pointers still follow the existing second-touch cancellation and multi-touch arbitration rules

#### Scenario: Secondary pen buttons, mouse, unknown, and touch remain unchanged
- **WHEN** a pen event reports a secondary button such as `button: 2`, a mouse pointerdown arrives with `isPrimary: false`, an unknown/non-pen non-touch pointerdown arrives with `isPrimary: false`, or a normal mouse or touch gesture is used in reflow content
- **THEN** secondary pen buttons and non-primary mouse/unknown non-touch pointerdowns are still rejected
- **AND** primary mouse gestures and single/multi-touch reflow behavior remain governed by the existing reflow input requirements

### Requirement: Reflow selection handles accept an idle non-primary pen pointer
When no selection-handle drag is active, the reflow selection-handle layer SHALL accept a `pen` handle pointerdown with `button` 0 even when the browser reports `isPrimary: false`, while keeping its single-drag slot, `isPrimary === false` rejection for mouse, touch, and unknown pointer types, secondary-button rejection, and pointerId matching for move, up, cancel, and lost capture.

#### Scenario: Pen drags a visible touch-origin selection handle after Alt+Tab focus return
- **WHEN** focus loss and return occur while a pen is hovering, and at the time of pen contact a reflow selection created by touch long-press has visible selection handles (re-shown or recreated with touch if the focus loss hid them; reflow mode shows handles only for touch-origin selections or handle drags), and the pen touches a handle with `pointerType: "pen"`, `isPrimary: false`, `button: 0`, and no handle drag active
- **THEN** the selection handle starts its drag, and its move, up, cancel, and lost capture events are matched by pointerId as before
- **AND** no selection commit occurs during the drag, and after release exactly one commit occurs through the existing non-touch handle-drag commit path rather than the touch settle interval

#### Scenario: Mouse, touch, and unknown pointer handle input remains unchanged
- **WHEN** a selection-handle pointerdown arrives from a mouse, touch, or unknown pointer type with `isPrimary: false`, or with a secondary button
- **THEN** the handle drag does not start
- **AND** primary mouse, touch, and unknown handle pointerdowns continue to start handle drags under the existing handle rules

## MODIFIED Requirements

### Requirement: Reflow touch selection and handle parity

Touch selection in reflowable text SHALL support long-press word selection, draggable selection boundary handles (native when operable with programmatic selection on the target WebView, otherwise reader-provided handles), handle-drag updates that settle without mid-drag commits, compatibility mouse-event suppression, and cancellation semantics matching the existing touch selection lifecycle.

#### Scenario: Touch long-press creates a selection without committing mid-gesture

- **WHEN** the user long-presses reflowable text with touch while the reflow input surface owns input
- **THEN** a word selection is established and touch selection context begins
- **AND** no highlight or selection bubble commits while the selection is still changing
- **AND** one commit occurs after the selection settles

#### Scenario: Draggable selection boundary handles adjust and settle once

- **WHEN** a touch selection is active and the user drags a selection boundary handle with touch
- **THEN** the selection range follows the handle until the drag stops
- **AND** one final commit occurs after the touch settle interval
- **AND** compatibility mouse events after the touch drag do not bypass touch settle

#### Scenario: Touch scroll or multi-touch cancellation does not create a selection

- **WHEN** a touch sequence pans, scrolls, turns the page, or becomes multi-touch without forming a non-collapsed selection
- **THEN** it is not classified as a long-press selection gesture
- **AND** an older selection is not re-committed by the touch settle timer

#### Scenario: Reader-provided handles route drags and reposition

- **WHEN** reader-provided selection handles are shown in the runtime-managed main-document shadow content layer above the input surface and below parent selection popovers, and the user drags a handle or zoom, scroll, page turn, or section replacement changes layout
- **THEN** the runtime selection-handle layer receives and captures the handle drag above the input surface before content gestures, updates the selection range without starting new ink or selection, and settles once
- **AND** handle positions recompute from the range through runtime mapping and remain above content and below parent selection popovers
