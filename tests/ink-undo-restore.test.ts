// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeletionTombstone } from "../src/core/types";

const mockEnv = vi.hoisted(() => ({ isTauri: false }));
const ipcCalls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
const docsWrites: Array<{ key: string; value: string }> = [];
vi.mock("../src/core/lib/env", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/core/lib/env")>()),
    isTauri: () => mockEnv.isTauri,
}));
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async (cmd: string, args: Record<string, unknown> = {}) => {
        ipcCalls.push({ cmd, args });
        if (cmd === "docs_set_entry") {
            docsWrites.push({ key: args.key as string, value: args.value as string });
        }
        if (cmd === "docs_set_entries") {
            docsWrites.push(...(args.entries as Array<{ key: string; value: string }>));
        }
        return null;
    }),
}));

vi.mock("../src/core/lib/device-sync", () => ({
    irohStart: async () => undefined,
    getPairedDevices: async () => [],
    downloadBookFile: async () => null,
}));

import { useLibraryStore } from "../src/core/store";
import { provisionToIrohDocs, subscribeZustandToIrohDocs } from "../src/core/lib/sync-orchestrator";
import { mergeIncomingData } from "../src/core/lib/sync-merge-engine";
import { syncRuntime } from "../src/core/lib/sync-runtime-state";

const base = {
    id: "stroke-1",
    bookId: "book-1",
    referenceId: "book-1",
    type: "note" as const,
    location: "pdf:page:1",
    selectedText: "Freehand annotation",
    color: "blue" as const,
    createdAt: new Date("2026-12-15T00:00:00.000Z"),
    ink: {
        version: 1 as const,
        kind: "page" as const,
        color: "blue" as const,
        widthLevel: 2 as const,
        pageNumber: 1,
        points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
    },
};

const tombstone = (
    entityId: string,
    entityType: DeletionTombstone["entityType"] = "annotation",
    deletedAt = "2026-12-15T00:00:00.000Z",
): DeletionTombstone => ({ entityId, entityType, deletedAt });

let stopBridge: (() => void) | undefined;

beforeEach(() => {
    ipcCalls.length = 0;
    docsWrites.length = 0;
    stopBridge = undefined;
    useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
    for (const timer of syncRuntime.docsDebounceTimers.values()) clearTimeout(timer);
    syncRuntime.docsDebounceTimers.clear();
    syncRuntime.provisionedValues.clear();
    syncRuntime.purgedTombstonesKey = null;
    syncRuntime.lastProvisionFingerprint = "";
    syncRuntime.forceReProvision = false;
    syncRuntime.bridgePaused = true;
    syncRuntime.legacyPeers = true;
    mockEnv.isTauri = false;
});

afterEach(() => {
    stopBridge?.();
    mockEnv.isTauri = false;
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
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

    it("increments by 1ms when the undo happens in the same millisecond as the deletion", () => {
        const deletedAt = "2026-12-15T12:34:56.789Z";
        vi.useFakeTimers();
        vi.setSystemTime(new Date(deletedAt));
        useLibraryStore.setState({ deletionTombstones: [tombstone(base.id, "annotation", deletedAt)] });
        useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: new Date(deletedAt) });
        const restored = useLibraryStore.getState().annotations.find((a) => a.id === base.id);
        expect(restored!.updatedAt!.toISOString()).toBe("2026-12-15T12:34:56.790Z");
        expect(restored!.baseUpdatedAt?.toISOString()).toBe(deletedAt);
    });

    it("restores with a current timestamp when there is no tombstone", () => {
        vi.useFakeTimers();
        const now = new Date("2026-12-16T08:00:00.000Z");
        vi.setSystemTime(now);
        useLibraryStore.getState().restoreAnnotation(base);
        const restored = useLibraryStore.getState().annotations.find((a) => a.id === base.id);
        expect(restored).toBeDefined();
        expect(restored!.updatedAt?.toISOString()).toBe(now.toISOString());
        expect(restored!.baseUpdatedAt).toBeUndefined();
    });

    it("records the prior updatedAt as baseUpdatedAt so sync sees the edit base", () => {
        const prior = new Date("2026-12-14T12:00:00.000Z");
        useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: prior });
        const restored = useLibraryStore.getState().annotations.find((a) => a.id === base.id);
        expect(restored!.baseUpdatedAt?.toISOString()).toBe(prior.toISOString());
        expect(restored!.updatedAt!.getTime()).toBeGreaterThan(prior.getTime());
    });

    it("removes only the matching annotation tombstone", () => {
        useLibraryStore.setState({
            deletionTombstones: [
                tombstone(base.id),
                tombstone(base.id, "book"),
                tombstone("stroke-2"),
            ],
        });
        useLibraryStore.getState().restoreAnnotation(base);
        expect(useLibraryStore.getState().deletionTombstones).toEqual([
            tombstone(base.id, "book"),
            tombstone("stroke-2"),
        ]);
    });

    it("preserves the ink payload and fields and replaces rather than duplicates an existing id", () => {
        useLibraryStore.setState({
            annotations: [{ ...base, selectedText: "stale copy" }],
            deletionTombstones: [tombstone(base.id)],
        });
        useLibraryStore.getState().restoreAnnotation(base);
        const restored = useLibraryStore.getState().annotations.filter((a) => a.id === base.id);
        expect(restored).toHaveLength(1);
        expect(restored[0].selectedText).toBe(base.selectedText);
        expect(restored[0].referenceId).toBe(base.referenceId);
        expect(restored[0].color).toBe(base.color);
        expect(restored[0].ink).toEqual(base.ink);
    });

    it("resets sync purge state so the restored record is not purged", () => {
        useLibraryStore.setState({ deletionTombstones: [tombstone(base.id)] });
        syncRuntime.purgedTombstonesKey = `annotation:${base.id}`;
        useLibraryStore.getState().restoreAnnotation(base);
        expect(syncRuntime.purgedTombstonesKey).toBeNull();
    });

    it("leaves purge state alone when restoring without a matching tombstone", () => {
        syncRuntime.purgedTombstonesKey = "book:other";
        useLibraryStore.getState().restoreAnnotation(base);
        expect(syncRuntime.purgedTombstonesKey).toBe("book:other");
    });

    it("persists the restored annotation through SQLite upsert", async () => {
        mockEnv.isTauri = true;
        useLibraryStore.setState({ deletionTombstones: [tombstone(base.id)] });
        useLibraryStore.getState().restoreAnnotation(base);
        await vi.waitFor(() => {
            expect(ipcCalls.some((c) => c.cmd === "sqlite_upsert_annotation")).toBe(true);
        });
        const upsert = ipcCalls.find((c) => c.cmd === "sqlite_upsert_annotation");
        expect(upsert?.args.id).toBe(base.id);
        expect(upsert?.args.bookId).toBe(base.bookId);
        expect(JSON.parse(upsert!.args.annotationJson as string).ink).toEqual(base.ink);
    });
});

describe("restore ink annotation sync bridge", () => {
    it("cancels a pending tombstone write and writes the restored annotation", async () => {
        vi.useFakeTimers();
        syncRuntime.bridgePaused = false;
        syncRuntime.legacyPeers = false;
        useLibraryStore.setState({ annotations: [base], deletionTombstones: [] });
        stopBridge = subscribeZustandToIrohDocs();

        useLibraryStore.getState().removeAnnotation(base.id);
        await vi.advanceTimersByTimeAsync(100);
        expect(syncRuntime.docsDebounceTimers.has(`tomb:annotation:${base.id}`)).toBe(true);

        useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: new Date("2026-12-15T00:00:00.000Z") });
        await vi.advanceTimersByTimeAsync(1000);

        const keys = docsWrites.map((w) => w.key);
        expect(keys).not.toContain(`tomb:annotation:${base.id}`);
        expect(keys).toContain(`anno:book-1:${base.id}`);
        const write = docsWrites.find((w) => w.key === `anno:book-1:${base.id}`);
        expect(JSON.parse(write!.value).ink).toEqual(base.ink);
    });

    it("still writes tombstones for other annotations that stay deleted", async () => {
        vi.useFakeTimers();
        syncRuntime.bridgePaused = false;
        syncRuntime.legacyPeers = false;
        const other = { ...base, id: "stroke-2" };
        useLibraryStore.setState({ annotations: [base, other], deletionTombstones: [] });
        stopBridge = subscribeZustandToIrohDocs();

        useLibraryStore.getState().removeAnnotation(base.id);
        useLibraryStore.getState().removeAnnotation(other.id);
        await vi.advanceTimersByTimeAsync(100);
        useLibraryStore.getState().restoreAnnotation(base);
        await vi.advanceTimersByTimeAsync(1000);

        const keys = docsWrites.map((w) => w.key);
        expect(keys).not.toContain(`tomb:annotation:${base.id}`);
        expect(keys).toContain(`tomb:annotation:${other.id}`);
    });

    it("provisioning purges only remaining tombstones and writes the restored record", async () => {
        const deletedAt = "2026-12-15T00:00:00.000Z";
        useLibraryStore.setState({
            annotations: [],
            deletionTombstones: [tombstone(base.id), tombstone("stroke-2")],
        });
        syncRuntime.purgedTombstonesKey = `annotation:${base.id}|annotation:stroke-2`;
        useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: new Date(deletedAt) });

        await provisionToIrohDocs();

        const purge = ipcCalls.filter((c) => c.cmd === "docs_purge_entities").at(-1);
        expect(purge?.args.entities).toEqual([{ entityType: "annotation", entityId: "stroke-2" }]);
        const retain = ipcCalls.filter((c) => c.cmd === "docs_retain_own_entries").at(-1);
        expect(retain?.args).toEqual({ prefix: "tomb:", keep: ["tomb:annotation:stroke-2"] });
        expect(docsWrites.some((w) => w.key === `anno:book-1:${base.id}`)).toBe(true);
    });

    it("an empty tombstone set still retains an empty tombstone list, including after restart", async () => {
        // Restart-equivalent: the in-memory purge marker starts at the sentinel.
        syncRuntime.purgedTombstonesKey = null;
        useLibraryStore.setState({ annotations: [], deletionTombstones: [] });

        await provisionToIrohDocs();

        const purge = ipcCalls.filter((c) => c.cmd === "docs_purge_entities").at(-1);
        expect(purge?.args.entities).toEqual([]);
        const retain = ipcCalls.filter((c) => c.cmd === "docs_retain_own_entries").at(-1);
        expect(retain?.args).toEqual({ prefix: "tomb:", keep: [] });

        ipcCalls.length = 0;
        await provisionToIrohDocs();
        expect(ipcCalls.filter((c) => c.cmd === "docs_retain_own_entries")).toHaveLength(0);
    });

    it("an incoming older deletion tombstone cannot re-delete a restored annotation", async () => {
        const deletedAt = new Date(Date.now() - 1000).toISOString();
        useLibraryStore.setState({ deletionTombstones: [tombstone(base.id, "annotation", deletedAt)] });
        useLibraryStore.getState().restoreAnnotation({ ...base, updatedAt: new Date(deletedAt) });

        await mergeIncomingData({
            deletion_tombstones: JSON.stringify([tombstone(base.id, "annotation", deletedAt)]),
        });

        const state = useLibraryStore.getState();
        expect(state.annotations.some((a) => a.id === base.id)).toBe(true);
        expect(state.deletionTombstones.some((t) => t.entityId === base.id)).toBe(false);
    });
});
