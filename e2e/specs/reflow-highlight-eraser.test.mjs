// Flow: reflow Eraser removes touched highlights, notes and ink immediately;
// History Undo restores ink only, and the erased note stays gone after restart.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { makeEpub } from "../lib/fixtures.mjs";
import {
    backToLibrary,
    goTo,
    highlightFirstWord,
    importBooks,
    launchFresh,
    openBook,
    openExistingHighlightPopover,
} from "../lib/flows.mjs";

const box = new Sandbox("reflow-highlight-eraser");
const title = "Reflow Highlight Eraser";
const author = "Eraser Author";
const marker = "Marker sentence for the eraser test.";
const noteText = "A note removed with its highlight";
const file = makeEpub(join(box.files, "reflow-highlight-eraser.epub"), {
    title,
    author,
    marker,
});
let app;

const annotationPanel = { role: "dialog", name: "Annotation settings" };
const closeAnnotationSettings = { role: "button", name: "Close annotation settings" };
const penTool = { role: "button", name: "Pen" };
const eraserTool = { role: "button", name: "Eraser" };
const undoButton = { role: "button", name: "Undo" };
const addNoteButton = { role: "button", name: "Add Note" };
const noteEditor = { role: "textbox", name: "Add your note..." };

async function storedAnnotations() {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === title);
    if (!book) return [];
    const rows = await app.invoke("sqlite_get_book_annotations", { bookId: book.id });
    return rows.map((row) => JSON.parse(row));
}

async function storedInkAnnotations() {
    return (await storedAnnotations()).filter((annotation) => annotation.ink?.kind === "reflow");
}

async function storedTextAnnotations() {
    return (await storedAnnotations()).filter(
        (annotation) => !annotation.ink && (annotation.type === "highlight" || annotation.type === "note"),
    );
}

async function openAnnotationPanel() {
    if (await app.exists(annotationPanel)) return;
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Annotation settings" });
    await app.find(annotationPanel, { timeout: 3000 });
}

async function closeAnnotationPanel() {
    if (!(await app.exists(annotationPanel))) return;
    await app.click(closeAnnotationSettings);
    await app.waitGone(annotationPanel, { timeout: 3000 });
}

before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [file], { expectTitles: [title] });
});

after(() => box.dispose());

test("Reflow Eraser removes highlight, note and ink; Undo restores ink only and the note stays deleted after restart", async () => {
    // 1. Highlight the first marker word, open its popover, and attach a note.
    await openBook(app, title);
    await highlightFirstWord(app);
    assert.equal(
        await openExistingHighlightPopover(app, { x: 90, y: 141 }),
        true,
        "existing highlight popover should open after clicking the highlight",
    );
    await app.click(addNoteButton);
    await app.fill(noteEditor, noteText);
    await app.click({ role: "button", name: "Save" });
    await app.waitGone(noteEditor);
    await app.waitFor(
        async () =>
            (await storedTextAnnotations()).some(
                (annotation) => annotation.noteContent === noteText,
            ),
        { timeout: 5000, what: "the highlight note to be stored" },
    );

    // 2. Activate Pen, draw an ink stroke across the highlighted marker, and confirm it is stored.
    await openAnnotationPanel();
    await app.click(penTool);
    await app.find({ ...penTool, checked: true });
    await app.waitFor(
        async () => !(await app.exists(addNoteButton)),
        { timeout: 3000, what: "the highlight popover to close" },
    );
    await app.session.pointer([
        { type: "move", x: 94, y: 141 },
        { type: "down" },
        { type: "move", x: 180, y: 141, duration: 80 },
        { type: "up" },
    ]);
    await app.waitFor(
        async () => (await storedInkAnnotations()).length === 1,
        { timeout: 3000, what: "the Pen stroke to be stored" },
    );

    // 3. Switch to Eraser and drag across both the highlight and the ink stroke.
    await app.click(eraserTool);
    await app.find({ ...eraserTool, checked: true });
    const dialogCountBeforeErase = app.dialogCalls().length;
    await app.session.pointer([
        { type: "move", x: 84, y: 141 },
        { type: "down" },
        { type: "move", x: 190, y: 141, duration: 80 },
        { type: "up" },
    ]);
    await app.waitFor(
        async () => (await storedAnnotations()).length === 0,
        { timeout: 5000, what: "the erased highlight, note and ink to be removed from the store" },
    );
    assert.deepEqual(
        app.dialogCalls().slice(dialogCountBeforeErase).filter((call) => call.kind === "message"),
        [],
        "Eraser must not open a confirmation dialog",
    );
    assert.equal(await app.exists(addNoteButton), false, "Eraser must not open the highlight popover");
    assert.equal(await app.exists({ role: "alertdialog" }), false, "Eraser must not open an alert dialog");
    assert.equal(
        (await app.text()).includes("Delete this highlight"),
        false,
        "Eraser must not show a delete confirmation",
    );

    // 4. History Undo is enabled (ink erasure was recorded) and restores ink only.
    await openAnnotationPanel();
    const undoElement = await app.find(undoButton);
    assert.equal(
        await app.session.execute("return arguments[0].disabled", undoElement),
        false,
        "History Undo must be enabled after erasing ink",
    );
    await app.click(undoButton);
    await app.waitFor(
        async () => (await storedInkAnnotations()).length === 1,
        { timeout: 5000, what: "Undo to restore the ink stroke" },
    );
    assert.equal(
        (await storedTextAnnotations()).length,
        0,
        "Undo must not restore erased highlights or notes",
    );
    assert.equal(
        (await storedAnnotations()).some((annotation) => annotation.noteContent === noteText),
        false,
        "the erased note must remain deleted after Undo",
    );

    // 5. Restart the app and verify the note stays removed while the ink stroke persists.
    // Close the panel and exit the active Eraser tool so Back to Library navigates
    // instead of dismissing one annotation layer at a time.
    await closeAnnotationPanel();
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Eraser tool" });
    await app.find({ role: "button", name: "Pen tool", checked: false }, { timeout: 3000 });
    await backToLibrary(app);
    await box.quit();
    app = await box.launch();
    await app.find({ role: "heading", name: "Library" });
    await goTo(app, "Workbench");
    await app.click({ role: "tab", name: "Notes" });
    await app.waitForText("No Notes Yet");
    assert.equal(
        (await app.text()).includes(noteText),
        false,
        "the erased note must not appear in Workbench Notes after restart",
    );
    assert.equal((await storedTextAnnotations()).length, 0, "no text highlight or note row may remain");
    assert.equal((await storedInkAnnotations()).length, 1, "the Undo-restored ink stroke must persist across restart");
    assert.equal(
        (await storedAnnotations()).some((annotation) => annotation.noteContent === noteText),
        false,
        "the erased note must not reappear in SQLite after restart",
    );
});
