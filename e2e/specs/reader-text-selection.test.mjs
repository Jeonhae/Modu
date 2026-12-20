// Flow: reflow text selection survives Pen panel lifecycle and commits once.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { BOOKS, writeStandardBooks } from "../lib/fixtures.mjs";
import {
    backToLibrary,
    importBooks,
    launchFresh,
    openBook,
    openExistingHighlightPopover,
} from "../lib/flows.mjs";

const box = new Sandbox("reader-text-selection");
const files = writeStandardBooks(box.files);
let app;

before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [files.lamplighter, files.harbour], {
        expectTitles: [BOOKS.lamplighter.title, BOOKS.harbour.title],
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
    await openBook(app, BOOKS.harbour.title);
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
    assert.equal(await openExistingHighlightPopover(app, { x: 90, y: 141 }), true);
});
