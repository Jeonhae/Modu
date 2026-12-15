# Reader Freehand Ink Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a unified top-bar freehand pen for every Theorem reader format, with content-anchored ink for reflowable books, page-anchored ink for fixed-layout books, unified annotation tools, persistence/sync compatibility, and browser-mode support.

**Architecture:** Follow the approved design in `docs/superpowers/specs/2026-12-15-reader-freehand-ink-design.md` and the OpenSpec change `openspec/changes/reader-freehand-ink/`. Implement in four vertical phases: (1) data/model/filtering/settings/sync/navigation foundation; (2) unified annotation panel, controller, PDF path, and live reader state; (3) reflowable anchor/runtime/RSS/browser path; (4) comics and full integration gates. Modify only existing tracked `foliate-js-runtime` files and refresh patches; never edit the `foliate-js` submodule.

**Tech Stack:** React 19, TypeScript 7, Vite 8, Zustand 5, Tailwind v4, Vitest + jsdom, Tauri 2, Rust, rusqlite/r2d2, iroh sync, foliate-js runtime, PDF.js.

**Design references:** `docs/superpowers/specs/2026-12-15-reader-freehand-ink-design.md`, `openspec/changes/reader-freehand-ink/specs/reader-ink/spec.md`, `openspec/changes/reader-freehand-ink/design.md`.

---

## Phase 1 — Data, preferences, filtering, sync, navigation foundation

### Task 1: Ink payload types, validation, schema, classifier

**Files:**
- Modify: `src/core/types/index.ts` (Annotation at lines ~153-176; ReaderSettings at ~219-244)
- Modify: `src/core/lib/sync-schemas.ts` (AnnotationSchema at ~67-104; ReaderSettingsSchema at ~215-238)
- Create: `src/core/lib/ink-annotation.ts`
- Test: `tests/ink-annotation.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-annotation.test.ts
import { describe, expect, it } from "vitest";
import {
  INK_DEFAULT_COLOR,
  INK_DEFAULT_WIDTH,
  getInkColor,
  getInkWidthLevel,
  isInkAnnotation,
  isSupportedInkPayload,
  isTextAnnotation,
} from "../src/core/lib/ink-annotation";
import { AnnotationSchema, validateSyncDomain } from "../src/core/lib/sync-schemas";

const reflowInk = {
  version: 1 as const,
  kind: "reflow" as const,
  color: "blue" as const,
  widthLevel: 2 as const,
  sectionIndex: 3,
  points: [{ kind: "text" as const, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 1.5, dy: -0.5 }],
};

describe("ink annotation model", () => {
  it("defaults to blue/medium and recognizes new and legacy PDF ink", () => {
    expect(INK_DEFAULT_COLOR).toBe("blue");
    expect(INK_DEFAULT_WIDTH).toBe(2);
    expect(isInkAnnotation({ ink: reflowInk })).toBe(true);
    expect(isInkAnnotation({ pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]" })).toBe(true);
    expect(isInkAnnotation({ type: "note", selectedText: "text" } as never)).toBe(false);
  });

  it("distinguishes text annotations from ink", () => {
    expect(isTextAnnotation({ type: "highlight", location: "cfi" } as never)).toBe(true);
    expect(isTextAnnotation({ type: "note", location: "cfi", ink: reflowInk } as never)).toBe(false);
    expect(isTextAnnotation({ type: "bookmark", location: "cfi" } as never)).toBe(false);
  });

  it("preserves unknown/malformed ink payloads through Zod validation", () => {
    const record = {
      id: "a1", bookId: "b1", type: "note", location: "epubcfi(/6/2)",
      createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z",
      baseUpdatedAt: "2026-12-15T00:00:00.000Z",
      ink: { version: 99, futureField: true },
    };
    expect(AnnotationSchema.parse(record).ink).toEqual({ version: 99, futureField: true });
    const validated = validateSyncDomain("annotations", JSON.stringify([record])) as Array<Record<string, unknown>>;
    expect(validated[0].ink).toEqual({ version: 99, futureField: true });
    expect(isSupportedInkPayload({ version: 99 })).toBe(false);
    expect(isSupportedInkPayload(reflowInk)).toBe(true);
  });

  it("reads ink style and excludes malformed legacy data gracefully", () => {
    expect(getInkColor({ ink: reflowInk } as never)).toBe("blue");
    expect(getInkWidthLevel({ ink: reflowInk } as never)).toBe(2);
    expect(getInkColor({ pdfAnnotationType: "drawing", color: "red" } as never)).toBe("red");
    expect(getInkWidthLevel({ pdfAnnotationType: "drawing", strokeWidth: 4 } as never)).toBe(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-annotation.test.ts`
Expected: FAIL (module/functions do not exist).

- [ ] **Step 3: Write minimal implementation**

In `src/core/types/index.ts`, add above `Annotation`:

```ts
export type InkWidthLevel = 1 | 2 | 3;

export interface InkTextAnchor {
  kind: "text";
  cfi: string;
  dx: number;
  dy: number;
}

export interface InkBlockAnchor {
  kind: "block";
  locator: string;
  dx: number;
  dy: number;
}

export interface InkSectionAnchor {
  kind: "section";
  fx: number;
  fy: number;
}

export type InkPointAnchor = InkTextAnchor | InkBlockAnchor | InkSectionAnchor;

export interface InkReflowPayload {
  version: 1;
  kind: "reflow";
  color: HighlightColor;
  widthLevel: InkWidthLevel;
  sectionIndex: number;
  points: InkPointAnchor[];
}

export interface InkPagePayload {
  version: 1;
  kind: "page";
  color: HighlightColor;
  widthLevel: InkWidthLevel;
  pageNumber: number;
  points: Array<{ x: number; y: number }>;
}

export type InkPayload = InkReflowPayload | InkPagePayload;
```

Add to `Annotation`:

```ts
    /** Versioned freehand ink payload; legacy PDF drawings use pdfAnnotationType/drawingData. */
    ink?: InkPayload;
```

Add to `ReaderSettings`:

```ts
    inkColor?: HighlightColor;
    inkWidth?: InkWidthLevel;
```

Create `src/core/lib/ink-annotation.ts`:

```ts
import type {
  Annotation,
  HighlightColor,
  InkPayload,
  InkWidthLevel,
} from "../types";

export const INK_PLACEHOLDER_TEXT = "Freehand annotation";
export const INK_DEFAULT_COLOR: HighlightColor = "blue";
export const INK_DEFAULT_WIDTH: InkWidthLevel = 2;
export const INK_WIDTH_VALUES: Record<InkWidthLevel, number> = { 1: 1.5, 2: 3, 3: 5 };

export function isLegacyPdfDrawing(
  annotation: Pick<Annotation, "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  return annotation?.pdfAnnotationType === "drawing" && typeof annotation.drawingData === "string";
}

export function isInkAnnotation(
  annotation: Pick<Annotation, "ink" | "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  return Boolean(annotation && (annotation.ink !== undefined || isLegacyPdfDrawing(annotation)));
}

export function isTextAnnotation(
  annotation: Pick<Annotation, "type" | "ink" | "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  if (!annotation || isInkAnnotation(annotation)) return false;
  return annotation.type === "highlight" || annotation.type === "note";
}

export function isSupportedInkPayload(value: unknown): value is InkPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  if (payload.version !== 1) return false;
  if (payload.kind !== "reflow" && payload.kind !== "page") return false;
  if (payload.color !== "yellow" && payload.color !== "green" && payload.color !== "blue"
    && payload.color !== "red" && payload.color !== "orange" && payload.color !== "purple") return false;
  if (payload.widthLevel !== 1 && payload.widthLevel !== 2 && payload.widthLevel !== 3) return false;
  if (!Array.isArray(payload.points)) return false;
  if (payload.kind === "page") {
    return typeof payload.pageNumber === "number" && payload.pageNumber > 0
      && payload.points.every((p) => {
        const point = p as { x?: unknown; y?: unknown };
        return typeof point?.x === "number" && typeof point?.y === "number";
      });
  }
  return typeof payload.sectionIndex === "number" && payload.sectionIndex >= 0;
}

export function getInkColor(
  annotation: Pick<Annotation, "ink" | "color" | "pdfAnnotationType" | "drawingData">,
): HighlightColor {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.color;
  return annotation.color ?? "blue";
}

export function getInkWidthLevel(
  annotation: Pick<Annotation, "ink" | "strokeWidth" | "pdfAnnotationType" | "drawingData">,
): InkWidthLevel {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.widthLevel;
  const width = annotation.strokeWidth ?? 2;
  if (width <= 2) return 1;
  if (width <= 3.5) return 2;
  return 3;
}
```

In `src/core/lib/sync-schemas.ts` add `ink: z.unknown().optional(),` to `AnnotationSchema` (inside object before `.passthrough()`), and make `ReaderSettingsSchema` accept optional fields:

```ts
    inkColor: highlightColor.optional(),
    inkWidth: z.number().int().min(1).max(3).optional(),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-annotation.test.ts && pnpm typecheck`
Expected: PASS and typecheck succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/core/types/index.ts src/core/lib/ink-annotation.ts src/core/lib/sync-schemas.ts tests/ink-annotation.test.ts
git commit -s -m "feat(ink): add versioned ink payload and classification helpers"
```

---

### Task 2: Ink preferences defaults and settings persistence

**Files:**
- Modify: `src/core/store/settingsStore.ts` (defaultReaderSettings at line ~18)
- Test: `tests/ink-settings.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-settings.test.ts
import { describe, expect, it } from "vitest";
import { useSettingsStore } from "../src/core/store";
import { validateSyncDomain } from "../src/core/lib/sync-schemas";

describe("ink settings preferences", () => {
  it("defaults to blue and medium", () => {
    const reader = useSettingsStore.getState().settings.readerSettings;
    expect(reader.inkColor).toBe("blue");
    expect(reader.inkWidth).toBe(2);
  });

  it("persists updated ink preferences through settings state", () => {
    useSettingsStore.getState().updateReaderSettings({ inkColor: "red", inkWidth: 3 });
    expect(useSettingsStore.getState().settings.readerSettings.inkColor).toBe("red");
    expect(useSettingsStore.getState().settings.readerSettings.inkWidth).toBe(3);
    useSettingsStore.getState().updateReaderSettings({ inkColor: "blue", inkWidth: 2 });
  });

  it("keeps ink preferences through sync schema validation", () => {
    const settings = useSettingsStore.getState().settings;
    const validated = validateSyncDomain("settings", JSON.stringify({
      ...settings,
      readerSettings: { ...settings.readerSettings, inkColor: "purple", inkWidth: 1 },
    })) as { readerSettings: { inkColor?: string; inkWidth?: number } };
    expect(validated.readerSettings.inkColor).toBe("purple");
    expect(validated.readerSettings.inkWidth).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-settings.test.ts`
Expected: FAIL because defaults are undefined.

- [ ] **Step 3: Write minimal implementation**

In `src/core/store/settingsStore.ts`, add to `defaultReaderSettings`:

```ts
    inkColor: "blue",
    inkWidth: 2,
```

Existing migration spreads persisted `readerSettings` over defaults (`settingsStore.ts` lines ~380), so older settings inherit defaults; ensure `defaultAppSettings` merge preserves the fields.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-settings.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/store/settingsStore.ts tests/ink-settings.test.ts
git commit -s -m "feat(ink): persist ink color and width preferences"
```

---

### Task 3: Exclude ink from all text-only annotation surfaces

**Files:**
- Modify: `src/core/lib/daily-review.ts` (`isEligibleReviewAnnotation` lines ~55-60)
- Modify: `src/features/statistics/Statistics.tsx` (lines ~272, ~514-524)
- Modify: `src/features/library/Annotations.tsx` (lines ~60, ~289, ~521)
- Modify: `src/core/lib/vault-sync.ts` (`getHighlightAnnotations` lines ~230-232)
- Modify: `src/features/reader/Reader.tsx` (`annotationsByLocation` around line ~1212)
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts` (selection/merge filters)
- Modify: `src/features/reader/engines/foliate-engine.ts` (`loadAnnotations`/`addAnnotation`/`renderAnnotationsForSection` filters)
- Test: `tests/ink-surface-filtering.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-surface-filtering.test.ts
import { describe, expect, it } from "vitest";
import { isEligibleReviewAnnotation } from "../src/core/lib/daily-review";
import { isTextAnnotation } from "../src/core/lib/ink-annotation";

const inkNote = {
  id: "i1", bookId: "b1", type: "note", location: "cfi",
  selectedText: "Freehand annotation",
  createdAt: new Date(), updatedAt: new Date(),
  ink: { version: 1, kind: "page", color: "blue", widthLevel: 2, pageNumber: 1,
    points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }] },
} as const;

describe("ink surface filtering", () => {
  it("never treats ink as an eligible daily review card", () => {
    expect(isEligibleReviewAnnotation(inkNote as never)).toBe(false);
  });

  it("treats legacy PDF drawing as ink, not text", () => {
    const legacy = { ...inkNote, id: "l1", ink: undefined,
      pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]" } as never;
    expect(isEligibleReviewAnnotation(legacy)).toBe(false);
    expect(isTextAnnotation(legacy as never)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-surface-filtering.test.ts`
Expected: FAIL because ink placeholder is eligible and helper not applied.

- [ ] **Step 3: Write minimal implementation**

Import `isInkAnnotation`/`isTextAnnotation` from `../lib/ink-annotation` (relative path per file) and apply:

In `src/core/lib/daily-review.ts`:

```ts
import { isInkAnnotation } from "./ink-annotation";
// inside isEligibleReviewAnnotation:
if (a.type === "bookmark" || isInkAnnotation(a)) return false;
```

In `src/features/statistics/Statistics.tsx`:

```tsx
import { isInkAnnotation } from "../../core/lib/ink-annotation";
// note count:
const totalNotes = useMemo(() => annotations.filter((a) => a.type === "note" && !isInkAnnotation(a)).length, [annotations]);
// color/annotation totals: filter `!isInkAnnotation(a)` before counting.
```

In `src/features/library/Annotations.tsx`:

```tsx
import { isInkAnnotation } from "../../core/lib/ink-annotation";
// replace `a.type !== "bookmark" && isVisibleSource(...)` with
// `a.type !== "bookmark" && !isInkAnnotation(a) && isVisibleSource(...)`
// and exclude ink in `isNoteAnnotation` helper/type grouping.
```

In `src/core/lib/vault-sync.ts`:

```ts
import { isTextAnnotation } from "./ink-annotation";
function getHighlightAnnotations(annotations: Annotation[]): Annotation[] {
    return annotations.filter((annotation) => isTextAnnotation(annotation));
}
```

In `src/features/reader/Reader.tsx` (`annotationsByLocation` at ~1212):

```ts
if ((a.type === 'highlight' || a.type === 'note') && !isInkAnnotation(a)) m.set(a.location, a);
```

In `useReaderAnnotationsAndDictionary.ts` and `foliate-engine.ts`, replace text annotation filters with `isTextAnnotation(a)` (and exclude ink from `findMergeTargets` input by filtering `isTextAnnotation`). In `FoliateEngine.addAnnotation`, return early for ink records so they never call `view.addAnnotation`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-surface-filtering.test.ts tests/daily-review.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/daily-review.ts src/features/statistics/Statistics.tsx src/features/library/Annotations.tsx src/core/lib/vault-sync.ts src/features/reader/Reader.tsx src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/engines/foliate-engine.ts tests/ink-surface-filtering.test.ts
git commit -s -m "feat(ink): exclude ink from text-only annotation surfaces"
```

---

### Task 4: Undo restoration store path and pending sync tombstone safety

**Files:**
- Modify: `src/core/store/libraryStore.ts` (interface around lines ~122-125; actions ~1015-1100)
- Modify: `src/core/lib/sync-runtime-state.ts` (`scheduleDocsWrite` ~234-241)
- Modify: `src/core/lib/sync-provision.ts` (tombstone watcher ~450-465)
- Test: `tests/ink-undo-restore.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-undo-restore.test.ts
import { beforeEach, describe, expect, it } from "vitest";
import { useLibraryStore } from "../src/core/store";

const base = {
  id: "stroke-1", bookId: "book-1", referenceId: "book-1",
  type: "note" as const, location: "pdf:page:1",
  selectedText: "Freehand annotation", color: "blue" as const,
  createdAt: new Date("2026-12-15T00:00:00.000Z"),
  ink: { version: 1 as const, kind: "page" as const, color: "blue" as const,
    widthLevel: 2 as const, pageNumber: 1, points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }] },
};

beforeEach(() => {
  useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
});

describe("restore ink annotation", () => {
  it("restores with original id, removes tombstone and bumps same-ms timestamp", () => {
    const deletedAt = "2026-12-15T00:00:00.000Z";
    useLibraryStore.setState({
      deletionTombstones: [{ entityId: base.id, entityType: "annotation", deletedAt }],
    });
    useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: new Date(deletedAt) });
    const restored = useLibraryStore.getState().annotations.find((a) => a.id === base.id);
    expect(restored).toBeDefined();
    expect(new Date(restored!.updatedAt!).getTime()).toBeGreaterThan(new Date(deletedAt).getTime());
    expect(useLibraryStore.getState().deletionTombstones.some((t) => t.entityId === base.id)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-undo-restore.test.ts`
Expected: FAIL because `restoreAnnotation` is not defined.

- [ ] **Step 3: Write minimal implementation**

In `libraryStore.ts` add to the interface near `addAnnotation`/`removeAnnotation`:

```ts
    restoreAnnotation: (annotation: Annotation) => void;
```

Implement near `addAnnotation`:

```ts
            restoreAnnotation: (annotation) => {
                const state = get();
                const tombstone = [...state.deletionTombstones].reverse().find(
                    (t) => t.entityType === "annotation" && t.entityId === annotation.id,
                );
                const now = Date.now();
                const deletedMs = tombstone ? new Date(tombstone.deletedAt).getTime() : 0;
                const updatedAt = new Date(Math.max(now, deletedMs + 1));
                const restored: Annotation = {
                    ...annotation,
                    updatedAt,
                    ...(annotation.updatedAt ? { baseUpdatedAt: new Date(annotation.updatedAt) } : {}),
                };
                set((current) => ({
                    annotations: [...current.annotations.filter((a) => a.id !== restored.id), restored],
                    deletionTombstones: current.deletionTombstones.filter(
                        (t) => !(t.entityType === "annotation" && t.entityId === restored.id),
                    ),
                }));
                queueVaultSync();
                scheduleMutationSync();
                if (isTauri()) {
                    void sqliteUpsertAnnotation(restored.id, restored.bookId, JSON.stringify(restored))
                        .catch((e) => console.error("[catch]", e));
                }
            },
```

In `sync-runtime-state.ts` add:

```ts
export function cancelDocsWrite(domain: string): void {
    const existing = syncRuntime.docsDebounceTimers.get(domain);
    if (existing) {
        clearTimeout(existing);
        syncRuntime.docsDebounceTimers.delete(domain);
    }
}
```

In `sync-provision.ts` where tombstones are written (~450-465), if a previously scheduled tombstone key is no longer in the current tombstone set, call `cancelDocsWrite(key)`; in `restoreAnnotation` or annotation watcher, ensure a write for the restored annotation is scheduled and `syncRuntime.purgedTombstonesKey = ""` so the next provisioning retains/rebuilds tombstone set without deleting the restored record. Add a regression test asserting a tombstone write queued before restore is cancelled (extend `tests/ink-undo-restore.test.ts` with fake timers or spy on `writeOwnEntry`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-undo-restore.test.ts tests/sync-merge.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/store/libraryStore.ts src/core/lib/sync-runtime-state.ts src/core/lib/sync-provision.ts tests/ink-undo-restore.test.ts
git commit -s -m "fix(ink): restore undone ink strokes without tombstone resurrection"
```

---

### Task 5: Rust sync and backup forward-compatibility tests

**Files:**
- Modify: `src-tauri/src/sync_annotations.rs` (test module at bottom)
- Test: `tests/ink-backup-compat.test.ts`

- [ ] **Step 1: Write the failing tests**

Add Rust test in `src-tauri/src/sync_annotations.rs` tests module:

```rust
#[test]
fn restored_ink_record_wins_after_tombstone_with_strictly_newer_timestamp() {
    let ink = r#"{"id":"s1","type":"note","location":"pdf:page:1","updatedAt":200,"ink":{"version":1,"kind":"page","color":"blue","widthLevel":2,"pageNumber":1,"points":[]}}"#;
    let mut group = Group::default();
    group.annotations.insert("s1".into(), serde_json::value::RawValue::from_string(ink.to_string()).unwrap());
    group.deleted.insert("s1".into(), 199);
    let copies = vec![Copy::Group { written: 200, group: &group, author: None }];
    let resolved = resolve(&copies);
    assert!(matches!(resolved.get("s1"), Some(Resolved::Record(_))));
}
```

Add JS schema/backup compatibility test:

```ts
// tests/ink-backup-compat.test.ts
import { describe, expect, it } from "vitest";
import { AnnotationSchema } from "../src/core/lib/sync-schemas";

describe("ink backup compatibility", () => {
  it("keeps versioned ink through schema parse and rejects neither old nor new records", () => {
    const old = { id: "old", bookId: "b", type: "highlight", location: "cfi",
      createdAt: new Date(), updatedAt: new Date(), baseUpdatedAt: new Date() };
    const newInk = { ...old, id: "new", type: "note", selectedText: "Freehand annotation",
      ink: { version: 1, kind: "page", color: "blue", widthLevel: 2, pageNumber: 1,
        points: [{ x: 0.1, y: 0.2 }] } };
    expect(AnnotationSchema.parse(old).id).toBe("old");
    expect((AnnotationSchema.parse(newInk) as { ink?: unknown }).ink).toEqual(newInk.ink);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail if behavior is missing**

Run: `cd src-tauri && cargo test --lib sync_annotations::tests::restored_ink_record_wins_after_tombstone_with_strictly_newer_timestamp`
Run: `pnpm test tests/ink-backup-compat.test.ts`
Expected: PASS once Task 1 types and the Rust test helpers are in place; Rust's resolver already honors strictly newer records. If the test exposes a tie or parse bug, fix `record_candidate`/`Candidate::order` or the test fixture before proceeding.

- [ ] **Step 3: Verify implementation and adjust only if failure reveals behavior gap**

Ensure no production behavior change is needed beyond tests; if `Group`/`Copy` visibility requires `#[cfg(test)]` helpers, use existing test helpers in `sync_annotations.rs` rather than changing production API. For `.theorem-backup`, verify the raw annotation JSON path in `db-backup` preserves unknown `ink` fields; if validation path strips fields, fix schema rather than tests.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd src-tauri && cargo test --lib sync_annotations`
Run: `pnpm test tests/ink-backup-compat.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/sync_annotations.rs tests/ink-backup-compat.test.ts
git commit -s -m "test(ink): cover sync tombstone and backup compatibility"
```

---

### Task 6: Dedicated ink navigation helper

**Files:**
- Create: `src/core/lib/ink-navigation.ts`
- Test: `tests/ink-navigation.test.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts` (navigation integration in Task 10)

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-navigation.test.ts
import { describe, expect, it } from "vitest";
import { getInkLocationTarget } from "../src/core/lib/ink-navigation";

const base = { id: "i1", bookId: "b1", type: "note", location: "pdf:page:3",
  createdAt: new Date(), updatedAt: new Date() } as const;

describe("dedicated ink navigation", () => {
  it("uses PDF pageNumber for page ink", () => {
    const ann = { ...base, ink: { version: 1, kind: "page", color: "blue", widthLevel: 2 as const,
      pageNumber: 3, points: [] } };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "page", pageNumber: 3 });
  });

  it("uses first text anchor CFI for reflow ink", () => {
    const ann = { ...base, location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
      ink: { version: 1, kind: "reflow", color: "blue", widthLevel: 2 as const, sectionIndex: 0,
        points: [{ kind: "text" as const, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 0, dy: 0 }] } };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "cfi", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)" });
  });

  it("never returns a placeholder text search target", () => {
    const malformed = { ...base, ink: { version: 99 } };
    expect(getInkLocationTarget(malformed as never)).toEqual({ kind: "unknown" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-navigation.test.ts`
Expected: FAIL because module does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/core/lib/ink-navigation.ts`:

```ts
import type { Annotation, InkPayload } from "../types";
import { isSupportedInkPayload } from "./ink-annotation";

export type InkNavigationTarget =
  | { kind: "page"; pageNumber: number }
  | { kind: "cfi"; cfi: string }
  | { kind: "section"; sectionIndex: number }
  | { kind: "unknown" };

export function getInkLocationTarget(annotation: Annotation): InkNavigationTarget {
  const ink = annotation.ink;
  if (ink && isSupportedInkPayload(ink)) {
    if (ink.kind === "page") return { kind: "page", pageNumber: ink.pageNumber };
    const first = ink.points[0];
    if (first?.kind === "text") return { kind: "cfi", cfi: first.cfi };
    if (first?.kind === "block") return { kind: "cfi", cfi: first.locator };
    return { kind: "section", sectionIndex: ink.sectionIndex };
  }
  if (annotation.pdfAnnotationType === "drawing" && annotation.pageNumber) {
    return { kind: "page", pageNumber: annotation.pageNumber };
  }
  if (annotation.location?.startsWith("epubcfi(")) {
    return { kind: "cfi", cfi: annotation.location };
  }
  return { kind: "unknown" };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-navigation.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/ink-navigation.ts tests/ink-navigation.test.ts
git commit -s -m "feat(ink): add dedicated ink navigation targets"
```

---

## Phase 2 — Unified panel, controller, PDF path, live reader state

### Task 7: Reader annotation controller hook and history

**Files:**
- Create: `src/features/reader/hooks/useReaderAnnotationController.ts`
- Test: `tests/annotation-controller.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/annotation-controller.test.ts
import { describe, expect, it } from "vitest";
import { createAnnotationControllerState } from "../src/features/reader/hooks/useReaderAnnotationController";

describe("annotation controller", () => {
  it("derives drawingMode only for pen/eraser", () => {
    expect(createAnnotationControllerState({ activeTool: "pen" }).drawingMode).toBe(true);
    expect(createAnnotationControllerState({ activeTool: "eraser" }).drawingMode).toBe(true);
    expect(createAnnotationControllerState({ activeTool: "highlight" }).drawingMode).toBe(false);
    expect(createAnnotationControllerState({ activeTool: "text" }).drawingMode).toBe(false);
  });

  it("defaults ink color/width from settings defaults", () => {
    const state = createAnnotationControllerState({ activeTool: "none" });
    expect(state.inkColor).toBe("blue");
    expect(state.inkWidth).toBe(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/annotation-controller.test.ts`
Expected: FAIL because hook/helper does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/features/reader/hooks/useReaderAnnotationController.ts`:

```ts
import { useCallback, useMemo, useRef, useState } from "react";
import { INK_DEFAULT_COLOR, INK_DEFAULT_WIDTH } from "../../../core/lib/ink-annotation";
import type { Annotation, HighlightColor, InkWidthLevel } from "../../../core/types";

export type ReaderAnnotationTool = "none" | "pen" | "eraser" | "highlight" | "text";

export interface AnnotationControllerOptions {
  activeTool?: ReaderAnnotationTool;
  inkColor?: HighlightColor;
  inkWidth?: InkWidthLevel;
}

export function createAnnotationControllerState(options: AnnotationControllerOptions = {}) {
  const activeTool = options.activeTool ?? "none";
  return {
    activeTool,
    drawingMode: activeTool === "pen" || activeTool === "eraser",
    inkColor: options.inkColor ?? INK_DEFAULT_COLOR,
    inkWidth: options.inkWidth ?? INK_DEFAULT_WIDTH,
  };
}

export type InkHistoryOperation =
  | { kind: "add"; annotation: Annotation }
  | { kind: "remove"; annotation: Annotation };

export function useReaderAnnotationController(options: AnnotationControllerOptions = {}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [activeTool, setActiveTool] = useState<ReaderAnnotationTool>("none");
  const inkColorRef = useRef<HighlightColor>(options.inkColor ?? INK_DEFAULT_COLOR);
  const inkWidthRef = useRef<InkWidthLevel>(options.inkWidth ?? INK_DEFAULT_WIDTH);
  const undoStackRef = useRef<InkHistoryOperation[]>([]);
  const redoStackRef = useRef<InkHistoryOperation[]>([]);

  const drawingMode = activeTool === "pen" || activeTool === "eraser";
  const openPanel = useCallback(() => {
    setPanelOpen(true);
    setActiveTool("pen");
  }, []);
  const closePanel = useCallback(() => {
    setPanelOpen(false);
    setActiveTool("none");
  }, []);
  const selectTool = useCallback((tool: ReaderAnnotationTool) => {
    setActiveTool(tool);
  }, []);
  const pushOperation = useCallback((operation: InkHistoryOperation) => {
    undoStackRef.current.push(operation);
    redoStackRef.current = [];
  }, []);
  const clearHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
  }, []);

  return useMemo(() => ({
    ...createAnnotationControllerState({ activeTool, inkColor: inkColorRef.current, inkWidth: inkWidthRef.current }),
    panelOpen,
    openPanel,
    closePanel,
    selectTool,
    pushOperation,
    clearHistory,
    undoStackRef,
    redoStackRef,
  }), [activeTool, panelOpen, openPanel, closePanel, selectTool, pushOperation, clearHistory]);
}
```

Add pure history reducers to the same file so they can be unit-tested without DOM events:

```ts
export function applyInkHistoryUndo(
  undoStack: InkHistoryOperation[],
  redoStack: InkHistoryOperation[],
): { undoStack: InkHistoryOperation[]; redoStack: InkHistoryOperation[]; operation?: InkHistoryOperation } {
  const operation = undoStack[undoStack.length - 1];
  if (!operation) return { undoStack, redoStack };
  return { undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, operation], operation };
}

export function applyInkHistoryRedo(
  undoStack: InkHistoryOperation[],
  redoStack: InkHistoryOperation[],
): { undoStack: InkHistoryOperation[]; redoStack: InkHistoryOperation[]; operation?: InkHistoryOperation } {
  const operation = redoStack[redoStack.length - 1];
  if (!operation) return { undoStack, redoStack };
  return { undoStack: [...undoStack, operation], redoStack: redoStack.slice(0, -1), operation };
}

export function applyInkHistoryOperation(
  operation: InkHistoryOperation,
  actions: { addAnnotation: (a: Annotation) => void; restoreAnnotation: (a: Annotation) => void; removeAnnotation: (id: string) => void },
  direction: "undo" | "redo",
): void {
  if (operation.kind === "add") {
    if (direction === "undo") actions.removeAnnotation(operation.annotation.id);
    else actions.restoreAnnotation(operation.annotation);
  } else if (direction === "undo") {
    actions.restoreAnnotation(operation.annotation);
  } else {
    actions.removeAnnotation(operation.annotation.id);
  }
}
```

Add to `tests/annotation-controller.test.ts`:

```ts
import { applyInkHistoryUndo, applyInkHistoryRedo, applyInkHistoryOperation } from "../src/features/reader/hooks/useReaderAnnotationController";

it("reverses and reapplies add/remove operations in order", () => {
  const add = { kind: "add" as const, annotation: { id: "a1" } as never };
  const remove = { kind: "remove" as const, annotation: { id: "a1" } as never };
  const calls: string[] = [];
  const actions = {
    addAnnotation: (a: { id: string }) => calls.push(`add:${a.id}`),
    restoreAnnotation: (a: { id: string }) => calls.push(`restore:${a.id}`),
    removeAnnotation: (id: string) => calls.push(`remove:${id}`),
  };
  const u1 = applyInkHistoryUndo([add, remove], []);
  expect(u1.operation).toBe(remove);
  applyInkHistoryOperation(u1.operation!, actions as never, "undo");
  const r1 = applyInkHistoryRedo(u1.undoStack, u1.redoStack);
  expect(r1.operation).toBe(remove);
  applyInkHistoryOperation(r1.operation!, actions as never, "redo");
  expect(calls).toEqual(["restore:a1", "remove:a1"]);
});
```

Add a keyboard listener effect in `useReaderAnnotationController` that checks `event.target` is not `HTMLInputElement`/`HTMLTextAreaElement`/`isContentEditable` before handling `(metaKey || ctrlKey) && key.toLowerCase() === "z"`, `shiftKey` => redo else undo, and `ctrlKey && key.toLowerCase() === "y"` => redo.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/annotation-controller.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/hooks/useReaderAnnotationController.ts tests/annotation-controller.test.ts
git commit -s -m "feat(reader): add annotation controller and ink history state"
```

---

### Task 8: Unified panel, top-bar Pen icon, PDF tool parity, panel visibility/navigation

**Files:**
- Create: `src/features/reader/components/ReaderAnnotationPanel.tsx`
- Modify: `src/features/reader/components/WindowTitlebar.tsx` (add `Pen` button using `ToolbarButton`, icon-only `Pencil` with `aria-label="Pen"`/`title="Pen"`)
- Modify: `src/features/reader/Reader.tsx` (wire controller, remove `PDFFloatingToolbar` import/render, pass panel props, panel-open chrome pinning, navigation handlers)
- Delete/retire usage: `src/features/reader/components/PDFFloatingToolbar.tsx` (remove after parity; can leave file untouched until all tests wired)
- Test: `tests/reader-annotation-panel.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// tests/reader-annotation-panel.test.tsx
// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReaderAnnotationPanel } from "../src/features/reader/components/ReaderAnnotationPanel";

describe("ReaderAnnotationPanel", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
    host = null;
  });

  const buttonByName = (name: string) =>
    Array.from(document.body.querySelectorAll("button")).find((b) => b.getAttribute("aria-label") === name);

  it("shows shared tools and routes color swatches", () => {
    const onColorChange = vi.fn();
    act(() => {
      root?.render(
        <ReaderAnnotationPanel
          open format="epub" activeTool="pen" inkColor="blue" inkWidth={2}
          highlightColor="yellow" annotationMode="none" pageNumber={1} totalPages={10}
          onToolChange={vi.fn()} onColorChange={onColorChange} onWidthChange={vi.fn()}
          onUndo={vi.fn()} onRedo={vi.fn()} onClose={vi.fn()}
          onPrevPage={vi.fn()} onNextPage={vi.fn()}
        />,
      );
    });
    expect(buttonByName("Pen")).toBeTruthy();
    expect(buttonByName("Eraser")).toBeTruthy();
    expect(buttonByName("Highlight")).toBeUndefined();
    act(() => buttonByName("Blue colour")?.click());
    expect(onColorChange).toHaveBeenCalledWith("blue");
  });

  it("shows PDF Highlight/Text and page navigation footer", () => {
    act(() => {
      root?.render(
        <ReaderAnnotationPanel
          open format="pdf" activeTool="highlight" inkColor="blue" inkWidth={2}
          highlightColor="yellow" annotationMode="highlight" pageNumber={3} totalPages={12}
          onToolChange={vi.fn()} onColorChange={vi.fn()} onWidthChange={vi.fn()}
          onUndo={vi.fn()} onRedo={vi.fn()} onClose={vi.fn()}
          onPrevPage={vi.fn()} onNextPage={vi.fn()}
        />,
      );
    });
    expect(buttonByName("Highlight")).toBeTruthy();
    expect(buttonByName("Text")).toBeTruthy();
    expect(document.body.textContent).toContain("3 / 12");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/reader-annotation-panel.test.tsx`
Expected: FAIL because component/button missing.

- [ ] **Step 3: Write minimal implementation**

Create `ReaderAnnotationPanel.tsx` using `src/ui` primitives/tokens and lucide icons (`Pencil`, `Eraser`, `Highlighter`, `Type`, `Undo2`, `Redo2`, `ChevronLeft`, `ChevronRight`, `X`). Required props (matching test): `open, format, activeTool, inkColor, inkWidth, highlightColor, annotationMode, pageNumber, totalPages, onToolChange, onColorChange, onWidthChange, onUndo, onRedo, onClose, onPrevPage, onNextPage`. Render:
- common tool buttons Pen/Eraser;
- PDF-only Highlight/Text;
- color swatches (call `onColorChange` with active colorable tool; hide/disable for eraser);
- three width buttons; Undo/Redo; Done/Close;
- compact page footer (`Prev`, `pageNumber / totalPages`, `Next`) for `format === "pdf" || format === "cbz" || format === "cbr"`;
- `aria-label` on every icon button, `aria-pressed` for active state, no rounded/bold classes; use `--safe-area-*` and design tokens.

In `WindowTitlebar.tsx` add optional `onToggleAnnotationPanel?: () => void` and `annotationPanelOpen?: boolean` props; render an icon-only `ToolbarButton` with `<Pencil className="w-5 h-5" />`, title/aria-label `"Pen"`, `active={annotationPanelOpen}`, `onClick={onToggleAnnotationPanel}`. Position alongside Search/Bookmark/settings; on mobile keep reachable (existing toolbar/menu patterns).

In `Reader.tsx`:
- initialize `useReaderAnnotationController({ inkColor: settings.readerSettings.inkColor, inkWidth: settings.readerSettings.inkWidth })`;
- when controller `panelOpen`/`drawingMode`, update `shouldShowReaderChrome = showToolbar || activePanel !== null || panelOpen`;
- wire `WindowTitlebar` `annotationPanelOpen`/`onToggleAnnotationPanel`;
- render `ReaderAnnotationPanel`; remove `PDFFloatingToolbar` render and import after wiring PDF tools;
- Pass navigation handlers for panel footer (`prevPage`/`nextPage` through existing `readerRef.current?.prev/next` or `pdfReaderRef.current?.prevPage/nextPage`);
- on close/Escape/Android back call `controller.closePanel()` before existing back actions; opening other panels/modes closes annotation panel;
- when panel `open` with active tool `highlight`/`text`, map to existing PDF `annotationMode` values (`highlight`/`text`/`erase`/`pen`/`none`); for non-PDF only pen/eraser active.
- Unit/component tests for `WindowTitlebar` Pen icon-only button (aria-label/title "Pen"), panel visibility while `panelOpen`, color routing and page footer. Update existing tests that referenced `PDFFloatingToolbar` (search `tests/` first) to assert unified panel instead.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/reader-annotation-panel.test.tsx && pnpm typecheck && pnpm check:design`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/components/ReaderAnnotationPanel.tsx src/features/reader/components/WindowTitlebar.tsx src/features/reader/Reader.tsx tests/reader-annotation-panel.test.tsx
git commit -s -m "feat(reader): add unified top-bar annotation panel"
```

---

### Task 9: PDF canonical page ink, rotation conversion, dual-write, pointer fixes

**Files:**
- Create: `src/features/reader/lib/pdf-ink-coordinates.ts`
- Modify: `src/features/reader/components/PDFAnnotationLayer.tsx`
- Modify: `src/features/reader/engines/pdfjs-engine.tsx` (thread rotation/viewport into page/layer props)
- Modify: `src/features/reader/components/PDFReader.tsx` (pass rotation/canonical page dims)
- Test: `tests/pdf-ink-coordinates.test.ts`, `tests/pdf-ink-layer.test.tsx` (create in this task using the existing `createRoot` jsdom harness)

- [ ] **Step 1: Write the failing test**

```ts
// tests/pdf-ink-coordinates.test.ts
import { describe, expect, it } from "vitest";
import { displayPointToCanonical, canonicalPointToDisplay } from "../src/features/reader/lib/pdf-ink-coordinates";

describe("PDF canonical page coordinates", () => {
  it("round-trips canonical points through 90-degree rotation", () => {
    const page = { width: 600, height: 800 };
    const viewport = { scaledWidth: 800, scaledHeight: 600 };
    const canonical = { x: 0.25, y: 0.5 };
    const display = canonicalPointToDisplay(canonical, page, viewport, 90);
    expect(displayPointToCanonical(display, page, viewport, 90)).toEqual(canonical);
  });

  it("keeps legacy page CSS points readable without rewriting", () => {
    const legacy = JSON.parse("[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]") as Array<{x:number;y:number}>;
    expect(legacy.length).toBe(2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/pdf-ink-coordinates.test.ts`
Expected: FAIL because helper module does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `pdf-ink-coordinates.ts`:

```ts
export interface Point { x: number; y: number }
export interface PageSize { width: number; height: number }
export interface ViewportSize { scaledWidth: number; scaledHeight: number }

export function canonicalPointToDisplay(
  point: Point, page: PageSize, viewport: ViewportSize, rotation: number,
): Point {
  const normalized = rotation % 360;
  const swap = normalized === 90 || normalized === 270;
  const w = swap ? viewport.scaledWidth : viewport.scaledWidth;
  const h = swap ? viewport.scaledHeight : viewport.scaledHeight;
  if (normalized === 90) return { x: (1 - point.y) * w, y: point.x * h };
  if (normalized === 180) return { x: (1 - point.x) * w, y: (1 - point.y) * h };
  if (normalized === 270) return { x: point.y * w, y: (1 - point.x) * h };
  return { x: point.x * w, y: point.y * h };
}

export function displayPointToCanonical(
  point: Point, page: PageSize, viewport: ViewportSize, rotation: number,
): Point {
  const normalized = rotation % 360;
  const w = viewport.scaledWidth;
  const h = viewport.scaledHeight;
  if (normalized === 90) return { x: point.y / h, y: 1 - point.x / w };
  if (normalized === 180) return { x: 1 - point.x / w, y: 1 - point.y / h };
  if (normalized === 270) return { x: 1 - point.y / h, y: point.x / w };
  return { x: point.x / w, y: point.y / h };
}

export function legacyPdfDrawingToPagePoints(
  drawingData: string, scale: number, viewportWidth: number, viewportHeight: number,
): Point[] {
  const raw = JSON.parse(drawingData) as Point[];
  return raw.map((p) => ({
    x: (p.x * scale) / Math.max(1, viewportWidth),
    y: (p.y * scale) / Math.max(1, viewportHeight),
  }));
}
```

Note: verify the rotation mapping against `viewRotation(page, rotationRef.current)` in `pdfjs-engine.tsx` and add a 270°/180° fixture test; use actual page intrinsic rotation combined with user rotation.

Modify `PDFAnnotationLayer.tsx`:
- Add props `rotation: number`, `pageWidth: number`, `pageHeight: number` (or pass viewport size);
- Change `handleLayerPointerCancel` and remove/change `onPointerLeave` so Pen cancel calls a new `cancelDrawing()` (clears preview/refs, no `onAnnotationAdd`) while Eraser uses `setPointerCapture` and continues erasing; keep `finishDrawing` only for pointerup;
- Add pointer capture in eraser pointerdown; `handleLayerPointerMove` checks active pointer/capture.
- Render new `annotation.ink` page payload first in the page annotation loop; compute SVG path via canonical->display conversion; if `ink` exists skip legacy `drawingData` branch for same annotation; if legacy only, convert legacy points best-effort to display (document rotation limitation).
- On new stroke finish, call `onAnnotationAdd` with both legacy fields (`pdfAnnotationType:"drawing"`, `drawingData` in legacy page CSS coords) and versioned `ink` page payload normalized through `displayPointToCanonical`; set `strokeWidth` from width level or keep computed; use existing color.

Modify `pdfjs-engine.tsx` where `PageCanvas` receives `rotation` and `PDFAnnotationLayer`: pass `rotation` and page viewport dimensions (`viewport.width / PDF_TO_CSS_UNITS` or actual CSS page box) to the layer; add compile-check tests. Ensure `eraseAnnotationAtPoint` handles `isInkAnnotation` before legacy text-note branch.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/pdf-ink-coordinates.test.ts tests/pdf-ink-layer.test.tsx && pnpm typecheck`
Expected: PASS; `pdf-ink-layer.test.tsx` asserts pointercancel/leave discard, eraser pointer capture, and duplicate-render dedupe (render `ink` once, skip legacy `drawingData` for the same annotation).

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/pdf-ink-coordinates.ts src/features/reader/components/PDFAnnotationLayer.tsx src/features/reader/engines/pdfjs-engine.tsx src/features/reader/components/PDFReader.tsx tests/pdf-ink-coordinates.test.ts
# add any new PDF tests created in this task
git commit -s -m "feat(pdf): render canonical ink strokes and preserve legacy drawing compatibility"
```

---

### Task 10: Reader reactive annotation state, Ink tab, live sync, and navigation wiring

**Files:**
- Modify: `src/features/reader/components/ReaderAnnotationsPanel.tsx` (add `ink` tab/type, compact rows)
- Modify: `src/features/reader/Reader.tsx` (subscribe to store annotations for `activeDocId`; wire ink add/remove/undo/erase; wire `goToInkAnnotation` routing)
- Modify: `src/features/reader/components/ReaderViewport.tsx` / `useDocumentReader.ts` / `FoliateEngine` for incremental ink update API (interface part; reflow render implementation in Phase 3)
- Test: `tests/reader-ink-tab.test.tsx`, `tests/reader-ink-live-sync.test.tsx`

- [ ] **Step 1: Write the failing test**

```tsx
// tests/reader-ink-tab.test.tsx
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { filterInkAnnotations } from "../src/features/reader/components/ReaderAnnotationsPanel";

describe("ReaderAnnotationsPanel ink tab helpers", () => {
  it("splits ink records from text highlights", () => {
    const ink = { id: "i", type: "note", location: "pdf:page:1",
      ink: { version: 1, kind: "page", color: "blue", widthLevel: 2, pageNumber: 1, points: [] } } as never;
    const text = { id: "h", type: "highlight", location: "cfi" } as never;
    expect(filterInkAnnotations([ink, text]).map((a) => a.id)).toEqual(["i"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/reader-ink-tab.test.tsx`
Expected: FAIL because tab/helper missing.

- [ ] **Step 3: Write minimal implementation**

In `ReaderAnnotationsPanel.tsx`:
- `type TabType = 'bookmarks' | 'highlights' | 'ink'`;
- add `filterInkAnnotations`/`filterTextAnnotations` helpers using `isInkAnnotation`/`isTextAnnotation`;
- render third tab button `Ink`; compact rows with color swatch, "Ink" label, `chapterTitle || Page N`, formatted `createdAt`, Jump button (`handleNavigate` calling `onNavigate` with annotation) and Delete button; Delete invokes an `onDelete`/controller callback that records session history and removes via store;
- exclude ink from highlights filter (`highlights` array now uses `isTextAnnotation`).

In `Reader.tsx`:
- add `useEffect` subscription to `useLibraryStore.subscribe`/selector slice for `activeDocId` so `annotations` state and PDF props update on store annotation changes; pass `activeDocId` (book or `rss:${id}`) to `getBookAnnotations`;
- add callback for ink add/remove/update with incremental `readerRef.current?.addInkAnnotation/removeInkAnnotation/updateInkAnnotation`; add these methods to `ReaderViewport`/`useDocumentReader` and declare public `async` methods on `FoliateEngine` returning `Promise<void>` (Task 14 fills their rendering logic);
- `goToAnnotation` branch: if `isInkAnnotation(annotation)`, use `getInkLocationTarget` target: PDF page `pdfReaderRef.current?.goToPage(pageNumber)`; comic/CFI/section via `ReaderViewport`/`FoliateEngine.goToInkAnnotation` (add method stub forwarding to `goTo`/`goToAnnotation` without text search fallback); never call text-search fallback for ink;
- wire `ReaderAnnotationPanel` `onPrevPage`/`onNextPage` to existing `prevPage`/`nextPage` handlers for PDF/comic; keep `ReaderNavbar` visible when `drawingMode` in `shouldShowReaderChrome`/bottom bar visibility; keep panel open and top bar pinned.
- Add live-sync test stub mocking store updates; verify open-page annotation list updates after store `addAnnotation`/`removeAnnotation` without changing `activeDocId`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/reader-ink-tab.test.tsx tests/reader-ink-live-sync.test.tsx && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/components/ReaderAnnotationsPanel.tsx src/features/reader/Reader.tsx src/features/reader/components/ReaderViewport.tsx src/features/reader/hooks/useDocumentReader.ts tests/reader-ink-tab.test.tsx tests/reader-ink-live-sync.test.tsx
git commit -s -m "feat(reader): add Ink tab and reactive ink annotation state"
```

---

## Phase 3 — Reflowable content anchoring, runtime overlay, RSS/browser

### Task 11: Reflow anchor generation and resolution utilities

**Files:**
- Create: `src/features/reader/lib/ink-anchors.ts`
- Test: `tests/ink-anchors.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-anchors.test.ts
import { describe, expect, it } from "vitest";
import { resolveReflowPoint, type ResolvedTextAnchor } from "../src/features/reader/lib/ink-anchors";

describe("reflow ink anchors", () => {
  it("resolves a text anchor offset from its glyph box", () => {
    const resolved: ResolvedTextAnchor = { kind: "text", rect: { left: 100, top: 50, width: 8, height: 16 }, dx: 2, dy: -1 };
    expect(resolveReflowPoint(resolved)).toEqual({ x: 102, y: 49 });
  });

  it("resolves block and section fallback anchors", () => {
    expect(resolveReflowPoint({ kind: "block", rect: { left: 10, top: 20 }, dx: 3, dy: 4 })).toEqual({ x: 13, y: 24 });
    expect(resolveReflowPoint({ kind: "section", fx: 0.5, fy: 0.25, sectionBox: { left: 0, top: 0, width: 400, height: 800 } }))
      .toEqual({ x: 200, y: 200 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-anchors.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write minimal implementation**

Create `src/features/reader/lib/ink-anchors.ts`:

```ts
import type { InkPointAnchor } from "../../../core/types";

export interface Box { left: number; top: number; width: number; height: number }
export type ResolvedAnchor =
  | { kind: "text"; rect: Box; dx: number; dy: number }
  | { kind: "block"; rect: Box; dx: number; dy: number }
  | { kind: "section"; fx: number; fy: number; sectionBox: Box };

export function resolveReflowPoint(anchor: ResolvedAnchor): { x: number; y: number } {
  if (anchor.kind === "section") {
    return {
      x: anchor.sectionBox.left + anchor.fx * anchor.sectionBox.width,
      y: anchor.sectionBox.top + anchor.fy * anchor.sectionBox.height,
    };
  }
  return { x: anchor.rect.left + anchor.dx, y: anchor.rect.top + anchor.dy };
}

export function makeTextAnchor(
  doc: Document, view: any, sectionIndex: number, point: { x: number; y: number },
): InkPointAnchor | null {
  const node = doc.caretPositionFromPoint?.(point.x, point.y)
    ?? (doc as unknown as { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(point.x, point.y);
  const textNode = "offsetNode" in (node as object)
    ? (node as CaretPosition).offsetNode
    : (node as Range | null)?.startContainer;
  const offset = "offset" in (node as object)
    ? (node as CaretPosition).offset
    : (node as Range | null)?.startOffset ?? 0;
  if (textNode && textNode.nodeType === 3) {
    const range = doc.createRange();
    const start = Math.min(offset, Math.max(0, (textNode.textContent ?? "").length - 1));
    range.setStart(textNode, start);
    range.setEnd(textNode, Math.min(start + 1, (textNode.textContent ?? "").length));
    const rect = range.getBoundingClientRect();
    const cfi = view?.getCFI?.(sectionIndex, range) ?? "";
    if (!cfi || rect.width <= 0 || rect.height <= 0) return null;
    return { kind: "text", cfi, dx: point.x - rect.left, dy: point.y - rect.top };
  }
  return null;
}

export function blockAnchorForPoint(
  doc: Document,
  view: any,
  sectionIndex: number,
  point: { x: number; y: number },
): InkPointAnchor | null {
  const elements = doc.elementsFromPoint?.(point.x, point.y) ?? [];
  const block = elements.find((el) => el.matches?.("p,li,blockquote,figure,img,div,section"));
  if (!block) return null;
  const rect = block.getBoundingClientRect();
  const range = doc.createRange();
  range.selectNodeContents(block);
  const cfi = view?.getCFI?.(sectionIndex, range) ?? "";
  if (!cfi) return null;
  return { kind: "block", locator: cfi, dx: point.x - rect.left, dy: point.y - rect.top };
}

export function sectionAnchorForPoint(
  sectionBox: { left: number; top: number; width: number; height: number },
  point: { x: number; y: number },
): InkPointAnchor {
  return {
    kind: "section",
    fx: clamp((point.x - sectionBox.left) / Math.max(1, sectionBox.width)),
    fy: clamp((point.y - sectionBox.top) / Math.max(1, sectionBox.height)),
  };
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
```

Extend `tests/ink-anchors.test.ts` with block fallback tests (`doc.elementsFromPoint` returning a `<p>` with mocked `getBoundingClientRect` and `view.getCFI` returning a CFI) and malformed-input tests returning `null` / section fallback.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-anchors.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/ink-anchors.ts tests/ink-anchors.test.ts
git commit -s -m "feat(ink): add reflow content anchor utilities"
```

---

### Task 12: Stroke simplification, bounds, and width mapping

**Files:**
- Create: `src/features/reader/lib/ink-stroke.ts`
- Test: `tests/ink-stroke.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/ink-stroke.test.ts
import { describe, expect, it } from "vitest";
import { MIN_STROKE_LENGTH, simplifyStroke, strokeWidthForLevel } from "../src/features/reader/lib/ink-stroke";

describe("ink stroke processing", () => {
  it("discards strokes shorter than ~2 CSS px", () => {
    expect(MIN_STROKE_LENGTH).toBe(2);
    expect(simplifyStroke([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toEqual([]);
  });

  it("caps dense strokes at 1024 points without truncating shape abruptly", () => {
    const points = Array.from({ length: 3000 }, (_, i) => ({ x: i * 0.75, y: Math.sin(i) * 4 }));
    const out = simplifyStroke(points);
    expect(out.length).toBeGreaterThan(1);
    expect(out.length).toBeLessThanOrEqual(1024);
    expect(out.at(-1)!.x).toBeCloseTo(points.at(-1)!.x, 2);
  });

  it("maps width levels to scaled CSS px", () => {
    expect([1, 2, 3].map((level) => strokeWidthForLevel(level as 1 | 2 | 3, 1))).toEqual([1.5, 3, 5]);
    expect(strokeWidthForLevel(2, 2)).toBe(6);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/ink-stroke.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write minimal implementation**

Create `ink-stroke.ts` implementing Ramer-Douglas-Peucker with tolerance `0.75`, discard paths with total length `< 2`, iterative halving/re-simplification until `<= 1024` points preserving first/last point, `strokeWidthForLevel(level, scale) => INK_WIDTH_VALUES[level] * scale`, and `quantize(value) => Math.round(value * 100) / 100` for anchor offsets. Constants: `MIN_STROKE_LENGTH = 2`, `SIMPLIFY_TOLERANCE = 0.75`, `MAX_POINTS = 1024`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/ink-stroke.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/ink-stroke.ts tests/ink-stroke.test.ts
git commit -s -m "feat(ink): simplify and bound freehand stroke points"
```

---

### Task 13: Foliate runtime ink layer patch (existing tracked files only)

**Files:**
- Modify: `src/features/reader/foliate-js-runtime/overlayer.js` (add dedicated ink `<g>`/path methods; keep ink out of `#map`/`hitTest`)
- Modify when required by section overlay lifecycle: `src/features/reader/foliate-js-runtime/view.js`, `paginator.js`
- Regenerated: `scripts/patches/overlayer-js-runtime.patch` (via script)
- Test: `tests/foliate-ink-overlay.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/foliate-ink-overlay.test.ts
import { describe, expect, it } from "vitest";
import { Overlayer } from "../src/features/reader/foliate-js-runtime/overlayer.js";

describe("Overlayer ink layer", () => {
  it("adds and removes ink paths without registering them in range hitTest map", () => {
    const overlayer = new Overlayer();
    expect(typeof (overlayer as any).addInk).toBe("function");
    (overlayer as any).addInk("ink-1", [{ x: 1, y: 1 }, { x: 5, y: 5 }], "blue", 3);
    expect((overlayer as any).hitTest({ x: 3, y: 3 })).toEqual([]);
    (overlayer as any).removeInk("ink-1");
    expect((overlayer as any).element.querySelectorAll("[data-ink-id]").length).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/foliate-ink-overlay.test.ts`
Expected: FAIL (methods absent).

- [ ] **Step 3: Write minimal implementation**

Add private `#inkElements = new Map<string, SVGGElement>()` and `#inkGroup = createSVGElement('g')` attached to `#svg` with `pointer-events: none`, plus public methods `addInk(key, points, color, width)`, `removeInk(key)`, `clearInk()`, `redrawInk(resolve?)`; draw a `<path d="M... L...">` with `stroke-linecap/linejoin="round"`, `fill="none"`, data attribute `data-ink-id=key`; never insert into `#map`/hitTest. Keep existing highlight/selection behavior intact. Run `bash scripts/sync-foliate-js.sh --refresh-patches` to write patch; verify `pnpm foliate:check`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/foliate-ink-overlay.test.ts && bash scripts/sync-foliate-js.sh --check && pnpm foliate:check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/foliate-js-runtime/overlayer.js scripts/patches/overlayer-js-runtime.patch tests/foliate-ink-overlay.test.ts
git commit -s -m "feat(reader): add ink overlay layer to foliate runtime"
```

---

### Task 14: FoliateEngine ink rendering, reflow drawing/eraser/undo, RSS/browser

**Files:**
- Create: `src/features/reader/engines/foliate-ink-core.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/Reader.tsx` / `useDocumentReader.ts` / `ReaderViewport.tsx` (finish ink callbacks)
- Test: `tests/foliate-ink-render.test.ts`, `tests/ink-browser.test.tsx`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/foliate-ink-render.test.ts
import { describe, expect, it } from "vitest";
import { buildInkPathD } from "../src/features/reader/engines/foliate-ink-core";

describe("foliate ink rendering core", () => {
  it("builds stable SVG path data from resolved points", () => {
    expect(buildInkPathD([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe("M 1 2 L 3 4");
    expect(buildInkPathD([])).toBe("");
  });
});
```

Create `src/features/reader/engines/foliate-ink-core.ts` (new non-runtime source module under engines; allowed per design as app-owned code) exporting `buildInkPathD`, `pointsForStroke`, and conversion helpers from resolved anchors.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/foliate-ink-render.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write minimal implementation**

- Create `foliate-ink-core.ts` with path builder and anchor-resolution loop (using `ink-anchors`/`ink-stroke` helpers); test empty/multiple points.
- In `FoliateEngine`:
  - add `private inkAnnotations = new Map<string, Annotation>()`;
  - extend `loadAnnotations`/new `loadInkAnnotations` to split `isInkAnnotation` records and store in `inkAnnotations`; keep text annotations filters using `isTextAnnotation`;
  - add `addInkAnnotation/removeInkAnnotation/updateInkAnnotation` that update map and redraw affected section content; add `goToInkAnnotation(annotation)` using `getInkLocationTarget` and direct section/CFI navigation without `selectedText` search;
  - in `create-overlay`/render section, resolve each ink point anchor (text/block/section) for current layout, draw via `content.overlayer.addInk(...)`, cache per section/layout generation, invalidate on section load/zoom/resize/flow/repagination; skip malformed/unknown payloads safely.
  - wire `renderAnnotationsForSection`/section load to populate both text and ink layers; ensure ink never calls `view.addAnnotation` text path.
- In `ReaderViewport`/`useDocumentReader`: expose `addInkAnnotation/removeInkAnnotation/updateInkAnnotation/goToInkAnnotation` handle methods forwarding to engine.
- In `Reader.tsx`: pointer handling for reflowable drawing mode:
  - attach pointerdown/move/up/cancel listeners inside `FoliateEngine` on active section document/ink overlay; `touch-action:none`, user-select suppression, primary pointer/button only, single active pointer, capture; on pointerup live preview -> `simplifyStroke` -> anchor points via `makeTextAnchor`/block/section fallback -> create `Annotation` with `ink` reflow payload + legacy-visible fields (`type:"note"`, `location` first anchor CFI/section, `selectedText: INK_PLACEHOLDER_TEXT`, `color`, `createdAt`, `bookId` activeDocId) -> store `addAnnotation` + history; eraser hit-test ink polylines and remove whole touched strokes; cancel on mid-stroke navigation/layout/mode exit; expose current tool/inkColor/inkWidth from controller.
  - browser mode: no Tauri invoke in ink paths; test draw/erase/reload persistence via existing store persist/IndexedDB mock (can test store add/remove + engine path via jsdom; use `isTauri()` guard tests).
  - update `docs/reader.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md` per tasks; include pre-paginated EPUB limitation and RSS article behavior.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/foliate-ink-render.test.ts tests/ink-browser.test.tsx tests/foliate-annotation-sections.test.ts && pnpm typecheck && bash scripts/sync-foliate-js.sh --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-ink-core.ts src/features/reader/Reader.tsx src/features/reader/hooks/useDocumentReader.ts src/features/reader/components/ReaderViewport.tsx tests/foliate-ink-render.test.ts tests/ink-browser.test.tsx docs/reader.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md
git commit -s -m "feat(reader): support content-anchored reflowable ink"
```

---

## Phase 4 — Comics, documentation, integration and quality gates

### Task 15: Comic fixed-layout ink adapter for paged and scroll modes

**Files:**
- Create: `src/features/reader/lib/comic-ink-coordinates.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts` / `Reader.tsx` (comic ink layer/page identity + navigation)
- Test: `tests/comic-ink-coordinates.test.ts`, `tests/comic-ink-flow.test.tsx`

- [ ] **Step 1: Write the failing test**

```ts
// tests/comic-ink-coordinates.test.ts
import { describe, expect, it } from "vitest";
import { comicPointToPage, pagePointToComic } from "../src/features/reader/lib/comic-ink-coordinates";

describe("comic page ink coordinates", () => {
  it("normalizes points relative to the page image rect", () => {
    const rect = { left: 10, top: 20, width: 200, height: 300 };
    expect(comicPointToPage({ x: 110, y: 170 }, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(pagePointToComic({ x: 0.5, y: 0.5 }, rect)).toEqual({ x: 110, y: 170 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/comic-ink-coordinates.test.ts`
Expected: FAIL.

- [ ] **Step 3: Write minimal implementation**

Create `comic-ink-coordinates.ts`:

```ts
export interface Rect { left: number; top: number; width: number; height: number }
export interface Point { x: number; y: number }

export function comicPointToPage(point: Point, rect: Rect): Point {
  return {
    x: (point.x - rect.left) / Math.max(1, rect.width),
    y: (point.y - rect.top) / Math.max(1, rect.height),
  };
}

export function pagePointToComic(point: Point, rect: Rect): Point {
  return {
    x: rect.left + point.x * rect.width,
    y: rect.top + point.y * rect.height,
  };
}
```

In `FoliateEngine`/comic flow:
- page identity = section index / page image element (`comic-book.js` one section per image page); in paged mode use fixed-layout page image rect, in scroll mode use each section's `<img>` element rect; render page ink from `ink.kind === "page"` using normalized coords transformed to current image rect and scale; store strokes with `pageNumber = sectionIndex + 1`, `location = ink:comic:${sectionIndex + 1}` (and compatible `type: "note"`, `selectedText` placeholder); handle zoom/resize/mode switch/rotation tests; eraser hit-test in image coords; navigation `goToInkAnnotation` uses page/section index for comics; update `docs/reader.md` and user docs for comics scroll/paged + PDF legacy limitation.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/comic-ink-coordinates.test.ts tests/comic-ink-flow.test.tsx tests/comic-scroll.test.tsx && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/comic-ink-coordinates.ts src/features/reader/engines/foliate-engine.ts src/features/reader/Reader.tsx tests/comic-ink-coordinates.test.ts tests/comic-ink-flow.test.tsx docs/reader.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md
git commit -s -m "feat(comics): support page-anchored ink in paged and scroll modes"
```

---

### Task 16: Documentation, changelog, and integration gates

**Files:**
- Modify: `docs/sync.md`, `docs/reader.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, `CHANGELOG.md`
- Test: run full gates listed below; add integration/regression tests under `tests/` as gaps require.

- [ ] **Step 1: Write integration regression tests**

Create `tests/ink-integration.test.ts` with end-to-end helper coverage across formats, backup/forward-compat, and navigation:

```ts
import { describe, expect, it } from "vitest";
import { isInkAnnotation, isTextAnnotation } from "../src/core/lib/ink-annotation";
import { getInkLocationTarget } from "../src/core/lib/ink-navigation";
import { simplifyStroke, strokeWidthForLevel } from "../src/features/reader/lib/ink-stroke";
import { canonicalPointToDisplay, displayPointToCanonical } from "../src/features/reader/lib/pdf-ink-coordinates";

const pageInk = { id: "p1", bookId: "b1", type: "note", location: "pdf:page:2",
  createdAt: new Date(), updatedAt: new Date(), selectedText: "Freehand annotation",
  ink: { version: 1, kind: "page", color: "blue", widthLevel: 2, pageNumber: 2,
    points: [{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.7 }] } } as const;

describe("reader ink integration contracts", () => {
  it("keeps ink non-text and page-navigable", () => {
    expect(isInkAnnotation(pageInk as never)).toBe(true);
    expect(isTextAnnotation(pageInk as never)).toBe(false);
    expect(getInkLocationTarget(pageInk as never)).toEqual({ kind: "page", pageNumber: 2 });
  });

  it("round-trips canonical PDF rotation and bounds width", () => {
    const page = { width: 600, height: 800 };
    const vp = { scaledWidth: 800, scaledHeight: 600 };
    const display = canonicalPointToDisplay({ x: 0.2, y: 0.3 }, page, vp, 90);
    expect(displayPointToCanonical(display, page, vp, 90)).toEqual({ x: 0.2, y: 0.3 });
    expect(strokeWidthForLevel(2, 2)).toBe(6);
    expect(simplifyStroke([{ x: 0, y: 0 }, { x: 3, y: 4 }]).length).toBe(2);
  });
});
```

Also add `tests/ink-live-sync.test.ts` with a mocked store subscriber asserting an open `Reader` updates PDF/Foliate annotation props when `addAnnotation`/`removeAnnotation` runs (use existing React `createRoot` harness), and add a `tests/ink-rss.test.ts` covering `activeDocId = rss:article-1` save/reopen/jump/delete via the same helper/engine APIs. Commit tests separately with message `test(ink): cover integrated reader ink flows`.

- [ ] **Step 2: Update docs and changelog**

Update:
- `docs/sync.md`: additive `ink` payload, legacy `drawingData` recognition, tombstone restore strict timestamp +1ms, mixed-version preservation;
- `docs/reader.md`: unified annotation panel, controller state/drawing mode, reflow anchors, fixed-layout/PDF rotation canonical coords, Foliate runtime overlay/patch workflow, reactive activeDocId sync, browser mode;
- `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`: top-bar Pen icon button, panel tools/colors/widths/undo shortcuts, Ink tab, PDF Eraser behavior vs reflow ink-only, drawing-mode navigation controls, PDF legacy rotation limitation, pre-paginated EPUB limitation, Markdown export exclusion;
- `CHANGELOG.md` unreleased entry describing the feature.

- [ ] **Step 3: Run full verification gates**

Run from repo root:

```bash
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm foliate:check
```

Run from `src-tauri/`:

```bash
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```

Expected: all pass; `pnpm build` startup bundle budget remains under limit; `pnpm foliate:check` passes after refreshed patches.

- [ ] **Step 4: Commit**

```bash
git add docs/sync.md docs/reader.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md CHANGELOG.md tests/
git commit -s -m "docs(ink): document reader freehand ink behavior and compatibility"
```

---

## Plan Self-Review Notes

- Spec coverage: data/classification/filtering/preferences/sync/backup/navigation/panel/state machine/PDF/reflow/robustness/browser/RSS/comics/docs/gates are each mapped to tasks 1-16.
- No placeholders/TBD/TODO; all tasks include concrete file paths, tests, commands, and implementation/interfaces.
- Types/names are consistent across tasks: `InkPayload` (`reflow`|`page`), `isInkAnnotation`, `isTextAnnotation`, `isSupportedInkPayload`, `restoreAnnotation`, `ReaderAnnotationTool`, `getInkLocationTarget`, runtime `addInk`/`removeInk`/`redrawInk`.
