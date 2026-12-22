# Internationalization Architecture Design

Date: 2026-12-22

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/i18n-architecture/`

Normative product behavior, specs, technical design, and task breakdown live in the OpenSpec change:

- `openspec/changes/i18n-architecture/proposal.md`
- `openspec/changes/i18n-architecture/specs/ui-localization/spec.md`
- `openspec/changes/i18n-architecture/specs/reader-language-support/spec.md`
- `openspec/changes/i18n-architecture/design.md`
- `openspec/changes/i18n-architecture/tasks.md`

This document captures the approved Superpowers brainstorming rationale, implementation
approach, and module boundaries. Where this document and the OpenSpec change disagree, fix
the disagreement rather than diverging silently.

## Context

Modu is React 19 + TypeScript + Vite + Tauri 2 with Zustand persistence, a 700 kB
startup-JS budget, and a startup-bundle guard that requires `i18n-*` chunks to remain
lazy. Today:

- `src/core/lib/i18n.ts` lazily initializes i18next with `en`/`es`/`fr` JSON resources,
  but no component calls `useTranslation()`/`t()`; the catalogs are an incomplete shell
  scaffold.
- Visible English copy is hardcoded across roughly 344 TS/TSX files, including Toast,
  dialog, empty-state, accessibility, and `.ts` service/hook strings.
- `Settings` has no UI language control and `AppSettings` has no `uiLanguage` field.
- `index.html` is fixed to `en-US`; `App.tsx` gates startup on `storesHydrated` and
  renders `SplashScreen`, which currently hardcodes English tagline/loading/accessibility
  copy.
- `AppSettings` participates in settings sync via whole-settings last-writer-wins
  `mergeSettings()` and `sync-provision.ts` write subscriptions; only `deviceSync` and
  `vault` are preserved locally.
- Reader content language is already separate: `Book.language` feeds Foliate, TTS,
  dictionary lookup, and search behavior.

Phase 1 builds the localization architecture and migrates existing English UI to semantic
keys without shipping Chinese or changing reading behavior. The follow-up
`add-zh-CN-localization` change will consume this architecture for Simplified Chinese.

## Scope

### In scope

- Data-driven locale registry (BCP 47, nativeName, dir, optional UI font fallback,
  visibility/completeness, aliases/fallback, lazy loader); only `en` visible in Phase 1.
- Pure locale resolution from device-local preference + browser languages/aliases with
  safe English fallback; no hidden detector-controlled selection.
- Device-local `AppSettings.uiLanguage` default `system`, local migration/normalization,
  sync-payload/projection exclusion, and merge preservation.
- Registry-driven Settings language control, hidden until at least two visible locales.
- Language-neutral startup splash/gate, translated copy only after readiness, lazy
  i18n/locale chunks, and updated startup-bundle guard/chunk enforcement.
- Generic UI locale direction and optional UI font fallback application via root
  attributes/CSS custom properties while preserving English design-token stacks.
- English semantic catalog, plural/interpolation conventions, Vitest i18n setup,
  locale-aware `Intl` helper migration at existing formatting/sorting call sites.
- Incremental AST-based i18n checks across `.ts`/`.tsx` (JSX, accessibility attributes,
  copy/Toast/error helper calls), locale key/interpolation/empty checks, technical
  allowlists, shrinking baseline.
- Structured backend payload additive `code`/`kind` + `params` with legacy English
  `message`; frontend localization helpers with safe old/unknown fallback; global
  `AppError` plain-string wire unchanged (recoverable kind mapping only, raw fallback
  otherwise).
- Book `LanguageSupportProfile` contract/resolver with English specialized default,
  generic tag-derived profiles for valid unsupported tags, and legacy-English dictionary
  fallback; reader engine/adapter seam wiring without Chinese/CJK fixes.
- Android native notification/channel string boundary documented with future BCP 47
  resource + locale/localized-copy handoff; not implemented or claimed localized here.
- Tests, docs, fixture locale, and verification work listed in OpenSpec tasks.

### Out of scope

- No `zh-CN`/Traditional Chinese resources or activation; no Chinese reading fixes
  (dictionary `zh`, CJK fonts, runtime `kr`→`ko`, TTS chunk tuning).
- No translation-platform integration (Weblate/Crowdin) or new production locale.
- No global `AppError` wire-format change/structured error envelope.
- No Android native notification/channel localization implementation.
- No full RTL layout redesign; direction metadata/application only.
- No `es`/`fr` activation — existing scaffold files remain unregistered and hidden.
- No original EPUB/annotation/search/reader persistence format changes.

## Approved Implementation Approach

Choose **Approach A: foundation first, incremental feature-domain migration**, matching the
OpenSpec task groups.

```text
Locale Registry / lazy runtime / device-local uiLanguage
        |
        v
Startup gate + neutral splash + UI locale typography + startup guard
        |
        v
English catalog + structured error/result envelope + i18n checks + Vitest setup
        |
        v
Shell/Settings -> Library/Reader -> remaining feature domains
        |
        v
Reader language-profile seam + existing-language regression
        |
        v
Fixture locale / extensibility regression / full quality gates
```

Alternatives considered:

1. **Selected: foundation first, incremental migration.** Small, independently verifiable
   slices; preserves English parity and bounds startup/sync/profile risk. Matches
   OpenSpec task groups and repository atomic-commit practice.
2. **Big-bang migration.** Implement runtime/settings/startup/tooling and all copy at
   once, then test. Rejected: huge mixed diff, difficult regression isolation, violates
   incremental verification.
3. **AST/codemod-first extraction.** Mechanically replace strings before runtime exists.
   Rejected: generated keys lose context/quality for templates/plurals/helpers, and
   intermediate versions are not runnable.

AST checking is an assistive guardrail, not a replacement for semantic key design.

## Architecture and Module Boundaries

```text
AppSettings (local persistence)
  uiLanguage?: string
        |
        v
resolveUiLocale(settings.uiLanguage, navigator.languages)
        |
        v
Locale Registry (en only visible in Phase 1)
  metadata: code / nativeName / dir / uiFontFallbacks / fallback / load
        |
        +--> lazy import i18n runtime + active locale JSON
        |        |
        |        v
        |    i18next init + t()/Trans
        |
        +--> apply UI locale: html lang/dir + UI typography root metadata
        |
        +--> Settings language selector (hidden until >= 2 visible locales)

sync-provision projection ---- excludes uiLanguage
mergeSettings ---------------- preserves local uiLanguage
settings local setter -------- no timestamp bump or sync write

Reader content language (independent path)
  Book.language -> normalize tag -> LanguageSupportProfile
        |
        +--> reader engine/adapter -> Foliate metadata/doc lang/search locale
        +--> reader font override / collation / dictionary / TTS hint / normalization

Structured backend payloads
  { code|kind, params, message (legacy) }
        |
        v
frontend localize helpers -> errors.* / warnings.* / results.*
(global AppError remains plain string; errorKind() recoverable kinds only)

Tooling
  scripts/check-i18n.mjs             AST scan + key/interpolation parity
  scripts/check-startup-bundle.mjs   enforces lazy i18n/locale chunks
  Vitest setup                       initializes English i18n + fixture locale
```

### Core modules

- `src/core/lib/i18n/`
  - `registry.ts`: locale metadata + lazy resource loader.
  - `resolve-locale.ts`: pure locale normalization/negotiation/fallback.
  - `index.ts`: i18next initialization/change-language/loader failure fallback.
  - `format.ts`: `Intl.DateTimeFormat`/`NumberFormat`/`RelativeTimeFormat`/`Collator`
    helpers.
  - `typography.ts`: apply active UI locale `lang`/`dir` and optional font-fallback
    metadata to root data attributes/CSS custom properties.
  - `language-profile.ts`: book language profile registry/resolver.
  - `resources/en.json`: source semantic catalog; `es`/`fr` stay unregistered scaffold.
- `App.tsx` / `SplashScreen`
  - Boot gate owns `storesHydrated + localeReady`; pre-readiness splash shows only
    neutral brand/icon/progress (no English tagline/default loading message/English
    aria-label); post-readiness copy uses translation keys.
- `settingsStore` / `sync-provision` / `sync-import`
  - `setUiLanguage` local setter does not update `settingsLastModifiedAt`.
  - `syncedSettingsProjection` strips `uiLanguage` for change detection and writes.
  - `mergeSettings` preserves local `uiLanguage` like `deviceSync`/`vault`.
- `error-kind.ts` / backend payloads
  - Global `AppError` stays plain string.
  - Additive code/params only on structured object payloads with legacy `message`.
  - Frontend helpers prefer code/params and fall back safely.
- Reader engine/adapter
  - Resolves normalized book language/profile and injects normalized metadata/doc lang/
    wrapper config into Foliate.
  - Reader consumers read profile fields; UI chrome reads UI locale descriptor.
  - `foliate-js-runtime` remains untouched unless wrapper seam is insufficient; any
    runtime patch requires patch refresh + `pnpm foliate:check`.

## Settings and Sync Invariants

```text
uiLanguage: "system" | registered BCP 47 string
default: "system"
stored: local AppSettings persistence/migration
synced settings payload/projection: uiLanguage omitted
mergeSettings: local uiLanguage always preserved
language-only update:
  - settingsLastModifiedAt unchanged
  - no synced settings provisioning/doc write
  - local persistence updated
other settings changes:
  - existing timestamp + sync behavior unchanged
```

`sync-provision.ts` compares a synced-settings projection rather than relying only on the
timestamp, because a local setter changes the `settings` object reference without intending
to sync. Settings selector visibility is derived from visible registry entries; Phase 1
shows no selector because only English is visible.

## Startup and UI Typography Invariants

- Resolve locale from hydrated settings + browser languages, load active locale bundle,
  initialize i18next, apply `documentElement.lang`/`dir` + UI typography metadata, mark
  ready, then render translated UI.
- While locale is loading, SplashScreen is language-neutral; translated tagline/loading
  copy is enabled only after readiness. Locale load failure keeps the previous active
  locale when already running, or falls back to English on initial boot.
- Locale runtime/resources remain dynamically imported. Update
  `scripts/check-startup-bundle.mjs` and/or Vite chunk naming so new i18n folder/index/
  locale chunks are still enforced lazy; add a static-import regression check.
- English locale descriptor defaults reproduce current `DM Sans`/`DM Mono`/design tokens.
  Fixture locale tests prove UI chrome direction/font fallback changes without touching
  reader content or English defaults.

## Error and Command-Message Boundary

```text
Structured Tauri/plugin result/warning/failure:
  { code|kind, params, message: "English legacy" }
        |
        v
frontend localize helper
  preferred: code/kind + params -> translation key
  fallback: legacy English message / raw technical text

Global AppError:
  plain string wire unchanged
  -> recoverable kind (SQLite-prefixed) via errorKind() -> errors.*
  -> unrecoverable plain-string -> raw technical fallback
  -> documented follow-up: versioned structured error envelope

Logs / SQLite / CLI / debug: never in user-facing envelope
Android native notification/channel strings: documented out of scope; future BCP 47
  Android resources + locale/localized-copy handoff
```

Only already-object payloads are extended additively; existing English `message` fields
remain for old clients/diagnostics. Do not claim full Rust command-error localization in
Phase 1.

## Reader Language Profile Invariants

```text
valid BCP 47 tag + specialized profile -> use profile
valid BCP 47 tag, no specialized profile -> generic tag-derived profile:
  search/collation/TTS = normalized tag or base language
  direction = locale metadata
  reader font fallbacks = generic
  normalization = non-English passthrough (current behavior)
  dictionaryLanguage = unset/legacy-English fallback (keeps current behavior)
missing/malformed tag -> safe English/generic default; stored metadata unchanged
specialized profile -> may explicitly set dictionary/TTS/search/font/normalization values
```

UI locale descriptor owns UI chrome translations/direction/optional UI font fallbacks. Book
language profile owns reader content direction/font fallbacks/search/collation/dictionary/
TTS/normalization. Cross combinations (Chinese UI + English book, English UI + Chinese
book) must keep both paths independent.

Phase 1 wires existing reader consumers through the engine/adapter seam without changing
existing English or non-English book behavior (`fr`/`es`/`zh` regression-tested, including
legacy dictionary fallback). Chinese/CJK runtime fixes remain in
`add-zh-CN-localization`.

## UI Migration and Formatting

- Migrate present English copy to nested semantic namespaces (`common`, `sidebar`,
  `library`, `reader`, `annotations`, `settings`, `errors`, etc.) in batches.
- Preserve exact English text in this change. Use interpolation/plural keys, not
  concatenation; use `Trans` for embedded markup; never call `t()` at module top level.
- Audit/migrate user-visible formatting/sorting call sites away from hardcoded `en-US` or
  unspecified-locale `toLocale*`/`localeCompare` to `format.ts`, choosing UI locale or
  explicit book-profile locale as appropriate. Keep technical logs/IDs/tests exempt.
- `scripts/check-i18n.mjs` uses AST parsing (precedent: `scripts/check-pdfjs-imports.mjs`)
  across `src/**/*.{ts,tsx}` for key/interpolation/empty checks and suspected hardcoded
  copy in JSX, accessibility attributes, and known copy/Toast/error helpers. Baseline
  shrinks; logs/debug/IDs/tests/build scripts allowlisted.
- Vitest setup initializes English i18n for component tests and provides a test-only
  fixture locale to prove add-locale extensibility.

## Failure Modes

- **Locale resource load failure:** keep current locale if already running; initial boot
  falls back to English and continues/logs; never stick on splash or expose raw keys.
- **Settings projection leak:** language-only change must not write settings docs or bump
  timestamp; merge must not overwrite local language; test with spies.
- **Startup guard miss:** update guard/chunk naming for new module layout and test a
  static i18n/locale import regression; verify `pnpm build` budget.
- **Splash copy leak:** pre-readiness splash has no visible English tagline/default loading/
  aria-label; post-readiness translated copy only.
- **Profile regression:** generic tag-derived profiles preserve existing search/TTS/format/
  normalization and legacy dictionary behavior; missing/malformed tags use safe default.
- **UI/book profile conflation:** separate sources and cross-combination tests protect UI
  chrome vs reader content.
- **Error envelope overreach:** only structured object payloads get additive code/params;
  global `AppError` remains string-compatible with recoverable-kind mapping and raw
  fallback; structured-error envelope deferred.

## Testing and Verification Matrix

| Layer | Coverage |
|---|---|
| Pure unit | locale normalize/resolve/aliases/fallback, registry metadata, profile resolver, format/Collator, typography mapping |
| Settings/sync | old settings default `system`, local persistence/reopen, unknown values, device-local survives sync, no settings write spy on language-only change, old/new payload compatibility, selector visibility |
| Startup/build | delayed readiness, neutral pre-ready splash, post-ready translated copy, doc lang/dir + UI typography, startup guard recognizes new chunks and rejects static import, budget |
| UI extraction | English parity, plural/interpolation, missing-key fallback, fixture locale selection, accessibility copy, formatting/sorting migration |
| Scripts | `check-i18n` key/interpolation/empty mismatch, `.ts`/`.tsx` hardcoded/helper detection, allowlist behavior, shrinking baseline |
| Error/result | structured code/params localization, legacy message compatibility, `AppError` string wire, recoverable SQLite kind mapping, unrecoverable raw fallback, technical outputs excluded |
| Reader profile | `fr`/`es`/`zh` non-regression, generic tag profiles, legacy dictionary fallback, specialized fixture profile, UI/book direction/font independence, runtime untouched unless documented patch + `pnpm foliate:check` |
| Final gates | `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`, relevant Rust fmt/clippy/tests, `pnpm foliate:check` if runtime touched |

## Risks / Trade-offs

- **Large string-extraction diff** -> migrate by domain, preserve English verbatim, shrink
  AST baseline per batch, run tests per batch.
- **Startup delay/FOUC** -> preload locale in parallel with store hydration, neutral splash
  gate, only active locale lazy-loaded; measure build budget.
- **Sync clobber or spurious writes** -> strip `uiLanguage` in synced projection and merge,
  local setter without timestamp bump, spy tests.
- **Non-English book regression** -> generic profile + legacy dictionary fallback +
  explicit `fr`/`es`/`zh` regression tests.
- **UI/book typography coupling** -> separate UI locale descriptor and book profile; cross
  combination tests.
- **Error scope creep** -> structured payload envelope only; global `AppError` string
  compatibility and explicit raw-fallback limitation; structured error envelope follow-up.
- **Guard drift after module move** -> update startup guard/chunk naming and test static
  import rejection.
- **Native Android strings falsely claimed localized** -> separate documented boundary;
  no Phase 1 localization claim.

## Deferred Follow-ups

- `add-zh-CN-localization`: add `zh-CN` resources/registry entry, auto-show selector,
  Chinese book profile including dictionary/TTS settings, Chinese fonts/search/TTS basics.
- Global structured error envelope with compatible migration of all `String(e)`/toast
  consumers.
- Android native notification/channel localization using BCP 47 resources and stored/
  passed locale/localized copy.
- Translation-platform workflow (Weblate/Crowdin), Traditional Chinese, other languages,
  and full RTL layout support.

## Open Questions

None blocking. The approved design is aligned with the OpenSpec `i18n-architecture` change.
