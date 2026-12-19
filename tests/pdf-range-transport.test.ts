import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { TauriPdfRangeTransport } from "../src/features/reader/engines/pdf/pdf-helpers";

describe("TauriPdfRangeTransport", () => {
    beforeEach(() => {
        mocks.invoke.mockReset();
    });

    it("forwards exact bytes from an ArrayBuffer range response", async () => {
        mocks.invoke.mockResolvedValue(new Uint8Array([4, 5, 6, 7]).buffer);
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);
        const events: Array<{ begin: number; chunk: Uint8Array }> = [];
        transport.transportReady((event: { type: string; begin: number; chunk: Uint8Array }) => {
            if (event.type === "range") events.push({ begin: event.begin, chunk: event.chunk });
        });

        transport.requestDataRange(10, 14);

        await vi.waitFor(() => expect(events).toHaveLength(1));
        expect(events[0].begin).toBe(10);
        expect([...events[0].chunk]).toEqual([4, 5, 6, 7]);
    });

    it("rejects when a positive-length range returns zero bytes", async () => {
        mocks.invoke.mockResolvedValue(new ArrayBuffer(0));
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);

        transport.requestDataRange(0, 10);

        await expect(transport.failed).rejects.toThrow("PDF range read returned no bytes");
    });

    it("rejects when the native range read fails", async () => {
        mocks.invoke.mockRejectedValue(new Error("disk error"));
        const transport = new TauriPdfRangeTransport("/book.pdf", 100);

        transport.requestDataRange(0, 10);

        await expect(transport.failed).rejects.toThrow("disk error");
    });
});
