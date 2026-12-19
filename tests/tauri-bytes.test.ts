import { describe, expect, it } from "vitest";
import { toUint8Array } from "../src/core/lib/tauri-bytes";

describe("toUint8Array", () => {
    it("wraps ArrayBuffer payloads zero-copy", () => {
        const input = new Uint8Array([1, 2, 3, 4]).buffer;
        const result = toUint8Array(input);
        expect(result.buffer).toBe(input);
        expect([...result]).toEqual([1, 2, 3, 4]);
    });

    it("preserves offset and length for Uint8Array views", () => {
        const padded = new Uint8Array([9, 9, 5, 6, 9]);
        const view = padded.subarray(2, 4);
        const result = toUint8Array(view);
        expect(result).toBe(view);
        expect(result.byteOffset).toBe(2);
        expect([...result]).toEqual([5, 6]);
    });

    it("copies byte arrays", () => {
        const result = toUint8Array([7, 8, 9]);
        expect([...result]).toEqual([7, 8, 9]);
    });
});
