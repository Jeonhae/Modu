# Spec Delta

## Purpose

Defines Modu's extensible offline UI localization architecture: locale metadata and resolution, persisted language preference, startup readiness, lazy locale loading, semantic UI catalogs, locale-aware formatting, localized error presentation, and checks that keep new UI languages composable.

## ADDED Requirements

### Requirement: Locale registry and lazy resource loading

Registered UI locales SHALL be described by metadata including BCP 47 code, native name, text direction, optional UI font fallbacks, visibility/completeness, fallback chain, and a lazy resource loader. Normal startup SHALL load only the resolved active locale's resources; unregistered scaffold files SHALL not be exposed as available languages or loaded at startup. Missing-key fallback and locale load failures SHALL resolve safely per the scenarios below.

#### Scenario: Registry metadata drives available locales

- **WHEN** the UI renders the supported-locale list
- **THEN** each visible option comes from the locale registry with its native name and BCP 47 code
- **AND** scaffold resources that are not registered are omitted

#### Scenario: UI direction and font fallback follow the active UI locale

- **WHEN** UI chrome is rendered with an active UI locale descriptor
- **THEN** UI direction and any UI font fallback come from that UI locale metadata
- **AND** the current book's language support profile does not override UI chrome direction or fonts

#### Scenario: Only the active locale is loaded at startup

- **WHEN** the application resolves English as the active locale
- **THEN** only the English locale bundle is loaded during startup
- **AND** unregistered or inactive locale bundles (including `es`/`fr` scaffolds and test-only fixtures) are not fetched at startup
- **AND** no separate English fallback bundle is requested when the active bundle already covers it

#### Scenario: Missing key lazily loads English fallback

- **WHEN** the active locale is not English and a requested key is missing from the active locale bundle
- **THEN** the English fallback bundle is loaded on demand after startup
- **AND** the English fallback value is shown without exposing the raw semantic key
- **AND** normal startup did not fetch the English fallback bundle before it was needed

#### Scenario: Initial locale load failure falls back to English

- **WHEN** the resolved initial locale bundle fails to load
- **THEN** the app falls back to English locale metadata, English resources, and English document `lang`/`dir`/typography
- **AND** the failed locale code and its typography are not applied

#### Scenario: Failed locale switch keeps the current locale

- **WHEN** changing to another locale fails to load its target bundle
- **THEN** the previous active locale, its translations, document `lang`/`dir`, and typography remain unchanged

### Requirement: Locale resolution and fallback

UI locale resolution SHALL apply an explicit registered preference first, then system/browser languages when preference is `system`, normalizing BCP 47 tags and registry aliases before falling back to English. Unknown, malformed, or future locale values SHALL resolve safely without failing settings loading.

#### Scenario: Explicit locale overrides system language

- **WHEN** the persisted preference is an explicitly registered locale
- **THEN** resolution selects that locale regardless of browser language order

#### Scenario: System preference negotiates browser languages

- **WHEN** the persisted preference is `system` and browser languages include a registered locale or alias
- **THEN** resolution selects the first supported match in preference order
- **AND** unmatched languages fall back to English

#### Scenario: Unknown locale value resolves safely

- **WHEN** settings contain an unknown, malformed, or future locale string
- **THEN** runtime resolution falls back safely without preventing settings from loading
- **AND** the stored value is not allowed to crash the UI

### Requirement: Persisted device-local UI language preference

`AppSettings` SHALL support an optional device-local `uiLanguage` preference with default `system`, local persistence/migration, and safe unknown-value resolution. Old/new peer settings SHALL remain compatible.

#### Scenario: Old settings default to system

- **WHEN** persisted settings from before this preference existed are hydrated
- **THEN** `uiLanguage` resolves as `system` and the app follows locale resolution without migration failure

#### Scenario: Old and new peer payloads remain compatible

- **WHEN** a settings payload without `uiLanguage` is read by the new client or a new client sends synced settings to an older peer
- **THEN** other settings remain compatible and syncing does not fail because of the device-local language field

### Requirement: Language sync exclusion and selector visibility

UI language SHALL be excluded from synced settings payloads/merges and change-detection/provisioning projections, so language-only changes neither bump synced settings timestamps nor schedule writes. The Settings language selector SHALL be registry-driven and visible only when at least two visible locales exist.

#### Scenario: Device-local language survives settings sync

- **WHEN** devices sync settings while carrying different or missing `uiLanguage` values
- **THEN** each device's local `uiLanguage` remains its own preference and is not overwritten by a peer payload
- **AND** sync change detection compares synced settings with `uiLanguage` stripped, so changing only `uiLanguage` neither bumps the synced settings timestamp nor schedules a settings provisioning write

#### Scenario: Language selector visibility follows visible locales

- **WHEN** the registry has one visible locale
- **THEN** the Settings language selector is hidden
- **WHEN** the registry has at least two visible locales
- **THEN** the selector appears without component-specific locale hardcoding

### Requirement: Startup locale readiness

Translated UI SHALL not render before the resolved locale resources are initialized. Startup SHALL show a language-neutral loading state in both the pre-React `index.html` splash and the React splash (brand/icon/progress only; no English tagline/message/accessibility label). Document language/direction and locale readiness SHALL update before translated content, reset on preference changes, and keep i18n resources lazy within the startup budget.

#### Scenario: Startup waits for locale readiness

- **WHEN** the app starts with a resolved locale
- **THEN** translated UI renders only after the locale bundle is initialized
- **AND** the pre-readiness React splash shows only language-neutral brand/icon/progress content with no visible English tagline, default loading message, or English accessibility label
- **AND** translated loading/tagline copy is shown or enabled only after readiness

#### Scenario: Pre-React HTML splash is language-neutral

- **WHEN** the app is loading before React mounts and before locale readiness
- **THEN** the `index.html` initial splash shows only neutral brand/icon/progress content with no hardcoded English tagline or English accessibility label

#### Scenario: Locale preference change reloads before translated content

- **WHEN** the resolved locale preference changes to another registered locale
- **THEN** locale readiness is reset and translated content waits until the target bundle is loaded and document `lang`/`dir`/typography are updated
- **AND** a failed target-bundle load leaves the previous locale and attributes active

#### Scenario: Document language and direction match the active locale

- **WHEN** the active locale is initialized or changed
- **THEN** the document language attribute reflects the BCP 47 locale and direction reflects locale metadata before translated content is shown

#### Scenario: i18n chunks stay lazy and within budget

- **WHEN** the production build runs the startup bundle check
- **THEN** the startup guard recognizes and enforces lazy loading for i18n runtime and locale resource chunks produced by the new module structure
- **AND** i18n and locale chunks are not loaded as startup entries
- **AND** startup JavaScript remains within the configured budget

### Requirement: Semantic translation catalog and locale-aware formatting

User-visible UI copy SHALL be addressed by semantic keys rather than English sentences, using parameterized interpolation and pluralized messages instead of concatenated fragments. Dates, numbers, relative times, and text comparison SHALL use locale-aware `Intl` helpers where displayed to users.

#### Scenario: Dynamic counts use pluralized messages

- **WHEN** UI displays a count-dependent message
- **THEN** it renders through an interpolated plural translation rather than concatenating language-specific singular/plural words in code

#### Scenario: Dates, numbers, and comparison use the active locale

- **WHEN** UI formats a date, number, relative time, or user-visible comparison
- **THEN** it uses locale-aware formatting helpers with the resolved locale or an explicit language profile locale

#### Scenario: Missing translation falls back safely

- **WHEN** a key is missing in the active locale resource
- **THEN** the English fallback value is shown
- **AND** the raw semantic key is not exposed to the user

### Requirement: UI locale typography and direction application

Active UI locale metadata SHALL drive UI chrome direction and optional UI font fallbacks through a generic root/CSS-token or data-attribute mechanism without component-specific font branches. English defaults SHALL preserve current UI typography/design tokens; reader content typography and direction SHALL remain controlled by the book language profile.

#### Scenario: Fixture UI locale typography applies without component edits

- **WHEN** a fixture UI locale provides direction and script-specific UI font fallback metadata
- **THEN** UI chrome direction and typography reflect that UI locale metadata through the shared application mechanism
- **AND** reader content typography/direction remain controlled by the current book language profile

#### Scenario: English default preserves existing design tokens

- **WHEN** English is the active UI locale without custom fallbacks
- **THEN** existing UI font stacks and direction remain unchanged and design-system checks pass

### Requirement: Locale-aware formatting call-site migration

Phase 1 SHALL inventory and migrate user-visible date, time, number, relative-time, and comparison call sites to locale-aware helpers. Hardcoded locale literals and unspecified-locale user-visible `toLocaleString`-family calls or `localeCompare` calls SHALL not remain in migrated user-visible surfaces; non-user-visible logs, internal identifiers, and tests MAY retain technical locales.

#### Scenario: Hardcoded user-visible formatting is removed

- **WHEN** a user-visible date, number, relative time, or comparison is formatted after migration
- **THEN** it uses the active UI locale or an explicit language-profile locale through the shared helper
- **AND** hardcoded locale literals or unspecified-locale `toLocale*` formatting are not used for that user-visible output

#### Scenario: Sorting distinguishes UI locale from book language profile

- **WHEN** the UI sorts user-visible labels or book metadata
- **THEN** the sort uses an explicit `Intl.Collator` locale chosen from UI locale or the book language profile as appropriate
- **AND** internal ID or log ordering may keep technical locale behavior

### Requirement: Backend structured message envelope and error-kind boundary

Structured user-facing result, warning, and failure payloads SHALL expose additive stable `code`/`kind` and interpolation-parameter fields alongside legacy English `message` fields. The global `AppError` wire format SHALL remain a plain string: only recoverable kinds SHALL localize generically, while other plain-string errors use raw technical fallback and remain a documented follow-up. Logs, SQLite, CLI, and debug output SHALL stay outside the envelope.

#### Scenario: Structured backend result carries stable code and legacy message

- **WHEN** a known user-facing Tauri or native-plugin command returns a structured result, warning, or failure item
- **THEN** its payload includes stable code/kind and interpolation parameters
- **AND** the legacy English message field remains present for old clients and diagnostics

#### Scenario: Global AppError remains string-compatible with limited kind recovery

- **WHEN** a Tauri command rejects with `AppError`
- **THEN** its wire value remains the legacy plain message string
- **AND** a recoverable kind such as a SQLite-prefixed error localizes through existing error-kind mapping
- **AND** a plain-string error whose kind is not recoverable falls back to raw technical text and is documented as a follow-up structured-error limitation rather than claimed as fully localized

#### Scenario: Frontend prefers code/parameters over raw structured text

- **WHEN** the frontend receives a structured payload with a recognized code/kind
- **THEN** it renders the localized message from code/parameters
- **AND** an old or unknown payload falls back safely without crashing or promoting raw text as the primary message when a localizable key exists

#### Scenario: Technical outputs stay outside the envelope

- **WHEN** Rust writes logs, SQLite errors, debug output, or CLI diagnostics
- **THEN** those strings are not required to carry the frontend message envelope

### Requirement: Localized errors, warnings, and command results

User-facing structured errors, warnings, and known command-result paths SHALL be localized on the frontend from stable error kinds or codes and interpolation parameters rather than displaying raw backend English as primary UI text. Plain-string Rust errors without a recoverable kind SHALL fall back to raw technical text in this change and remain an explicit structured-error follow-up. Logs, diagnostics, SQLite raw errors, and CLI output SHALL remain untranslated.

#### Scenario: Recoverable command error kind maps to localized text

- **WHEN** a command fails with an error kind recoverable through existing error-kind mapping
- **THEN** the user sees the localized message for that kind
- **AND** technical detail remains available only as secondary diagnostics or logs

#### Scenario: Unrecoverable plain-string Rust error keeps raw fallback

- **WHEN** a command rejects with a plain-string `AppError` whose kind is not recoverable from the payload
- **THEN** the UI uses the raw technical message as fallback
- **AND** documentation/tests do not claim all Rust command errors are localized in this change

#### Scenario: Command result or warning code maps to localized text

- **WHEN** a command returns a known user-facing result or warning such as a TTS language warning, vault export result, folder/import failure, or log export result
- **THEN** the frontend displays the localized message derived from its stable code/kind and parameters
- **AND** the raw backend English message is not used as the primary user-facing text

#### Scenario: Technical diagnostics stay untranslated

- **WHEN** the app records logs, stack traces, SQLite errors, or developer diagnostics
- **THEN** those technical strings are not routed through user-facing translation keys

### Requirement: Native platform string boundary

User-visible native platform strings, including Android notification channels and reading-reminder/import notifications, SHALL be tracked as a separate locale-resource boundary. This change SHALL not claim native notification copy is localized unless implemented; when localized later, native resources SHALL use BCP 47 locale qualifiers and receive locale or localized-copy handoff from the app rather than relying only on hardcoded English.

#### Scenario: Native notification strings are explicitly out of scope in Phase 1

- **WHEN** documentation or acceptance claims cover user-visible UI localization for this change
- **THEN** Android native notification/channel copy is explicitly listed as out of scope until its separate resource handoff is implemented

#### Scenario: Future native localization uses locale resources and handoff

- **WHEN** a follow-up implements localized Android notification strings
- **THEN** Android string resources use locale qualifiers and the app passes or stores the resolved locale/localized copy needed when notifications fire
- **AND** frontend UI localization continues to work independently of native resource handling

### Requirement: Add-locale extensibility

Adding a new UI locale SHALL require adding its resource bundle and registry metadata, plus locale-specific reading support profile metadata when reading behavior differs, without modifying Settings selectors or component-level translation code. A test-only fixture locale SHALL verify that registration, lazy loading, fallback, and selection work through the same path.

#### Scenario: Fixture locale activates without component edits

- **WHEN** a test fixture locale is registered with resource metadata
- **THEN** selecting or resolving that locale changes translated UI through existing components
- **AND** missing fixture keys fall back to English

#### Scenario: New locale remains hidden until registered as visible

- **WHEN** a locale resource exists but is not registered as visible
- **THEN** it is not offered in Settings and is not selected by system-language negotiation

### Requirement: Translation catalog coverage checks

An i18n check SHALL validate registered locale key parity, non-empty values, interpolation-variable parity, and missing or extra keys. It SHALL support incremental detection of suspected hardcoded user-visible strings across both `.ts` and `.tsx` files, including JSX text, accessibility attributes, and known copy/Toast/error helper calls, with an allowlist for logs, persistent identifiers, tests, and build scripts and a shrinking baseline so migrated areas keep zero new hardcoded UI strings.

#### Scenario: Key and interpolation mismatch fails the check

- **WHEN** a registered locale is missing a key, has an empty value, or uses different interpolation variables from the source catalog
- **THEN** the i18n check fails with the affected locale and key path

#### Scenario: New hardcoded user-visible text is reported in TS and TSX

- **WHEN** a `.ts` or `.tsx` file adds suspected user-visible text in JSX, accessibility attributes, or a known copy/Toast/error helper outside the catalog baseline
- **THEN** the i18n check reports it for migration

#### Scenario: Non-UI technical strings stay allowlisted

- **WHEN** log, debug, persistent identifier, test, or build-script strings are encountered
- **THEN** the i18n check does not treat them as missing user-visible translations
