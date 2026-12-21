# Reader Annotations

The reader's annotation controls let a person switch between marking tools and normal reading without conflating tool activation, panel visibility, and transient overlays.

## Language

**Active annotation tool**:
The single annotation tool currently selected in the reader (`Pen`, `Eraser`, `Highlight`, `Text`, or none). When none is active, normal reading and selection gestures apply.
_Avoid_: active mode, drawing mode

**Drawing mode**:
The reader state entered only by **Pen** or **Eraser**, in which text selection, tap-to-turn, and swipe-to-turn are suppressed.
_Avoid_: annotation mode, pen mode

**Annotation settings panel**:
The reader's non-modal dialog containing the **Mode**, **Color**, **Thickness**, **History**, and fixed-layout **Page** groups and the close control.
_Avoid_: Pen panel, Pen settings, annotation toolbar

**Annotation tool control**:
The primary reader top-bar control that toggles the **Active annotation tool** on or off and is named for that tool (`Pen tool`, `Eraser tool`, `Highlight tool`, `Text tool`).
_Avoid_: Pen button, tool mode button

**Annotation settings control**:
The reader top-bar disclosure control named `Annotation settings` that opens or closes the **Annotation settings panel** without changing the **Active annotation tool**.
_Avoid_: Pen settings button, settings toggle

**More menu**:
The transient reader top-bar overflow menu. Its `Annotation settings` item (accessible name `Open annotation settings`) toggles the **Annotation settings panel** without changing the **Active annotation tool**; choosing a **Reader panel** or reader-mode item (Immersion Reading, Speed Read, Present) closes the panel and clears the tool, while Fullscreen and Print leave annotation state unchanged.
_Avoid_: mobile menu panel

**Reader panel**:
A mutually exclusive side panel opened from the reader top bar (Contents, Search, Settings, Bookmarks, Info). Opening one closes the **Annotation settings panel** and clears the **Active annotation tool**.
_Avoid_: active panel, overlay
