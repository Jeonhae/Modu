// User-level building blocks shared by specs. Each step is phrased the way a
// person would do it ("press Skip", "pick these files") so the same steps can
// be re-implemented against the Svelte UI without changing the specs.
export async function skipOnboarding(app) {
    await app.click({ role: "button", name: "Skip setup" }, { timeout: 20000 });
    await app.find({ role: "heading", name: "Library" });
}

/** Launch a fresh sandbox and land on the (empty) library. */
export async function launchFresh(box, opts) {
    const app = await box.launch(opts);
    await skipOnboarding(app);
    return app;
}

export const bookButton = (title) => ({ role: "button", name: `Open ${title}` });

/** Import files through Library → Import/Add Books, answering the file picker with `paths`. */
export async function importBooks(app, paths, { expectTitles = [] } = {}) {
    app.queueDialog("open", paths);
    // Empty library: "Import Books"; otherwise the toolbar's "Add Books".
    await app.click({ role: "button", name: /^(Import Books|Add Books)/ });
    for (const title of expectTitles) await app.find(bookButton(title), { timeout: 30000 });
    // Done when the button stops saying "Importing..." (metadata and covers are filled in by then).
    await app.find({ role: "button", name: /^(Import Books|Add Books)/ }, { timeout: 30000 });
}

export async function goTo(app, section) {
    await app.click({ role: "button", name: section });
    await app.find({ role: "heading", name: section });
}

/** The reader shows "Page N / M" in its title bar. */
export async function readerPage(app) {
    const text = await app.text();
    const m = /Page (\d+) \/ (\d+)/.exec(text);
    return m ? { page: Number(m[1]), total: Number(m[2]) } : null;
}

export async function openBook(app, title) {
    const reader = { role: "main", name: "Reader" };
    await app.click(bookButton(title));
    // Observed in 1.6.0: a click on a book seconds after it was imported is
    // occasionally ignored (no reader, no error). Click once more, loudly, so
    // the flow under test continues; see docs/testing-e2e.md "Known failures".
    // A reader that is merely slow to appear has taken the library away; only
    // click again while the book is still there to click.
    if (!(await app.find(reader, { timeout: 6000 }).catch(() => null)) && (await app.exists(bookButton(title)))) {
        console.warn(`[e2e] first click on "${title}" did not open the reader; clicking again`);
        await app.click(bookButton(title));
        await app.find(reader, { timeout: 20000 });
    }
    return app.waitFor(() => readerPage(app), { timeout: 20000, what: "page counter" });
}

export async function nextPage(app) {
    const before = await readerPage(app);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Next page" });
    return app.waitFor(async () => {
        const now = await readerPage(app);
        return now && now.page > before.page ? now : null;
    }, { what: "the page to advance" });
}

export async function backToLibrary(app) {
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Back to Library" });
    await app.find({ role: "heading", name: "Library" });
}

const annotationPanel = { role: "dialog", name: "Annotation settings" };
const annotationSettings = { role: "button", name: "Annotation settings" };
const closeAnnotationSettings = { role: "button", name: "Close annotation settings" };
const highlightTool = { role: "button", name: "Highlight" };
const addNoteButton = { role: "button", name: "Add Note" };

async function openAnnotationSettings(app) {
    if (await app.exists(annotationPanel)) return;
    await app.revealReaderChrome();
    await app.click(annotationSettings);
    await app.find(annotationPanel, { timeout: 2000 });
}

async function closeAnnotationPanel(app) {
    if (!(await app.exists(annotationPanel))) return;
    await app.click(closeAnnotationSettings);
    await app.waitGone(annotationPanel, { timeout: 2000 });
}

async function resetAnnotationTool(app) {
    for (const tool of ["Pen", "Eraser", "Highlight", "Text"]) {
        const query = { role: "button", name: `${tool} tool` };
        if (!(await app.exists(query))) continue;
        const element = await app.find(query);
        const pressed = await app.session.execute(
            "return arguments[0].getAttribute('aria-pressed')",
            element,
        );
        if (pressed === "true") {
            await app.click(query);
            return;
        }
    }
}

/**
 * Dismiss an open highlight popover using a click on the parent document:
 * the popover only listens for Escape on the parent document, and the engine
 * iframe's Escape forwarding is inactive once the annotation panel is closed.
 */
async function dismissHighlightPopover(app) {
    if (!(await app.exists(addNoteButton))) return;
    for (let attempt = 0; attempt < 2; attempt++) {
        if (await app.exists(annotationPanel)) {
            await closeAnnotationPanel(app);
        } else {
            // The Annotation settings disclosure sits in the toolbar; its
            // pointerdown lands outside the popover and schedules its close.
            await app.click(annotationSettings);
            await app.find(annotationPanel, { timeout: 2000 });
        }
        const dismissed = await app.waitFor(
            async () => !(await app.exists(addNoteButton)),
            { timeout: attempt === 0 ? 1000 : 2000, what: "highlight popover to dismiss" },
        ).then(() => true, () => false);
        if (dismissed) return;
    }
    await closeAnnotationPanel(app).catch(() => {});
    throw new Error("highlightFirstWord: highlight popover did not dismiss after clicking outside it");
}

async function resetReaderAnnotationUi(app) {
    await dismissHighlightPopover(app);
    await closeAnnotationPanel(app);
    await resetAnnotationTool(app);
}

async function openHighlighter(app, color) {
    await app.revealReaderChrome();
    await openAnnotationSettings(app);
    await app.click(highlightTool);
    await app.find({ ...highlightTool, checked: true });
    // Yellow is the default selection, so it must be active without clicking it.
    if (color !== "Yellow") await app.click({ role: "button", name: `${color} colour` });
    await app.find({ role: "button", name: `${color} colour`, checked: true });
}

/**
 * Primary-click a highlight and wait for its existing-highlight popover.
 * Retries the click because focus/layout may still be settling after a
 * double-click gesture. Returns true with the popover open, or false.
 */
export async function openExistingHighlightPopover(app, { x, y }, { attempts = 3 } = {}) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        await app.session.pointer([{ type: "move", x, y }, { type: "down" }, { type: "up" }]);
        const opened = await app.waitFor(
            () => app.exists(addNoteButton),
            { timeout: 2000, what: "existing highlight popover" },
        ).then(() => true, () => false);
        if (opened) return true;
    }
    return false;
}

async function confirmHighlight(app, { x, y }) {
    if (!(await openExistingHighlightPopover(app, { x, y }, { attempts: 1 }))) return false;
    await resetReaderAnnotationUi(app);
    return true;
}

/**
 * Select a word on the first page by double-clicking it in the book frame
 * while the reflowable Highlighter is active, then confirm the highlight
 * exists by opening and closing its popover. The generated books start with
 * "Marker sentence..." at this spot.
 */
export async function highlightFirstWord(app, { x = 90, y = 141, color = "Yellow" } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await resetReaderAnnotationUi(app);
        await openHighlighter(app, color);
        await app.session.pointer([
            { type: "move", x, y },
            { type: "down" },
            { type: "up" },
            { type: "down" },
            { type: "up" },
        ]);
        // The highlighter clears the frame selection once it has handled the gesture.
        await app.waitFor(
            async () => (await app.bookFrames()).every((frame) => !frame.selection),
            { timeout: 2000, what: "the highlight selection to settle" },
        ).catch(() => {});
        await resetReaderAnnotationUi(app);
        if (await confirmHighlight(app, { x, y })) return;
    }
    await resetReaderAnnotationUi(app).catch(() => {});
    throw new Error(`highlightFirstWord: no highlight was created at (${x}, ${y}) after 3 attempts (colour ${color})`);
}

export async function openSettingsTab(app, tab) {
    await goTo(app, "Settings");
    await app.click({ role: "button", name: tab });
    await app.find({ role: "button", name: tab, checked: true });
}
