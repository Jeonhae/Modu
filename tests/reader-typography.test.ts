import { describe, expect, it } from "vitest";
import {
    DEFAULT_READER_FONT_SIZE,
    MIN_READER_MEASURE_PX,
    READER_MEASURE_EM,
    formatReaderFontSizePx,
    resolveInkBaseScale,
    resolveReaderFontSize,
    resolveReaderMeasureCap,
} from "../src/features/reader/lib/reader-typography";

describe("reader typography", () => {
    it("sanitizes the base font size without applying Layout Zoom", () => {
        expect(resolveReaderFontSize(18)).toBe(18);
        expect(resolveReaderFontSize(27)).toBe(27);
        expect(resolveReaderFontSize(17.12345)).toBe(17.1235);
        expect(resolveReaderFontSize(undefined)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(null)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(0)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(-4)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.POSITIVE_INFINITY)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.MAX_VALUE)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.MIN_VALUE)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize("24" as unknown as number)).toBe(DEFAULT_READER_FONT_SIZE);
    });

    it("formats base font size in CSS pixels", () => {
        expect(formatReaderFontSizePx(18)).toBe("18px");
        expect(formatReaderFontSizePx(19.8)).toBe("19.8px");
        expect(formatReaderFontSizePx(Number.NaN)).toBe("18px");
        expect(formatReaderFontSizePx(0)).toBe("18px");
        expect(formatReaderFontSizePx(-4)).toBe("18px");
        expect(formatReaderFontSizePx(Number.MAX_VALUE)).toBe("18px");
    });

    it("computes measure cap from base font size with the 480px floor", () => {
        expect(resolveReaderMeasureCap(18)).toBe(18 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(27)).toBe(27 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(11)).toBe(MIN_READER_MEASURE_PX);
        expect(resolveReaderMeasureCap(0)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.MAX_VALUE)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    });

    it("computes ink base scale from base font size only", () => {
        expect(resolveInkBaseScale(18)).toBe(1);
        expect(resolveInkBaseScale(24)).toBe(4 / 3);
        expect(resolveInkBaseScale(27)).toBe(1.5);
        expect(resolveInkBaseScale(36)).toBe(2);
        expect(resolveInkBaseScale(0)).toBe(1);
        expect(resolveInkBaseScale(-4)).toBe(1);
        expect(resolveInkBaseScale(Number.NaN)).toBe(1);
        expect(resolveInkBaseScale(Number.POSITIVE_INFINITY)).toBe(1);
        expect(resolveInkBaseScale(undefined)).toBe(1);
    });
});
