import { describe, expect, it } from "vitest";
import { buildFallbackCoverSvg } from "../src/core/lib/cover-extractor";

describe("buildFallbackCoverSvg", () => {
    it("brands the fallback cover with Modu and drops the old Theorem emblem", () => {
        const svg = buildFallbackCoverSvg("Dune", "Frank Herbert");

        expect(svg).toContain("MODU CLASSICS");
        expect(svg).toContain(">MODU<");
        expect(svg).not.toContain("THEOREM");
        expect(svg).not.toContain('transform="translate(442, 1170)"');
        expect(svg).not.toContain('width="3.5"');
        expect(svg).not.toContain('height="28"');
        expect(svg).not.toContain('width="18"');
    });

    it("escapes characters in the title and author", () => {
        const svg = buildFallbackCoverSvg("Dune & <Messiah>", "Frank & > Herbert");

        expect(svg).toContain("Dune &amp; &lt;Messiah&gt;");
        expect(svg).toContain("Frank &amp; &gt; Herbert");
        expect(svg).not.toContain("Dune & <Messiah>");
        expect(svg).not.toContain("Frank & > Herbert");
    });
});
