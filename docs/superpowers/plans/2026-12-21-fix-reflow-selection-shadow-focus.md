# Reflow Selection Shadow-Focus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preserve active reflow selection gestures when focus moves from parent reader UI into the shadow-root-hosted section iframe, while still cancelling on hidden visibility or genuine window deactivation.

**Architecture:** Implement an ordered composed-focus decision in `FoliateSelectionController` (attached iframe path) and mirror it in the fallback injected script, plus add fallback parent-document blur listener parity. Keep pointer/selection lifecycle, highlight creation, ink interaction, and persisted formats unchanged.

**Tech Stack:** TypeScript, Vitest + jsdom, WebdriverIO/WebDriver E2E harness, Vite, Tauri/WebView2 and Chromium.

## File Structure

- `src/features/reader/engines/foliate-selection.ts`: owns the attached iframe selection listener state machine and the fallback injected script; add the local composed-focus helper, ordered attached/fallback focus rule, and fallback parent-document blur listener here.
- `tests/reader-text-selection.test.ts`: unit/parity regression coverage for attached and fallback selection focus decisions and existing gesture lifecycle.
- `e2e/specs/reader-text-selection.test.mjs`: real-app first-drag and ordinary SelectionBubble coverage.
- `docs/annotations.md`, `docs/reader.md`, `CHANGELOG.md`: behavior documentation and unreleased release note.

---

### Task 1: Attached-path shadow-host focus decision

**Files:**
- Modify: `src/features/reader/engines/foliate-selection.ts:19` (add module helper after `SELECTION_CLICK_SETTLE_DELAY`), `src/features/reader/engines/foliate-selection.ts:1144-1161`
- Test: `tests/reader-text-selection.test.ts:2160-2231`

- [ ] **Step 1: Add failing attached-path regression tests**

In `tests/reader-text-selection.test.ts`, immediately after the existing `it("keeps an active drag when owner blur only moves focus into the section iframe", ...)` block (ends around line 2193), insert:

```ts
    it("keeps an active drag when parent blur moves focus into a shadow-hosted iframe", () => {
        const h = makeSelectionControllerHarness();
        const shadowHost = { id: "foliate-view" } as unknown as Element;
        Object.defineProperty(h.iframe, "getRootNode", {
            configurable: true,
            value: () => ({ host: shadowHost }),
        });
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("shadow hello");
        h.ownerDoc.activeElement = shadowHost;
        h.ownerDoc.hasFocus = () => true;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireOwnerDoc("blur", { target: h.ownerDoc });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "shadow hello" });
    });

    it("keeps an active drag when only the section iframe reports focus", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("iframe focused");
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => false;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "iframe focused" });
    });

    it("cancels owner blur while the reader document is hidden even with activeElement on the iframe", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hidden blur");
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => true;
        h.ownerDoc.visibilityState = "hidden";
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("cancels visible real deactivation with stale composed focus and accepts the next gesture", () => {
        const h = makeSelectionControllerHarness();
        const shadowHost = { id: "stale-host" } as unknown as Element;
        Object.defineProperty(h.iframe, "getRootNode", {
            configurable: true,
            value: () => ({ host: shadowHost }),
        });
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => false });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("stale");
        h.ownerDoc.activeElement = shadowHost;
        h.ownerDoc.hasFocus = () => false;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("next");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "next" });
    });
```

- [ ] **Step 2: Run the new tests and confirm the expected pre-fix failures**

Run: `pnpm test tests/reader-text-selection.test.ts -t "shadow-hosted iframe|only the section iframe reports focus|reader document is hidden|stale composed focus"`
Expected:
- shadow-hosted iframe test FAILS because callback is called 0 times (old `activeElement !== iframe` returns false and cancels)
- only-section-iframe-focus test FAILS because old `parentHasFocus === false` cancels
- hidden-blur test FAILS because old check does not inspect `visibilityState` and preserves blur
- stale composed focus test PASSES before and after

- [ ] **Step 3: Implement the attached-path helper and ordered decision**

In `src/features/reader/engines/foliate-selection.ts`, directly after `const SELECTION_CLICK_SETTLE_DELAY = 400;`, add:

```ts
function isComposedActiveElementWithinIframe(ownerDocument: Document | null, iframe: HTMLIFrameElement): boolean {
    try {
        if (!ownerDocument) return false;
        const active = ownerDocument.activeElement;
        if (!active) return false;
        let node: Node | null = iframe;
        while (node) {
            if (node === active) return true;
            const root = typeof (node as Node & { getRootNode?: () => Node }).getRootNode === "function"
                ? (node as Node & { getRootNode: () => Node }).getRootNode()
                : null;
            const host = root && "host" in root ? (root as ShadowRoot).host : null;
            node = host === node ? null : host;
        }
    } catch {
        return false;
    }
    return false;
}
```

Replace `isFocusInsideSectionIframe` (lines 1144-1161) with:

```ts
            const isFocusInsideSectionIframe = () => {
                try {
                    if (!ownerDocument) return false;
                    if (ownerDocument.visibilityState === "hidden") return false;

                    const innerDocument = iframe.contentDocument;
                    if (innerDocument && typeof innerDocument.hasFocus === "function" && innerDocument.hasFocus()) {
                        return true;
                    }

                    const parentHasFocus = typeof ownerDocument.hasFocus === "function"
                        ? ownerDocument.hasFocus()
                        : null;
                    if (parentHasFocus === false) return false;

                    return isComposedActiveElementWithinIframe(ownerDocument, iframe);
                } catch {
                    return false;
                }
            };
```

- [ ] **Step 4: Run the attached selection tests and verify pass**

Run: `pnpm test tests/reader-text-selection.test.ts`
Expected: PASS for all tests in the file, including the new shadow-host, iframe-focus, hidden-blur, and stale-composed-focus tests.

- [ ] **Step 5: Commit the attached-path fix**

```bash
git add tests/reader-text-selection.test.ts src/features/reader/engines/foliate-selection.ts
git commit -s -m "fix(reader): preserve selection across shadow host focus transfer" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 2: Fallback-path focus decision and parentDocument blur listener parity

**Files:**
- Modify: `src/features/reader/engines/foliate-selection.ts:1735-1751`, `src/features/reader/engines/foliate-selection.ts:1813-1848`
- Test: `tests/reader-text-selection.test.ts:312-315`, `tests/reader-text-selection.test.ts:2609-2670`

- [ ] **Step 1: Extend the fallback test helper and update the existing real-deactivation fixture**

In `runFallbackSelectionScript` (`tests/reader-text-selection.test.ts`), replace `fireParentDoc` lines 312-315 with:

```ts
    const fireParentDoc = (type: string, props: Record<string, unknown> = {}) => {
        const event: any = { type, ...props };
        for (const handler of parentDocListeners.get(type) ?? []) handler(event);
    };
```

In the existing test `"ignores fallback parent blur when focus moves into the iframe but cancels on real blur"`, after `const real = makeHarness();` (line 2656), add:

```ts
        Object.defineProperty(real.doc, "hasFocus", { configurable: true, value: () => false });
        real.parentDocument.hasFocus = () => false;
```

- [ ] **Step 2: Add fallback focus-transfer and deactivation regression tests**

At the end of `tests/reader-text-selection.test.ts`, inside the fallback describe block immediately after the existing parent-blur test (`line 2670`), insert:

```ts
    it("keeps fallback drag across shadow-host focus transfer and missing frameElement", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = (docHasFocus: boolean, parentHasFocus: boolean) => {
            const doc = document.implementation.createHTMLDocument("fallback-focus-transfer");
            Object.defineProperty(doc, "hasFocus", { configurable: true, value: () => docHasFocus });
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            harness.parentDocument.hasFocus = () => parentHasFocus;
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const shadow = makeHarness(false, true);
        shadow.setText("shadow");
        const shadowHost = { id: "shadow-host" } as unknown as Element;
        shadow.parentDocument.activeElement = shadowHost;
        (shadow.frame as any).getRootNode = () => ({ host: shadowHost });
        dispatchFallbackPointer(shadow.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        shadow.fireParentWin("blur", { target: shadow.parentWindow });
        dispatchFallbackPointer(shadow.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(shadow.selections()).toHaveLength(1);
        expect(shadow.selections()[0]).toMatchObject({ text: "shadow" });
        shadow.controller.destroy();

        const missingFrame = makeHarness(true, false);
        missingFrame.setText("missing-frame");
        missingFrame.win.frameElement = undefined;
        dispatchFallbackPointer(missingFrame.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        missingFrame.fireParentWin("blur", { target: missingFrame.parentWindow });
        dispatchFallbackPointer(missingFrame.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(missingFrame.selections()).toHaveLength(1);
        expect(missingFrame.selections()[0]).toMatchObject({ text: "missing-frame" });
        missingFrame.controller.destroy();
        vi.useRealTimers();
    });

    it("cancels fallback drag on hidden owner blur, stale deactivation, and parentDocument blur", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = (docHasFocus: boolean, parentHasFocus: boolean) => {
            const doc = document.implementation.createHTMLDocument("fallback-focus-cancel");
            Object.defineProperty(doc, "hasFocus", { configurable: true, value: () => docHasFocus });
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            harness.parentDocument.hasFocus = () => parentHasFocus;
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const hidden = makeHarness(true, true);
        hidden.setText("hidden");
        hidden.parentDocument.activeElement = hidden.frame;
        hidden.parentDocument.visibilityState = "hidden";
        dispatchFallbackPointer(hidden.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        hidden.fireParentWin("blur", { target: hidden.parentWindow });
        dispatchFallbackPointer(hidden.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(hidden.selections()).toHaveLength(0);
        hidden.controller.destroy();

        const stale = makeHarness(false, false);
        stale.setText("stale");
        const shadowHost = { id: "stale-host" } as unknown as Element;
        stale.parentDocument.activeElement = shadowHost;
        (stale.frame as any).getRootNode = () => ({ host: shadowHost });
        dispatchFallbackPointer(stale.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        stale.fireParentWin("blur", { target: stale.parentWindow });
        dispatchFallbackPointer(stale.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(stale.selections()).toHaveLength(0);
        stale.controller.destroy();

        const docBlur = makeHarness(false, false);
        docBlur.setText("doc-blur");
        docBlur.parentDocument.activeElement = {};
        dispatchFallbackPointer(docBlur.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        docBlur.fireParentDoc("blur", { target: docBlur.parentDocument });
        dispatchFallbackPointer(docBlur.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(docBlur.selections()).toHaveLength(0);
        docBlur.controller.destroy();
        vi.useRealTimers();
    });
```

- [ ] **Step 3: Run fallback tests and confirm the expected pre-fix failures**

Run: `pnpm test tests/reader-text-selection.test.ts -t "fallback drag across shadow-host|fallback drag on hidden owner blur"`
Expected:
- shadow-host and missing-frame focus-transfer cases FAIL (old fallback requires `frame` and `parentDoc.activeElement === frame`)
- hidden owner-blur case FAILS (old fallback ignores visibility and preserves because `parentDoc.activeElement === frame` and parent hasFocus true)
- parentDocument blur deactivation case FAILS (old fallback does not register a parentDocument blur listener, so pointerup commits)
- stale visible deactivation case PASSES before and after

- [ ] **Step 4: Implement the fallback ordered decision and blur listener parity**

In `src/features/reader/engines/foliate-selection.ts`, replace the injected `isFocusInsideIframe` function (lines 1735-1751) with:

```js
                function isFocusInsideIframe() {
                    try {
                        var parentWindow = window.parent;
                        if (!parentWindow || parentWindow === window) return false;
                        var parentDoc = parentWindow.document;
                        if (!parentDoc) return false;
                        if (parentDoc.visibilityState === 'hidden') return false;
                        if (typeof document.hasFocus === 'function' && document.hasFocus()) return true;
                        var parentHasFocus = typeof parentDoc.hasFocus === 'function' ? parentDoc.hasFocus() : null;
                        if (parentHasFocus === false) return false;
                        var frame = window.frameElement;
                        if (!frame) return false;
                        var node = frame;
                        while (node) {
                            if (node === parentDoc.activeElement) return true;
                            var root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
                            var host = root && root.host ? root.host : null;
                            node = host === node ? null : host;
                        }
                        return false;
                    } catch (err) {
                        return false;
                    }
                }
```

Change the fallback parent-window blur registration (line 1813) from `false` to `true`, and add a parent-document blur listener immediately after the `if (!parentDoc) return;` guard (line 1819):

```js
                    addParentListener(parentWindow, 'blur', handleParentBlur, true);
```

and after `if (!parentDoc) return;`:

```js
                    addParentListener(parentDoc, 'blur', handleParentBlur, true);
```

- [ ] **Step 5: Run the complete selection test file and verify pass**

Run: `pnpm test tests/reader-text-selection.test.ts`
Expected: PASS for every test, including updated existing fallback parent-blur test and both new fallback tests.

- [ ] **Step 6: Commit the fallback parity fix**

```bash
git add tests/reader-text-selection.test.ts src/features/reader/engines/foliate-selection.ts
git commit -s -m "fix(reader): mirror shadow focus rule in fallback selection" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 3: Update reader documentation and changelog

**Files:**
- Modify: `docs/annotations.md:57`
- Modify: `docs/reader.md:155`
- Modify: `CHANGELOG.md:20` (under Unreleased `### Fixed`)

- [ ] **Step 1: Update `docs/annotations.md`**

Append to the paragraph beginning `During an active drag no highlight/annotation is written...` (line 57):

```text
In addition, a parent-window `blur` emitted only because focus moves from parent reader UI into the section iframe/shadow-root tree does not cancel an active mouse, pen, or touch selection gesture: on a visible page, iframe document focus preserves the gesture even if the parent document transiently reports `hasFocus() === false`, while composed shadow-host focus preserves it only when the parent document does not report `hasFocus() === false`; hidden visibility or genuine window deactivation (neither parent document nor section iframe retains focus) cancels even if `activeElement` remains on the iframe or a shadow host. The fallback injected script applies the same ordered focus rule and parent window/document blur listener coverage; keyboard focus-loss behavior is unchanged.
```

- [ ] **Step 2: Update `docs/reader.md`**

Append to the paragraph beginning `Reflowable selection uses a one-shot commit lifecycle...` (line 155):

```text
In addition, focus moving from parent reader UI into the section iframe/shadow-root tree is not treated as owner-window deactivation: on a visible page, iframe document focus preserves active mouse/pen/touch selection gestures even if the parent document transiently reports `hasFocus() === false`; when the parent document does not report `hasFocus() === false`, composed shadow-host focus also counts as still inside the reader. Hidden visibility or genuine deactivation with neither parent document nor iframe focused still cancels even with a stale active element, and the fallback injected selection script mirrors this ordered rule and parent window/document blur coverage while keyboard focus-loss semantics remain unchanged.
```

- [ ] **Step 3: Update `CHANGELOG.md`**

Under `## [Unreleased]` → `### Fixed`, add a new bullet at the top of the Fixed list:

```markdown
- **Reflow selection focus transfer** — Fixed the first text drag after switching from Pen or another tool to Highlighter (and the first ordinary SelectionBubble after clicking parent toolbar or annotation panel controls) being suppressed when focus moved from parent UI into a shadow-root-hosted section iframe; ordered composed-focus handling now preserves active mouse/pen/touch selection gestures on visible pages while real window deactivation, hidden visibility, stale active elements, added fallback parent-document blur listener coverage, and keyboard focus-loss cancellation remain covered.
```

- [ ] **Step 4: Verify docs and commit**

Run: `git diff --check`
Expected: no whitespace errors.

```bash
git add docs/annotations.md docs/reader.md CHANGELOG.md
git commit -s -m "docs(reader): document selection shadow focus handling" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 4: E2E coverage for first-drag commit after tool/panel focus

**Files:**
- Modify: `e2e/specs/reader-text-selection.test.mjs:28-34`, `e2e/specs/reader-text-selection.test.mjs:45-70`, `e2e/specs/reader-text-selection.test.mjs:73-110`

- [ ] **Step 1: Add stored annotation helper and ordinary SelectionBubble assertions**

Replace `storedHighlights` (lines 28-34) with:

```js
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
```

In the first test after the `drag selection after closing Annotation settings` wait block (around line 70), add assertions that the ordinary SelectionBubble is visible:

```js
    await app.find({ role: "button", name: "Copy" }, { timeout: 3000 });
    await app.find({ role: "button", name: "Define" }, { timeout: 3000 });
```

- [ ] **Step 2: Make the Highlighter test exercise a real Pen stroke before switching to Highlight**

Replace the beginning of `"Highlighter slow drag with pause creates one complete highlight"` (lines 79-85) with:

```js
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
```

- [ ] **Step 3: Run the E2E spec on a supported E2E host and verify**

Run: `pnpm e2e reader-text-selection`
Expected: PASS, with the first drag after Pen → Highlight storing exactly one highlight whose `selectedText` is `Marker line.` and the ordinary drag showing Copy/Define without requiring a second drag. If this host cannot run the Linux WebDriver E2E harness, record it as unverified in the final report and proceed with unit/Chromium verification.

- [ ] **Step 4: Commit the E2E coverage**

```bash
git add e2e/specs/reader-text-selection.test.mjs
git commit -s -m "test(e2e): cover first drag after tool switch focus transfer" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 5: Targeted verification, quality gates, and platform report

**Files:**
- No file changes required unless verification exposes a defect.

- [ ] **Step 1: Run focused unit verification**

Run: `pnpm test tests/reader-text-selection.test.ts tests/reflow-highlight-tool.test.tsx`
Expected: PASS for both files.

- [ ] **Step 2: Run design, typecheck, full test suite, and build**

Run: `pnpm typecheck`
Expected: exit 0.

Run: `pnpm check:design`
Expected: exit 0, no new violations.

Run: `pnpm test`
Expected: all Vitest tests pass.

Run: `pnpm build`
Expected: exit 0, bundle budget checks pass.

- [ ] **Step 3: Re-run real Chromium reproduction and record platform coverage**

If the Chromium browser/dev path is available, reproduce:
1. Open the reflow book in the reader.
2. Activate Pen, draw a stroke.
3. Switch to Highlight in Annotation settings.
4. Drag-select text once.
5. Verify one highlight is stored without a second drag.
6. In ordinary mode, click parent toolbar/panel UI then drag-select once and verify the Copy/Define SelectionBubble appears.

Record actual Chromium result and any unverified platforms (Tauri WebView2 manual, Linux WebKitGTK E2E, Android touch hardware) in the final report.

- [ ] **Step 4: Review final diff and report**

Run: `git status --short` and `git diff --check`
Expected: no whitespace errors; only the intended implementation/test/doc files from this plan were committed, and any pre-existing unrelated working-tree changes remain untouched and un-staged.
