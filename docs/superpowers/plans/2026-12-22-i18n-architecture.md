# i18n Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Modu's extensible offline localization architecture and migrate existing English user-visible UI to semantic keys without adding a production locale or changing current reading behavior.

**Architecture:** A data-driven locale registry and pure resolver feed a lazy i18next runtime and language-neutral startup gate. `uiLanguage` is a device-local `AppSettings` preference excluded from synced settings payloads/projections and preserved across merges. Existing English UI copy moves to a semantic catalog with `Intl` formatting helpers, structured backend message envelopes, AST coverage checks, and a book-language profile seam separate from UI locale typography.

**Tech Stack:** React 19, TypeScript, Vite 8 (rolldown), Tauri 2, Zustand 5, i18next 26, react-i18next 17, Vitest + jsdom, Rust/Tauri commands and Android plugins.

**Normative references:**

- `docs/superpowers/specs/2026-12-22-i18n-architecture-design.md`
- `openspec/changes/i18n-architecture/`

---

## Task 1: Locale types and data-driven registry

**Files:**
- Create: `src/core/lib/i18n/types.ts`
- Create: `src/core/lib/i18n/registry.ts`
- Test: `tests/i18n-registry.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { defineLocaleRegistry, localeRegistry } from "../src/core/lib/i18n/registry";

const fixtureResource = async () => ({
    translation: { app: { title: "Fixture" } },
});

describe("locale registry", () => {
    it("lists only visible registered locales", () => {
        const registry = defineLocaleRegistry({
            en: {
                code: "en",
                nativeName: "English",
                dir: "ltr",
                visible: true,
                completeness: "complete",
                fallback: ["en"],
                aliases: ["en-US"],
                load: fixtureResource,
            },
            fr: {
                code: "fr",
                nativeName: "Français",
                dir: "ltr",
                visible: false,
                completeness: "scaffold",
                fallback: ["fr", "en"],
                load: fixtureResource,
            },
        });
        expect(registry.visible().map((descriptor) => descriptor.code)).toEqual(["en"]);
        expect(registry.get("fr")?.completeness).toBe("scaffold");
    });

    it("keeps only English visible in production", () => {
        expect(localeRegistry.visible().map((descriptor) => descriptor.code)).toEqual(["en"]);
        expect(localeRegistry.get("es")).toBeUndefined();
        expect(localeRegistry.get("fr")).toBeUndefined();
    });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm test tests/i18n-registry.test.ts`
Expected: FAIL because `src/core/lib/i18n/registry.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

`src/core/lib/i18n/types.ts`:

```ts
export type TextDirection = "ltr" | "rtl";
export type LocaleCompleteness = "complete" | "beta" | "scaffold";

export interface LocaleResource {
    translation: Record<string, unknown>;
}

export interface LocaleDescriptor {
    code: string;
    nativeName: string;
    dir: TextDirection;
    visible: boolean;
    completeness: LocaleCompleteness;
    fallback: readonly string[];
    aliases?: readonly string[];
    uiFontFallbacks?: {
        sans?: string;
        serif?: string;
        mono?: string;
    };
    load: () => Promise<LocaleResource>;
}

export interface LocaleRegistry {
    descriptors: Readonly<Record<string, LocaleDescriptor>>;
    get(code: string): LocaleDescriptor | undefined;
    visible(): LocaleDescriptor[];
    resolveTag(tag: string): LocaleDescriptor | undefined;
}
```

`src/core/lib/i18n/registry.ts`:

```ts
import type { LocaleDescriptor, LocaleRegistry, LocaleResource } from "./types";

const FALLBACK_LOCALE = "en";

function normalizeTag(raw: string): string | null {
    try {
        const canonical = Intl.getCanonicalLocales(raw.replace(/_/g, "-"))[0];
        return canonical || null;
    } catch {
        return null;
    }
}

export function defineLocaleRegistry<const T extends Record<string, LocaleDescriptor>>(
    descriptors: T,
): LocaleRegistry & { descriptors: Readonly<T> } {
    const frozen = Object.freeze({ ...descriptors });
    const values = Object.values(frozen);

    return {
        descriptors: frozen,
        get: (code) => frozen[code],
        visible: () => values.filter((descriptor) => descriptor.visible),
        resolveTag: (tag) => {
            const canonical = normalizeTag(tag);
            if (!canonical) return undefined;
            return values.find(
                (descriptor) =>
                    descriptor.code === canonical ||
                    descriptor.aliases?.some((alias) => normalizeTag(alias) === canonical),
            );
        },
    };
}

const rawRegistry = {
    en: {
        code: "en",
        nativeName: "English",
        dir: "ltr",
        visible: true,
        completeness: "complete",
        fallback: ["en"],
        aliases: ["en-US", "en-GB"],
        load: () => import("./resources/en.json") as Promise<LocaleResource>,
    },
    es: {
        code: "es",
        nativeName: "Español",
        dir: "ltr",
        visible: false,
        completeness: "scaffold",
        fallback: ["es", FALLBACK_LOCALE],
        load: () => import("./resources/es.json") as Promise<LocaleResource>,
    },
    fr: {
        code: "fr",
        nativeName: "Français",
        dir: "ltr",
        visible: false,
        completeness: "scaffold",
        fallback: ["fr", FALLBACK_LOCALE],
        load: () => import("./resources/fr.json") as Promise<LocaleResource>,
    },
} satisfies Record<string, LocaleDescriptor>;

export const localeRegistry = defineLocaleRegistry(rawRegistry);
export type SupportedLocale = keyof typeof rawRegistry;
export const SUPPORTED_LOCALE_CODES = Object.keys(rawRegistry) as SupportedLocale[];
```

- [ ] **Step 4: Run the test and verify it passes**

Run: `pnpm test tests/i18n-registry.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/types.ts src/core/lib/i18n/registry.ts tests/i18n-registry.test.ts
git commit -m "feat(i18n): add locale registry"
```

---

## Task 2: Pure locale resolution and fallback

**Files:**
- Create: `src/core/lib/i18n/resolve-locale.ts`
- Test: `tests/i18n-resolve-locale.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { resolveUiLocale } from "../src/core/lib/i18n/resolve-locale";
import { defineLocaleRegistry } from "../src/core/lib/i18n/registry";

const load = async () => ({ translation: {} });
const registry = defineLocaleRegistry({
    en: {
        code: "en", nativeName: "English", dir: "ltr", visible: true,
        completeness: "complete", fallback: ["en"], aliases: ["en-US"], load,
    },
    "zh-CN": {
        code: "zh-CN", nativeName: "简体中文", dir: "ltr", visible: true,
        completeness: "complete", fallback: ["zh-CN", "en"],
        aliases: ["zh", "zh-Hans"], load,
    },
    fr: {
        code: "fr", nativeName: "Français", dir: "ltr", visible: false,
        completeness: "scaffold", fallback: ["fr", "en"], load,
    },
});

describe("resolveUiLocale", () => {
    it("prefers an explicit registered locale", () => {
        expect(resolveUiLocale("zh-CN", ["en-US"], registry)).toBe("zh-CN");
    });

    it("negotiates system/browser languages in order and resolves aliases", () => {
        expect(resolveUiLocale("system", ["de-DE", "zh-Hans", "en-US"], registry)).toBe("zh-CN");
        expect(resolveUiLocale("system", ["en-US", "zh-Hans"], registry)).toBe("en");
    });

    it("falls back to English for unknown, malformed, or hidden locale values", () => {
        expect(resolveUiLocale("fr", ["zh-Hans"], registry)).toBe("zh-CN");
        expect(resolveUiLocale("not_a_tag!!!", ["zz-ZZ"], registry)).toBe("en");
        expect(resolveUiLocale(undefined, [], registry)).toBe("en");
    });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm test tests/i18n-resolve-locale.test.ts`
Expected: FAIL because `resolve-locale.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

```ts
import type { LocaleRegistry } from "./registry";
import type { SupportedLocale } from "./registry";

function fallbackLocale(registry: LocaleRegistry): SupportedLocale {
    const visible = registry.visible();
    return (visible.find((descriptor) => descriptor.code === "en")?.code
        ?? visible[0]?.code
        ?? "en") as SupportedLocale;
}

function matchVisible(registry: LocaleRegistry, raw: string | undefined): SupportedLocale | undefined {
    if (!raw) return undefined;
    const descriptor = registry.resolveTag(raw);
    return descriptor?.visible ? (descriptor.code as SupportedLocale) : undefined;
}

export function resolveUiLocale(
    preference: string | undefined,
    browserLanguages: readonly string[],
    registry: LocaleRegistry,
): SupportedLocale {
    const normalizedPreference = preference?.trim() || "system";
    if (normalizedPreference !== "system") {
        const explicit = matchVisible(registry, normalizedPreference);
        if (explicit) return explicit;
    }

    for (const language of browserLanguages) {
        const match = matchVisible(registry, language);
        if (match) return match;
    }

    return fallbackLocale(registry);
}
```

- [ ] **Step 4: Run the test and verify it passes**

Run: `pnpm test tests/i18n-resolve-locale.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/resolve-locale.ts tests/i18n-resolve-locale.test.ts
git commit -m "feat(i18n): add locale resolution"
```

---

## Task 3: Lazy i18n runtime, fixture locale, and Vitest setup

**Files:**
- Create: `src/core/lib/i18n/index.ts`
- Modify: `src/core/lib/i18n.ts` (thin re-export; keep old import path stable)
- Modify: `tests/setup.ts`
- Test: `tests/i18n-runtime.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { initI18n, changeUiLocale, i18n } from "../src/core/lib/i18n";
import { defineLocaleRegistry } from "../src/core/lib/i18n/registry";

const loadEn = async () => ({ translation: { greeting: "Hello" } });
const loadFixture = async () => ({ translation: { greeting: "Bonjour" } });

const fixtureRegistry = defineLocaleRegistry({
    en: {
        code: "en", nativeName: "English", dir: "ltr", visible: true,
        completeness: "complete", fallback: ["en"], aliases: ["en-US"], load: loadEn,
    },
    xx: {
        code: "xx", nativeName: "Fixture", dir: "ltr", visible: true,
        completeness: "complete", fallback: ["xx", "en"],
        uiFontFallbacks: { sans: '"DM Sans", "Fixture Sans", sans-serif' }, load: loadFixture,
    },
});

describe("i18n runtime", () => {
    it("loads only the active locale and applies typography", async () => {
        const enSpy = vi.fn(loadEn);
        const xxSpy = vi.fn(loadFixture);
        const registry = defineLocaleRegistry({
            en: { ...fixtureRegistry.get("en")!, load: enSpy },
            xx: { ...fixtureRegistry.get("xx")!, load: xxSpy },
        });
        const code = await initI18n("xx", ["xx"], registry);
        expect(code).toBe("xx");
        expect(xxSpy).toHaveBeenCalledTimes(1);
        expect(enSpy).not.toHaveBeenCalled();
        expect(i18n.t("greeting")).toBe("Bonjour");
        expect(document.documentElement.lang).toBe("xx");
        expect(document.documentElement.style.getPropertyValue("--font-sans")).toContain("Fixture Sans");
        expect(i18n.t("missing.key")).toBe("missing.key");
    });

    it("switches locale after loading the target bundle", async () => {
        const code = await changeUiLocale("en", ["en"], fixtureRegistry);
        expect(code).toBe("en");
        expect(i18n.t("greeting")).toBe("Hello");
        expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe("");
    });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm test tests/i18n-runtime.test.ts`
Expected: FAIL because `src/core/lib/i18n/index.ts` does not exist.

- [ ] **Step 3: Implement the runtime and test setup**

`src/core/lib/i18n/index.ts`:

```ts
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { localeRegistry, type SupportedLocale } from "./registry";
import { resolveUiLocale } from "./resolve-locale";
import { applyUiLocaleTypography } from "./typography";
import type { LocaleDescriptor, LocaleRegistry, LocaleResource } from "./types";

export const i18n = i18next;

function browserLanguages(): string[] {
    if (typeof navigator === "undefined") return ["en"];
    return navigator.languages?.length ? [...navigator.languages] : [navigator.language || "en"];
}

async function loadResource(
    descriptor: LocaleDescriptor,
    registry: LocaleRegistry,
    loaded: Set<string>,
): Promise<LocaleResource> {
    try {
        const resource = await descriptor.load();
        loaded.add(descriptor.code);
        return resource;
    } catch (error) {
        if (descriptor.code !== "en") {
            const en = registry.get("en");
            if (en) return loadResource(en, registry, loaded);
        }
        throw error;
    }
}

export async function initI18n(
    preference = "system",
    browser = browserLanguages(),
    registry: LocaleRegistry = localeRegistry,
): Promise<SupportedLocale> {
    const code = resolveUiLocale(preference, browser, registry);
    const descriptor = registry.get(code) ?? registry.get("en")!;
    const loaded = new Set<string>();
    const resource = await loadResource(descriptor, registry, loaded);
    const resources = { [descriptor.code]: resource };

    if (!i18n.isInitialized) {
        await i18n.use(initReactI18next).init({
            resources,
            lng: descriptor.code,
            fallbackLng: descriptor.fallback.length ? [...descriptor.fallback] : ["en"],
            defaultNS: "translation",
            interpolation: { escapeValue: false },
            react: { useSuspense: false },
        });
    } else {
        i18n.addResourceBundle(descriptor.code, "translation", resource.translation, true, true);
        await i18n.changeLanguage(descriptor.code);
    }

    applyUiLocaleTypography(descriptor);
    return descriptor.code as SupportedLocale;
}

export async function changeUiLocale(
    preference: string,
    browser = browserLanguages(),
    registry: LocaleRegistry = localeRegistry,
): Promise<SupportedLocale> {
    return initI18n(preference, browser, registry);
}

export function getActiveLocale(): LocaleDescriptor | undefined {
    return localeRegistry.get(i18n.language);
}

export { localeRegistry };
export type { SupportedLocale };
```

`src/core/lib/i18n.ts`:

```ts
export * from "./i18n/index";
```

`tests/setup.ts` (append import/top-level init):

```ts
import { beforeAll } from "vitest";
import { initI18n } from "../src/core/lib/i18n";

beforeAll(async () => {
    await initI18n("en", ["en"]);
});
```

`src/core/lib/i18n/typography.ts` (minimal for this task; complete tested in Task 4):

```ts
import type { LocaleDescriptor } from "./types";

function setVar(root: HTMLElement, name: string, value: string | undefined): void {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
}

export function applyUiLocaleTypography(
    descriptor: LocaleDescriptor,
    root: HTMLElement | undefined = typeof document !== "undefined" ? document.documentElement : undefined,
): void {
    if (!root) return;
    root.lang = descriptor.code;
    root.dir = descriptor.dir;
    root.dataset.uiLocale = descriptor.code;
    setVar(root, "--font-sans", descriptor.uiFontFallbacks?.sans);
    setVar(root, "--font-serif", descriptor.uiFontFallbacks?.serif);
    setVar(root, "--font-mono", descriptor.uiFontFallbacks?.mono);
}
```

- [ ] **Step 4: Run targeted tests and verify they pass**

Run: `pnpm test tests/i18n-runtime.test.ts tests/i18n-registry.test.ts tests/i18n-resolve-locale.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/index.ts src/core/lib/i18n.ts src/core/lib/i18n/typography.ts tests/setup.ts tests/i18n-runtime.test.ts
git commit -m "feat(i18n): add lazy locale runtime"
```

---

## Task 4: Locale-aware formatting helpers and typography tests

**Files:**
- Create: `src/core/lib/i18n/format.ts`
- Test: `tests/i18n-format.test.ts`
- Test: `tests/i18n-typography.test.ts`

- [ ] **Step 1: Write failing tests**

`tests/i18n-format.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { formatDate, formatNumber, formatRelativeTime, compareText, createCollator } from "../src/core/lib/i18n/format";

describe("locale formatting helpers", () => {
    it("formats dates and numbers with explicit locale", () => {
        expect(formatDate(Date.UTC(2026, 11, 22), { month: "short", day: "numeric", timeZone: "UTC" }, "en-US")).toContain("Dec");
        expect(formatNumber(1234.5, { maximumFractionDigits: 1 }, "de-DE")).toContain(",");
    });

    it("formats relative time and collates explicitly", () => {
        expect(formatRelativeTime(-1, "day", "en")).toMatch(/yesterday|1 day ago/i);
        const collator = createCollator("en", { sensitivity: "base" });
        expect(compareText("a", "B", "en", collator)).toBeLessThan(0);
    });
});
```

`tests/i18n-typography.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyUiLocaleTypography } from "../src/core/lib/i18n/typography";

describe("applyUiLocaleTypography", () => {
    it("applies fixture font fallbacks and direction", () => {
        applyUiLocaleTypography({
            code: "xx", nativeName: "Fixture", dir: "ltr", visible: true,
            completeness: "complete", fallback: ["xx", "en"],
            uiFontFallbacks: { sans: '"DM Sans", "Fixture Sans", sans-serif' },
            load: async () => ({ translation: {} }),
        });
        expect(document.documentElement.lang).toBe("xx");
        expect(document.documentElement.dataset.uiLocale).toBe("xx");
        expect(document.documentElement.style.getPropertyValue("--font-sans")).toContain("Fixture Sans");
    });

    it("leaves English CSS stacks untouched when no fallbacks are declared", () => {
        applyUiLocaleTypography({
            code: "en", nativeName: "English", dir: "ltr", visible: true,
            completeness: "complete", fallback: ["en"],
            load: async () => ({ translation: {} }),
        });
        expect(document.documentElement.style.getPropertyValue("--font-sans")).toBe("");
    });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run: `pnpm test tests/i18n-format.test.ts tests/i18n-typography.test.ts`
Expected: FAIL because `format.ts` does not exist / typography throws if missing.

- [ ] **Step 3: Implement helpers**

`src/core/lib/i18n/format.ts`:

```ts
import { i18n } from "./index";

export function activeFormatLocale(locale?: string): string {
    return locale || i18n.language || "en";
}

export function formatDate(
    value: Date | number | string,
    options?: Intl.DateTimeFormatOptions,
    locale?: string,
): string {
    const date = value instanceof Date ? value : new Date(value);
    return new Intl.DateTimeFormat(activeFormatLocale(locale), options).format(date);
}

export function formatNumber(
    value: number,
    options?: Intl.NumberFormatOptions,
    locale?: string,
): string {
    return new Intl.NumberFormat(activeFormatLocale(locale), options).format(value);
}

export function formatRelativeTime(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    locale?: string,
    options?: Intl.RelativeTimeFormatOptions,
): string {
    return new Intl.RelativeTimeFormat(activeFormatLocale(locale), options).format(value, unit);
}

export function createCollator(locale?: string, options?: Intl.CollatorOptions): Intl.Collator {
    return new Intl.Collator(activeFormatLocale(locale), options);
}

export function compareText(
    a: string,
    b: string,
    locale?: string,
    collator?: Intl.Collator,
): number {
    return (collator ?? createCollator(locale)).compare(a, b);
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run: `pnpm test tests/i18n-format.test.ts tests/i18n-typography.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/format.ts tests/i18n-format.test.ts tests/i18n-typography.test.ts
git commit -m "feat(i18n): add locale formatting and typography helpers"
```

---

## Task 5: Book language support profile contract

**Files:**
- Create: `src/core/lib/i18n/language-profile.ts`
- Test: `tests/language-support-profile.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { normalizeBookLanguage, resolveLanguageSupportProfile } from "../src/core/lib/i18n/language-profile";

describe("language support profiles", () => {
    it("uses the specialized English profile for English tags", () => {
        const profile = resolveLanguageSupportProfile("en-US");
        expect(profile.dictionaryLanguage).toBe("en");
        expect(profile.ttsLanguage).toBe("en");
        expect(profile.searchLocale).toBe("en");
        expect(profile.textNormalization).toBe("english");
    });

    it("derives generic profiles for valid unsupported languages without changing dictionary fallback", () => {
        for (const tag of ["fr", "es", "zh-CN"]) {
            const profile = resolveLanguageSupportProfile(tag);
            expect(profile.languageTag).toBe(tag);
            expect(profile.searchLocale).toBe(tag);
            expect(profile.ttsLanguage).toBe(tag.split("-")[0]);
            expect(profile.dictionaryLanguage).toBeUndefined();
            expect(profile.textNormalization).toBe("passthrough");
            expect(profile.direction).toBe("ltr");
        }
    });

    it("normalizes and safely defaults malformed/missing tags", () => {
        expect(normalizeBookLanguage(["zh_CN", "en"])).toBe("zh-CN");
        expect(resolveLanguageSupportProfile("not a tag").languageTag).toBe("en");
        expect(resolveLanguageSupportProfile(undefined).dictionaryLanguage).toBe("en");
    });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `pnpm test tests/language-support-profile.test.ts`
Expected: FAIL because module does not exist.

- [ ] **Step 3: Implement profile resolver**

```ts
import type { TextDirection } from "./types";

export type TextNormalizationMode = "english" | "passthrough";

export interface LanguageSupportProfile {
    languageTag: string;
    direction: TextDirection;
    scripts: readonly string[];
    readerFontFallbacks: {
        serif?: string;
        sans?: string;
        mono?: string;
    };
    searchLocale: string;
    collationLocale: string;
    dictionaryLanguage?: string;
    ttsLanguage: string;
    ttsChunkLimit?: number;
    textNormalization: TextNormalizationMode;
}

const ENGLISH_PROFILE: LanguageSupportProfile = {
    languageTag: "en",
    direction: "ltr",
    scripts: ["Latn"],
    readerFontFallbacks: {},
    searchLocale: "en",
    collationLocale: "en",
    dictionaryLanguage: "en",
    ttsLanguage: "en",
    textNormalization: "english",
};

function canonicalize(raw: string): string | null {
    try {
        return Intl.getCanonicalLocales(raw.replace(/_/g, "-"))[0] ?? null;
    } catch {
        return null;
    }
}

export function normalizeBookLanguage(
    raw: string | readonly string[] | null | undefined,
): string | null {
    if (!raw) return null;
    const candidates = typeof raw === "string" ? [raw] : raw;
    for (const candidate of candidates) {
        const trimmed = candidate.trim();
        if (!trimmed) continue;
        const canonical = canonicalize(trimmed);
        if (canonical) return canonical;
    }
    return null;
}

function localeDirection(tag: string): TextDirection {
    try {
        const locale = new Intl.Locale(tag) as Intl.Locale & {
            getTextInfo?: () => { direction?: string };
            textInfo?: { direction?: string };
        };
        const info = locale.getTextInfo?.() ?? locale.textInfo;
        return info?.direction === "rtl" ? "rtl" : "ltr";
    } catch {
        return "ltr";
    }
}

function genericProfile(tag: string): LanguageSupportProfile {
    const base = tag.split("-")[0];
    return {
        languageTag: tag,
        direction: localeDirection(tag),
        scripts: [],
        readerFontFallbacks: {},
        searchLocale: tag,
        collationLocale: tag,
        dictionaryLanguage: undefined,
        ttsLanguage: base,
        textNormalization: base === "en" ? "english" : "passthrough",
    };
}

export function resolveLanguageSupportProfile(
    raw: string | readonly string[] | null | undefined,
): LanguageSupportProfile {
    const tag = normalizeBookLanguage(raw);
    if (!tag) return ENGLISH_PROFILE;
    const base = tag.split("-")[0];
    if (base === "en") return { ...ENGLISH_PROFILE, languageTag: tag };
    return genericProfile(tag);
}
```

- [ ] **Step 4: Run test and verify it passes**

Run: `pnpm test tests/language-support-profile.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/language-profile.ts tests/language-support-profile.test.ts
git commit -m "feat(i18n): add language support profile contract"
```

---

## Task 6: Device-local `uiLanguage` persistence and sync exclusion

**Files:**
- Modify: `src/core/types/index.ts`
- Modify: `src/core/store/settingsStore.ts`
- Create: `src/core/lib/sync-settings-projection.ts`
- Modify: `src/core/lib/sync-provision.ts`
- Modify: `src/core/lib/sync-import.ts`
- Test: `tests/i18n-settings-sync.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, expect, it, vi } from "vitest";
import { mergeSettings } from "../src/core/lib/sync-import";
import { stripDeviceLocalSettings } from "../src/core/lib/sync-settings-projection";
import { useSettingsStore } from "../src/core/store/settingsStore";
import type { AppSettings } from "../src/core/types";

const base = useSettingsStore.getState().settings;

describe("device-local uiLanguage", () => {
    it("strips uiLanguage from synced settings projection", () => {
        const settings = { ...base, uiLanguage: "zh-CN" } as AppSettings;
        expect("uiLanguage" in stripDeviceLocalSettings(settings)).toBe(false);
    });

    it("preserves local uiLanguage when merging remote settings", () => {
        const existing = { ...base, uiLanguage: "zh-CN", theme: "dark" } as AppSettings;
        const incoming = { ...base, theme: "light" } as AppSettings;
        const merged = mergeSettings(incoming, existing, "2026-12-22T00:00:00Z", "2026-01-01T00:00:00Z");
        expect(merged.uiLanguage).toBe("zh-CN");
        expect(merged.theme).toBe("light");
    });

    it("setUiLanguage persists locally without bumping synced timestamp", () => {
        const before = useSettingsStore.getState().settingsLastModifiedAt;
        const spy = vi.spyOn(useSettingsStore.getState(), "updateSettings");
        useSettingsStore.getState().setUiLanguage("en");
        expect(useSettingsStore.getState().settings.uiLanguage).toBe("en");
        expect(useSettingsStore.getState().settingsLastModifiedAt).toBe(before);
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `pnpm test tests/i18n-settings-sync.test.ts`
Expected: FAIL because `uiLanguage`, `setUiLanguage`, and projection helper do not exist.

- [ ] **Step 3: Implement settings and sync changes**

In `src/core/types/index.ts` inside `AppSettings`:

```ts
    /** Device-local UI language preference; not synced. */
    uiLanguage?: string;
```

In `src/core/store/settingsStore.ts`:

```ts
const defaultAppSettings: AppSettings = {
    // existing fields...
    uiLanguage: "system",
};
```

Add to `SettingsStore`:

```ts
    setUiLanguage: (language: string) => void;
```

Add action beside `updateSettings`:

```ts
            setUiLanguage: (language) => {
                set((state) => ({
                    settings: { ...state.settings, uiLanguage: language },
                }));
            },
```

In `onRehydrateStorage`, normalize missing/empty value:

```ts
                if (!state.settings.uiLanguage || typeof state.settings.uiLanguage !== "string") {
                    state.settings.uiLanguage = "system";
                }
```

Create `src/core/lib/sync-settings-projection.ts`:

```ts
import type { AppSettings } from "../types";

export type SyncedAppSettings = Omit<AppSettings, "uiLanguage" | "deviceSync" | "vault">;

export function stripDeviceLocalSettings(settings: AppSettings): SyncedAppSettings {
    const { uiLanguage: _uiLanguage, deviceSync: _deviceSync, vault: _vault, ...synced } = settings;
    return synced;
}
```

In `src/core/lib/sync-import.ts`, import `stripDeviceLocalSettings` if needed and update `mergeSettings`:

```ts
    const uiLanguage = existing.uiLanguage;
    const preservedLocal = {
        deviceSync,
        vault,
        ...(uiLanguage !== undefined ? { uiLanguage } : {}),
    };

    if (remoteTs > localTs) {
        return {
            ...existing,
            ...incoming,
            ...preservedLocal,
        };
    }

    return {
        ...incoming,
        ...existing,
        ...preservedLocal,
    };
```

In `src/core/lib/sync-provision.ts`, import `stripDeviceLocalSettings` and use it in both queue and subscription:

```ts
        queue("settings", JSON.stringify({
            ...stripDeviceLocalSettings(settings.settings),
            _settingsUpdatedAt: settings.settingsLastModifiedAt || new Date().toISOString(),
        }));
```

```ts
    let prevSyncedSettings = JSON.stringify(stripDeviceLocalSettings(useSettingsStore.getState().settings));
    unsubs.push(useSettingsStore.subscribe((state) => {
        if (syncRuntime.bridgePaused) return;
        const fromPeer = syncRuntime.applyingRemote > 0;
        const nextSyncedSettings = JSON.stringify(stripDeviceLocalSettings(state.settings));
        if (nextSyncedSettings !== prevSyncedSettings) {
            prevSyncedSettings = nextSyncedSettings;
            if (!fromPeer) {
                scheduleDocsWrite("settings", () => void writeOwnEntry("settings", JSON.stringify({
                    ...stripDeviceLocalSettings(state.settings),
                    _settingsUpdatedAt: useSettingsStore.getState().settingsLastModifiedAt || new Date().toISOString(),
                })));
            }
        }
```

- [ ] **Step 4: Run test and verify it passes**

Run: `pnpm test tests/i18n-settings-sync.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/core/types/index.ts src/core/store/settingsStore.ts src/core/lib/sync-settings-projection.ts src/core/lib/sync-provision.ts src/core/lib/sync-import.ts tests/i18n-settings-sync.test.ts
git commit -m "feat(i18n): keep UI language device-local"
```

---

## Task 7: Registry-driven Settings language control

**Files:**
- Create: `src/features/settings/LanguageSection.tsx`
- Modify: `src/features/settings/Settings.tsx`
- Test: `tests/settings-language.test.tsx`

- [ ] **Step 1: Write failing component test**

```tsx
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LanguageSection } from "../src/features/settings/LanguageSection";
import { defineLocaleRegistry } from "../src/core/lib/i18n/registry";
import { useSettingsStore } from "../src/core/store/settingsStore";

const load = async () => ({ translation: {} });
const oneLocale = defineLocaleRegistry({
    en: { code: "en", nativeName: "English", dir: "ltr", visible: true, completeness: "complete", fallback: ["en"], load },
});
const twoLocales = defineLocaleRegistry({
    en: oneLocale.get("en")!,
    fr: { code: "fr", nativeName: "Français", dir: "ltr", visible: true, completeness: "beta", fallback: ["fr", "en"], load },
});

describe("LanguageSection", () => {
    it("is hidden with one visible locale", () => {
        const { container } = render(<LanguageSection registry={oneLocale} />);
        expect(container.firstChild).toBeNull();
    });

    it("shows registry locales and updates local preference", () => {
        render(<LanguageSection registry={twoLocales} />);
        const select = screen.getByRole("combobox");
        fireEvent.change(select, { target: { value: "fr" } });
        expect(useSettingsStore.getState().settings.uiLanguage).toBe("fr");
        expect(screen.getByRole("option", { name: "Français" })).toBeTruthy();
    });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `pnpm test tests/settings-language.test.tsx`
Expected: FAIL because component/module does not exist.

- [ ] **Step 3: Implement component and render it**

`src/features/settings/LanguageSection.tsx`:

```tsx
import { useTranslation } from "react-i18next";
import { localeRegistry, type SupportedLocale } from "../../core/lib/i18n";
import type { LocaleRegistry } from "../../core/lib/i18n/types";
import { useSettingsStore } from "../../core/store/settingsStore";

export function LanguageSection({ registry = localeRegistry }: { registry?: LocaleRegistry }) {
    const { t } = useTranslation();
    const value = useSettingsStore((state) => state.settings.uiLanguage ?? "system");
    const setUiLanguage = useSettingsStore((state) => state.setUiLanguage);
    const locales = registry.visible();

    if (locales.length < 2) return null;

    return (
        <div className="flex items-center justify-between gap-4">
            <label htmlFor="settings-ui-language" className="text-sm text-[color:var(--color-text-primary)]">
                {t("settings.language")}
            </label>
            <select
                id="settings-ui-language"
                value={value}
                onChange={(event) => setUiLanguage(event.target.value)}
                className="bg-[var(--color-surface)] border border-[var(--color-border)] px-2 py-1 text-sm"
            >
                <option value="system">{t("settings.languageSystem")}</option>
                {locales.map((locale) => (
                    <option key={locale.code} value={locale.code}>{locale.nativeName}</option>
                ))}
            </select>
        </div>
    );
}
```

In `src/features/settings/Settings.tsx` import `LanguageSection` and render it inside the existing General settings section near Theme. Add English catalog keys:

```json
"languageSystem": "Follow system"
```

- [ ] **Step 4: Run test and verify it passes**

Run: `pnpm test tests/settings-language.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/settings/LanguageSection.tsx src/features/settings/Settings.tsx src/core/lib/i18n-resources/en.json tests/settings-language.test.tsx
git commit -m "feat(settings): add registry-driven language control"
```

---

## Task 8: Language-neutral splash and startup readiness gate

**Files:**
- Modify: `src/ui/loading/SplashScreen.tsx`
- Modify: `src/App.tsx`
- Test: `tests/i18n-startup-gate.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SplashScreen } from "../src/ui/loading/SplashScreen";

describe("SplashScreen", () => {
    it("is language-neutral before locale readiness", () => {
        render(<SplashScreen isReady={false} />);
        expect(screen.queryByText(/Local-First Knowledge/i)).toBeNull();
        expect(screen.queryByText(/Loading Modu/i)).toBeNull();
        expect(screen.queryByLabelText(/Modu Splash Screen/i)).toBeNull();
        expect(screen.getByAltText("Modu")).toBeTruthy();
    });

    it("can show translated copy only when provided after readiness", () => {
        render(<SplashScreen isReady={false} message="正在加载" />);
        expect(screen.getByText("正在加载")).toBeTruthy();
    });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `pnpm test tests/i18n-startup-gate.test.tsx`
Expected: FAIL because current SplashScreen renders English tagline/default message/English aria-label.

- [ ] **Step 3: Implement splash and app gate**

`src/ui/loading/SplashScreen.tsx`:

```tsx
export function SplashScreen({ isReady = false, onFinish, message }: SplashScreenProps) {
    // keep existing visible/fadeOut effects
    // remove "Local-First Knowledge & Reader" tagline
    // replace container aria-label with aria-label="Modu"
    // render message only when `message` is truthy
```

Specifically keep icon, neutral brand name `Modu`, and progress line; do not default `message` and remove static tagline. Keep `message?: string` prop for explicitly translated post-readiness use.

In `src/App.tsx` add `import { useTranslation } from "react-i18next";` and:

```tsx
    const [localeReady, setLocaleReady] = useState(false);
    const uiLanguage = useSettingsStore((state) => state.settings.uiLanguage ?? "system");

    useEffect(() => {
        let cancelled = false;
        void import("./core/lib/i18n")
            .then(({ initI18n }) => initI18n(uiLanguage))
            .catch((error) => {
                console.error("[i18n] startup locale failed", error);
            })
            .finally(() => {
                if (!cancelled) setLocaleReady(true);
            });
        return () => {
            cancelled = true;
        };
    }, [uiLanguage]);
```

Remove the old `useEffect` that only called `void import("./core/lib/i18n").then((m) => m.initI18n())`. Update boot gate:

```tsx
    if (!storesHydrated || !localeReady) {
        return <SplashScreen isReady={false} />;
    }
```

Replace boot-time `setLoading(true, "Loading Modu…")` with `setLoading(true)` and replace onboarding/reader `PageLoader message` literals with translation calls after readiness:

```tsx
const { t } = useTranslation();
// ...
<PageLoader message={t("reader.opening")} ... />
```

Add `onboarding.preparingReadingSetup` key to English catalog and use it for the onboarding fallback message.

- [ ] **Step 4: Run tests and verify they pass**

Run: `pnpm test tests/i18n-startup-gate.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/loading/SplashScreen.tsx src/App.tsx src/core/lib/i18n-resources/en.json tests/i18n-startup-gate.test.tsx
git commit -m "fix(i18n): make startup splash language-neutral"
```

---

## Task 9: Keep i18n/locale chunks enforceable lazy

**Files:**
- Modify: `vite.config.ts`
- Modify: `scripts/check-startup-bundle.mjs`
- Create: `scripts/check-startup-bundle.test.mjs` (or extend existing script tests if one already exists)

- [ ] **Step 1: Write regression test**

Create a test that writes a fake dist directory containing `index.html` referencing `assets/locale-en.js` and asserts `scripts/check-startup-bundle.mjs` exits non-zero:

```js
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import assert from "node:assert/strict";

test("startup guard rejects static locale bundle", () => {
    const dist = mkdtempSync(join(tmpdir(), "modu-startup-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "assets", "locale-en.js"), "console.log('locale')");
    writeFileSync(join(dist, "index.html"), '<script src="/assets/locale-en.js"></script>');
    assert.throws(() => execFileSync(process.execPath, ["scripts/check-startup-bundle.mjs", dist], { stdio: "pipe" }));
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `node --test scripts/check-startup-bundle.test.mjs`
Expected: FAIL because current `LAZY` patterns do not classify `locale-*` chunks.

- [ ] **Step 3: Update Vite chunking and guard**

In `vite.config.ts` `rolldownOptions.output.manualChunks(id)` add near other conditions:

```ts
if (/\/src\/core\/lib\/i18n\/(?:index|registry|resolve-locale|format|typography|language-profile|resources\/)/.test(id)) {
    return "i18n-runtime";
}
```

In `scripts/check-startup-bundle.mjs`, make lazy patterns explicit:

```js
const LAZY = [/^pdf-/, /^pdfjs/, /^knap-templates/, /^i18n-/, /^i18n$/, /^locale-/, /^sentry/, /^ui-overlays/, /^reader-/, /^foliate/];
```

Keep `i18n` dynamically imported in `App.tsx`; never import from `src/core/lib/i18n` statically in `main.tsx`, `App.tsx` module scope, or startup barrels.

- [ ] **Step 4: Run script test and build check**

Run: `node --test scripts/check-startup-bundle.test.mjs && pnpm build`
Expected: PASS; build output shows `i18n-runtime` chunk not in startup entries and startup JS within 700 kB.

- [ ] **Step 5: Commit**

```bash
git add vite.config.ts scripts/check-startup-bundle.mjs scripts/check-startup-bundle.test.mjs
git commit -m "build(i18n): enforce lazy locale chunks"
```

---

## Task 10: Structured message localization helpers and English error/result catalog

**Files:**
- Create: `src/core/lib/i18n/messages.ts`
- Modify: `src/core/lib/i18n-resources/en.json`
- Create: `tests/i18n-messages.test.ts`

- [ ] **Step 1: Write failing test**

```ts
import { describe, expect, it } from "vitest";
import { localizeErrorKind, localizeStructuredMessage } from "../src/core/lib/i18n/messages";

describe("i18n message helpers", () => {
    it("maps recoverable error kinds to errors.*", () => {
        expect(localizeErrorKind("busy", "raw busy")).toBe("The library is busy, try again in a moment.");
        expect(localizeErrorKind(undefined, "raw fallback")).toBe("raw fallback");
    });

    it("prefers structured code/params and falls back to legacy message", () => {
        expect(localizeStructuredMessage({ code: "exported", params: { count: 3 }, message: "legacy" }, "results"))
            .toBe("Exported 3 notes.");
        expect(localizeStructuredMessage({ message: "legacy message" }, "results")).toBe("legacy message");
        expect(localizeStructuredMessage({ code: "unknown", message: "fallback" }, "results")).toBe("fallback");
    });
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `pnpm test tests/i18n-messages.test.ts`
Expected: FAIL because `messages.ts` does not exist.

- [ ] **Step 3: Implement helper and catalog keys**

`src/core/lib/i18n/messages.ts`:

```ts
import type { ErrorKind } from "../error-kind";
import { i18n } from "./index";

export interface StructuredUserMessage {
    code?: string;
    kind?: string;
    params?: Record<string, string | number>;
    message?: string;
}

function translated(key: string, params?: Record<string, string | number>): string | undefined {
    const value = i18n.t(key, params ?? {});
    return value === key ? undefined : value;
}

export function localizeErrorKind(kind: ErrorKind | undefined, fallbackMessage: string): string {
    if (!kind) return fallbackMessage;
    return translated(`errors.${kind}`) ?? fallbackMessage;
}

export function localizeStructuredMessage(
    payload: StructuredUserMessage,
    namespace: "errors" | "warnings" | "results" = "results",
): string {
    if (payload.code) {
        const value = translated(`${namespace}.${payload.code}`, payload.params);
        if (value) return value;
    }
    if (payload.kind) {
        const value = translated(`errors.${payload.kind}`, payload.params);
        if (value) return value;
    }
    return payload.message ?? translated("common.error") ?? "Something went wrong";
}
```

Add to `en.json` under `translation`:

```json
"errors": {
  "busy": "The library is busy, try again in a moment.",
  "corrupt": "The library database is damaged. Restore a snapshot in Settings → Data & Storage.",
  "constraint": "That change conflicts with existing data.",
  "not_found": "The requested item was not found.",
  "invalid_input": "That input is not valid.",
  "io": "A file operation failed.",
  "network": "A network request failed.",
  "internal": "Something went wrong."
},
"results": {
  "exported_one": "Exported {{count}} note.",
  "exported_other": "Exported {{count}} notes."
}
```

- [ ] **Step 4: Run test and verify it passes**

Run: `pnpm test tests/i18n-messages.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/lib/i18n/messages.ts src/core/lib/i18n-resources/en.json tests/i18n-messages.test.ts
git commit -m "feat(i18n): add structured message helpers"
```

---

## Task 11: Extend structured backend payloads additively

**Files:**
- Modify: `src-tauri/src/vault_export.rs`
- Modify: `src-tauri/plugins/android-tts-audio/android/src/main/java/TtsAudioPlugin.kt`
- Modify: frontend consumers (for example `src/features/settings/Settings.tsx`, `src/features/library/Library.tsx`, `src/features/library/Shelves.tsx`, `src/features/reader/audio/ImmersionPlayer.ts`) to pass structured payloads through `localizeStructuredMessage`
- Test: relevant Rust tests and new TS tests

- [ ] **Step 1: Add additive fields to `VaultExportResult` with legacy message**

In `src-tauri/src/vault_export.rs`:

```rust
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultExportResult {
    pub status: Box<str>,
    pub code: Box<str>,
    pub message: Box<str>,
    pub params: serde_json::Value,
    pub files_written: usize,
    pub file_paths: Box<[Box<str>]>,
}
```

At construction:

```rust
    let code = if files_removed > 0 {
        "vaultExportWithRemoved"
    } else {
        "vaultExport"
    };
    // Keep message text unchanged. Add params with total/filesWritten/filesRemoved.
    Ok(VaultExportResult {
        status: "synced".into(),
        code: code.into(),
        message: /* preserve existing format! expression */,
        params: serde_json::json!({
            "total": total,
            "filesWritten": files_written,
            "filesRemoved": files_removed,
        }),
        files_written,
        file_paths,
    })
```

Add Rust unit assertions in existing tests that `code`/`params` are present and legacy `message` still matches old text.

For `TtsAudioPlugin.kt` `SpeakOutcome`, add a stable code for no-voice warning alongside `languageWarning` message where supported; keep existing `languageWarning` string field unchanged. For API compatibility, frontend reads `languageCode`/`languageParams` if present and falls back to `languageWarning`.

- [ ] **Step 2: Run Rust tests and verify failure before implementation/behavior**

Run: `cd src-tauri && cargo test --lib vault_export`
Expected: initially fail compile/tests until fields and assertions updated.

- [ ] **Step 3: Wire frontend structured helpers without changing legacy fallback**

Where frontend receives structured payloads, replace primary raw message use with:

```ts
const message = localizeStructuredMessage(
    { code: result.code, params: result.params, message: result.message },
    "results",
);
```

For TTS warning use `warnings.ttsNoVoiceForLanguage` key with `{ lang: params.lang }` and fallback `languageWarning` when code absent. Keep existing raw message fallback for old payloads.

- [ ] **Step 4: Run targeted Rust and TS tests**

Run:

```bash
cd src-tauri && cargo test --lib vault_export
cd .. && pnpm test tests/i18n-messages.test.ts
```

Expected: PASS; legacy message text remains in payload.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/vault_export.rs src-tauri/plugins/android-tts-audio/android/src/main/java/TtsAudioPlugin.kt src/features/settings/Settings.tsx src/features/library/Library.tsx src/features/library/Shelves.tsx src/features/reader/audio/ImmersionPlayer.ts tests/i18n-messages.test.ts
git commit -m "feat(i18n): add structured backend message codes"
```

---

## Task 12: AST-based i18n coverage check

**Files:**
- Create: `scripts/check-i18n.mjs`
- Create: `tests/check-i18n.test.mjs` (or node test matching repo script test convention)
- Modify: `package.json` add `"check:i18n": "node scripts/check-i18n.mjs"`

- [ ] **Step 1: Write failing test**

Test that the script rejects a fixture locale missing an English key/interpolation variable and detects a `.ts` toast string outside allowlist:

```js
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import assert from "node:assert/strict";

test("check-i18n reports key parity and hardcoded TS/TSX text", () => {
    const root = mkdtempSync(join(tmpdir(), "modu-i18n-"));
    mkdirSync(join(root, "resources"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "resources", "en.json"), JSON.stringify({ translation: { ok: "OK" } }));
    writeFileSync(join(root, "resources", "xx.json"), JSON.stringify({ translation: { ok: "" } }));
    writeFileSync(join(root, "src", "x.ts"), "toast.error('Hardcoded');\n");
    assert.throws(() => execFileSync(process.execPath, ["scripts/check-i18n.mjs", root], { stdio: "pipe" }));
});
```

- [ ] **Step 2: Run test and verify it fails**

Run: `node --test tests/check-i18n.test.mjs`
Expected: FAIL because script does not exist.

- [ ] **Step 3: Implement AST scanner**

Use Vite `parseAst` like `scripts/check-pdfjs-imports.mjs` to walk `.ts`/`.tsx` files and collect:

- key parity, empty values, interpolation `{{var}}` parity across registered locale JSON files
- suspected hardcoded JSX text, `aria-label`/`title`/`placeholder`, and calls to `toast.*`, `t`-missing copy helpers

Maintain allowlist for `logWarn`, `console.*`, persisted identifiers, tests/build scripts; support `--update-baseline` with `scripts/i18n-baseline.json` (or project-appropriate location); fail on new violations outside baseline. Add `package.json` script:

```json
"check:i18n": "node scripts/check-i18n.mjs"
```

- [ ] **Step 4: Run script test and package command**

Run: `node --test tests/check-i18n.test.mjs && pnpm check:i18n`
Expected: PASS on current tree with baseline (all migrated scope zero new violations).

- [ ] **Step 5: Commit**

```bash
git add scripts/check-i18n.mjs tests/check-i18n.test.mjs package.json
git commit -m "chore(i18n): add translation coverage check"
```

---

## Task 13: Migrate shell, Settings, splash, and common copy to semantic keys

**Files:**
- Modify: `src/core/lib/i18n-resources/en.json` (add semantic namespaces/keys)
- Modify: `src/App.tsx`, `src/ui/loading/SplashScreen.tsx`, `src/shell/**`, `src/features/settings/Settings.tsx`, common dialogs/components/helpers
- Test: existing component tests + new `tests/i18n-english-parity.test.tsx`

- [ ] **Step 1: Inventory and migrate one file group**

Use `pnpm check:i18n` inventory to list shell/common/Settings strings. Replace each user-visible literal with `t("...")`/`<Trans>`; add matching English keys preserving exact current text. Example:

```tsx
import { useTranslation } from "react-i18next";

const { t } = useTranslation();
<button>{t("library.import")}</button>
```

Keep logs, debug, persisted IDs, and test strings unchanged; use plural keys for counts:

```json
"markedRead_one": "Marked {{count}} book as read",
"markedRead_other": "Marked {{count}} books as read"
```

- [ ] **Step 2: Add English parity test**

Render representative migrated shell/Settings surfaces with initialized English i18n and assert existing English labels/placeholders/aria labels remain identical; assert missing fixture key falls back to English text.

- [ ] **Step 3: Run targeted tests and check-i18n**

Run: `pnpm test tests/i18n-english-parity.test.tsx` and `pnpm check:i18n`
Expected: PASS; migrated files have no new hardcoded UI text.

- [ ] **Step 4: Commit**

```bash
git add src/App.tsx src/ui/loading/SplashScreen.tsx src/shell src/features/settings src/core/lib/i18n-resources/en.json tests/i18n-english-parity.test.tsx
git commit -m "refactor(i18n): migrate shell and settings copy"
```

---

## Task 14: Migrate Library, Reader, annotations, remaining features, and formatting call sites

**Files:**
- Modify: `src/features/library/**`, `src/features/reader/**`, `src/features/feeds/**`, `src/features/catalogs/**`, `src/features/statistics/**`, `src/features/onboarding/**`, `src/features/share/**`, `.ts` services/hooks with user-visible copy
- Modify: `src/core/lib/i18n-resources/en.json`
- Test: affected existing tests + `tests/i18n-formatting-migration.test.ts`

- [ ] **Step 1: Migrate Library/Reader/annotations copy in batches**

Run `pnpm check:i18n` to list remaining candidates. Migrate semantic keys for buttons, menus, labels, empty/error/accessibility copy, Toast/Dialog, and `.ts` helper messages; preserve exact English text and use plural/interpolation instead of concatenation.

- [ ] **Step 2: Migrate remaining feature domains**

Repeat for Feeds, OPDS/catalogs, Vocabulary/dictionaries, Statistics, Device Sync, Onboarding, Share/Export/Print, Import/Folder scan, Backup/Restore. Keep technical logs, IDs, formats, and tests allowlisted.

- [ ] **Step 3: Migrate formatting/sorting call sites**

Replace user-visible hardcoded/unspecified formatting, for example in `FeedsPage.tsx` and `article-reader/utils.ts`:

```ts
// before
d.toLocaleDateString("en-US", { month: "short", day: "numeric" })
// after
formatDate(d, { month: "short", day: "numeric" })
```

Replace user-visible `localeCompare` calls with `createCollator(activeFormatLocale())`/`compareText`; leave internal ISO date/log/ID sorting technical. Target files include `FeedsPage.tsx`, `article-reader/utils.ts`, `ShareCard.tsx`, `DeviceSync.tsx`, `SyncConflicts.tsx`, `Settings.tsx`, `db-backup.ts`, and user-visible sorters under `src/features/library`/`src/features/catalogs`.

- [ ] **Step 4: Add migration tests and run full suite**

Add tests proving hardcoded `en-US` user-visible formatting is gone, formatting follows active locale, and technical allowlisted strings stay untouched. Run:

```bash
pnpm test
pnpm check:i18n
pnpm check:design
```

Expected: PASS; `check:i18n` baseline reduced/zero for migrated scopes.

- [ ] **Step 5: Commit**

```bash
git add src/features src/core/lib/i18n-resources/en.json tests
git commit -m "refactor(i18n): migrate remaining UI copy and formatting"
```

---

## Task 15: Route reader language capabilities through the wrapper seam

**Files:**
- Modify: `src/features/reader/engines/foliate-engine.ts` (and/or reader adapter/loader) to resolve and inject normalized book language/profile metadata/doc lang
- Modify: `src/features/reader/engines/foliate-styles.ts` to accept profile font fallback inputs while preserving default publisher styles
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts` to derive dictionary lookup language via profile (legacy English fallback for generic profiles)
- Modify: `src/features/reader/hooks/useReaderAudioAndTts.ts` to use profile TTS language hint
- Test: `tests/reader-language-profile.test.ts` + existing reader/search/TTS tests

- [ ] **Step 1: Wire normalized book profile at engine/adapter boundary**

Resolve `const profile = resolveLanguageSupportProfile(book.language ?? book.metadata?.language)` before loading Foliate; inject normalized language into book metadata/document lang/wrapper config according to existing engine APIs. Keep current `foliate-js-runtime` file untouched; test `fr`/`es`/`zh` book search/TTS/normalization/legacy dictionary behavior equivalence.

- [ ] **Step 2: Wire dictionary/TTS/font consumers**

In `useReaderAnnotationsAndDictionary.ts` replace hardcoded `"en"` with:

```ts
const profile = resolveLanguageSupportProfile(bookLanguage);
const dictionaryLanguage = profile.dictionaryLanguage ?? "en";
const result = await lookupTerm(term, dictionaryLanguage);
```

In `useReaderAudioAndTts.ts` use `profile.ttsLanguage` instead of raw `book.language?.slice(0, 2) || "en"`. In `foliate-styles.ts` accept optional profile font fallback input while current English font stack stays unchanged when no specialized profile fallback is supplied.

- [ ] **Step 3: Add profile regression tests**

Test generic `fr`/`es`/`zh` profiles preserve search/collation/TTS/normalization and dictionary legacy English fallback; test a specialized fixture profile overrides dictionary/TTS/font fields; test UI locale change does not alter book profile behavior.

- [ ] **Step 4: Run targeted tests and verify**

Run: `pnpm test tests/reader-language-profile.test.ts` plus existing reader/search/annotation/TTS tests; if `foliate-js-runtime` was touched, run `pnpm foliate:check`.
Expected: PASS; runtime untouched unless justified.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader tests/reader-language-profile.test.ts
git commit -m "refactor(reader): route language behavior through profiles"
```

---

## Task 16: Fixture-locale extensibility regression, documentation, and final gates

**Files:**
- Test: `tests/i18n-add-locale.test.tsx` (or extend runtime/component tests)
- Create/modify: `docs/i18n.md`
- Modify: `docs/reader.md` if reader profile seam docs need update
- Modify: docs/changelog as required by repo rules if implementation change warrants

- [ ] **Step 1: Add add-locale regression test**

Register a test-only fixture locale with resource bundle, visible metadata, aliases, UI font fallback and missing key; verify it appears in language selector, resolves via system alias, changes translated UI/typography, falls back English for missing key, and requires no component edits.

- [ ] **Step 2: Write `docs/i18n.md`**

Document:

- locale registry and adding-a-UI-locale checklist
- `uiLanguage` device-local sync exclusion
- semantic key/plural/interpolation/`Intl` conventions
- structured backend message envelope and global `AppError` raw fallback limitation
- native Android notification/channel boundary
- book language support profile vs UI locale separation
- fixture locale test and `pnpm check:i18n` workflow

- [ ] **Step 3: Run full quality gates**

Run:

```bash
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm check:i18n
```

If Rust or `foliate-js-runtime` was modified, also run `cd src-tauri && cargo fmt --check && cargo clippy --all-features --all-targets -- -D warnings && cargo test --workspace --lib --tests` and `pnpm foliate:check` when applicable.

Expected: all gates pass; startup-bundle check passes with lazy i18n/locale chunks; no `zh-CN` or new production locale added.

- [ ] **Step 4: Commit**

```bash
git add tests/i18n-add-locale.test.tsx docs/i18n.md docs/reader.md
git commit -m "test(i18n): cover add-locale extensibility and docs"
```

---

## Self-Review Notes

- **Spec coverage:** Tasks cover locale registry/lazy loading, resolution/fallback, device-local `uiLanguage` sync exclusion, Settings selector, neutral splash/startup gate, typography, semantic catalogs/plural/formatting migration, structured message envelope + `AppError` boundary, AST check tooling, reader language profile seam, fixture-locale extensibility, docs, and final gates.
- **Placeholders:** No TBD/TODO steps; every task names exact files, executable test/command, expected outcome, and commit.
- **Type consistency:** `LocaleDescriptor`, `LocaleRegistry`, `LanguageSupportProfile`, `resolveUiLocale`, `initI18n`, `changeUiLocale`, `stripDeviceLocalSettings`, and `localizeStructuredMessage` signatures are defined before use; later tasks reference those exact names.
- **Scope check:** Foundation tasks (1-12) produce working English-only architecture; UI migration (13-14) and reader profile (15) consume it; final task verifies/test docs.
