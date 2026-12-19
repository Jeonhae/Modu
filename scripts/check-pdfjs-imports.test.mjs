import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findOffendersInSource, isRejectedSpecifier, scanDirectory } from "./check-pdfjs-imports.mjs";

const SCRIPT = fileURLToPath(new URL("./check-pdfjs-imports.mjs", import.meta.url));

function withFixture(files, callback) {
    const dir = mkdtempSync(join(tmpdir(), "modu-pdfjs-imports-"));
    try {
        for (const [rel, content] of Object.entries(files)) {
            const abs = join(dir, rel);
            mkdirSync(dirname(abs), { recursive: true });
            writeFileSync(abs, content, "utf8");
        }
        return callback(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test("rejects runtime value imports, exports, side effects and dynamic imports with lines", () => {
    const source = [
        "const before = 1;",
        'import { getDocument } from "pdfjs-dist";',
        'import * as pdfjs from "pdfjs-dist/build/pdf.mjs";',
        'import "pdfjs-dist";',
        'const dynamicPdf = import("pdfjs-dist/build/pdf.mjs");',
        'export { getDocument } from "pdfjs-dist";',
        'export * from "pdfjs-dist";',
        'import Default, { type PDFDocumentProxy } from "pdfjs-dist";',
        'import { type PDFDocumentProxy, getDocument } from "pdfjs-dist";',
        'const templatePdf = import(`pdfjs-dist`);',
        "const after = 2;",
    ].join("\n");

    const offenders = findOffendersInSource("offenders.ts", source);
    assert.deepEqual(
        offenders.map(({ line, kind, specifier }) => ({ line, kind, specifier })),
        [
            { line: 2, kind: "import", specifier: "pdfjs-dist" },
            { line: 3, kind: "import", specifier: "pdfjs-dist/build/pdf.mjs" },
            { line: 4, kind: "import", specifier: "pdfjs-dist" },
            { line: 5, kind: "dynamic import", specifier: "pdfjs-dist/build/pdf.mjs" },
            { line: 6, kind: "export", specifier: "pdfjs-dist" },
            { line: 7, kind: "export", specifier: "pdfjs-dist" },
            { line: 8, kind: "import", specifier: "pdfjs-dist" },
            { line: 9, kind: "import", specifier: "pdfjs-dist" },
            { line: 10, kind: "dynamic import", specifier: "pdfjs-dist" },
        ],
    );
});

test("allows type-only imports/exports and legacy runtime imports", () => {
    const source = [
        'import type { PDFDocumentProxy } from "pdfjs-dist";',
        "import type {",
        "    PDFPageProxy,",
        "    PDFDocumentProxy as Doc,",
        '} from "pdfjs-dist";',
        "import {",
        "    type PDFPageProxy,",
        "    type PDFDocumentProxy as Doc2,",
        '} from "pdfjs-dist";',
        'import type * as PdfJs from "pdfjs-dist";',
        'export type { PDFDocumentProxy } from "pdfjs-dist";',
        'export type * from "pdfjs-dist";',
        'export type * as PdfJsTypes from "pdfjs-dist";',
        "export {",
        "    type PDFDocumentProxy,",
        "    type PDFPageProxy as Page,",
        '} from "pdfjs-dist";',
        'import * as legacy from "pdfjs-dist/legacy/build/pdf.mjs";',
        'import "pdfjs-dist/legacy/build/pdf.mjs";',
        'import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";',
        'import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";',
        'const pdf = import("pdfjs-dist/legacy/build/pdf.mjs");',
        'type Runtime = typeof import("pdfjs-dist");',
        "void [PdfJs, legacy, TextLayer, workerUrl, pdf];",
    ].join("\n");

    assert.deepEqual(findOffendersInSource("allowed.ts", source), []);
});

test("ignores pdfjs-dist text in comments and strings", () => {
    const source = [
        '// import { getDocument } from "pdfjs-dist";',
        '/* export { x } from "pdfjs-dist"; */',
        'const a = \'import("pdfjs-dist")\';',
        'const b = `import "pdfjs-dist"`;',
        'const c = "export * from \'pdfjs-dist/build/pdf.mjs\'";',
        "const d = { text: 'import \"pdfjs-dist\"' };",
        "void [a, b, c, d];",
    ].join("\n");

    assert.deepEqual(findOffendersInSource("strings.js", source), []);
});

test("classifies pdfjs-dist specifier boundaries", () => {
    assert.equal(isRejectedSpecifier("pdfjs-dist"), true);
    assert.equal(isRejectedSpecifier("pdfjs-dist/"), true);
    assert.equal(isRejectedSpecifier("pdfjs-dist/build/pdf.mjs"), true);
    assert.equal(isRejectedSpecifier("pdfjs-dist/legacy"), true);
    assert.equal(isRejectedSpecifier("pdfjs-dist/legacy/build/pdf.mjs"), false);
    assert.equal(isRejectedSpecifier("pdfjs-dist-es"), false);
    assert.equal(isRejectedSpecifier("other-package"), false);
});

test("scanDirectory skips foliate-js and declaration files, scans js-family files", () => {
    withFixture(
        {
            "features/reader/foliate-js/vendor.ts": 'import "pdfjs-dist";',
            "types.d.ts": 'import "pdfjs-dist";',
            "src/ok.ts": 'import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";',
            "src/bad.tsx": 'import "pdfjs-dist";\nexport const view = <div />;',
            "src/component.jsx": 'import "pdfjs-dist/build/pdf.mjs";\nexport const view = <span />;',
            "src/mod.mjs": 'export { getDocument } from "pdfjs-dist";',
            "src/mod.cjs": 'import("pdfjs-dist");',
        },
        (dir) => {
            const offenders = scanDirectory(dir);
            assert.deepEqual(
                offenders.map(({ file, line, kind, specifier }) => ({ file, line, kind, specifier })),
                [
                    { file: "src/bad.tsx", line: 1, kind: "import", specifier: "pdfjs-dist" },
                    { file: "src/component.jsx", line: 1, kind: "import", specifier: "pdfjs-dist/build/pdf.mjs" },
                    { file: "src/mod.cjs", line: 1, kind: "dynamic import", specifier: "pdfjs-dist" },
                    { file: "src/mod.mjs", line: 1, kind: "export", specifier: "pdfjs-dist" },
                ],
            );
        },
    );
});

test("cli reports offenders with file:line and exits non-zero", () => {
    withFixture({ "bad.ts": 'const before = 1;\nimport "pdfjs-dist";\n' }, (dir) => {
        const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /bad\.ts:2:1: import "pdfjs-dist"/);
        assert.match(result.stderr, /legacy build/);
    });

    withFixture({ "good.ts": 'import type { PDFDocumentProxy } from "pdfjs-dist";\n' }, (dir) => {
        const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf8" });
        assert.equal(result.status, 0);
        assert.match(result.stdout, /\[check-pdfjs-imports\] ok/);
    });
});
