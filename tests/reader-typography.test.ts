import { describe, expect, it } from "vitest";
import {
    DEFAULT_READER_FONT_SIZE,
    MIN_READER_MEASURE_PX,
    READER_MEASURE_EM,
    formatEffectiveFontSizePx,
    resolveEffectiveReaderFontSize,
    resolveReaderMeasureCap,
} from "../src/features/reader/lib/reader-typography";

describe("reader typography", () => {
    it("combines font size and zoom multiplier into effective font size", () => {
        expect(resolveEffectiveReaderFontSize(18, 1)).toBe(18);
        expect(resolveEffectiveReaderFontSize(18, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(27, 1)).toBe(
            resolveEffectiveReaderFontSize(18, 1.5),
        );
        expect(resolveEffectiveReaderFontSize(18, 1.1)).toBe(19.8);
        expect(resolveEffectiveReaderFontSize(17, 1.1)).toBe(18.7);
    });

    it("falls back for missing, non-positive, or non-finite inputs", () => {
        expect(resolveEffectiveReaderFontSize(undefined, undefined)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveEffectiveReaderFontSize(null, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(0, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(-4, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(Number.NaN, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(Number.POSITIVE_INFINITY, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(24, 0)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, -1)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, Number.NaN)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, Number.POSITIVE_INFINITY)).toBe(24);
        expect(resolveEffectiveReaderFontSize(-0, 1)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(
            resolveEffectiveReaderFontSize("24" as unknown as number, 2),
        ).toBe(DEFAULT_READER_FONT_SIZE * 2);
        expect(
            resolveEffectiveReaderFontSize({} as unknown as number, "1.5" as unknown as number),
        ).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveEffectiveReaderFontSize(Number.MAX_VALUE, 2)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveEffectiveReaderFontSize(Number.MAX_VALUE, 1)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveEffectiveReaderFontSize(Number.MIN_VALUE, 1)).toBe(DEFAULT_READER_FONT_SIZE);
    });

    it("does not add an upper-bound clamp", () => {
        expect(resolveEffectiveReaderFontSize(32, 4)).toBe(128);
    });

    it("computes measure cap from effective font size with the 480px floor", () => {
        expect(resolveReaderMeasureCap(18)).toBe(18 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(27)).toBe(27 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(19.8)).toBe(792);
        expect(resolveReaderMeasureCap(11)).toBe(MIN_READER_MEASURE_PX);
        expect(resolveReaderMeasureCap(12)).toBe(Math.max(MIN_READER_MEASURE_PX, 12 * READER_MEASURE_EM));
        expect(resolveReaderMeasureCap(0)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(-4)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.POSITIVE_INFINITY)).toBe(
            DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM,
        );
        expect(resolveReaderMeasureCap(null)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(undefined)).toBe(
            DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM,
        );
        expect(resolveReaderMeasureCap("18" as unknown as number)).toBe(
            DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM,
        );
        expect(resolveReaderMeasureCap(Number.MAX_VALUE)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.MIN_VALUE)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    });

    it("formats effective font sizes consistently", () => {
        expect(formatEffectiveFontSizePx(18)).toBe("18px");
        expect(formatEffectiveFontSizePx(19.8)).toBe("19.8px");
        expect(formatEffectiveFontSizePx(18 * 1.1)).toBe("19.8px");
        expect(formatEffectiveFontSizePx(17 * 1.1)).toBe("18.7px");
        expect(formatEffectiveFontSizePx(Number.NaN)).toBe("18px");
        expect(formatEffectiveFontSizePx(0)).toBe("18px");
        expect(formatEffectiveFontSizePx(-4)).toBe("18px");
        expect(formatEffectiveFontSizePx(-0)).toBe("18px");
        expect(formatEffectiveFontSizePx(Number.POSITIVE_INFINITY)).toBe("18px");
        expect(formatEffectiveFontSizePx("19.8" as unknown as number)).toBe("18px");
        expect(formatEffectiveFontSizePx(null)).toBe("18px");
        expect(formatEffectiveFontSizePx(Number.MAX_VALUE)).toBe("18px");
        expect(formatEffectiveFontSizePx(Number.MIN_VALUE)).toBe("18px");
    });
});
