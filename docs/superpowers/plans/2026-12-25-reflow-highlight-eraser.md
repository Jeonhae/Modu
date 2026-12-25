# Reflow Highlight Eraser Implementation Plan (Pragmatic)

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax. Keep scope strictly to this plan.

**Goal:** Reflowable/RSS Eraser also erases touched text highlights/notes immediately, removes exact-location duplicates, and leaves ink History/PDF/comic behavior unchanged.

**Architecture:** Add `hitTestPath`/detached-safe `remove` to `Overlayer`; erase highlights synchronously in `FoliateEngine` via the existing gesture; report one batch to `Reader`, which sweeps exact-location store duplicates and closes matching open UI.

**Tech Stack:** React 19, TypeScript, Vitest + jsdom, Foliate runtime, Tauri E2E harness.

**Commits:** Every commit is conventional, `git commit -s`, and ends with `Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>`. Do not modify unrelated dirty files. Never weaken tests.

**Out of scope / guardrails (match the design spec):**
- No UI session/token/target-slot rewrite, NoteEditor/HighlightPopover reset rewrite, or annotation-controller document reset.
- No PDF selection ownership/viewport-tap changes.
- No engine epoch/guarded-draw/overlay `update` rewrite and no concurrent-write race hardening (documented residual risk: an in-flight highlight write can still race the Eraser).
- No non-Eraser duplicate sweep or confirmation UX changes; no annotation schema, sync protocol, or storage changes.
- No change to PDF Eraser behavior, CBZ/CBR ink-only Eraser behavior, or ink History behavior.
- Erasing the target of an open note draft discards that draft by design.

---

## Task 1: Runtime path hit testing and engine erasure

**Files:** `src/features/reader/foliate-js-runtime/overlayer.js`, `scripts/patches/overlayer-js-runtime.patch`, `src/features/reader/engines/reflow-input-bridge.ts`, `src/features/reader/engines/foliate-engine.ts`, `src/features/reader/engines/foliate-ink-interaction.ts`, tests.

- [ ] **Step 1.1: Add failing Overlayer tests**

In `tests/foliate-ink-overlay.test.ts` add cases for `hitTestPath([], padding)` empty; single point; fast segment crossing rect; padding exact boundary/just beyond; invalid middle point not bridging; invalid/empty rects; multiple/overlapping rects deduped; search key excluded; rects refreshed after `redraw()`; `remove(key)` twice / detached element does not throw. Run:

```powershell
pnpm test tests/foliate-ink-overlay.test.ts
```

Expected: fails for the missing methods/behavior.

- [ ] **Step 1.2: Implement overlayer methods and refresh runtime patch**

In `overlayer.js`:
- `remove(key)`: if entry missing return; remove element only when `element.parentNode === this.#svg` (or `element.remove()`), then delete `#map` entry.
- `hitTestPath(points, padding)`: treat finite positive padding else 0; iterate valid runs of `{x,y}` points (split at invalid entries); for each non-search map entry, test cached rects expanded by closed padding using point-in-rect and segment-to-rect intersection; return unique keys. Keep `hitTest(point)` unchanged.

```bash
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
pnpm test tests/foliate-ink-overlay.test.ts
```

Expected: pass; patch contains `hitTestPath` and detached-safe `remove`.

- [ ] **Step 1.3: Add failing engine/gesture tests**

In `tests/reflow-input-engine.test.tsx` and `tests/ink-browser.test.tsx` add: exact `doc`/section matching; click/drag erase highlight + note-bearing highlight + ink; duplicate records at exact location all removed; prefix-related record preserved; overlay key removed synchronously from every loaded overlayer (including bridge fallback) only when no live text sibling remains; `annotationLocations` repointed/deleted; no `redraw()`/`view.deleteAnnotation`/`removeHighlight` call or await; stable return order; cancellation after one segment keeps erased highlight; no ink History for text; comic Eraser never calls `eraseReflowHighlights`/`onHighlightRemove` (PDF behavior stays unchanged). Run focused tests; expected fail.

- [ ] **Step 1.4: Implement bridge, engine, and gesture**

`ReflowOverlayerLike` adds optional `hitTestPath` and `remove`; feature-check both with `typeof` before use. `FoliateInkInteractionHost` adds `eraseReflowHighlights({ doc, sectionIndex, points }): Annotation[]`; `FoliateInkDrawingOptions` adds `onHighlightRemove?: (removed: Annotation[]) => void`.

In `FoliateEngine` add the host method and constructor wiring. Core behavior:

```ts
public eraseReflowHighlights(input: {
    doc: Document;
    sectionIndex: number;
    points: Array<{ x: number; y: number }>;
}): Annotation[] {
    const contents = this.view?.renderer?.getContents?.() || [];
    let content = contents.find((c: any) => c?.doc === input.doc && c?.index === input.sectionIndex);
    const layer = this.reflowInputBridge.getLayer();
    const bridgeMatches = layer?.doc === input.doc && layer?.index === input.sectionIndex;
    if (!content && bridgeMatches) content = layer;
    if (!content) return [];
    const overlayer = content.overlayer;
    if (!overlayer || typeof overlayer.hitTestPath !== 'function') return [];
    const loadedOverlayers = new Set<any>();
    for (const entry of contents) {
        if (entry?.overlayer) loadedOverlayers.add(entry.overlayer);
    }
    loadedOverlayers.add(overlayer);
    const scale = bridgeMatches ? this.reflowInputBridge.getGeometry()?.scale : undefined;
    const padding = typeof scale === 'number' && Number.isFinite(scale) && scale > 0
        ? 4 / scale
        : 4 / normalizeViewScale(this.getViewScale());
    const keys = overlayer.hitTestPath(input.points, padding);
    if (keys.length === 0) return [];
    const removed: Annotation[] = [];
    const removedLocations = new Set<string>();
    for (const key of keys) {
        const matches = Array.from(this.annotations.values()).filter(
            (annotation) => annotation.location === key && isTextAnnotation(annotation),
        );
        for (const annotation of matches) {
            this.annotations.delete(annotation.id);
            removed.push(annotation);
        }
        if (matches.length > 0) removedLocations.add(key);
    }
    for (const key of removedLocations) {
        const sibling = Array.from(this.annotations.values())
            .filter((annotation) => annotation.location === key && isTextAnnotation(annotation))
            .at(-1);
        if (sibling) this.annotationLocations.set(key, sibling);
        else {
            this.annotationLocations.delete(key);
            for (const target of loadedOverlayers) {
                if (target && typeof target.remove === 'function') {
                    try { target.remove(key); } catch {}
                }
            }
        }
    }
    return removed.sort((a, b) => a.id.localeCompare(b.id));
}
```

`normalizeViewScale` is already imported by `foliate-engine.ts`. The bridge-fallback content must expose the same `overlayer` shape used by loaded `getContents()` entries; use the existing engine fields/methods only. The Eraser path never calls or awaits `removeHighlight`; non-Eraser deletion behavior is unchanged.

In `eraseAlongSegment`, after the ink loop, collect finite `eraserPoints`, call `this.host.eraseReflowHighlights?.({ doc, sectionIndex: gesture.sectionIndex, points })`, dedupe/sort by id, and if non-empty call `this.onHighlightRemove?.(batch)` inside the existing try/catch style. Keep `eraseComicAlongSegment` untouched. Run:

```powershell
pnpm test tests/foliate-ink-overlay.test.ts tests/reflow-input-engine.test.tsx tests/ink-browser.test.tsx
pnpm typecheck
```

Expected: pass.

---

## Task 2: Reader callback, matching UI close, docs, E2E

**Files:** `src/features/reader/components/ReaderViewport.tsx`, `src/features/reader/Reader.tsx`, tests, docs, `e2e/specs/reflow-highlight-eraser.test.mjs`.

- [ ] **Step 2.1: Add failing Reader wiring tests**

In `tests/reader-ink-wiring.test.tsx` / `tests/reader-ink-live-sync.test.tsx`: batch callback removes each present text id once (`removeAnnotation` + local filter); sweeps unloaded exact-location store duplicate; dedupes repeated ids/locations; skips absent/non-text ids; preserves prefix-related annotations; `editingHighlightId` match closes NoteEditor and popover and discards the draft; `activeAnnotation?.id`-only match closes only the popover and discards its draft; leaves unrelated UI/selection/non-bound editor open; clears matching `lastCreatedHighlightRef`; no History/search/engine removal. Run focused tests; expected fail.

- [ ] **Step 2.2: Implement Reader callback and prop**

Add `onHighlightRemove?: (removed: Annotation[]) => void` to `ReaderViewportProps`, latest ref, and pass `onHighlightRemove` in `setInkDrawing` (same pattern as `onInkAnnotationRemove`). In `Reader`:

```ts
const handleReflowHighlightRemove = useCallback((removed: Annotation[]) => {
    const docId = activeDocId;
    if (!docId || removed.length === 0) return;
    const snapshot = getBookAnnotations(docId);
    const ids = new Set<string>();
    const locations = new Set<string>();
    for (const annotation of removed) {
        if (annotation.id) ids.add(annotation.id);
        if (annotation.location) locations.add(annotation.location);
    }
    for (const annotation of snapshot) {
        if (isTextAnnotation(annotation) && annotation.location && locations.has(annotation.location)) {
            ids.add(annotation.id);
        }
    }
    let closePopover = false;
    let closeEditor = false;
    for (const id of ids) {
        const record = snapshot.find((annotation) => annotation.id === id);
        if (!record || !isTextAnnotation(record)) continue;
        removeAnnotation(id);
        if (activeDocId === docId) {
            setAnnotations((previous) => previous.filter((annotation) => annotation.id !== id));
        }
        if (lastCreatedHighlightRef.current?.annotationId === id) {
            lastCreatedHighlightRef.current = null;
        }
        if (editingHighlightId === id) closeEditor = true;
        if (editingHighlightId === id || activeAnnotation?.id === id) closePopover = true;
    }
    if (closeEditor) closeNoteEditor();
    if (closePopover) closeHighlightPopover();
}, [activeDocId, activeAnnotation?.id, closeHighlightPopover, closeNoteEditor, editingHighlightId,
    getBookAnnotations, lastCreatedHighlightRef, removeAnnotation, setAnnotations]);
```

Wire `onHighlightRemove={(removed) => handleReflowHighlightRemove(removed)}` on the reflow `ReaderViewport`; import `isTextAnnotation`. Keep `closeNoteEditor`/`closeHighlightPopover` existing behavior; if the active tool is Eraser while a matching popover is open, the callback closes it. Run focused tests + typecheck; expected pass.

- [ ] **Step 2.3: Update docs**

Update `docs/user/highlights-and-notes.md`, `docs/user/supported-formats.md`, `docs/annotations.md`, `docs/reader.md`, `docs/modules.md`, and unreleased `CHANGELOG.md`: reflowable/RSS Eraser removes touched highlights/notes immediately with no confirmation or History undo; duplicate exact-location cleanup; PDF/comic unchanged. Search for stale ink-only reflow Eraser wording:

```powershell
rg -n -i "ink only|ink strokes only|removes ink|eraser" docs/user/highlights-and-notes.md docs/user/supported-formats.md docs/annotations.md docs/reader.md docs/modules.md
```

- [ ] **Step 2.4: Add focused real-app E2E spec**

Create `e2e/specs/reflow-highlight-eraser.test.mjs` with its own `Sandbox("reflow-highlight-eraser")` and `makeEpub` fixture. Reuse exported `e2e/lib/flows.mjs` helpers (`launchFresh`, `importBooks`, `openBook`, `highlightFirstWord`, `openExistingHighlightPopover`) and add a minimal note helper locally if needed; do not modify `reader-notes.test.mjs`. Flow: open book, highlight first word, attach a note, draw an ink stroke, select Eraser, sweep the highlight+ink, assert no confirmation/popover, assert stored highlight/note/ink are gone, verify History Undo is enabled, click Undo, assert ink returns while highlight/note stay gone, restart app and verify persistence/Workbench Notes. Run `node --check e2e/specs/reflow-highlight-eraser.test.mjs` and `pnpm e2e reflow-highlight-eraser`; if the harness cannot run locally, report explicitly that E2E was not run.

---

## Task 3: Gates and commit

- [ ] **Step 3.1: Run gates and commit**

Run in order:

```powershell
pnpm test tests/foliate-ink-overlay.test.ts tests/reflow-input-engine.test.tsx tests/ink-browser.test.tsx tests/reader-ink-wiring.test.tsx tests/reader-ink-live-sync.test.tsx
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm foliate:check
node --test scripts/check-pdfjs-imports.test.mjs
```

Run the remaining repository gates required by `AGENTS.md` before commit:

```powershell
cd src-tauri
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```

Verify `git status --short` contains only planned files, then commit atomically with `-s` and the AI co-author line. Report what was verified and any E2E/risk caveat.
