// Flow: reflow text selection survives Annotation settings lifecycle and commits once.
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

async function storedAnnotations(bookTitle) {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === bookTitle);
    if (!book) return [];
    const rows = await app.invoke("sqlite_get_book_annotations", { bookId: book.id });
    return rows.map((row) => JSON.parse(row));
}

async function storedHighlights(bookTitle) {
    return (await storedAnnotations(bookTitle)).filter((annotation) => annotation.type === "highlight");
}

before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [files.lamplighter, markerFile], {
        expectTitles: [BOOKS.lamplighter.title, markerTitle],
    });
});

after(() => box.dispose());

test("fresh drag and Pen tool survives Annotation settings -> drag both select text", async () => {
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
    await app.click({ role: "button", name: "Pen tool" });
    await app.find({ role: "button", name: "Pen tool", checked: true });
    await app.click({ role: "button", name: "Annotation settings" });
    await app.find({ role: "dialog", name: "Annotation settings" });
    await app.click({ role: "button", name: "Close annotation settings" });
    await app.waitGone({ role: "dialog", name: "Annotation settings" });
    await app.find({ role: "button", name: "Pen tool", checked: true });
    await app.click({ role: "button", name: "Pen tool" });
    await app.find({ role: "button", name: "Pen tool", checked: false });
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).some((frame) => frame.selection.trim().length > 0), {
        timeout: 3000,
        what: "drag selection after closing Annotation settings",
    });
    await app.find({ role: "button", name: "Copy" }, { timeout: 3000 });
    await app.find({ role: "button", name: "Define" }, { timeout: 3000 });
    await backToLibrary(app);
});

test("Highlighter slow drag with pause creates one complete highlight", async () => {
    // At the deterministic 1280x800 viewport the marker line starts near
    // (90, 141) and ends near x=175, while the Annotation settings floating
    // sheet is top-right (22rem wide, x ~908..1260) and does not cover the
    // marker line. The drag covers the whole marker line; clicking near x=165
    // targets the end of the line.
    await openBook(app, markerTitle);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Annotation settings" });
    await app.find({ role: "dialog", name: "Annotation settings" });
    await app.click({ role: "button", name: "Pen" });
    await app.find({ role: "button", name: "Pen", checked: true });
    await app.session.pointer([
        { type: "move", x: 94, y: 230 },
        { type: "down" },
        { type: "move", x: 180, y: 230, duration: 80 },
        { type: "up" },
    ]);
    await app.waitFor(
        async () => (await storedAnnotations(markerTitle)).some((annotation) => annotation.ink?.kind === "reflow"),
        { timeout: 3000, what: "the Pen stroke to be stored" },
    );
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
    await app.click({ role: "button", name: "Close annotation settings" });
    await app.waitGone({ role: "dialog", name: "Annotation settings" });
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
