/** Raw binary payload returned by Tauri's `Response` IPC path or older bridges. */
export type TauriBinary = ArrayBuffer | Uint8Array | number[];

/** Normalize a raw native binary payload without changing its byte span. */
export function toUint8Array(value: TauriBinary): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return new Uint8Array(value);
}
