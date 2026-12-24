# reflow-input Specification

## Purpose
Defines how the reflowable reader owns pointer input in the parent document, maps coordinates into the current Foliate section view, routes gestures to ink, selection, activation, and navigation behaviors, and protects pen input from iframe pointer-routing failures.

## Requirements

### Requirement: Parent-document reflow pointer input ownership

Reflowable reader content SHALL handle pen, mouse, and touch pointer gestures on a parent-document input surface rather than through pointer listeners or pointer capture inside section iframes. Pen pointer events SHALL NOT be delivered to section iframes for drawing, erasing, highlighting, or text selection. The surface SHALL route gestures by active tool and pointer type to ink, text selection, activation, or reading interactions while preserving mouse and touch behavior.

#### Scenario: Pen ink stays in the parent document

- **WHEN** reflowable content has Pen or Eraser active and the user drags with a pen
- **THEN** stroke preview, erasing, and commit occur through the parent-document input surface
- **AND** the section iframe receives no pen pointerdown, pointermove, or pointerup events and no iframe `setPointerCapture`

#### Scenario: Pen Highlighter stays in the parent document

- **WHEN** reflowable content has Highlighter active and the user selects text with a pen
- **THEN** the selection is resolved through the parent-document input surface
- **AND** the section iframe receives no pen pointer events or iframe pointer capture
- **AND** the existing direct highlight creation flow runs

#### Scenario: Pen ordinary selection stays in the parent document

- **WHEN** reflowable content has no annotation tool active and the user drags over text with a pen
- **THEN** the selection is resolved through the parent-document input surface
- **AND** the section iframe receives no pen pointer events or iframe pointer capture
- **AND** the existing Copy/Define selection bubble flow runs

#### Scenario: Repeated pen use and tool switching remain functional

- **WHEN** the user uses a pen for drawing, erasing, highlighting, and ordinary selection and switches among tools over an extended session
- **THEN** each reflow pen interaction remains responsive without restarting Modu or changing Wacom/Windows Ink settings

### Requirement: Reflow coordinate mapping

The parent-document input surface SHALL map pointer coordinates to the current active section content using reader-runtime-provided content viewport geometry, including content hosted in closed shadow roots, accounting for flow, viewport geometry, zoom scale, pan, scroll, layout transforms, section replacement, and display scaling. Mapping SHALL resolve interactive targets inside the section document without changing stored ink anchors or selection coordinates.

#### Scenario: Paged and scroll modes map to the current section

- **WHEN** the user interacts with a reflowable book in Paged or Scroll flow
- **THEN** the pointer maps to the active section iframe and to the correct section-local position
- **AND** ink strokes and text selections land at the same content position as before the input path change

#### Scenario: Closed-shadow-root content maps without parent DOM access

- **WHEN** the active section iframe is hosted inside Foliate closed shadow roots and `window.frameElement` is unavailable
- **THEN** coordinate mapping and section-local target resolution use reader-runtime-provided content geometry
- **AND** strokes, erasing, selection carets, and popover anchors remain aligned with the content

#### Scenario: Zoom and pan geometry remain aligned

- **WHEN** reflow content is zoomed, panned, scrolled, or transformed by the reader stage
- **THEN** pointer mapping accounts for the current transform
- **AND** strokes, erasing, selection carets, and popover anchors remain aligned with the content

#### Scenario: Section replacement and blank areas resolve safely

- **WHEN** the active section unloads or is replaced, or the pointer is over a page margin or blank area
- **THEN** input resolves against the current section or treats the point as a non-text/non-target area
- **AND** no ink or selection is accidentally committed to a stale or different section

### Requirement: Reflow pointer capture and cancellation lifecycle

For ink and selection, reflow gestures SHALL use one active drawing or selection pointer captured on the parent-document input surface; additional pointers SHALL NOT draw or select, and secondary pen/mouse buttons SHALL NOT start input. Pointer cancellation, lost capture, true focus loss, page/section change, layout/zoom invalidation, tool change, or unmount SHALL end the gesture without committing; transient leave/out during captured pen SHALL NOT cancel.

#### Scenario: Pointer cancellation and capture loss discard unfinished input

- **WHEN** the active pointer is cancelled or loses capture during reflow drawing, erasing, or selection
- **THEN** the unfinished gesture ends without committing a partial stroke or stale selection
- **AND** late events from that cancelled pointer do not affect a later gesture

#### Scenario: Focus loss and visibility changes cancel safely

- **WHEN** the window or application truly loses focus or the page becomes hidden during a reflow gesture
- **THEN** the gesture ends without committing unfinished ink or selection state
- **AND** the next gesture starts cleanly

#### Scenario: Navigation, layout, and tool changes cancel in-flight gestures

- **WHEN** the page turns, the section unloads or is replaced, layout or zoom changes, or the active tool changes while a reflow gesture is in progress
- **THEN** the unfinished stroke or selection gesture is discarded without a partial commit

#### Scenario: Transient leave during captured pen input does not cancel

- **WHEN** a pen gesture is captured on the parent-document input surface and transient pointerout or pointerleave events occur while contact continues
- **THEN** the stroke, eraser, or selection gesture continues
- **AND** the pen remains usable for subsequent gestures

#### Scenario: Additional pointer is not drawing input

- **WHEN** a second pointer touches while a reflow drawing or erasing gesture is active
- **THEN** the second pointer does not draw or erase
- **AND** the active single-pointer rule and pointer cancellation behavior are preserved

### Requirement: Multi-touch gesture pointer tracking

The reflow pointer router SHALL track all active touch pointers for multi-touch classification, cancellation, and pinch/swipe transitions even though only one pointer may draw or select. A second touch SHALL cancel an unfinished single-pointer ink or selection gesture without committing, then allow the multi-touch gesture to proceed; pointer cancellation and capture cleanup SHALL apply to all tracked pointers.

#### Scenario: Second touch cancels an unfinished gesture and starts multi-touch classification

- **WHEN** one finger is drawing or selecting in reflow content and a second finger touches
- **THEN** the unfinished single-pointer stroke or selection is discarded without committing
- **AND** the pointer router tracks both touch pointers and proceeds with pinch/multi-touch gesture classification

#### Scenario: Multi-touch scrolling does not create selection or ink

- **WHEN** the user performs a two-finger scroll or pinch on reflow content
- **THEN** no ink stroke or text selection is committed by the multi-touch gesture
- **AND** all tracked touch pointer capture is cleaned up when the gesture ends or is cancelled

### Requirement: Single reflow touch gesture arbitration

Reflow touch input SHALL be arbitrated by one pointer-based gesture owner for the active input surface, with browser touch-action suppressed on that surface so native scroll/zoom does not compete. Duplicate touch listeners on reflow reader/iframe paths SHALL NOT run concurrently. The owner SHALL classify tap/double-tap, swipe page turn, pinch/double-tap zoom, scroll panning, multi-touch cancellation, long-press selection, and text selection before effects run.

#### Scenario: Swipe and pinch are not misclassified as selection

- **WHEN** a touch starts on reflow text and moves beyond the swipe threshold or becomes a two-finger pinch
- **THEN** the page-turn or zoom gesture runs through the single touch arbiter
- **AND** no ink stroke, long-press gesture, or selection commit is produced from that touch

#### Scenario: Long-press selection does not trigger page turn or zoom

- **WHEN** the user long-presses still reflow text with one touch
- **THEN** word selection begins under the touch selection lifecycle
- **AND** no swipe page turn, zoom, or ink stroke starts from that touch

#### Scenario: Duplicate touch handlers do not run for reflow

- **WHEN** a touch interaction occurs on the reflow input surface
- **THEN** the reflow input surface pointer router classifies the gesture
- **AND** reflow-path ReaderViewport or paginator iframe touch listeners do not also handle the same gesture

#### Scenario: Paged, Scroll, zoom, and tool modes use the same touch arbiter

- **WHEN** a touch gesture starts in Paged 100%/zoomed, Scroll 100%/zoomed, Pen/Eraser, Highlighter, or ordinary selection states
- **THEN** the surface uses effective touch-action suppression and the pointer router classifies the gesture before effects run
- **AND** browser native scroll or zoom does not take over the gesture ahead of router classification

#### Scenario: Paged touch drag uses page-turn or pan behavior

- **WHEN** a single-finger touch drags in Paged 100% or Paged zoomed mode
- **THEN** Paged 100% follows the existing swipe page-turn behavior and zoomed Paged pans the stage according to its existing bounds behavior
- **AND** it does not run Scroll-mode vertical pointer-scroll momentum or section-transition handoff

#### Scenario: Scroll-mode scrolling continues with pointer-driven pan and momentum

- **WHEN** the user performs a single-finger touch drag in Scroll mode at 100% or zoomed scale
- **THEN** the runtime bridge scrolls/pans with progression, bounds clamping, section-transition handoff where applicable, momentum, and scrollbar/progress synchronization
- **AND** no ink stroke or long-press selection is committed from that scroll gesture

#### Scenario: Scroll-intent pointer cancellation does not commit

- **WHEN** a scroll-intent touch pointer is cancelled (including in any spike-validated native-scroll path)
- **THEN** no ink stroke or selection is committed
- **AND** pending pointer/gesture state and capture are cleared for the next gesture

### Requirement: Pointer-driven Scroll momentum lifecycle

Pointer-driven Scroll momentum SHALL be cancellable runtime state. New pointerdown, wheel/keyboard navigation, scrollbar drag, page/section/flow/zoom change, panel/popover opening, true window deactivation, or unmount SHALL immediately cancel momentum and its animation frame. Scrollbar dragging and pointer scroll/momentum SHALL be mutually exclusive; external scroll changes SHALL cancel momentum; progress/relocate/scrollbar updates SHALL be rAF-coalesced.

#### Scenario: New input or external scroll cancels momentum

- **WHEN** pointer-driven momentum is active and a new pointerdown, wheel/keyboard navigation, scrollbar thumb drag, or external scroll occurs
- **THEN** pending momentum and its animation frame are cancelled immediately
- **AND** the new interaction takes over without a jump or competing scroll updates

#### Scenario: Navigation, layout, panel, and deactivation changes cancel momentum

- **WHEN** the page or section changes, flow/zoom changes, a panel or popover opens, the window truly deactivates, or the reader unmounts during momentum
- **THEN** momentum and its animation frame are cancelled
- **AND** no stale progress or scroll update is applied after the transition

#### Scenario: Momentum progress updates are animation-frame coalesced

- **WHEN** momentum scrolls continuously through Scroll mode
- **THEN** reading progress, relocate, and scrollbar synchronization update at most once per animation frame
- **AND** the final scroll position, section handoff, and reading location remain correct when momentum ends or is cancelled

### Requirement: Reflow reading gesture parity

While the reflow input surface owns reflow content input, existing reading gestures SHALL remain available: tap-to-toggle chrome, double/triple-click word and paragraph selection, text-selection drag, wheel and stage pan, scroll-mode scrolling with progression and momentum, swipe page turn, pinch and double-tap zoom, multi-touch cancellation, keyboard selection, and focus navigation.

#### Scenario: Wheel and scroll input remain intact

- **WHEN** the user scrolls with a wheel or touch drag in Paged or Scroll flow
- **THEN** stage pan, content scrolling, progress updates, momentum, and layout overlays continue to follow the existing behavior

#### Scenario: Touch page and zoom gestures remain intact

- **WHEN** the user performs swipe page turn, pinch zoom, double-tap zoom, or a multi-touch gesture in reflow content
- **THEN** the existing gestures run through the shared input surface without requiring iframe pointer input
- **AND** an in-progress single-pointer gesture is cancelled without committing ink or selection

#### Scenario: Keyboard selection and focus navigation remain available

- **WHEN** the user moves keyboard focus into the reflow text and selects with Shift and movement keys, Ctrl+A, or other keyboard selection gestures
- **THEN** focus, selection updates, and settled commit behavior remain available
- **AND** pointer capture state from a previous gesture does not block keyboard interaction

### Requirement: Reflow interactive affordance activation

The reflow input surface SHALL activate links, buttons, footnotes, existing highlights, and viewport taps through reader-runtime or shared activation hooks, including overlayer hit-testing with section-local coordinates for highlights whose overlay is pointer-transparent. Right-click context menus and double-click/tap suppression SHALL remain effective on the active input surface without starting ink or text selection.

#### Scenario: Links, buttons, and footnotes remain activatable

- **WHEN** the user clicks, taps, or uses a pen on a link, button, or footnote reference in reflow content
- **THEN** the existing activation, focus, or footnote behavior runs
- **AND** no ink stroke or new text selection starts from the same gesture

#### Scenario: Viewport tap toggles chrome without starting input

- **WHEN** the user primarily clicks or taps a non-target area of reflow content without dragging
- **THEN** the existing viewport tap/chrome toggle behavior runs according to reader UI state
- **AND** no ink stroke or new text selection starts from that tap

#### Scenario: Existing highlight activation and drag distinction remain intact

- **WHEN** the user primarily clicks or taps an existing reflow highlight without dragging, or drags across it while selecting
- **THEN** a click/tap opens the existing HighlightPopover through overlayer hit-testing
- **AND** a drag does not open the popover and follows the active selection/highlight flow

#### Scenario: Context menus remain suppressed

- **WHEN** the user right-clicks reflowable text or an existing highlight while the reflow input surface owns input
- **THEN** no native context menu and no HighlightPopover appear
- **AND** no ink or selection gesture starts from that secondary click

### Requirement: Reflow scrollbar and pan-scrollbar parity

Content scrollbars and paged zoom pan scrollbars SHALL remain visible, draggable, and able to reach content extents while the reflow input surface owns content input. The surface SHALL be layered below or excluded from native scrollbar/pan-scrollbar regions so it never covers or steals scrollbar pointer drags, preserving native scrollbar controls instead of reimplementing scrollbar dragging. Scrollbar behavior SHALL remain consistent with existing reader-viewport requirements.

#### Scenario: Scroll-mode content scrollbar remains draggable

- **WHEN** reflowable content overflows in Scroll mode and the user drags the content scrollbar thumb
- **THEN** the content scrolls to the requested position and reading progress updates
- **AND** the drag does not start ink or text selection

#### Scenario: Paged zoom pan scrollbars remain draggable

- **WHEN** Paged reflow content is zoomed and a pan scrollbar is visible and the user drags it
- **THEN** the stage pans according to the existing pan-scrollbar behavior
- **AND** the input surface does not intercept the scrollbar drag

#### Scenario: Scrollbar visibility changes update surface ordering or exclusions

- **WHEN** a content or pan scrollbar appears or disappears due to flow, zoom, or overflow changes
- **THEN** the reflow input surface remains below or excludes the updated scrollbar regions
- **AND** an appearing bar is draggable while a hidden bar's region returns to content input

#### Scenario: Edge content interactions do not cover active scrollbars

- **WHEN** the pointer is over an active scrollbar or pan-scrollbar region near the content edge
- **THEN** scrollbar interaction takes precedence over ink or selection input
- **AND** where no scrollbar is present, edge content remains interactive

### Requirement: Reflow hover cursor and cursor auto-hide parity

The reflow input surface SHALL maintain hover cursor and cursor auto-hide behavior equivalent to reader content: pointer cursor over links/buttons, text cursor in text-selection contexts, active tool cursor for Pen/Eraser/Highlighter, and cursor auto-hide state matching reader settings. Cursor state SHALL update on hover target changes, tool/flow changes, and surface state changes without requiring iframe pointer events.

#### Scenario: Hover targets update the surface cursor

- **WHEN** the pointer moves over a link or button, over selectable text in selection mode, or over content with Pen/Eraser/Highlighter active
- **THEN** the reflow input surface shows pointer, text, or the active tool cursor respectively
- **AND** moving away restores the appropriate cursor state

#### Scenario: Cursor auto-hide remains consistent

- **WHEN** the reader's cursor auto-hide setting is enabled and the user moves or rests the pointer over reflow content
- **THEN** the surface cursor follows the same auto-hide/show timing and restoration behavior as reader content
- **AND** tool, flow, or loading/error state changes do not leave a stale hidden cursor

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

### Requirement: Reflow focus and keyboard handoff

The reflow input surface SHALL hand off pointerdown focus for text, links, buttons, and editable targets to section content through runtime hooks without stealing focus from visible reader panels/popovers or cancelling the active gesture. Keyboard selection, scrolling, and shortcuts SHALL continue through existing section/engine paths; focus-transfer blur SHALL NOT cancel, while true window/application deactivation SHALL cancel.

#### Scenario: Pointer interaction focus handoff does not cancel the gesture

- **WHEN** focus is on a toolbar or panel control and the user starts a pointer selection or activates a link/button in reflow content
- **THEN** focus moves to the corresponding section content or target as needed
- **AND** the active gesture or activation is not cancelled and settles or acts once

#### Scenario: Reader panels and popovers keep focus

- **WHEN** the user clicks or taps the annotation panel, selection popover, dictionary, footnote, or another control above the input surface
- **THEN** focus stays with that UI
- **AND** no ink or content selection gesture starts behind it

#### Scenario: Keyboard selection, shortcuts, and deactivation remain intact

- **WHEN** focus is in section content and the user uses Shift and movement keys, Ctrl+A, scrolling keys, or reader shortcuts, or when the window truly loses focus mid-gesture
- **THEN** existing keyboard selection/scrolling/shortcut behavior remains available
- **AND** true window/application deactivation still cancels the active gesture without committing stale state

### Requirement: Reflow input layering and UI exclusion

The reflow input surface SHALL sit above Foliate content and below reader chrome, navigation controls, annotation panels, selection popovers, dictionary views, and footnote UI so those higher layers receive pointer input normally. It SHALL be excluded from tab order and the accessibility tree, and SHALL be inactive while loading or showing a load error.

#### Scenario: Chrome and overlays remain clickable

- **WHEN** the reader toolbar, navigation controls, annotation panel, selection popover, dictionary view, or footnote UI is visible and the user clicks or taps it
- **THEN** that UI receives the interaction normally
- **AND** the interaction does not start ink or a new text selection behind the UI

#### Scenario: Loading and error states do not capture input

- **WHEN** the reflow content is loading or displaying a load error
- **THEN** the input surface does not capture pointer input
- **AND** the loading or error UI remains interactive

#### Scenario: Input surface does not alter tab or accessibility order

- **WHEN** the user navigates the reader with a keyboard or assistive technology
- **THEN** the input surface is not a tab stop and is hidden from accessibility semantics
- **AND** reader text, controls, and existing accessibility behavior remain reachable

### Requirement: Reflow input platform and format isolation

Parent-document reflow input SHALL apply only to reflowable reading content and SHALL NOT alter PDF annotation input, comic/fixed-layout input, persisted ink or selection formats, sync protocols, or Wacom and Windows Ink settings. Section iframe DOM, CSS isolation, and keyboard selection semantics SHALL remain intact.

#### Scenario: PDF and comic input remain unchanged

- **WHEN** the user draws or selects in a PDF or comic/fixed-layout reader
- **THEN** its existing annotation input path and behavior remain in effect

#### Scenario: Persisted data and sync remain unchanged

- **WHEN** a stroke or selection is created through the reflow input surface
- **THEN** it uses the existing ink anchor and selection payload formats
- **AND** no sync protocol, storage schema, or annotation format migration is required

#### Scenario: Platform pen settings are not required to change

- **WHEN** a Wacom pen operates with Windows Ink enabled in its default configuration
- **THEN** reflow pen input uses the parent-document surface without requiring the user to disable Windows Ink or change driver settings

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
