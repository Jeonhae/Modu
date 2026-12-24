# Spec Delta

## ADDED Requirements

### Requirement: Annotation tool icon cursors on book content

The book content area SHALL show the active annotation tool's icon cursor instead of the hover-target cursor while a tool is active: Pen, Eraser, and Highlight where available, and PDF Text in PDFs. Reflowable content (including RSS), PDF, and comic content SHALL use the same icon set with native fallbacks (`crosshair`, `text`, or `copy`). Reader chrome, panels, popovers, scrollbars, and space outside content SHALL keep normal cursors, and inactive-tool hover cursors SHALL remain unchanged.

#### Scenario: Reflowable tool cursor overrides hover targets

- **WHEN** Pen, Eraser, or Highlighter is active in a reflowable book or RSS article and the pointer moves over text, a link, an existing highlight, or blank page content
- **THEN** the content area shows that tool's icon cursor rather than the text, pointer, or default hover-target cursor
- **AND** moving onto reader chrome, the annotation panel, a popover, or a scrollbar shows the normal cursor for that element
- **AND** closing the annotation panel while the tool remains active keeps the tool icon cursor

#### Scenario: PDF tools show their icon cursors over the page

- **WHEN** Pen, Eraser, Highlight, or Text is active in a PDF and the pointer moves over a PDF page
- **THEN** the page shows the matching Pen, Eraser, Highlight, or Text note icon cursor over the entire page surface, including over page text while PDF Highlight remains a text-selection tool (the link layer is disabled while any annotation tool is active)
- **AND** the area outside the PDF page, the toolbar, the annotation panel, the note editor panel (`default`) with its textarea (`text`) and Cancel/Save buttons (`pointer`), existing text-note markers (`pointer`), and other chrome keep their normal cursors

#### Scenario: Comic tools show their icon cursors over comic pages

- **WHEN** Pen or Eraser is active in a CBZ/CBR comic and the pointer moves over a comic page in paged or continuous scroll display
- **THEN** the comic page shows the matching Pen or Eraser icon cursor
- **AND** space outside the comic page (including blank scroll-viewport space beyond the pages) and all reader chrome keep their normal cursors
- **AND** unloaded comic page placeholders and failed-page retry controls keep their normal cursors

#### Scenario: Inactive tools leave existing cursors unchanged

- **WHEN** no annotation tool is active and the pointer moves over a link, selectable text, or blank content in a reflowable book, PDF, or comic
- **THEN** the existing pointer, text, or default cursor behavior is unchanged

#### Scenario: Native keyword fallback backs each icon cursor

- **WHEN** an icon cursor cannot be displayed as an image cursor
- **THEN** Pen and Eraser fall back to `crosshair`, Highlight falls back to `text`, and PDF Text falls back to `copy`

### Requirement: Annotation tool cursor hotspots align with their action points

Each annotation tool icon cursor's hotspot SHALL coincide with that tool's action point: the Pen tip, Eraser leading corner, Highlight working edge, or PDF Text note anchor.

#### Scenario: Tool icon hotspots align with their action points

- **WHEN** an annotation tool is active and the pointer rests at the icon cursor's hotspot
- **THEN** the cursor's visual anchor coincides with the point where the tool draws, erases, selects, or places a note
- **AND** nudging icon geometry does not change the action point relative to the hotspot

### Requirement: Annotation tool cursor restoration and surface lifecycle

Switching tools SHALL replace the content cursor with the newly active tool's icon cursor immediately. Exiting the active tool SHALL restore the pre-existing content cursors, including PDF text and link cursors and comic page inline cursors, without leaving a tool icon behind. Newly loaded sections, PDF pages, or comic pages while a tool is active SHALL receive that active tool cursor, and evicted or unloaded comic pages SHALL not retain or corrupt inline cursor styles.

#### Scenario: Switching tools replaces the cursor without a stale icon

- **WHEN** the active annotation tool changes from Pen to Eraser, from Pen or Eraser to Highlight or Text, from Highlight to Text or from Text to Highlight, or from Highlight or Text to Pen or Eraser
- **THEN** the content cursor immediately becomes the newly active tool's icon cursor
- **AND** the previous tool's icon cursor is not left on the annotation layer, page containers, text layers, note controls/markers, the PDF page-container Highlight attribute or custom property, or comic pages

#### Scenario: Exiting the tool restores pre-existing cursors

- **WHEN** an annotation tool exits to no active tool
- **THEN** reflowable content returns to pointer, text, or default hover cursors, PDF text spans and links return to their text and pointer cursors with no page-wide highlight cursor remaining, and comic pages regain their pre-existing inline cursor values and priorities
- **AND** no tool icon cursor remains visible on book content

#### Scenario: Reflow sections loaded while a tool is active receive its cursor

- **WHEN** Pen, Eraser, or Highlighter is active and a reflowable section loads or is replaced, including across loading/error state changes
- **THEN** the reflow input surface keeps the active tool's icon cursor rather than reverting to a hover-target or default cursor
- **AND** switching tools or exiting the tool updates or restores the cursor without leaving a stale icon

#### Scenario: PDF pages mounted while a tool is active receive its cursor

- **WHEN** Pen, Eraser, Highlight, or Text is active and a PDF page mounts or scrolls into view from virtualization
- **THEN** that page surface shows the active tool's icon cursor
- **AND** switching or exiting the tool updates or restores every mounted PDF page surface without leaving a stale icon

#### Scenario: Comic pages loaded while a tool is active receive its cursor

- **WHEN** Pen or Eraser is active and a new comic page loads, scrolls into the active surface, or reopens after eviction
- **THEN** that comic page receives the current active tool's icon cursor
- **AND** a comic page evicted or unloaded from the active surface has its original cursor restored, including its persistent page placeholder and any detached image element, and does not leak the tool cursor onto other pages
- **AND** an unloaded page placeholder or failed-page retry control does not receive the tool cursor, reopening the page after eviction reapplies the active tool cursor, and tearing down the comic strip/session restores all tracked cursors

#### Scenario: Repeated comic tool switches preserve the original cursor

- **WHEN** a comic page has a pre-existing inline cursor value before Pen is activated and the user switches among Pen and Eraser several times before exiting to no active tool
- **THEN** the final exit restores the original cursor value and priority rather than a previously written Pen or Eraser cursor
- **AND** a page or image with no pre-existing inline cursor returns to not carrying an inline cursor override
