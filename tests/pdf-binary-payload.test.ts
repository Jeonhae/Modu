import { describe, expect, it } from "vitest";
import { toSerializablePdfData } from "../src/features/reader/engines/pdf/pdf-helpers";

describe("toSerializablePdfData", () => {
    it("preserves bytes from a Tauri ArrayBuffer response", () => {
        const input = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
        const result = toSerializablePdfData(input as unknown as Uint8Array);
        expect([...result]).toEqual([0x25, 0x50, 0x44, 0x46]);
    });

    it("preserves bytes from an offset Uint8Array view", () => {
        const padded = new Uint8Array([9, 9, 1, 2, 3, 9]);
        const result = toSerializablePdfData(padded.subarray(2, 5));
        expect([...result]).toEqual([1, 2, 3]);
    });

    it("preserves bytes from a byte array response", () => {
        const result = toSerializablePdfData([1, 2, 3] as unknown as Uint8Array);
        expect([...result]).toEqual([1, 2, 3]);
    });
});
