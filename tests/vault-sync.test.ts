import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
    buildVocabularyMarkdown,
    buildBookPageMarkdown,
    buildBookPages,
    syncVaultMarkdownSnapshot,
} from "../src/core/lib/vault-sync";
import type { Annotation, Book, VocabularyTerm } from "../src/core/types";

vi.mock("../src/core/lib/env", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/core/lib/env")>()),
    isTauri: () => true,
}));

vi.mock("@tauri-apps/api/core", () => ({
    invoke: async () => {
        throw new Error("native export unavailable in test");
    },
}));

vi.mock("@tauri-apps/plugin-fs", async () => {
    const fs = await import("node:fs/promises");
    return {
        mkdir: (path: string, options?: { recursive?: boolean }) => fs.mkdir(path, options),
        writeTextFile: (path: string, content: string) => fs.writeFile(path, content, "utf8"),
        remove: (path: string) => fs.rm(path, { force: true }),
    };
});

describe("Vault Sync — Lemma FSRS Vocabulary Deck", () => {
    const mockTerms: VocabularyTerm[] = [
        {
            id: "vocab-1",
            term: "ephemeral",
            normalizedTerm: "ephemeral",
            language: "en",
            phonetic: "ɪˈfɛm(ə)rəl",
            meanings: [
                {
                    partOfSpeech: "adjective",
                    definitions: ["Lasting for a very short time."],
                    provider: "mdict",
                },
                {
                    partOfSpeech: "noun",
                    definitions: ["An ephemeral plant or insect."],
                    provider: "mdict",
                },
            ],
            providerHistory: ["mdict"],
            contexts: ["The beauty of the cherry blossoms was ephemeral."],
            createdAt: new Date("2026-09-01T10:00:00Z"),
        },
        {
            id: "vocab-2",
            term: "solitude",
            normalizedTerm: "solitude",
            language: "en",
            phonetic: "ˈsɒlɪtjuːd",
            meanings: [
                {
                    partOfSpeech: "noun",
                    definitions: ["The state or situation of being alone."],
                    provider: "free-dictionary",
                },
            ],
            providerHistory: ["free-dictionary"],
            contexts: [],
            createdAt: new Date("2026-09-02T10:00:00Z"),
        },
    ];

    it("generates frontmatter containing flashcards tag for Lemma auto-discovery", () => {
        const md = buildVocabularyMarkdown(mockTerms, "2026-09-11T12:00:00.000Z");
        expect(md).toContain("tags:\n  - flashcards\n  - modu\n  - vocabulary");
        expect(md).toContain('title: "Modu Vocabulary"');
        expect(md).toContain('type: "modu-vocabulary"');
        expect(md).toContain("# Modu Vocabulary");
        expect(md).toContain("terms_total: 2");
    });

    it("formats cards with ---card--- separator and Lemma-compatible front/back", () => {
        const md = buildVocabularyMarkdown(mockTerms, "2026-09-11T12:00:00.000Z");

        // Verify card delimiter
        expect(md).toContain("---card---");
        // Verify block ID format ^fsrs-vocab-<id>
        expect(md).toContain("### ephemeral *[/ɪˈfɛm(ə)rəl/]* ^fsrs-vocab-vocab-1");
        // Verify in-book context quote
        expect(md).toContain('> "The beauty of the cherry blossoms was ephemeral."');
        // Verify separator between front and back
        expect(md).toContain("\n---\n");
        // Verify definitions formatting
        expect(md).toContain("1. **adjective**: Lasting for a very short time.");
        expect(md).toContain("2. **noun**: An ephemeral plant or insect.");
    });

    it("is strictly parseable by Lemma's parseBasicCards engine", () => {
        const md = buildVocabularyMarkdown(mockTerms, "2026-09-11T12:00:00.000Z");

        // Mirror Lemma DataManager.ts parseBasicCards algorithm
        const basicCardsRaw = md.split(/---\s*card\s*---/i).slice(1);
        expect(basicCardsRaw.length).toBe(2);

        // Card 1: ephemeral
        const parts0 = basicCardsRaw[0].split(/\n---\n/);
        expect(parts0.length).toBeGreaterThanOrEqual(2);
        const frontPart0 = parts0[0];
        const backPart0 = parts0.slice(1).join("\n---\n");

        const cleanFront0 = frontPart0.replace(/\?type\b\s*/g, "").trim();
        const blockIdMatch0 = cleanFront0.match(/\^([a-zA-Z0-9-]+)\s*$/m);
        expect(blockIdMatch0).not.toBeNull();
        expect(blockIdMatch0?.[1]).toBe("fsrs-vocab-vocab-1");

        const strippedFront0 = cleanFront0.replace(/\^([a-zA-Z0-9-]+)\s*$/m, "").trim();
        expect(strippedFront0).toContain("### ephemeral *[/ɪˈfɛm(ə)rəl/]*");
        expect(strippedFront0).toContain('> "The beauty of the cherry blossoms was ephemeral."');

        expect(backPart0).toContain("1. **adjective**: Lasting for a very short time.");
        expect(backPart0).toContain("2. **noun**: An ephemeral plant or insect.");

        // Card 2: solitude
        const parts1 = basicCardsRaw[1].split(/\n---\n/);
        expect(parts1.length).toBeGreaterThanOrEqual(2);
        const frontPart1 = parts1[0];
        const cleanFront1 = frontPart1.replace(/\?type\b\s*/g, "").trim();
        const blockIdMatch1 = cleanFront1.match(/\^([a-zA-Z0-9-]+)\s*$/m);
        expect(blockIdMatch1).not.toBeNull();
        expect(blockIdMatch1?.[1]).toBe("fsrs-vocab-vocab-2");
    });

    it("handles empty terms gracefully", () => {
        const md = buildVocabularyMarkdown([], "2026-09-11T12:00:00.000Z");
        expect(md).toContain("_No vocabulary terms available._");
        expect(md).toContain("terms_total: 0");
    });
});

describe("Vault Sync — Obsidian Book Highlights & Notes", () => {
    const mockSource = {
        id: "book-1",
        title: "Dune",
        author: "Frank Herbert",
        format: "epub",
        filePath: "/books/dune.epub",
    };

    const mockAnnotations: Annotation[] = [
        {
            id: "anno-1",
            bookId: "book-1",
            type: "highlight",
            color: "yellow",
            location: "epubcfi(/6/4[chap01]!/4/2/10)",
            selectedText: "Fear is the mind-killer.",
            createdAt: new Date("2026-09-01T12:00:00Z"),
        },
        {
            id: "anno-2",
            bookId: "book-1",
            type: "note",
            color: "blue",
            location: "epubcfi(/6/4[chap01]!/4/2/18)",
            selectedText: "I must not fear.",
            noteContent: "The Litany Against Fear, repeated when facing terror.",
            createdAt: new Date("2026-09-01T12:05:00Z"),
        },
        {
            id: "anno-3",
            bookId: "book-1",
            type: "highlight",
            color: "green",
            location: "epubcfi(/6/4[chap01]!/4/2/24)",
            selectedText: "Line 1 of quote\nLine 2 of quote",
            createdAt: new Date("2026-09-01T12:10:00Z"),
        },
    ];

    it("formats quotes with native Obsidian > ==quote== syntax", () => {
        const md = buildBookPageMarkdown(mockSource, mockAnnotations, "2026-09-11T12:00:00.000Z");

        // Native highlight quote syntax
        expect(md).toContain("> ==Fear is the mind-killer.==");
        expect(md).toContain("> ==I must not fear.==");
        // Multiline highlight quote syntax
        expect(md).toContain("> ==Line 1 of quote==\n> ==Line 2 of quote==");

        // Note content cleanly positioned under quote
        expect(md).toContain("The Litany Against Fear, repeated when facing terror.");

        // Frontmatter
        expect(md).toContain('title: "Dune"');
        expect(md).toContain('type: "modu-book-highlights"');
        expect(md).toContain("tags:\n  - modu\n  - highlights");
        expect(md).toContain('author: "Frank Herbert"');
        expect(md).toContain("total_highlights: 3");
        expect(md).not.toContain("annotations_total:");
        expect(md).not.toContain("highlights_total:");
        expect(md).not.toContain("notes_total:");
        expect(md).not.toContain("source_path:");
        expect(md).not.toContain("format:");
        expect(md).not.toContain("Color:");
        expect(md).not.toContain("### 1. Highlight");
    });

    it("contains no raw HTML mark tags or dead deep links", () => {
        const md = buildBookPageMarkdown(mockSource, mockAnnotations, "2026-09-11T12:00:00.000Z");
        expect(md).not.toContain("<mark");
        expect(md).not.toContain("</mark>");
        expect(md).not.toContain("theorem://");
    });

    it("formats quotes with logseq outline preset", () => {
        const md = buildBookPageMarkdown(mockSource, mockAnnotations, "2026-09-11T12:00:00.000Z", "logseq");
        expect(md).toContain("- > ==Fear is the mind-killer.==");
        expect(md).toContain("- > ==I must not fear.==");
        expect(md).toContain("  - **Note**: The Litany Against Fear, repeated when facing terror.");
        expect(md).toContain("- > ==Line 1 of quote==\n  > ==Line 2 of quote==");
    });

    it("formats quotes with clean minimalist markdown preset", () => {
        const md = buildBookPageMarkdown(mockSource, mockAnnotations, "2026-09-11T12:00:00.000Z", "minimalist");
        expect(md).toContain("> Fear is the mind-killer.");
        expect(md).toContain("> I must not fear.");
        expect(md).not.toContain("==");
        expect(md).toContain("The Litany Against Fear, repeated when facing terror.");
    });

    it("buildBookPages assigns paths in the target directory", () => {
        const books: Book[] = [
            {
                id: "book-1",
                title: "Dune",
                author: "Frank Herbert",
                format: "epub",
                filePath: "/books/dune.epub",
                coverPath: "",
                addedAt: new Date(),
                progress: 0.1,
            },
        ];

        const pages = buildBookPages(
            books,
            [],
            mockAnnotations,
            "/vault/Modu/Books",
        );

        expect(pages.length).toBe(1);
        expect(pages[0].source.title).toBe("Dune");
        expect(pages[0].annotations.length).toBe(3);
        expect(pages[0].absolutePath).toMatch(/\/vault\/Modu\/Books\/Dune - Frank Herbert.*\.md/);
    });

    it("syncs exports under Modu and leaves an existing Theorem folder untouched", async () => {
        const root = mkdtempSync(join(tmpdir(), "modu-vault-test-"));
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        try {
            const legacyDir = join(root, "Theorem");
            mkdirSync(legacyDir, { recursive: true });
            const legacyFile = join(legacyDir, "old.md");
            writeFileSync(legacyFile, "old theorem note", "utf8");
            const legacyFlatIndex = join(root, "theorem-highlights.md");
            writeFileSync(legacyFlatIndex, "old flat index", "utf8");
            const currentFlatIndex = join(root, "modu-highlights.md");
            writeFileSync(currentFlatIndex, "stale flat index", "utf8");

            const books: Book[] = [
                {
                    id: "book-1",
                    title: "Dune",
                    author: "Frank Herbert",
                    format: "epub",
                    filePath: "/books/dune.epub",
                    coverPath: "",
                    addedAt: new Date(),
                    progress: 0.1,
                },
            ];
            const vocabularyTerms: VocabularyTerm[] = [
                {
                    id: "vocab-1",
                    term: "ephemeral",
                    normalizedTerm: "ephemeral",
                    language: "en",
                    meanings: [],
                    providerHistory: [],
                    contexts: [],
                    createdAt: new Date("2026-09-01T10:00:00Z"),
                },
            ];

            const result = await syncVaultMarkdownSnapshot({
                books,
                annotations: mockAnnotations,
                vocabularyTerms,
                settings: {
                    enabled: true,
                    vaultPath: root,
                    highlightsFileName: "modu-highlights.md",
                    vocabularyFileName: "modu-vocabulary",
                    exportPreset: "obsidian",
                    highlightGrouping: "by_chapter",
                } as never,
            });

            expect(result.status).toBe("synced");
            if (result.status !== "synced") return;
            expect(result.filePaths.length).toBe(2);
            for (const filePath of result.filePaths) {
                expect(filePath.startsWith(join(root, "Modu"))).toBe(true);
            }

            expect(readFileSync(legacyFile, "utf8")).toBe("old theorem note");
            expect(readdirSync(legacyDir)).toEqual(["old.md"]);
            expect(readFileSync(legacyFlatIndex, "utf8")).toBe("old flat index");
            expect(() => readFileSync(currentFlatIndex, "utf8")).toThrow();
            expect(readdirSync(join(root, "Modu", "Books"))).toHaveLength(1);

            const page = readFileSync(
                result.filePaths.find((p) => p.endsWith(".md") && p.includes("Books"))!,
                "utf8",
            );
            expect(page).toContain('type: "modu-book-highlights"');
            expect(page).toContain("tags:\n  - modu\n  - highlights");

            const vocab = readFileSync(join(root, "Modu", "Vocabulary.md"), "utf8");
            expect(vocab).toContain('title: "Modu Vocabulary"');
            expect(vocab).toContain('type: "modu-vocabulary"');
            expect(vocab).toContain("tags:\n  - flashcards\n  - modu\n  - vocabulary");
        } finally {
            warn.mockRestore();
            rmSync(root, { recursive: true, force: true });
        }
    });
});
