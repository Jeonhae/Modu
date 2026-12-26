# Highlights and Notes

Highlight text in six colors, attach notes, save bookmarks, draw freehand in books, PDFs, comics and RSS articles, and share any highlight as an image.

Highlights, notes and bookmarks work in books, PDFs, comics and RSS articles. Freehand ink works in reflowable books (EPUB, MOBI, AZW, AZW3, FB2), PDFs, RSS articles and CBZ/CBR comics in both Paged and Scroll modes. Pre-paginated (fixed-layout) EPUB is a known limitation and is not supported for page ink. Everything is stored on your device. To get highlights and notes into another app from the desktop app, see [Markdown export for Obsidian and Logseq](vault-sync.md). Freehand ink is never exported to Markdown.

## Highlight text

1. Open a book and select some text with the mouse or your finger.
2. In the pop-up that appears, click one of the six color swatches. You can also press the number key `1` to `6`.
3. The text stays highlighted, and Modu saves the highlight.

The six colors carry a default label:

| Key | Color | Label |
| :--- | :--- | :--- |
| `1` | Yellow | Important |
| `2` | Green | Key Idea |
| `3` | Blue | Interesting |
| `4` | Red | Critical |
| `5` | Orange | Action |
| `6` | Purple | Beautiful |

The same pop-up also has these buttons:

- **Copy** copies the selected text.
- **Add Note** opens a note box for the passage.
- **Define** looks the selection up in your dictionaries. See [Dictionary and vocabulary](dictionary.md).

### Change or delete a highlight

1. Click or tap an existing highlight. The same pop-up opens.
2. Choose another color swatch to recolor it, click Add Note to attach a note, or click Delete.
3. When Modu asks "Delete this highlight and any associated notes?", confirm.

A highlight is one continuous range of text. A sentence that runs across a page or column break is still a single highlight. If you select text that overlaps or touches an existing highlight in the same chapter, Modu merges them into one. The oldest highlight keeps its notes. A highlight never crosses from one chapter to the next, and PDF highlights are per page and are not merged.

### Select text on a touch screen

Press and hold a word, then drag the handles to extend the selection. The pop-up waits until you stop moving the handles, so it does not jump around while you drag, and it appears next to the part of your selection that is on the screen. Selecting text never turns the page. If a passage continues on the next page, highlight the part you can see, turn the page, and highlight the rest. If the second selection overlaps the first or starts exactly where it ended, Modu joins them into one highlight. A gap between them, even a single space, leaves two separate highlights.

## Add a note

1. Select text and click Add Note, or open an existing highlight and click Add Note.
2. Type in the Add your note box.
3. Click Save, or press `Ctrl+Enter`.

To change a note later, open the Annotations panel and choose Edit note, or use the Workbench. See [Workbench and bookmarks](workbench.md).

## Bookmark a page

1. Click the bookmark button in the reader toolbar, or press `Ctrl+D`.
2. To remove the bookmark, click the button or press `Ctrl+D` again on the same page.

Bookmarks mark a position. They have no text and no color. They are not written to your Markdown export.

## Review a book's annotations

1. In the reader, press `Ctrl+A`, or open the More options menu and choose Annotations & Notes.
2. Switch between the Bookmarks, Highlights and Ink lists.
3. Click an entry, or its Jump to link, to go to that spot in the book. Ink entries jump to the stroke's anchored section or page without searching for placeholder text. Each Ink row shows its colour swatch, **Ink**, location, date, Jump and Delete controls; stroke thumbnails are not shown.
4. Click the three-dot menu on a highlight entry to choose Edit note, Share or Delete. Deleting ink from the Ink tab can be undone with Undo (`Ctrl/Cmd+Z`).

## Draw freehand on books, comics and RSS articles

Reflowable books (EPUB, MOBI, AZW, AZW3, FB2), RSS articles and CBZ/CBR comics support freehand ink. Pre-paginated (fixed-layout) EPUB is a known limitation and is not supported for page ink.

1. Click **Pen tool** in the reader top bar to start drawing with Pen immediately, or click **Annotation settings** to open the panel and choose a tool. The panel has Mode, Color, Thickness and History groups, plus Page for PDFs and comics. To change colour, width, tool, or other settings while drawing, open **Annotation settings** from the top bar.
2. To change tools, open **Annotation settings** and choose:
   - **Pen** draws freehand lines with the mouse, a finger or a stylus.
   - **Eraser** removes whole ink strokes touched by a click or drag. In reflowable books and RSS articles it also removes touched text highlights and notes whole, including any attached note, immediately and without asking for confirmation. In comics the Eraser removes ink strokes only, and only on the page where the drag begins; PDF Eraser behavior is described under [Mark up a PDF](#mark-up-a-pdf).

   Color and Thickness are disabled while no tool is active.
3. Open **Annotation settings** and choose one of six colours (yellow, green, blue, red, orange or purple) and a width (**Thin**, **Medium** or **Thick**). New ink defaults to blue and medium; the chosen colour and width are remembered across books and restarts. Larger Layout Zoom magnifies the reading stage and new reflow strokes together without reflowing the page, and a larger font size reflows the text and scales strokes with it; strokes stay attached to the text through both controls and through line spacing, margins, window size, line wrap and Paged/Scroll mode.
4. Drag to draw. A live preview follows the pointer, and the stroke is saved when you lift the pointer. Pressure is ignored. Strokes too short to be a mark (about 2 px) are discarded, and only one pointer draws at a time. A second pointer or finger cancels the unfinished stroke without saving it and starts a pan or pinch; while Pen or Eraser is active you can pan with wheel/trackpad or two fingers and pinch to zoom, but double-tap zoom is off. Opening Reading Settings closes the annotation panel and clears the active tool, so re-enable Pen or Eraser after changing reading settings.
5. Use **Undo** and **Redo** in the panel, or `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` / `Ctrl+Y` when focus is not in a text field. These shortcuts and `Escape` also work while focus is inside the book page. History covers drawing, erasing and deleting ink from the Ink tab for the current reading session; text highlights and notes removed with the Eraser are not recorded in History and stay deleted after Undo or Redo. History survives hiding the panel and turning pages, and clears when you close the book. Escape closes the annotation panel first and exits the active tool on the next press, matching Android back and the top-bar Back button.
6. Click the active top-bar tool button (for example **Pen tool**) again to exit drawing mode, or choose a different tool in the Mode group. **Close annotation settings** closes only the panel and keeps your active tool.

On reflowable books and RSS articles, an Eraser click or fast drag across a highlight or note removes it whole and immediately, without a confirmation prompt or popup. A note attached to that highlight or note is removed with it. If the highlight popup or note editor for that annotation is open, it closes without saving the draft and the current text selection is left intact; unrelated panels and selections stay open. Erasing also cleans up duplicate records saved at the exact same location, while annotations at other locations are left alone. Only ink erasing can be undone in History; erased highlights and notes stay deleted.

While drawing mode is active, text selection, tap-to-turn and swipe-to-turn are suspended so drags only draw ink. The bottom progress bar (kept reachable above the narrow-viewport annotation bottom sheet), the panel's Page group Prev/Next controls on PDFs and comics, and keyboard navigation remain usable and keep drawing mode active. Starting a stroke then turning the page, loading another section, resizing or rotating the window, changing zoom/layout/flow or switching between Paged and Scroll on a comic, or leaving drawing mode discards the unfinished stroke. A stroke stays clipped to the section or comic page where it began.

Each new reflowable stroke is stored relative to the nearby text character, the nearest text block or image/media box, or the overall section content flow, in units that scale with the page. Changing font size, line spacing, zoom, margins, window size, line wrap, or Paged/Scroll mode moves and scales the stroke with its content. Strokes drawn in earlier versions keep their original legacy format and do not rescale with font size, zoom, or line spacing; they remain readable in place and can be redrawn if you want them to scale. Older app versions keep new strokes intact through sync and backups but do not display them until the app is updated. Ink stays with its section when you turn pages, leave, return or reopen the book. On RSS articles the same drawing, erasing, Ink tab and undo behaviour works.

In CBZ/CBR comics, strokes are stored in normalized page coordinates relative to the page image. Each stroke stays on its original comic page when you resize the window, zoom, or switch between Paged and Scroll modes, and erasing affects only the page you touch. Ink in the Ink tab jumps back to the stroke's comic page without searching for placeholder text. PDFs use their own page ink behaviour, described under [Mark up a PDF](#mark-up-a-pdf).

## What cursor shows the active tool?

While Pen, Eraser, or Highlight is active, the pointer over reflowable book or RSS article content shows that tool's icon cursor; PDF pages show Pen, Eraser, Highlight, or PDF Text, and loaded comic pages show Pen or Eraser. The cursors are panel-aligned unfilled outline glyphs in ink and paper with a light halo behind the dark outline; Pen, Eraser, and Highlight also have a small lime action dot, while PDF Text is a plain ink/paper-only `T` with no lime or action dot. Panels, toolbar controls, scrollbars, and space outside the page keep normal cursors. PDF Text shows its note cursor over page content, while existing note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and the text field shows the text cursor. Comic Pen/Eraser show the icon only over loaded comic pages; blank space, unloaded pages, and failed-page retry buttons keep normal cursors. Exiting the tool restores your previous cursor.

Each icon has a native fallback if the image cursor cannot be drawn. Custom 32×32 cursors do not follow Windows pointer size, colour, or high-contrast pointer schemes, so they remain fixed at 32×32; the native fallback remains usable. This change adds no precise-crosshair setting.

## Mark up a PDF

PDFs use the same split top-bar controls — the active tool button (**Pen tool** / **Eraser tool** / **Highlight tool** / **Text tool**) and **Annotation settings** — and the panel's Mode group also includes **Text** for page notes. The mobile More menu entry shows **Annotation settings** and has the accessible name **Open annotation settings**.

1. Click **Annotation settings** in the top bar to open the panel.
2. Choose a tool:
   - **Highlight** highlights selected text.
   - **Pen** draws freehand lines.
   - **Text** adds a note on the page. The button tooltip reads Add note.
   - **Eraser** removes highlights, pen strokes and text notes touched by a click or drag.
3. Pick a colour swatch and width (**Thin**, **Medium** or **Thick**). The Highlight tool keeps its own colour; Pen and Text use the remembered ink colour (default blue), and the pen width (default medium) is remembered. Width buttons are disabled while Highlight or Text is active. With no active tool, Color and Thickness are disabled.
4. Click **Close annotation settings** to close only the panel, or click the active tool's top-bar button / press `Escape` twice / use Android back to exit the tool.

While the annotation panel is open its Page group Prev/Next controls and page indicator remain usable without leaving drawing mode. For more detail, including rotation and export notes, see [Annotate PDFs with Highlights and a Pen](annotate-pdfs.md).

## Share a highlight as an image

1. Open the menu of a highlight in the Annotations panel or in the Workbench and choose Share, then Share as Image.
2. In the Share Highlight window, choose the shape: Square (1:1) or Story (9:16).
3. Choose a look: App Theme, Dark, Tinted or Sepia.
4. Click Download to save a PNG. On Android the image is saved to your gallery. Where it is offered, click Share... to use your device's share sheet.

Choosing Share, then Share on X, sends text instead of an image: the quote, the book title and author, and your note if the highlight has one. Check the text before you post it.
