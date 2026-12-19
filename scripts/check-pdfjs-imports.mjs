#!/usr/bin/env node
/**
 * Guard: runtime PDF.js value imports must use the legacy build so Windows
 * WebView2 138 retains the required polyfills. Type-only imports are allowed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SRC = join(ROOT, "src");
const SKIP = ["features/reader/foliate-js/"];

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (/\.(?:ts|tsx|js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
    }
    return out;
}

const offenders = [];
for (const abs of walk(SRC)) {
    const rel = relative(SRC, abs).split(sep).join("/");
    if (SKIP.some((prefix) => rel.startsWith(prefix))) continue;
    const lines = readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, index) => {
        const text = line.trim();
        if (!text || text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) return;
        if (!/(?:from\s+["']pdfjs-dist["']|import\s*\(\s*["']pdfjs-dist["']\s*\)|import\s+["']pdfjs-dist["'])/.test(text)) return;
        if (/^(?:import|export)\s+type\b/.test(text)) return;
        if (/^import\s*\{\s*(?:type\s+[A-Za-z0-9_$]+\s*,?\s*)+\}\s*from/.test(text)) return;
        offenders.push(`${rel}:${index + 1}: ${text}`);
    });
}

if (offenders.length > 0) {
    console.error("[check-pdfjs-imports] bare pdfjs-dist runtime imports found:\n");
    for (const offender of offenders) console.error(`  ${offender}`);
    process.exit(1);
}
console.log("[check-pdfjs-imports] ok");
