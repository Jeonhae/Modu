// Flow: reflow text selection survives Pen panel lifecycle and commits once.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { BOOKS, makeEpub, writeStandardBooks } from "../lib/fixtures.mjs";
import {
    backToLibrary,
    goTo,
    importBooks,
    launchFresh,
    openBook,
    openExistingHighlightPopover,
} from "../lib/flows.mjs";

const box = new Sandbox("reader-text-selection");
const files = writeStandardBooks(box.files);
const markerTitle = "Drag Highlight Marker";
const markerAuthor = "Marker Author";
const markerText = "Marker line.";
const markerFile = makeEpub(join(box.files, "drag-highlight-marker.epub"), {
    title: markerTitle,
    author: markerAuthor,
    marker: markerText,
});
let app;

async function storedHighlights(bookTitle) {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === bookTitle);
    if (!book) return [];
    const rows = await app.invoke("sqlite_get_book_annotations", { bookId: book.id });
    return rows.map((row) => JSON.parse(row)).filter((annotation) => annotation.type === "highlight");
}

before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [files.lamplighter, markerFile], {
        expectTitles: [BOOKS.lamplighter.title, markerTitle],
    });
});

after(() => box.dispose());

test("fresh drag and Pen panel Done -> drag both select text", async () => {
    await openBook(app, BOOKS.lamplighter.title);
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).some((frame) => frame.selection.trim().length > 0), {
        timeout: 3000,
        what: "fresh drag selection",
    });
    await box.quit();
    app = await box.launch();
    await openBook(app, BOOKS.lamplighter.title);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Pen" });
    await app.find({ role: "region", name: "Annotation panel" });
    await app.click({ role: "button", name: "Done" });
    await app.waitGone({ role: "region", name: "Annotation panel" });
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).some((frame) => frame.selection.trim().length > 0), {
        timeout: 3000,
        what: "drag selection after Pen Done",
    });
    await backToLibrary(app);
});

test("Highlighter slow drag with pause creates one complete highlight", async () => {
    // At the deterministic 1280x800 viewport the marker line starts near
    // (90, 141) and ends near x=175, while the centred annotation panel
    // spans x ~256..1024. The drag covers the whole marker line and stays
    // clear of the panel; clicking near x=165 targets the end of the line.
    await openBook(app, markerTitle);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Pen" });
    await app.find({ role: "region", name: "Annotation panel" });
    await app.click({ role: "button", name: "Highlight" });
    await app.find({ role: "button", name: "Highlight", checked: true });
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).every((frame) => !frame.selection), {
        timeout: 3000,
        what: "highlight selection to settle",
    });
    const highlights = await app.waitFor(async () => {
        const found = await storedHighlights(markerTitle);
        return found.length > 0 ? found : null;
    }, { timeout: 5000, what: "the paused drag highlight to be stored" });
    assert.equal(highlights.length, 1, `paused drag must create exactly one highlight, got ${JSON.stringify(highlights)}`);
    assert.equal(highlights[0].selectedText?.trim(), markerText, "highlight must cover the full dragged marker line");
    await app.click({ role: "button", name: "Done" });
    await app.waitGone({ role: "region", name: "Annotation panel" });
    assert.equal(
        await openExistingHighlightPopover(app, { x: 165, y: 141 }),
        true,
        "the existing-highlight popover should open near the drag end",
    );
    await box.quit();
    app = await box.launch();
    await app.find({ role: "heading", name: "Library" });
    await goTo(app, "Workbench");
    await app.waitForText("1 highlight");
    await app.waitForText(markerTitle);
    await app.waitForText(markerText);
});
