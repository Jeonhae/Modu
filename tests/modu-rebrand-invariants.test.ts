import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "fs";
import { resolve } from "path";

const read = (path: string) => readFileSync(resolve(path), "utf-8");

function collectKotlinFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(resolve(dir), { withFileTypes: true })) {
        const child = `${dir}/${entry.name}`;
        if (entry.isDirectory()) files.push(...collectKotlinFiles(child));
        else if (entry.name.endsWith(".kt")) files.push(child);
    }
    return files;
}

function collectJsonKeys(value: unknown, keys: string[] = []): string[] {
    if (Array.isArray(value)) {
        for (const item of value) collectJsonKeys(item, keys);
    } else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
            keys.push(key);
            collectJsonKeys(child, keys);
        }
    }
    return keys;
}

describe("Modu Tauri identity and updater removal", () => {
    const config = JSON.parse(read("src-tauri/tauri.conf.json"));

    it("uses the Modu bundle identity, version, and pinned MSI upgrade code", () => {
        expect(config.productName).toBe("Modu");
        expect(config.mainBinaryName).toBe("Modu");
        expect(config.identifier).toBe("io.github.jeonhae.modu");
        expect(config.version).toBe("1.6.2");
        expect(config.bundle.windows.wix.upgradeCode).toBe("33ce22ab-c056-58c0-99c4-d51feb817236");
    });

    it("disables updater artifacts and configures no updater plugin or endpoint", () => {
        expect(config.bundle.createUpdaterArtifacts).toBe(false);
        expect(config.plugins?.updater).toBeUndefined();
        const keys = collectJsonKeys(config);
        expect(keys).not.toContain("updater");
        expect(keys).not.toContain("endpoints");
    });

    it("does not grant the updater capability", () => {
        const capability = JSON.parse(read("src-tauri/capabilities/default.json"));
        const permissions = capability.permissions.map((permission: string | { identifier: string }) =>
            typeof permission === "string" ? permission : permission.identifier,
        );
        expect(permissions).not.toContain("updater:default");
        expect(permissions.some((permission: string) => permission.startsWith("updater:"))).toBe(false);
    });
});

describe("Modu repository-facing files", () => {
    const readme = read("README.md");

    it("states the fork disclaimer and upstream attribution", () => {
        expect(readme).toContain("Modu is an independent fork, not affiliated with or endorsed by Fundaments");
        expect(readme).toContain("Based on Theorem by Fundamentals");
    });

    it("points to Modu-owned links instead of upstream user docs, screenshots, or website", () => {
        expect(readme).not.toContain("Screenshots/");
        expect(readme).not.toContain("docs/user");
        expect(readme).not.toMatch(/fundaments-work\/Theorem/i);
        expect(readme).not.toContain("theorem.fundaments.work");
        expect(readme).toContain("https://github.com/Jeonhae/Modu");
    });

    it("shows the generated Modu icon in the README logo", () => {
        expect(readme).toContain('src="./src-tauri/icons/128x128.png" alt="Modu logo"');
    });

    it("points security, contributing, and issue template links to Jeonhae/Modu", () => {
        expect(read("SECURITY.md")).toContain("https://github.com/Jeonhae/Modu/security/advisories/new");
        expect(read("CONTRIBUTING.md")).toContain("https://github.com/Jeonhae/Modu");
        expect(read(".github/ISSUE_TEMPLATE/config.yml")).toContain("https://github.com/Jeonhae/Modu/discussions");
        for (const path of [
            "SECURITY.md",
            "CONTRIBUTING.md",
            ".github/ISSUE_TEMPLATE/bug_report.yml",
            ".github/ISSUE_TEMPLATE/config.yml",
            ".github/ISSUE_TEMPLATE/feature_request.yml",
        ]) {
            const text = read(path);
            expect(text, path).not.toMatch(/fundaments-work\/theorem/i);
            expect(text, path).not.toContain("theorem.fundaments.work");
        }
    });

    it("asks Windows bug reporters for Modu version, installer, logs, and export name", () => {
        const bugReport = read(".github/ISSUE_TEMPLATE/bug_report.yml");
        expect(bugReport).toContain("label: Modu version");
        expect(bugReport).toContain("Windows (MSI)");
        expect(bugReport).toContain("Windows (NSIS)");
        expect(bugReport).toContain("%LOCALAPPDATA%\\io.github.jeonhae.modu\\logs\\");
        expect(bugReport).toContain("modu-logs-*.zip");
    });
});

describe("Modu active docs and dev gallery", () => {
    it("documents new log and backup names and removed support/update actions in Settings", () => {
        const settings = read("docs/settings.md");
        expect(settings).toContain("modu.log");
        expect(settings).toContain("modu-logs-<date>.zip");
        expect(settings).toContain("modu-YYYY-MM-DD.modu-backup");
        expect(settings).toContain("modu.db");
        expect(settings).toContain("%LOCALAPPDATA%\\io.github.jeonhae.modu\\logs");
        expect(settings).not.toContain("theorem-backup");
        expect(settings).not.toContain("Support Theorem");
        expect(settings).not.toContain("Check for Updates");
    });

    it("uses Modu Lens in reader docs and keeps historical platform notes out of current Windows claims", () => {
        const reader = read("docs/reader.md");
        expect(reader).toContain("Modu Lens");
        expect(reader).not.toContain("Theorem Lens");
        expect(reader).toContain("inherited upstream/out-of-scope");
        expect(reader).toContain("Historical record, not current Modu acceptance status.");
        expect(reader).not.toContain("release-blocking");
    });

    it("titles the dev UI gallery as Modu", () => {
        expect(read("ui-gallery.html")).toContain("<title>Modu UI gallery (dev only)</title>");
    });
});

describe("Modu theme and backup names", () => {
    it("brands the reader theme and names the backup extension as Modu", () => {
        const theme = read("public/reader-theme.css");
        expect(theme).toContain("Modu Theme CSS");
        expect(theme).not.toContain("Theorem Theme CSS");

        const backup = read("src/core/lib/db-backup.ts");
        expect(backup).toContain(".modu-backup");
        expect(backup).toContain('BACKUP_EXTENSION = "modu-backup"');
        expect(backup).not.toContain(".theorem-backup");
    });
});

describe("Modu icon assets", () => {
    const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const ICO_SIGNATURE = [0x00, 0x00, 0x01, 0x00];

    it("keeps app-icon.png and generated PNG assets with valid non-empty signatures", () => {
        for (const path of [
            "src-tauri/app-icon.png",
            "src-tauri/icons/32x32.png",
            "src-tauri/icons/64x64.png",
            "src-tauri/icons/128x128.png",
            "src-tauri/icons/128x128@2x.png",
            "src-tauri/icons/icon.png",
            "src-tauri/icons/StoreLogo.png",
            "public/favicon-16x16.png",
            "public/favicon-32x32.png",
            "public/favicon-48x48.png",
            "public/apple-touch-icon.png",
            "public/android-chrome-256x256.png",
            "public/android-chrome-512x512.png",
            "public/social-preview.png",
        ]) {
            expect(existsSync(resolve(path)), path).toBe(true);
            const bytes = readFileSync(resolve(path));
            expect(bytes.length, path).toBeGreaterThan(PNG_SIGNATURE.length);
            expect(Array.from(bytes.subarray(0, 8)), path).toEqual(PNG_SIGNATURE);
        }
    });

    it("keeps generated ICO assets with valid non-empty signatures", () => {
        for (const path of ["src-tauri/icons/icon.ico", "public/favicon.ico"]) {
            expect(existsSync(resolve(path)), path).toBe(true);
            const bytes = readFileSync(resolve(path));
            expect(bytes.length, path).toBeGreaterThan(ICO_SIGNATURE.length);
            expect(Array.from(bytes.subarray(0, 4)), path).toEqual(ICO_SIGNATURE);
        }
    });

    it("removes the old Theorem SVG icon sources", () => {
        for (const path of ["public/favicon.svg", "src-tauri/icons/icon.svg", "theorem.svg"]) {
            expect(existsSync(resolve(path)), path).toBe(false);
        }
    });

    it("removes the old screenshot directories", () => {
        expect(existsSync(resolve("Screenshots"))).toBe(false);
        expect(existsSync(resolve("docs/screenshots"))).toBe(false);
    });
});

describe("Modu Android identity and resources", () => {
    const packageName = "io.github.jeonhae.modu";
    const mainActivityPath = "src-tauri/gen/android/app/src/main/java/io/github/jeonhae/modu/MainActivity.kt";

    it("keeps MainActivity, manifest theme, and JNI export on the Modu package", () => {
        expect(existsSync(resolve(mainActivityPath))).toBe(true);
        const mainActivity = read(mainActivityPath);
        expect(mainActivity).toContain(`package ${packageName}`);

        const manifest = read("src-tauri/gen/android/app/src/main/AndroidManifest.xml");
        expect(manifest).toContain('android:theme="@style/Theme.modu"');
        expect(manifest).not.toContain("Theme.theorem");

        for (const oldPath of [
            "src-tauri/gen/android/app/src/main/java/work/fundamentals/theorem/MainActivity.kt",
            "src-tauri/gen/android/app/src/main/java/io/github/jeonhae/theorem/MainActivity.kt",
        ]) {
            expect(existsSync(resolve(oldPath)), oldPath).toBe(false);
        }

        const packageFromMain = mainActivity.match(/^package\s+([\w.]+)/m)?.[1];
        expect(packageFromMain).toBe(packageName);
        const jniExport = `Java_${packageFromMain!.replace(/\./g, "_")}_MainActivity_initNdkContext`;
        const androidRust = read("src-tauri/src/android.rs");
        expect(androidRust).toContain(jniExport);
        expect(androidRust).not.toContain("Java_work_fundamentals_theorem_MainActivity_initNdkContext");
    });

    it("keeps plugin namespaces consistent across Gradle, Kotlin, manifests, and Rust", () => {
        const plugins = [
            {
                root: "src-tauri/plugins/android-tts-audio",
                namespace: "io.github.jeonhae.modu.ttsaudio",
            },
            {
                root: "src-tauri/plugins/mobile-folder-scan",
                namespace: "io.github.jeonhae.modu.libraryscan",
            },
        ];
        for (const { root, namespace } of plugins) {
            const gradle = read(`${root}/android/build.gradle.kts`);
            expect(gradle, root).toContain(`namespace = "${namespace}"`);
            const rust = read(`${root}/src/lib.rs`);
            expect(rust, root).toContain(`PLUGIN_IDENTIFIER: &str = "${namespace}"`);

            const kotlinFiles = [
                ...collectKotlinFiles(`${root}/android/src/main/java`),
                ...collectKotlinFiles(`${root}/android/src/test/java`),
            ];
            expect(kotlinFiles.length, root).toBeGreaterThan(0);
            for (const file of kotlinFiles) {
                expect(read(file), file).toMatch(
                    new RegExp(`^package\\s+${namespace.replace(/\./g, "\\.")}\\s*$`, "m"),
                );
            }

            const manifest = read(`${root}/android/src/main/AndroidManifest.xml`);
            expect(manifest, root).not.toContain("work.fundamentals.theorem");
            if (root.endsWith("mobile-folder-scan")) {
                expect(manifest).toContain(`${namespace}.ImportService`);
                expect(manifest).toContain(`${namespace}.ReminderReceiver`);
                expect(manifest).toContain(`${namespace}.ReminderRescheduleReceiver`);
            }
            for (const file of [
                `${root}/android/build.gradle.kts`,
                `${root}/src/lib.rs`,
                ...kotlinFiles,
            ]) {
                expect(read(file), file).not.toContain("work.fundamentals.theorem");
            }
        }
    });

    it("uses the Modu notification icon and modu_import across Android and Rust", () => {
        const drawableDir = "src-tauri/plugins/mobile-folder-scan/android/src/main/res/drawable";
        expect(existsSync(resolve(`${drawableDir}/ic_stat_modu.xml`))).toBe(true);
        expect(read(`${drawableDir}/ic_stat_modu.xml`)).toContain("<vector");
        expect(existsSync(resolve(`${drawableDir}/ic_stat_theorem.xml`))).toBe(false);

        const readingReminder = read(
            "src-tauri/plugins/mobile-folder-scan/android/src/main/java/ReadingReminder.kt",
        );
        expect(readingReminder).toContain("R.drawable.ic_stat_modu");
        expect(readingReminder).not.toContain("ic_stat_theorem");

        for (const path of [
            "src-tauri/src/book_import.rs",
            "src-tauri/src/import_jobs/mod.rs",
            "src-tauri/plugins/mobile-folder-scan/android/src/main/java/FolderScanPlugin.kt",
            "tests/native-import.test.ts",
        ]) {
            const text = read(path);
            expect(text, path).toContain("modu_import");
            expect(text, path).not.toContain("theorem_import");
        }
        const batchIngestTests = read("src-tauri/src/batch_ingest/tests.rs");
        expect(batchIngestTests).toContain("modu_import");
        expect(batchIngestTests).not.toContain("theorem_import");
    });
});

describe("Modu cover scheme and open-files event", () => {
    it("allows only the modu-cover scheme in the webview CSP", () => {
        const csp = JSON.parse(read("src-tauri/tauri.conf.json")).app.security.csp as string;
        expect(csp).toContain("modu-cover:");
        expect(csp).toContain("http://modu-cover.localhost");
        expect(csp).toContain("https://modu-cover.localhost");
        expect(csp).not.toContain("theorem-cover");
    });

    it("emits and listens for the modu://open-files event", () => {
        expect(read("src-tauri/src/open_files.rs")).toContain('app.emit("modu://open-files"');
        expect(read("src/App.tsx")).toContain('listen<unknown>("modu://open-files"');
    });
});
