#!/usr/bin/env node
/**
 * Guard: runtime PDF.js value imports must use the legacy build, whose
 * bundled polyfills support Windows WebView2 138. Type-only imports from
 * "pdfjs-dist" and any import from "pdfjs-dist/legacy/..." are allowed.
 *
 * Parsing uses Vite's exported AST parser (OXC) instead of line regexes so
 * comments, strings, multi-line declarations and type-only specifiers are
 * classified from real syntax. TypeScript 7 (the installed compiler) no
 * longer ships the classic JS `ts.createSourceFile` API.
 */
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SRC = join(ROOT, "src");
const SKIP = ["features/reader/foliate-js/"];
const SOURCE_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DECLARATION_EXT = /\.d\.[cm]?ts$/;

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (SOURCE_EXT.test(entry.name) && !DECLARATION_EXT.test(entry.name)) out.push(full);
    }
    return out;
}

function langForFile(abs) {
    const ext = extname(abs).toLowerCase();
    if (ext === ".tsx") return "tsx";
    if (ext === ".jsx") return "jsx";
    if (ext === ".ts" || ext === ".mts" || ext === ".cts") return "ts";
    return "js";
}

export function isRejectedSpecifier(specifier) {
    if (specifier === "pdfjs-dist") return true;
    if (specifier.startsWith("pdfjs-dist/legacy/")) return false;
    return specifier.startsWith("pdfjs-dist/");
}

function stringLiteralValue(node) {
    if (node?.type === "Literal" && typeof node.value === "string") return node.value;
    if (
        node?.type === "TemplateLiteral" &&
        Array.isArray(node.expressions) &&
        node.expressions.length === 0 &&
        Array.isArray(node.quasis) &&
        node.quasis.length === 1
    ) {
        return node.quasis[0].value?.cooked ?? node.quasis[0].value?.raw;
    }
    return undefined;
}

function isTypeOnlyImport(node) {
    if (node.importKind === "type") return true;
    const specifiers = node.specifiers ?? [];
    return specifiers.length > 0 && specifiers.every((specifier) => specifier.importKind === "type");
}

function isTypeOnlyExport(node) {
    if (node.exportKind === "type") return true;
    if (node.type !== "ExportNamedDeclaration") return false;
    const specifiers = node.specifiers ?? [];
    return specifiers.length > 0 && specifiers.every((specifier) => specifier.exportKind === "type");
}

function lineStartsOf(text) {
    const starts = [0];
    for (let index = 0; index < text.length; index += 1) {
        if (text.charCodeAt(index) === 10) starts.push(index + 1);
    }
    return starts;
}

function offsetToLineColumn(lineStarts, offset) {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (lineStarts[mid] <= offset) low = mid;
        else high = mid - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low] + 1 };
}

function collectRuntimeSpecifiers(program) {
    const found = [];
    const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
            for (const child of node) visit(child);
            return;
        }
        if (typeof node.type !== "string") return;

        switch (node.type) {
            case "ImportDeclaration": {
                const specifier = stringLiteralValue(node.source);
                if (specifier !== undefined && !isTypeOnlyImport(node)) {
                    found.push({ node, kind: "import", specifier });
                }
                break;
            }
            case "ExportNamedDeclaration":
            case "ExportAllDeclaration": {
                const specifier = stringLiteralValue(node.source);
                if (specifier !== undefined && !isTypeOnlyExport(node)) {
                    found.push({ node, kind: "export", specifier });
                }
                break;
            }
            case "ImportExpression": {
                const specifier = stringLiteralValue(node.source);
                if (specifier !== undefined) found.push({ node, kind: "dynamic import", specifier });
                break;
            }
            case "TSImportEqualsDeclaration": {
                if (node.importKind === "type") break;
                if (node.moduleReference?.type !== "TSExternalModuleReference") break;
                const specifier = stringLiteralValue(node.moduleReference.expression);
                if (specifier !== undefined) found.push({ node, kind: "import equals", specifier });
                break;
            }
            default:
                break;
        }

        for (const [key, value] of Object.entries(node)) {
            if (key === "type" || key === "start" || key === "end") continue;
            if (value && typeof value === "object") visit(value);
        }
    };
    visit(program);
    return found;
}

export function findOffendersInSource(file, text) {
    const program = parseAst(text, { lang: langForFile(file) });
    const lineStarts = lineStartsOf(text);
    const offenders = [];
    for (const { node, kind, specifier } of collectRuntimeSpecifiers(program)) {
        if (!isRejectedSpecifier(specifier)) continue;
        const { line, column } = offsetToLineColumn(lineStarts, node.start ?? 0);
        offenders.push({ file, line, column, kind, specifier });
    }
    return offenders;
}

export function scanDirectory(srcDir, skip = SKIP) {
    const offenders = [];
    for (const abs of walk(srcDir)) {
        const rel = relative(srcDir, abs).split(sep).join("/");
        if (skip.some((prefix) => rel.startsWith(prefix))) continue;
        let text;
        try {
            text = readFileSync(abs, "utf8");
        } catch (error) {
            throw new Error(`Failed to read ${rel}: ${error.message}`);
        }
        let fileOffenders;
        try {
            fileOffenders = findOffendersInSource(abs, text);
        } catch (error) {
            throw new Error(`Failed to parse ${rel}: ${error.message}`);
        }
        for (const offender of fileOffenders) offenders.push({ ...offender, file: rel });
    }
    return offenders;
}

export function formatOffender(offender) {
    return `${offender.file}:${offender.line}:${offender.column}: ${offender.kind} "${offender.specifier}"`;
}

function main() {
    const srcDir = process.argv[2] ? resolve(process.argv[2]) : SRC;
    const offenders = scanDirectory(srcDir);
    if (offenders.length > 0) {
        console.error(
            "[check-pdfjs-imports] runtime pdfjs-dist imports must use the legacy build " +
                '("pdfjs-dist/legacy/..."):\n',
        );
        for (const offender of offenders) console.error(`  ${formatOffender(offender)}`);
        console.error('\nType-only imports from "pdfjs-dist" are allowed.');
        process.exit(1);
    }
    console.log("[check-pdfjs-imports] ok");
}

const invokedPath = process.argv[1] ? realpathSync(resolve(process.argv[1])) : undefined;
const modulePath = realpathSync(fileURLToPath(import.meta.url));
if (invokedPath === modulePath) main();
