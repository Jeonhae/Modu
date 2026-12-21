// Real-browser ink scaling. The book iframe lives inside closed shadow roots,
// so the spec observes the page the way a reader sees it: blue ink (#1976d2) and
// the solid magenta fixture image (#c026d3) are located from viewport
// screenshots, while stored annotations are inspected through the app's SQLite
// IPC commands. Drawing coordinates assume the deterministic 1280x800 viewport,
// the default paginator layout and the generated fixture text/image positions.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Keys, Sandbox, sleep } from "../lib/app.mjs";
import { makeEpub } from "../lib/fixtures.mjs";
import { backToLibrary, importBooks, launchFresh, nextPage, openBook, readerPage } from "../lib/flows.mjs";

const box = new Sandbox("reflow-ink-scaling");
const title = "Reflow ink scaling book";
const scrollTitle = "Reflow ink scroll scaling book";
const imageTitle = "Reflow ink media box book";
const files = [
    makeEpub(join(box.files, "ink-scaling.epub"), {
        title, author: "Ink Author", marker: "Marker sentence for ink scaling.",
    }),
    makeEpub(join(box.files, "ink-scaling-scroll.epub"), {
        title: scrollTitle, author: "Ink Author", marker: "Marker sentence for ink scaling.",
    }),
    makeEpub(join(box.files, "ink-scaling-image.epub"), {
        title: imageTitle,
        author: "Ink Author",
        chapters: 2,
        paragraphsPerChapter: 8,
        image: { only: true },
    }),
];
let app;

before(async () => {
    app = await launchFresh(box);
    await app.invoke("plugin:window|unmaximize", { label: "main" });
    await app.waitFor(async () => !(await app.invoke("plugin:window|is_maximized", { label: "main" })),
        { what: "window leaving maximized state" });
    await setWindowSize(1280, 800);
    await importBooks(app, files, { expectTitles: [title, scrollTitle, imageTitle] });
});
after(() => box.dispose());

const settingsDialog = { role: "dialog", name: "Reading settings" };
const annotationPanel = { role: "dialog", name: "Annotation settings" };

/**
 * Analyze the current viewport screenshot. Returns CSS-pixel bounding boxes for:
 * - ink: pixels near default ink blue #1976d2 (rgb 25,118,210), including
 *   antialiased blends toward the page background, in horizontal runs >=20px
 *   (so colored text antialiasing and small UI accents are ignored);
 * - image: pixels near the fixture fill #c026d3 (rgb 192,38,211), including
 *   antialiased edges;
 * - signature: sampled page-area hash for layout-settled waits.
 */
async function analyzePage() {
    const screenshot = (await app.session.screenshot()).toString("base64");
    const result = await app.session.executeAsync(`
        const done = arguments[arguments.length - 1];
        const img = new Image();
        img.onload = () => {
            try {
                const w = img.naturalWidth, h = img.naturalHeight;
                if (!w || !h) throw new Error('screenshot has no pixels');
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                if (canvas.width !== w || canvas.height !== h) throw new Error('canvas size mismatch');
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('no 2d canvas context');
                ctx.drawImage(img, 0, 0);
                const pixels = ctx.getImageData(0, 0, w, h).data;
                const vw = innerWidth, vh = innerHeight;
                const scaleX = w / vw, scaleY = h / vh;
                if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
                    throw new Error('invalid screenshot scale ' + JSON.stringify({ w, h, vw, vh, scaleX, scaleY }));
                }
                if (Math.abs(scaleX - scaleY) > 0.02) {
                    throw new Error('non-uniform screenshot scale ' + JSON.stringify({ w, h, vw, vh, scaleX, scaleY }));
                }
                const minInkRun = Math.max(12, Math.round(20 * scaleX));
                const minImageRun = Math.max(8, Math.round(10 * scaleX));
                const yStart = Math.max(0, Math.round(60 * scaleY));
                const yEnd = Math.min(h, Math.round((vh - 60) * scaleY));
                const ink = { left: Infinity, top: Infinity, right: -1, bottom: -1, count: 0 };
                const image = { left: Infinity, top: Infinity, right: -1, bottom: -1, count: 0 };
                const sampleX = Math.max(1, Math.round(4 * scaleX));
                const sampleY = Math.max(1, Math.round(4 * scaleY));
                let hash = 2166136261 >>> 0;
                for (let y = yStart; y < yEnd; y++) {
                    let inkStart = -1;
                    let imageStart = -1;
                    for (let x = 0; x <= w; x++) {
                        let isInk = false;
                        let isImage = false;
                        if (x < w) {
                            const i = (y * w + x) * 4;
                            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
                            // Blue ink #1976d2 = rgb(25,118,210), antialiased toward the page background.
                            isInk = b > 120 && r < 140 && g < 190 && (b - r) > 70 && (b - g) > 30;
                            // Fixture image fill #c026d3 = rgb(192,38,211), antialiased edges included.
                            isImage = r > 140 && b > 140 && g < 120 && (r - g) > 70 && (b - g) > 70;
                            if ((x % sampleX) === 0 && (y % sampleY) === 0) {
                                hash ^= r + (g << 8) + (b << 16);
                                hash = Math.imul(hash, 16777619) >>> 0;
                            }
                        }
                        if (isInk && inkStart < 0) inkStart = x;
                        if (!isInk && inkStart >= 0) {
                            if (x - inkStart >= minInkRun) {
                                ink.count += x - inkStart;
                                ink.left = Math.min(ink.left, inkStart);
                                ink.right = Math.max(ink.right, x - 1);
                                ink.top = Math.min(ink.top, y);
                                ink.bottom = Math.max(ink.bottom, y);
                            }
                            inkStart = -1;
                        }
                        if (isImage && imageStart < 0) imageStart = x;
                        if (!isImage && imageStart >= 0) {
                            if (x - imageStart >= minImageRun) {
                                image.count += x - imageStart;
                                image.left = Math.min(image.left, imageStart);
                                image.right = Math.max(image.right, x - 1);
                                image.top = Math.min(image.top, y);
                                image.bottom = Math.max(image.bottom, y);
                            }
                            imageStart = -1;
                        }
                    }
                }
                const toBox = (box) => box.right >= box.left ? {
                    left: box.left / scaleX,
                    top: box.top / scaleY,
                    width: (box.right - box.left + 1) / scaleX,
                    height: (box.bottom - box.top + 1) / scaleY,
                    count: box.count,
                } : null;
                done({
                    viewport: { width: vw, height: vh },
                    screenshot: { width: w, height: h, scaleX, scaleY },
                    ink: toBox(ink),
                    image: toBox(image),
                    signature: w + 'x' + h + ':' + hash.toString(16),
                });
            } catch (error) {
                done({ error: String(error) });
            }
        };
        img.onerror = () => done({ error: 'screenshot decode failed' });
        img.src = 'data:image/png;base64,' + arguments[0];
    `, screenshot);
    if (!result || result.error) throw new Error(result?.error ?? "screenshot analysis failed");
    return result;
}

function summarizeAnalysis(state) {
    if (!state) return "none";
    return JSON.stringify({
        viewport: state.viewport,
        screenshot: state.screenshot,
        ink: state.ink,
        image: state.image,
    });
}

async function waitForAnalysis(predicate, what, { timeout = 10000 } = {}) {
    let last = null;
    let lastError = null;
    try {
        return await app.waitFor(async () => {
            try {
                last = await analyzePage();
                lastError = null;
            } catch (error) {
                lastError = error;
                return null;
            }
            return predicate(last) || null;
        }, { timeout, what });
    } catch (error) {
        throw new Error(
            `${what} timed out; last state: ${summarizeAnalysis(last)}; last analysis error: ${lastError?.message ?? "none"}; ${error.message}`,
            { cause: error },
        );
    }
}

async function waitForStablePage(what) {
    let previous = null;
    try {
        return await app.waitFor(async () => {
            const { signature } = await analyzePage();
            if (previous !== null && signature === previous) return signature;
            previous = signature;
            return null;
        }, { timeout: 12000, interval: 200, what: `${what} to settle` });
    } catch (error) {
        throw new Error(`${what} did not settle (last signature: ${previous ?? "none"}): ${error.message}`, { cause: error });
    }
}

async function setWindowSize(width, height) {
    await app.session.cmd("POST", "/window/rect", { width, height, x: 0, y: 0 });
    await app.waitFor(async () => (
        await app.session.execute("return innerWidth === arguments[0] && innerHeight === arguments[1]", width, height)
    ), { what: `${width}x${height} viewport` });
}

async function resizeAndSettle(width, height) {
    await setWindowSize(width, height);
    await waitForStablePage(`${width}x${height} layout`);
}

async function openReaderSettings() {
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Reading Settings" });
    await app.find(settingsDialog);
}

async function closeReaderSettings() {
    await app.click({ role: "button", name: "Close settings" });
    await app.waitGone(settingsDialog);
}

async function resetReaderSettings() {
    await openReaderSettings();
    await app.click({ role: "button", name: "Reset" });
    await closeReaderSettings();
    await waitForStablePage("reader after resetting settings");
}

async function increaseFontSize(clicks) {
    await openReaderSettings();
    await app.click({ role: "button", name: "Type" });
    const slider = { role: "slider", name: "Font size" };
    const start = Number(await app.value(slider));
    for (let i = 0; i < clicks; i++) {
        await app.click({ role: "button", name: "Increase font size" });
    }
    await app.waitFor(async () => Number(await app.value(slider)) === start + clicks,
        { what: `font size slider to reach ${start + clicks}` });
    await closeReaderSettings();
}

async function increaseZoom() {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    const slider = { role: "slider", name: "Zoom" };
    const start = Number(await app.value(slider));
    await app.click({ role: "button", name: "Increase zoom" });
    await app.waitFor(async () => Number(await app.value(slider)) === start + 10,
        { what: `zoom slider to reach ${start + 10}` });
    await closeReaderSettings();
}

async function increaseZoomSteps(steps) {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    const slider = { role: "slider", name: "Zoom" };
    const start = Number(await app.value(slider));
    for (let i = 0; i < steps; i++) {
        await app.click({ role: "button", name: "Increase zoom" });
    }
    await app.waitFor(async () => Number(await app.value(slider)) === start + steps * 10,
        { what: `zoom slider to reach ${start + steps * 10}` });
    await closeReaderSettings();
}

async function decreaseZoomSteps(steps) {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    const slider = { role: "slider", name: "Zoom" };
    const start = Number(await app.value(slider));
    for (let i = 0; i < steps; i++) {
        await app.click({ role: "button", name: "Decrease zoom" });
    }
    await app.waitFor(async () => Number(await app.value(slider)) === start - steps * 10,
        { what: `zoom slider to reach ${start - steps * 10}` });
    await closeReaderSettings();
}

async function layoutZoomValue() {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    const value = Number(await app.value({ role: "slider", name: "Zoom" }));
    await closeReaderSettings();
    return value;
}

async function readerFrameRect() {
    return app.session.execute(`
        for (const view of document.querySelectorAll('foliate-view')) {
            const renderer = view.renderer;
            if (!renderer || typeof renderer.getContents !== 'function') continue;
            for (const content of renderer.getContents() || []) {
                try {
                    const rect = content?.doc?.defaultView?.frameElement?.getBoundingClientRect?.();
                    if (rect && rect.width > 0 && rect.height > 0) {
                        return {
                            x: rect.x,
                            y: rect.y,
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                        };
                    }
                } catch {
                    // Ignore a section whose iframe is being replaced.
                }
            }
        }
        return null;
    `);
}

async function currentFrameRect() {
    const frame = await readerFrameRect();
    assert.ok(frame, `expected a visible book frame, got ${JSON.stringify(frame)}`);
    return frame;
}

async function waitForFrameDimension(dimension, baseline, expectedScale, what) {
    return app.waitFor(async () => {
        const frame = await readerFrameRect();
        if (!frame) return null;
        const ratio = frame[dimension] / baseline[dimension];
        if (!Number.isFinite(ratio) || Math.abs(ratio - expectedScale) > Math.max(0.08, expectedScale * 0.1)) {
            return null;
        }
        return frame;
    }, { timeout: 12000, what });
}

async function jumpToChapter(label) {
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Table of Contents" });
    const entry = await app.find({ role: "button", name: label });
    await app.click(entry);
    await app.waitGone({ role: "button", name: label });
    await app.waitForText(label);
}

async function goToPagedStart() {
    for (let i = 0; i < 40; i++) {
        const page = await readerPage(app);
        if (page && page.page <= 1) return page;
        await app.revealReaderChrome();
        const before = page;
        await app.click({ role: "button", name: "Previous page" });
        await app.waitFor(async () => {
            const now = await readerPage(app);
            return now && now.page < before.page ? now : null;
        }, { what: "returning to page 1" });
    }
    throw new Error("could not return to page 1");
}

async function pressShiftArrow(key) {
    await app.session.cmd("POST", "/actions", {
        actions: [{
            type: "key",
            id: "kbd",
            actions: [
                { type: "keyDown", value: "\uE008" },
                { type: "keyDown", value: key },
                { type: "keyUp", value: key },
                { type: "keyUp", value: "\uE008" },
            ],
        }],
    });
    await app.session.cmd("DELETE", "/actions").catch(() => {});
}

async function increaseLineSpacing() {
    await openReaderSettings();
    await app.click({ role: "button", name: "Type" });
    const slider = { role: "slider", name: "Line spacing" };
    if (!(await app.exists(slider))) {
        await app.click({ role: "button", name: "+ More options" });
    }
    const start = Number(await app.value(slider));
    if (Math.abs(start - 1.6) > 0.001) {
        throw new Error(`expected default line spacing 1.6 before the line-height check, got ${start}`);
    }
    await app.click(slider); // focus the range; its centre is the 1.6 midpoint
    await app.keys(...Array(16).fill(Keys.Right)); // step to the 2.2 maximum
    await app.waitFor(async () => Number(await app.value(slider)) >= 2.19,
        { what: "line spacing slider to reach 2.2" });
    await closeReaderSettings();
}

async function setFlow(label) {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    await app.click({ role: "button", name: label });
    await app.find({ role: "button", name: label, checked: true });
    await closeReaderSettings();
    await app.waitFor(async () => (
        await app.session.execute(
            "return document.querySelector('[role=main]')?.dataset.readingMode === arguments[0]",
            label.toLowerCase(),
        )
    ), { what: `${label} reading mode` });
    await waitForStablePage(`${label} layout`);
}

async function rectOf(element) {
    return app.session.execute(`
        const r = arguments[0].getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    `, element);
}

async function drawStroke({ description, line, pickLine }) {
    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        await app.revealReaderChrome();
        if (!(await app.exists(annotationPanel))) {
            await app.click({ role: "button", name: "Annotation settings" });
            await app.find(annotationPanel);
        }
        await app.click({ role: "button", name: "Pen" });
        await app.find({ role: "button", name: "Pen", checked: true });
        await app.click({ role: "button", name: "Blue colour" });
        await app.find({ role: "button", name: "Blue colour", checked: true });
        const panelElement = await app.find(annotationPanel);
        const panelRect = await rectOf(panelElement);
        const viewport = await app.session.execute("return { width: innerWidth, height: innerHeight }");
        const chosen = line ?? pickLine(panelRect, viewport);
        const covered = chosen.y >= panelRect.top && chosen.y <= panelRect.bottom
            && chosen.toX >= panelRect.left && chosen.fromX <= panelRect.right;
        if (covered) {
            throw new Error(`${description}: draw line ${JSON.stringify(chosen)} is covered by annotation panel ${JSON.stringify(panelRect)}`);
        }
        await app.session.pointer([
            { type: "move", x: chosen.fromX, y: chosen.y },
            { type: "down" },
            { type: "move", x: Math.round((chosen.fromX + chosen.toX) / 2), y: chosen.y, duration: 80 },
            { type: "move", x: chosen.toX, y: chosen.y, duration: 80 },
            { type: "up" },
        ]);
        await app.click({ role: "button", name: "Close annotation settings" });
        await app.waitGone(annotationPanel);
        try {
            return await waitForAnalysis((state) => (
                state.ink && state.ink.width > 40 ? state.ink : null
            ), `drawn ink stroke (${description})`, { timeout: 3000 });
        } catch (error) {
            lastError = error;
        }
    }
    throw new Error(`no ink stroke appeared for ${description} after 4 attempts; ${lastError?.message ?? "no error recorded"}`, { cause: lastError });
}

function closeTo(value, reference, relativeTolerance = 0.1) {
    return Math.abs(value - reference) <= Math.max(6, Math.abs(reference) * relativeTolerance);
}

async function waitForInkWidthAbove(threshold, what) {
    return waitForAnalysis((state) => (
        state.ink && state.ink.width > threshold ? state.ink : null
    ), what);
}

async function waitForInkNear(reference, what) {
    return waitForAnalysis((state) => {
        const ink = state.ink;
        if (!ink) return null;
        if (!closeTo(ink.width, reference.width, 0.08)) return null;
        if (Math.abs(ink.left - reference.left) > 12) return null;
        if (Math.abs(ink.top - reference.top) > 12) return null;
        return ink;
    }, what);
}

async function waitForLineShift(reference, what) {
    return waitForAnalysis((state) => {
        const ink = state.ink;
        if (!ink) return null;
        if (ink.top <= reference.top + 4) return null;
        if (!closeTo(ink.width, reference.width, 0.1)) return null;
        return ink;
    }, what);
}

async function waitForNoInk(what) {
    await waitForAnalysis((state) => (state.ink === null ? { absent: true } : null), what, { timeout: 6000 });
}

function mediaMetrics(state) {
    const { ink, image } = state;
    if (!ink || !image) return null;
    return {
        ink,
        image,
        fractions: {
            left: (ink.left - image.left) / image.width,
            right: (ink.left + ink.width - image.left) / image.width,
            centerY: (ink.top + ink.height / 2 - image.top) / image.height,
        },
    };
}

function fractionsClose(a, b, tolerance = 0.07) {
    return ["left", "right", "centerY"].every((key) => Math.abs(a[key] - b[key]) <= tolerance);
}

async function waitForMediaScale(reference, { imageFactor, inkFactor }, what) {
    return waitForAnalysis((state) => {
        const metrics = mediaMetrics(state);
        if (!metrics) return null;
        if (metrics.image.width <= reference.image.width * imageFactor) return null;
        if (metrics.ink.width <= reference.ink.width * inkFactor) return null;
        if (!fractionsClose(metrics.fractions, reference.fractions)) return null;
        return metrics;
    }, what);
}

async function waitForMediaStable(reference, what) {
    return waitForAnalysis((state) => {
        const metrics = mediaMetrics(state);
        if (!metrics) return null;
        if (!closeTo(metrics.image.width, reference.image.width, 0.12)) return null;
        if (!closeTo(metrics.ink.width, reference.ink.width, 0.12)) return null;
        if (!fractionsClose(metrics.fractions, reference.fractions)) return null;
        return metrics;
    }, what);
}

async function storedReflowInk(bookTitle) {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === bookTitle);
    if (!book) return [];
    const rows = await app.invoke("sqlite_get_book_annotations", { bookId: book.id });
    return rows.map((row) => JSON.parse(row)).filter((annotation) => annotation.ink?.kind === "reflow");
}

async function waitForStoredReflowInk(bookTitle, count, what) {
    return app.waitFor(async () => {
        const found = await storedReflowInk(bookTitle);
        return found.length >= count ? found : null;
    }, { timeout: 10000, what });
}

async function storedBookProgress(bookTitle) {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === bookTitle);
    assert.ok(book, `book ${bookTitle} should exist in SQLite`);
    return {
        progress: book.progress,
        currentLocation: book.currentLocation,
        pageProgress: book.pageProgress,
    };
}

function assertReflowV2(annotation, { kinds } = {}) {
    const ink = annotation.ink;
    assert.ok(ink && typeof ink === "object", `missing ink payload: ${JSON.stringify(annotation)}`);
    assert.equal(ink.version, 2, `new reflow ink must be version 2: ${JSON.stringify(ink)}`);
    assert.equal(ink.kind, "reflow");
    assert.ok(Number.isInteger(ink.sectionIndex) && ink.sectionIndex >= 0, `bad sectionIndex: ${JSON.stringify(ink)}`);
    assert.ok(Array.isArray(ink.points) && ink.points.length >= 2, `expected >=2 points: ${JSON.stringify(ink)}`);
    for (const point of ink.points) {
        assert.ok(["text", "block", "box", "section"].includes(point.kind), `unexpected anchor kind: ${JSON.stringify(point)}`);
        if (point.kind === "text") {
            assert.equal(typeof point.cfi, "string");
            assert.ok(point.cfi.length > 0);
            assert.ok(Number.isFinite(point.dxEm) && Number.isFinite(point.dyEm));
        } else if (point.kind === "block") {
            assert.equal(typeof point.locator, "string");
            assert.ok(point.locator.length > 0);
            assert.ok(Number.isFinite(point.dxEm) && Number.isFinite(point.dyEm));
        } else if (point.kind === "box") {
            assert.equal(typeof point.locator, "string");
            assert.ok(point.locator.length > 0);
            assert.ok(Number.isFinite(point.fx) && Number.isFinite(point.fy));
        } else {
            assert.ok(Number.isFinite(point.fx) && Number.isFinite(point.fy));
        }
    }
    if (kinds) {
        assert.ok(ink.points.every((point) => kinds.includes(point.kind)),
            `expected ${kinds.join("/")} anchors, got ${ink.points.map((point) => point.kind).join("/")}`);
    }
    assert.equal(typeof annotation.location, "string");
    assert.ok(annotation.location.length > 0);
}

// Paged marker line: the generated marker paragraph starts near (90,141) on
// page 1 (the same point highlightFirstWord uses); 94..214 stays left of the
// right-aligned Annotation settings sheet (x ~908..1260 at 1280px viewport),
// so the paged and scrolled marker lines remain clear.
// Scrolled text line: at 18px the 720px column spans x ~280..1000 and y=220
// lies inside the flowing paragraphs below the floating panels (~149px bottom).
const PAGED_MARKER_LINE = { fromX: 94, toX: 214, y: 141 };
const SCROLL_TEXT_LINE = { fromX: 320, toX: 440, y: 220 };

test("paged EPUB ink scales with font size, zoom, line height, resize and page turns", async () => {
    await openBook(app, title);
    await resetReaderSettings();
    const startPage = await readerPage(app);
    const before = await drawStroke({ description: "paged marker line", line: PAGED_MARKER_LINE });
    const stored = await waitForStoredReflowInk(title, 1, "stored paged reflow ink");
    assertReflowV2(stored[0]);
    const originalInk = JSON.parse(JSON.stringify(stored[0].ink));

    await increaseFontSize(4); // 18 -> 22 px
    const afterFont = await waitForInkWidthAbove(before.width * 1.12, "paged ink width to grow with font size");
    await waitForStablePage("paged layout after font size change");
    const pageBeforeZoom = await readerPage(app);
    await increaseZoom(); // 100% -> 110%
    const afterZoom = await waitForInkWidthAbove(afterFont.width * 1.05, "paged ink width to grow with zoom");
    const pageAfterZoom = await readerPage(app);
    assert.deepEqual(pageAfterZoom, pageBeforeZoom, "Zoom-only must not change paged pagination");
    const storedAfterZoom = await waitForStoredReflowInk(title, 1, "stored paged reflow ink after zoom");
    assertReflowV2(storedAfterZoom[0]);
    assert.deepEqual(storedAfterZoom[0].ink, originalInk, "Zoom-only must not re-anchor stored ink");

    await resizeAndSettle(1100, 720);
    await waitForAnalysis((state) => (
        state.ink && closeTo(state.ink.width, afterZoom.width, 0.12) ? state.ink : null
    ), "paged ink width after window resize");
    await app.waitFor(async () => (await readerPage(app))?.page === startPage.page,
        { what: "reader to stay on the ink page after resize" });
    await resizeAndSettle(1280, 800);
    const afterRestore = await waitForInkNear(afterZoom, "paged ink restored after window resize");

    await increaseLineSpacing(); // 1.6 -> 2.2
    const afterLine = await waitForLineShift(afterRestore, "paged ink to move with the line after line-height change");

    const repaginated = await app.waitFor(async () => {
        const page = await readerPage(app);
        return page && page.total > startPage.total ? page : null;
    }, { timeout: 6000, what: "paged layout to repaginate with more pages" });

    await nextPage(app);
    await waitForNoInk("paged stroke to be absent from the next page");
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Previous page" });
    await app.waitFor(async () => (await readerPage(app))?.page === repaginated.page, { what: "return to the ink page" });
    await waitForAnalysis((state) => {
        const ink = state.ink;
        if (!ink) return null;
        if (!closeTo(ink.width, afterLine.width, 0.08)) return null;
        if (Math.abs(ink.top - afterLine.top) > 8) return null;
        return ink;
    }, "paged ink redrawn at its anchor when returning to the page");

    await resetReaderSettings();
});

test("scrolled EPUB ink stays attached through font size, zoom, resize and line height", async () => {
    await backToLibrary(app);
    await openBook(app, scrollTitle);
    await resetReaderSettings();
    await setFlow("Scroll");

    const before = await drawStroke({ description: "scrolled text line", line: SCROLL_TEXT_LINE });
    const stored = await waitForStoredReflowInk(scrollTitle, 1, "stored scrolled reflow ink");
    assertReflowV2(stored[0]);
    const originalInk = JSON.parse(JSON.stringify(stored[0].ink));

    await increaseFontSize(4);
    const afterFont = await waitForInkWidthAbove(before.width * 1.12, "scrolled ink width to grow with font size");
    await increaseZoom();
    const afterZoom = await waitForInkWidthAbove(afterFont.width * 1.05, "scrolled ink width to grow with zoom");
    const storedAfterZoom = await waitForStoredReflowInk(scrollTitle, 1, "stored scrolled reflow ink after zoom");
    assertReflowV2(storedAfterZoom[0]);
    assert.deepEqual(storedAfterZoom[0].ink, originalInk, "Zoom-only must not re-anchor scrolled stored ink");

    await resizeAndSettle(1100, 720);
    await waitForAnalysis((state) => {
        const ink = state.ink;
        if (!ink) return null;
        if (!closeTo(ink.width, afterZoom.width, 0.12)) return null;
        // The narrower viewport recentres the 720px scroll column to the left.
        if (ink.left > afterZoom.left - 20) return null;
        return ink;
    }, "scrolled ink to follow the recentred text column after resize");
    await resizeAndSettle(1280, 800);
    const afterRestore = await waitForInkNear(afterZoom, "scrolled ink restored after window resize");

    await increaseLineSpacing();
    await waitForLineShift(afterRestore, "scrolled ink to move with the line after line-height change");

    await resetReaderSettings();
});

test("EPUB media box ink follows image size in paged and scrolled layouts", async () => {
    await backToLibrary(app);
    await openBook(app, imageTitle);
    await resetReaderSettings();

    const imageBefore = await waitForAnalysis((state) => state.image || null, "media fixture image to render");
    await drawStroke({
        description: "media box stroke",
        pickLine: (panelRect, viewport) => {
            for (const fraction of [0.7, 0.82, 0.55, 0.42, 0.28]) {
                const y = Math.round(imageBefore.top + imageBefore.height * fraction);
                if (y > viewport.height - 70 || y < 60) continue;
                const fromX = Math.round(imageBefore.left + imageBefore.width * 0.2);
                const toX = Math.round(imageBefore.left + imageBefore.width * 0.8);
                const covered = y >= panelRect.top && y <= panelRect.bottom
                    && toX >= panelRect.left && fromX <= panelRect.right;
                if (covered) continue;
                return { fromX, toX, y };
            }
            throw new Error(`no drawable line inside image ${JSON.stringify(imageBefore)} clear of panel ${JSON.stringify(panelRect)}`);
        },
    });
    const stored = await waitForStoredReflowInk(imageTitle, 1, "stored media box ink");
    assertReflowV2(stored[0], { kinds: ["box"] });
    assert.ok(!stored[0].location.startsWith("section:"), `box-only ink should navigate via its locator, got ${stored[0].location}`);
    const originalInk = JSON.parse(JSON.stringify(stored[0].ink));

    const baselineState = await waitForAnalysis((state) => {
        const metrics = mediaMetrics(state);
        return metrics && metrics.image && metrics.ink ? metrics : null;
    }, "media ink and image bounds");
    assert.ok(baselineState.fractions.left > 0 && baselineState.fractions.right < 1,
        `box stroke should sit inside the image: ${JSON.stringify(baselineState.fractions)}`);

    await increaseFontSize(4); // 18 -> 22 px; 16em image grows with computed font size
    const scaledByFont = await waitForMediaScale(baselineState, { imageFactor: 1.12, inkFactor: 1.08 },
        "media box ink and image to grow with font size");
    await increaseZoom(); // stage magnifies image and ink together
    const scaledByZoom = await waitForMediaScale(scaledByFont, { imageFactor: 1.05, inkFactor: 1.04 },
        "media box ink and image to grow with zoom");
    const storedAfterZoom = await waitForStoredReflowInk(imageTitle, 1, "stored media box ink after zoom");
    assertReflowV2(storedAfterZoom[0], { kinds: ["box"] });
    assert.deepEqual(storedAfterZoom[0].ink, originalInk, "Zoom-only must not re-anchor media box ink");

    await setFlow("Scroll");
    const inScroll = await waitForMediaStable(scaledByZoom, "media box ink to stay on its image in scroll mode");
    await increaseZoom();
    await waitForMediaScale(inScroll, { imageFactor: 1.05, inkFactor: 1.04 },
        "scrolled media box ink and image to grow with zoom");

    await resetReaderSettings();
});

test("paged EPUB Zoom 140% -> 150% does not reflow or deform ink", async () => {
    await backToLibrary(app);
    await openBook(app, title);
    await resetReaderSettings();
    await goToPagedStart();
    const storedCountBefore = (await storedReflowInk(title)).length;
    const original = await drawStroke({ description: "140-150 regression ink", line: PAGED_MARKER_LINE });
    const storedBefore = await waitForStoredReflowInk(title, storedCountBefore + 1, "140-150 baseline stored ink");
    for (const annotation of storedBefore) assertReflowV2(annotation);
    const storedInkBefore = JSON.parse(JSON.stringify(storedBefore.map((annotation) => annotation.ink)));

    await increaseZoomSteps(4); // 100% -> 140%
    const at140 = await waitForAnalysis((state) => (
        state.ink && state.ink.width > original.width * 1.3 ? state.ink : null
    ), "ink at 140%");
    const pageAt140 = await readerPage(app);

    await increaseZoomSteps(1); // 140% -> 150%
    const at150 = await waitForAnalysis((state) => (
        state.ink && state.ink.width > at140.width * 1.05 ? state.ink : null
    ), "ink at 150%");
    const pageAt150 = await readerPage(app);

    const widthRatio = at150.width / at140.width;
    const expectedRatio = 1.5 / 1.4;
    assert.ok(Math.abs(widthRatio - expectedRatio) <= expectedRatio * 0.12,
        `150/140 ink width ratio should track zoom: ${JSON.stringify({ at140, at150 })}`);
    assert.ok(Math.abs(at150.left - at140.left) <= 20,
        `ink should stay anchored while scaling: ${JSON.stringify({ at140, at150 })}`);
    assert.equal(pageAt150.page, pageAt140.page, "page number must not change between 140% and 150%");
    assert.equal(pageAt150.total, pageAt140.total, "pagination must not change between 140% and 150%");
    const storedAfter = await waitForStoredReflowInk(title, storedBefore.length, "140-150 stored ink after zoom");
    for (const annotation of storedAfter) assertReflowV2(annotation);
    assert.deepEqual(
        storedAfter.map((annotation) => annotation.ink),
        storedInkBefore,
        "Zoom-only must not re-anchor ink",
    );

    await resetReaderSettings();
});

test("reopening a paged book at saved 150% Zoom restores its page and keeps scale across chapters", async () => {
    await backToLibrary(app);
    await openBook(app, title);
    await resetReaderSettings();
    await goToPagedStart();
    await waitForStablePage("paged 100% baseline layout");
    const baseline = await currentFrameRect();

    await increaseZoomSteps(5); // 100% -> 150%
    await waitForFrameDimension("height", baseline, 1.5, "paged stage at 150%");
    await nextPage(app);
    const savedPage = await nextPage(app);
    assert.equal(savedPage.page, 3);
    const frameAt150 = await waitForFrameDimension("height", baseline, 1.5, "paged stage at 150% after page turns");
    assert.ok(frameAt150.height > baseline.height * 1.35,
        `paged stage should be scaled at 150%: ${JSON.stringify({ baseline, frameAt150 })}`);

    await backToLibrary(app);
    await openBook(app, title);
    await app.waitFor(async () => {
        const page = await readerPage(app);
        if (!page || page.page !== savedPage.page) return null;
        const frame = await readerFrameRect();
        if (!frame) return null;
        return Math.abs(frame.height / baseline.height - 1.5) <= 0.15 ? { page, frame } : null;
    }, { timeout: 15000, what: "reopened paged book at its saved 150% page" });
    assert.equal(await layoutZoomValue(), 150);

    await jumpToChapter("Chapter 2");
    await waitForFrameDimension("height", baseline, 1.5, "paged stage after chapter transition at 150%");
    const chapterTwoPage = await readerPage(app);
    assert.ok(chapterTwoPage && chapterTwoPage.page >= 1, "chapter 2 should show a valid page");

    await jumpToChapter("Chapter 1");
    await waitForFrameDimension("height", baseline, 1.5, "paged stage after returning to chapter 1 at 150%");
    assert.equal(await layoutZoomValue(), 150);
    await resetReaderSettings();
});

test("reopening a scroll book at saved 50% Zoom restores its chapter at scale", async () => {
    await backToLibrary(app);
    await openBook(app, scrollTitle);
    await resetReaderSettings();
    await setFlow("Scroll");
    await waitForStablePage("scroll 100% baseline layout");
    const baseline = await currentFrameRect();

    await decreaseZoomSteps(5); // 100% -> 50%
    await waitForFrameDimension("width", baseline, 0.5, "scroll stage at 50%");
    await jumpToChapter("Chapter 2");
    await waitForFrameDimension("width", baseline, 0.5, "scroll stage at 50% after chapter jump");

    await backToLibrary(app);
    await openBook(app, scrollTitle);
    await app.waitForText("Chapter 2");
    await waitForFrameDimension("width", baseline, 0.5, "reopened scroll book at saved 50% Zoom");
    assert.equal(await layoutZoomValue(), 50);
    await resetReaderSettings();
});

test("paged Shift+Arrow pans zoomed ink without changing the page", async () => {
    await backToLibrary(app);
    await openBook(app, title);
    await resetReaderSettings();
    await goToPagedStart();
    const storedCountBefore = (await storedReflowInk(title)).length;
    const before = await drawStroke({ description: "shift-pan marker", line: PAGED_MARKER_LINE });
    const stored = await waitForStoredReflowInk(title, storedCountBefore + 1, "stored shift-pan ink");
    for (const annotation of stored) assertReflowV2(annotation);
    const storedSnapshot = JSON.parse(JSON.stringify(stored.map((annotation) => annotation.ink)));

    await increaseZoomSteps(5); // 100% -> 150%
    const at150 = await waitForAnalysis((state) => (
        state.ink && state.ink.width > before.width * 1.35 ? state.ink : null
    ), "ink at 150% before keyboard pan");
    const pageBefore = await readerPage(app);
    // Wait past the reader's 1200 ms progress-save debounce so any earlier
    // location write has landed before recording the baseline.
    await sleep(1300);
    const progressBefore = await storedBookProgress(title);

    await pressShiftArrow(Keys.Right);
    const panned = await waitForAnalysis((state) => (
        state.ink && state.ink.left < at150.left - 60 ? state.ink : null
    ), "ink to pan left after Shift+ArrowRight");
    const pageAfter = await readerPage(app);
    assert.deepEqual(pageAfter, pageBefore, "Shift+Arrow pan must not change the page");
    const storedAfter = await waitForStoredReflowInk(title, storedSnapshot.length, "stored ink after keyboard pan");
    assert.equal(storedAfter.length, storedSnapshot.length, "keyboard pan must not create ink records");
    assert.deepEqual(
        storedAfter.map((annotation) => annotation.ink),
        storedSnapshot,
        "view-only keyboard pan must not re-anchor stored ink",
    );
    assert.ok(panned.width > 40, `panned ink should remain visible: ${JSON.stringify(panned)}`);
    // Wait past the debounce again to catch any stray relocate from panning.
    await sleep(1500);
    const progressAfter = await storedBookProgress(title);
    assert.deepEqual(
        progressAfter,
        progressBefore,
        "view-only keyboard pan must not change saved reading location or progress",
    );
    await resetReaderSettings();
});

test("search result navigation lands in its chapter at zoomed scale", async () => {
    await backToLibrary(app);
    await openBook(app, title);
    await resetReaderSettings();
    await goToPagedStart();
    await waitForStablePage("paged 100% search baseline");
    const baseline = await currentFrameRect();

    await increaseZoomSteps(5); // 100% -> 150%
    await waitForFrameDimension("height", baseline, 1.5, "paged stage at 150% before search");
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Search" });
    await app.fill({ role: "textbox", name: "Search in document" }, "Paragraph 4.1 continues");
    const result = await app.find({ role: "button", name: /Paragraph 4\.1 continues/ }, { timeout: 20000 });
    await app.click(result);
    await app.waitForText(/Chapter 4/);
    await waitForFrameDimension("height", baseline, 1.5, "paged stage at 150% after search navigation");
    const targetPage = await readerPage(app);
    assert.ok(targetPage && targetPage.page >= 1, "search target should land on a valid page");
    if (await app.exists({ role: "button", name: "Close search" })) {
        await app.click({ role: "button", name: "Close search" });
    }
    await resetReaderSettings();
});
