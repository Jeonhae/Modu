# Annotate PDFs with Highlights and a Pen

Highlight text, draw with a pen and add notes on PDFs in Modu; this page shows which tools work on which platform and what reaches your Markdown export.

PDFs open in their own reader with the shared top-bar annotation controls. You can highlight text, draw freehand, place text notes on a page, and erase marks. Everything is stored on your device.

## How do I open the annotation tools?

Click **Annotation settings** in the reader top bar (the **Pen tool** button beside it toggles the active annotation tool directly). The annotation panel opens with groups for Mode, Color, Thickness, History and Page; close it with **Close annotation settings** without turning off your active tool. The old lower-right floating tools button is no longer used. On mobile, the More menu also has an **Open annotation settings** entry.

## What cursor shows the active PDF tool?

With Pen, Eraser, or Text active, the pointer over the page shows that tool's icon cursor; Highlight shows its icon over the page. The cursors use panel-aligned unfilled outline glyphs in ink and paper with a light halo behind the dark outline; Pen, Eraser, and Highlight also have a small lime action dot, while PDF Text is a plain ink/paper-only `T` with no lime or action dot. The old Eraser blocked cursor is replaced by the shared Eraser icon. Existing text-note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and its text field shows the text cursor. Reader chrome, panels, popovers, buttons, and space outside the page keep their normal cursors.

Each icon includes a native fallback if the image cursor cannot be drawn. Custom 32×32 cursors do not follow Windows pointer size, colour, or high-contrast pointer schemes, so they remain fixed at 32×32; the native fallback remains usable. There is no precise-crosshair preference.

## How do I highlight text in a PDF?

1. Open the PDF from your Library. If it is not there yet, see [library and import](library-and-import.md#add-books).
2. Click **Annotation settings**, then choose the Highlight tool in the Mode group.
3. Pick a colour from the six swatches: yellow, green, blue, red, orange or purple. Highlight keeps its own colour and does not change the pen colour.
4. Select text with the mouse or your finger. The highlight is saved when you finish the selection.
5. Choose another tool, click **Highlight tool** again in the top bar, or press `Escape` to close the panel and then `Escape` again to exit Highlight. Click **Close annotation settings** to close only the panel and keep Highlight active.

Selecting text with no tool active shows a small pop-up with Copy and Define only. It does not highlight. To highlight, use the Highlight tool as above. Define looks the word up in your dictionaries; see [dictionary](dictionary.md).

Highlights need text the PDF contains. Modu has no OCR, so on a scanned PDF without a text layer you cannot select text to highlight. The pen and text-note tools still work on such pages.

PDF highlights are kept per page and are not merged when they overlap, unlike highlights in EPUB and other reflowable books.

## How do I draw on a PDF with the pen?

1. Click **Pen tool** in the top bar to start drawing with Pen, or click **Annotation settings** and choose **Pen** in the Mode group. Open **Annotation settings** to change colour or width.
2. Pick a colour and width in the panel: **Thin**, **Medium** or **Thick**. New ink defaults to blue and medium; Pen and Text use the remembered ink colour across books and restarts, the pen stroke width is remembered too, and Highlight keeps its own colour. Width buttons are disabled while Highlight or Text is active. With no active tool, Color and Thickness are disabled until you choose a tool.
3. Drag on the page to draw. Release to finish the stroke.
4. Click **Pen tool** again to stop drawing, choose another tool, or use **Close annotation settings** to close only the panel; pressing `Escape`, Android back, or top-bar Back dismisses one layer at a time.

Only the primary mouse button or a single finger/stylus draws; right-click and pen barrel buttons do not create strokes. Drawing mode also suppresses the context menu and text selection, including the long-press menu on touch screens. A stroke is saved as soon as you lift the pointer. Strokes too short to be a line (about 2 px) are discarded. Pressure is ignored. Cancelling the pointer, leaving the surface, the window losing focus, or a page/layout/rotation/mode change during a stroke discards the unfinished stroke. A stroke stays on the page where it began.

New PDF ink is stored in normalised page coordinates so it follows zoom and rotation, including presentation modes. Older strokes that only have the legacy drawing points are still displayed and preserved, but they do not follow page rotation (best-effort legacy limitation). New builds render a new stroke once and older builds can still draw its legacy data.

Undo (`Ctrl/Cmd+Z`) and Redo (`Ctrl/Cmd+Shift+Z` or `Ctrl+Y`) work in the panel and from the keyboard when focus is not in a text field, including while focus is inside the PDF page. Session history covers drawn, erased and Ink-tab-deleted strokes for the current reading session and clears when the book closes.

## How do I add a note to a PDF?

There are two kinds of note.

**A text note on the page.**

1. Click **Annotation settings** and choose Text in the Mode group (its tooltip reads Add note).
2. Click the place on the page where the note should go.
3. Type in the box that opens, then click Save or press `Ctrl+Enter`. Cancel or `Esc` closes the box without saving. A note saved with no text is removed.
4. To edit it later, choose the Text tool and click the note again. Text notes use the remembered ink colour.

**A note on a highlight.**

1. Press `Ctrl+A` to open Annotations & Notes, or choose it from the More options menu.
2. Switch to the Highlights list, open the three-dot menu on the highlight, and choose Edit note.

You can also edit notes in the Workbench. See [workbench](workbench.md).

## How do I erase a mark?

Choose **Eraser** in the annotation panel's Mode group, then click a mark or drag across marks to remove several; eraser drags use pointer capture and continue across the surface. On PDFs the Eraser removes highlights, ink strokes and text notes. On reflowable books and RSS articles it removes touched ink strokes and touched text highlights and notes whole and immediately, without asking for confirmation. An attached note is removed with its highlight or note, duplicate text annotations saved at the exact same location are cleaned up too, and a matching open highlight pop-up or note editor closes without saving the draft or clearing the current text selection. Only ink erasing is recorded in session History, so Undo and Redo act on ink only and erased highlights and notes stay deleted. In CBZ/CBR comics the Eraser removes ink strokes only (whole strokes, never split) and never removes text highlights or notes; it erases only strokes on the page where the drag begins. You can also delete a highlight from its three-dot menu in the Annotations panel.

## Can I navigate while drawing?

Yes. The top bar stays visible while the annotation panel is open or any annotation tool is active, and the panel stays visible while open instead of auto-hiding. On PDFs and comics the panel's Page group Prev/Next controls and page indicator can turn pages without leaving drawing mode. Reflowable books keep the bottom progress bar visible during drawing mode, and the narrow-viewport bottom sheet leaves it reachable; keyboard navigation continues to work. Turning the page, loading a section, resizing/rotating the window, changing layout/zoom/flow or switching a comic between Paged and Scroll cancels any unfinished stroke.

## Which annotation tools work on which platform?

The four tools (Highlight, Pen, Text, Eraser) are in the desktop and Android apps. These PDF features are desktop only:

| Feature | Linux, macOS, Windows | Android |
| :--- | :--- | :--- |
| Highlight, Pen, Text and Eraser tools | Yes | Yes |
| Present (full-screen, one page at a time, `F5`) | Yes | No |
| Print (`Ctrl+P`) | Yes | No |
| Markdown export to a folder | Yes | No export folder; highlights reach your vault after a [sync](device-sync.md) to a desktop |

PDF highlights, strokes and notes sync between paired devices along with your other notes. See [device sync](device-sync.md).

Other PDF reader features, such as zoom from 25 to 500 percent, Continuous, Single and Facing layouts, Fit Page, Fit Width and rotation, are in [reading](reading.md#read-a-pdf).

## What is exported to Markdown?

Only text highlights and notes are written to your Markdown folder, one file per book, in the style you choose (Obsidian, Logseq, Minimalist or a custom template). Bookmarks and freehand ink are not exported; ink is never written as a `"Freehand annotation"` placeholder and is never exported as images. Setup is in [Markdown export](vault-sync.md).

For PDFs, read this before you rely on the export:

- Highlights are exported as quoted text. No page number is written for each mark. With the default Highlight Grouping setting (By Chapter), marks are grouped under a heading taken from the PDF's contents entry, or "Page N" when the PDF has none (from the source).
- A text note is stored with the same text as both its quote and its note, so from the source it is written twice: once as the quoted line and once as the note.
- Pen strokes (new page ink and legacy PDF drawings) are excluded from Markdown export.

Open your first export and check how your marks appear before you depend on it.

Modu does not write marks into the PDF file. The original file is unchanged, and Export on a book saves the original. Your marks stay in Modu and in the Markdown files. If you need a PDF that carries its annotations to another app, Modu does not make one.

## Can I annotate EPUB and other books too?

Yes. EPUB, MOBI, AZW, AZW3, FB2 and RSS articles support highlights in six colours, notes, bookmarks and freehand ink. Reflowable ink is anchored to text, content blocks or the section so it follows font, zoom, window and layout changes; strokes stay with the section where they were drawn. The same top-bar split annotation controls open the panel there, with Pen, Eraser, Highlight, colours, widths, Undo/Redo and **Close annotation settings** (Highlight is available on reflowable formats and PDFs; Text notes are PDF-only). RSS articles use the same ink flow and Ink tab as library books. CBZ/CBR comics also support freehand ink in both Paged and Scroll modes: strokes are anchored to their comic page image in normalized page coordinates, follow zoom, resize and Paged/Scroll changes without moving to another page, and are erased as whole strokes only. Pre-paginated (fixed-layout) EPUB is a known limitation and does not support page ink; it stays on the reflow path. PDF ink follows the canonical page and rotation rules above, while legacy PDF drawings remain best-effort under rotation. See [highlights and notes](highlights-and-notes.md). Format-by-format details are in [supported formats](supported-formats.md).
