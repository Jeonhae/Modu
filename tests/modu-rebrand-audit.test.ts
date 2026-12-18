import { describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { resolve } from "path";

const repoRoot = resolve(__dirname, "..");

const SKIPPED_PATH_PATTERNS: RegExp[] = [
    /^\.git\//,
    /^node_modules\//,
    /^src-tauri\/target\//,
    /^dist\//,
    /^pnpm-lock\.yaml$/,
    /^src-tauri\/Cargo\.lock$/,
    // Vendor provenance doc is preserved by the plan; the rest of vendor stays audited.
    /^src-tauri\/vendor\/iroh-mdns-address-lookup\/MODU\.md$/,
    /^src\/features\/reader\/foliate-js(?:\/|$)/,
    // These test files contain the audit allowlist and negative assertions
    // that intentionally spell the old names.
    /^tests\/modu-rebrand-invariants\.test\.ts$/,
    /^tests\/modu-rebrand-audit\.test\.ts$/,
];

const ALLOWED_EXACT_PATHS = new Set([
    "LICENSE",
    "TRADEMARKS.md",
    "docs/adr/0001-modu-clean-cut-rename.md",
]);

const ALLOWED_PATH_PREFIXES = [
    "docs/plans/",
    "docs/research/",
    "docs/releases/",
    "docs/superpowers/",
    "openspec/",
];

// Exact preserved attribution and the external Android companion label may
// appear where legitimately used. Old app IDs, legacy folders, historical
// old-data notes, and bare attribution fragments are NOT global: they are
// allowlisted below by exact file plus exact context.
const GLOBAL_ALLOWED_PATTERNS: RegExp[] = [
    /Based on Theorem by Fundamentals/g,
    /Based on Theorem, Copyright \(c\) 2026 Fundamentals/g,
    /Theorem Neural Voice/g,
];

// Explicit old-data notes, historical prose, positive attribution contexts,
// negative-test fixtures, and third-party URLs: exact path + exact context.
// Never add a broad active source file or a global old-identifier pattern here.
const FILE_ALLOWED_PATTERNS: Record<string, RegExp[]> = {
    "CHANGELOG.md": [
        /The old `work\.fundamentals\.theorem` data directory and `<vault>\/Theorem` folders are left untouched and are not migrated\./g,
    ],
    "README.md": [
        /Existing data in the old Theorem data directory is left untouched\./g,
        /used by its upstream base, Theorem/g,
        /The upstream Theorem and Fundaments names and marks belong to their owner/g,
    ],
    "docs/COMPETITIVE_STRATEGY_BLUEPRINT.md": [/\[Theorem 2\.1\]/g],
    "docs/persistence.md": [
        /The old `work\.fundamentals\.theorem` data directory is left untouched and is not migrated\./g,
    ],
    "docs/sync.md": [
        /Existing `<vault>\/Theorem` export folders and the old `work\.fundamentals\.theorem` data directory are left untouched\./g,
    ],
    "docs/user/linux.md": [
        /The upstream v1\.5\.9 build used the old upstream package\/file names and `work\.fundamentals\.theorem` data directory; those artifacts were not Modu releases\./g,
    ],
    "docs/user/highlights-to-obsidian.md": [
        /An old `Theorem` folder in the same vault is left untouched \(Modu does not read, migrate or delete it\)/g,
    ],
    "docs/user/vault-sync.md": [
        /Old `Theorem` folders left by earlier versions in the same vault are not read, migrated or deleted/g,
    ],
    "docs/vault-sync.md": [
        /Old `<vault>\/Theorem\/` folders from upstream exports are left untouched; Modu does not read, migrate or delete them\./g,
    ],
    "src/features/settings/NeuralVoiceSection.tsx": [/v3\.2\.7-theorem\.3/g],
    "src-tauri/src/cli/feeds.rs": [/assert!\(!xml\.contains\("Theorem"\)\)/g],
    "src-tauri/src/db_backup/tests.rs": [
        /fn rejects_old_theorem_backup_files\(\)/g,
        /let old_extension = tmp\.path\(\)\.join\("old\.theorem-backup"\);/g,
        /m\["format"\] = "theorem-backup"\.into\(\);/g,
        /^\s*"theorem-1-v1\.6\.0\.db",\s*$/g,
        /^\s*"\.\.\/theorem\.db",\s*$/g,
    ],
    "src-tauri/src/vault_export.rs": [
        /modu_export_leaves_legacy_theorem_folder_untouched/g,
        /join\("Theorem"\)/g,
        /"old theorem note"/g,
    ],
    "tests/db-backup-ui.test.tsx": [
        /it\("rejects an old \.theorem-backup file before asking"/g,
        /"\/home\/me\/old\.theorem-backup"/g,
    ],
    "tests/vault-sync.test.ts": [
        /existing Theorem folder/g,
        /join\(root, "Theorem"\)/g,
        /"old theorem note"/g,
        /"theorem-highlights\.md"/g,
    ],
    "tests/url-safety.test.ts": [
        /expect\(isSafeLinkUrl\("theorem-cover:\/\/localhost\/abc"\)\)\.toBe\(false\);/g,
        /expect\(isSafeImageUrl\("theorem-cover:\/\/localhost\/abc\?v=1"\)\)\.toBe\(false\);/g,
    ],
    "tests/settings-help.test.tsx": [/theorem (?:tui|help)/g],
    "tests/settings-tabs-and-about.test.ts": [
        /expect\(container\.textContent\)\.not\.toContain\("Support Theorem"\);/g,
    ],
    "tests/support-shell-integration.test.tsx": [
        /expect\(container\.textContent\)\.not\.toContain\("Support Theorem"\);/g,
    ],
    "tests/css-and-startup-rules.test.ts": [/not\.toContain\("Theorem"\)/g],
    "tests/book-cover-url-safety.test.tsx": [/not\.toContain\("THEOREM"\)/g],
    "tests/fallback-cover.test.ts": [/not\.toContain\("THEOREM"\)/g],
};

function isPathExempt(file: string): boolean {
    if (SKIPPED_PATH_PATTERNS.some((pattern) => pattern.test(file))) return true;
    if (ALLOWED_EXACT_PATHS.has(file)) return true;
    return ALLOWED_PATH_PREFIXES.some((prefix) => file.startsWith(prefix));
}

function linesToScan(file: string, text: string): { line: string; lineNumber: number }[] {
    const lines = text.split(/\r?\n/);
    if (file !== "CHANGELOG.md") {
        return lines.map((line, index) => ({ line, lineNumber: index + 1 }));
    }
    // Only the current Unreleased entry is active; older released entries are
    // preserved history. Fail closed if the heading is missing or renamed.
    const start = lines.findIndex((line) => line.startsWith("## [Unreleased]"));
    if (start === -1) {
        throw new Error('CHANGELOG.md is missing its "## [Unreleased]" heading');
    }
    const end = lines.findIndex((line, index) => index > start && line.startsWith("## ["));
    const endIndex = end === -1 ? lines.length : end;
    return lines
        .slice(start, endIndex)
        .map((line, index) => ({ line, lineNumber: start + index + 1 }));
}

function maskAllowed(line: string, patterns: RegExp[]): string {
    let masked = line;
    for (const pattern of patterns) {
        pattern.lastIndex = 0;
        masked = masked.replace(pattern, " ");
    }
    return masked;
}

function findViolations(file: string, text: string): string[] {
    if (isPathExempt(file)) return [];
    const patterns = [
        ...GLOBAL_ALLOWED_PATTERNS,
        ...(FILE_ALLOWED_PATTERNS[file] ?? []),
    ];
    const violations: string[] = [];
    for (const { line, lineNumber } of linesToScan(file, text)) {
        if (!/theorem/i.test(line)) continue;
        if (/theorem/i.test(maskAllowed(line, patterns))) {
            violations.push(`${file}:${lineNumber}: ${line.trim()}`);
        }
    }
    return violations;
}

describe("Modu rename audit", () => {
    it("flags unallowlisted active old-name references", () => {
        expect(findViolations("src/example.ts", 'export const brand = "Theorem";')).toHaveLength(1);
        expect(
            findViolations("src/example.ts", 'const credit = "Based on Theorem by Fundamentals";'),
        ).toEqual([]);
        expect(
            findViolations(
                "src-tauri/tauri.conf.json",
                '"copyright": "Copyright (c) 2026 Jeonhae. Based on Theorem, Copyright (c) 2026 Fundamentals."',
            ),
        ).toEqual([]);
        expect(findViolations("src/example.ts", 'const credit = "Based on Theorem";')).toHaveLength(1);
        expect(
            findViolations(
                "src/example.ts",
                'const credit = "Based on Theorem by Fundamentals"; const brand = "Theorem";',
            ),
        ).toHaveLength(1);
    });

    it("scans only the CHANGELOG Unreleased section and fails closed without its heading", () => {
        const changelog = [
            "# Changelog",
            "",
            "## [Unreleased]",
            "",
            "- Active Theorem regression",
            "",
            "## [1.6.2]",
            "- Older released Theorem note",
        ].join("\n");
        expect(findViolations("CHANGELOG.md", changelog)).toEqual([
            "CHANGELOG.md:5: - Active Theorem regression",
        ]);
        expect(
            findViolations(
                "CHANGELOG.md",
                "## [Unreleased]\n- Fine\n\n## [1.6.2]\n- Older released Theorem note",
            ),
        ).toEqual([]);
        expect(() =>
            findViolations("CHANGELOG.md", "# Changelog\n\n## [1.6.2]\n- Older released Theorem note"),
        ).toThrow(/CHANGELOG\.md is missing its "## \[Unreleased\]" heading/);
    });

    it("flags old app-id and legacy-folder identifiers in active source and tests", () => {
        for (const file of ["src/example.ts", "tests/example.test.ts", "src-tauri/src/example.rs"]) {
            expect(findViolations(file, 'const dir = "work.fundamentals.theorem";')).toHaveLength(1);
            expect(findViolations(file, 'const dir = "work.fundaments.theorem";')).toHaveLength(1);
            expect(findViolations(file, 'const folder = "<vault>/Theorem";')).toHaveLength(1);
            expect(findViolations(file, 'const note = "old Theorem data directory";')).toHaveLength(1);
            expect(findViolations(file, 'const label = "`Theorem` folder";')).toHaveLength(1);
        }
    });

    it("allows only the documented old-data phrases in their exact files", () => {
        expect(
            findViolations(
                "docs/persistence.md",
                "> **Modu clean-cut reset:** ... The old `work.fundamentals.theorem` data directory is left untouched and is not migrated.",
            ),
        ).toEqual([]);
        expect(
            findViolations(
                "docs/sync.md",
                "- Existing `<vault>/Theorem` export folders and the old `work.fundamentals.theorem` data directory are left untouched.",
            ),
        ).toEqual([]);
        expect(
            findViolations(
                "README.md",
                "Existing data in the old Theorem data directory is left untouched.",
            ),
        ).toEqual([]);
        expect(
            findViolations(
                "docs/user/highlights-to-obsidian.md",
                "An old `Theorem` folder in the same vault is left untouched (Modu does not read, migrate or delete it):",
            ),
        ).toEqual([]);

        // The same active old identifier on another line of an allowed doc still fails.
        expect(
            findViolations("docs/persistence.md", 'const dir = "work.fundamentals.theorem";'),
        ).toHaveLength(1);
        expect(findViolations("README.md", 'const dir = "work.fundamentals.theorem";')).toHaveLength(1);
        expect(findViolations("README.md", 'const dir = "work.fundaments.theorem";')).toHaveLength(1);
    });

    it("does not flag preserved legal/history paths or explicit negative fixtures", () => {
        expect(findViolations("docs/plans/2026-01-01-old.md", "Theorem")).toEqual([]);
        expect(findViolations("LICENSE", "Theorem")).toEqual([]);
        expect(findViolations("docs/adr/0001-modu-clean-cut-rename.md", "Theorem")).toEqual([]);
        expect(
            findViolations(
                "src-tauri/vendor/iroh-mdns-address-lookup/MODU.md",
                "Theorem provenance note",
            ),
        ).toEqual([]);
        expect(
            findViolations("src-tauri/vendor/iroh-mdns-address-lookup/src/lib.rs", 'const brand = "Theorem";'),
        ).toHaveLength(1);
        expect(findViolations("src-tauri/src/example.rs", 'const brand = "Theorem";')).toHaveLength(1);
        expect(
            findViolations(
                "tests/db-backup-ui.test.tsx",
                'expect("/home/me/old.theorem-backup").toBeTruthy();',
            ),
        ).toEqual([]);
        expect(
            findViolations("tests/db-backup-ui.test.tsx", 'const label = "old.theorem-backup";'),
        ).toHaveLength(1);
        expect(findViolations("tests/url-safety.test.ts", 'const scheme = "theorem-cover";')).toHaveLength(1);
        expect(
            findViolations("src-tauri/src/db_backup/tests.rs", 'const format = "theorem-backup";'),
        ).toHaveLength(1);
        expect(
            findViolations("tests/settings-tabs-and-about.test.ts", 'const label = "Support Theorem";'),
        ).toHaveLength(1);
    });

    it("scans all tracked active files for any unallowlisted theorem reference", () => {
        const raw = execFileSync("git", ["ls-files", "-z"], {
            cwd: repoRoot,
            encoding: "utf8",
            maxBuffer: 64 * 1024 * 1024,
        });
        const files = raw.split("\0").filter(Boolean);
        expect(files.length).toBeGreaterThan(100);

        const violations: string[] = [];
        for (const file of files) {
            if (isPathExempt(file)) continue;
            const buffer = readFileSync(resolve(repoRoot, file));
            if (buffer.includes(0)) continue;
            violations.push(...findViolations(file, buffer.toString("utf8")));
        }

        expect(
            violations,
            `Unallowlisted old-name references:\n${violations.join("\n")}`,
        ).toEqual([]);
    });
});
