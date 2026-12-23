# Spec Delta

## Purpose

Defines normalized, extensible per-book language support profiles for reading-content behavior, independent from the UI language, so future languages can describe direction, fonts, search/collation, dictionary, TTS, and text-normalization needs through metadata rather than scattered component logic.

## ADDED Requirements

### Requirement: Reading language profile normalization

Reader language handling SHALL normalize valid book language tags to BCP 47 and resolve a language support profile independently of the UI locale. Valid tags without a specialized profile SHALL use a generic profile derived from the normalized tag, preserving book-language behavior; missing or malformed tags SHALL resolve to a safe English/generic default without changing stored book metadata.

#### Scenario: Book language resolves a profile independently of UI locale

- **WHEN** a book declares a supported language tag and the UI is using any locale
- **THEN** the reader resolves the book's language support profile from the book language
- **AND** the UI locale does not replace or override the book language

#### Scenario: Valid unsupported language uses generic derived profile

- **WHEN** a book declares a valid BCP 47 tag without a specialized profile (for example `fr`, `es`, or `zh`)
- **THEN** the generic profile derives search/collation/TTS language hints from the normalized tag or its base language
- **AND** direction is derived from locale metadata, non-English text normalization remains passthrough, and generic font fallbacks apply
- **AND** `dictionaryLanguage` remains unset/legacy-English fallback so existing dictionary lookup behavior is preserved until a specialized profile sets it
- **AND** existing book-language reader behavior is preserved

#### Scenario: Missing or malformed book language uses default profile

- **WHEN** a book has no language metadata or has a malformed tag that cannot be normalized
- **THEN** the reader resolves a safe English/generic default profile
- **AND** the book's stored language metadata remains unchanged

### Requirement: Extensible language profile fields

A book language support profile SHALL describe applicable reading-content behavior including content text direction, reader font fallbacks, search locale, collation locale, dictionary language, TTS language hint and chunk settings, and text-normalization mode. Reader consumers SHALL read these values through the profile resolution boundary rather than hardcoding language checks in components; UI chrome direction/fonts belong to the active UI locale descriptor.

#### Scenario: Default English profile supplies baseline values

- **WHEN** no specialized language profile applies
- **THEN** the default profile supplies left-to-right direction, Latin/English fallback values, English search/collation/dictionary/TTS hints, and the current English text-normalization behavior

#### Scenario: Generic profile keeps legacy dictionary fallback

- **WHEN** a valid book language has only the generic profile and no specialized `dictionaryLanguage`
- **THEN** dictionary lookup keeps the existing legacy-English fallback behavior
- **AND** only a specialized profile that explicitly sets `dictionaryLanguage` changes dictionary language selection

#### Scenario: Profile values flow to reader consumers

- **WHEN** a resolved profile defines direction, font fallback, search locale, dictionary language, TTS hint, or normalization mode
- **THEN** the corresponding reader surface uses that profile value through the shared resolution boundary
- **AND** consumer components do not branch on a specific hardcoded language tag

#### Scenario: Dictionary and TTS consumers receive explicit profile inputs

- **WHEN** the reader opens a book with a resolved profile
- **THEN** dictionary lookup and TTS receive the profile's dictionary language and TTS language hint through explicit consumer inputs (generic profiles retaining the legacy-English dictionary fallback)
- **AND** they do not rely on hardcoded `"en"` or raw book-language slicing in reader/hook code

#### Scenario: Cached book models are not mutated by profile injection

- **WHEN** the reader resolves a book language profile for a book model served from the reader engine's cache
- **THEN** normalized language/direction/search inputs are injected through a non-mutating book metadata copy or wrapper configuration
- **AND** the cached book model remains intact and produces the same profile behavior when the book is reopened

#### Scenario: Typed profile metadata drives future locale support

- **WHEN** a test fixture profile supplies non-default direction or font fallback metadata
- **THEN** reader behavior reflects those values without changing component code

#### Scenario: Existing non-English book behavior remains unchanged after profile routing

- **WHEN** books declare existing non-English tags such as `fr`, `es`, or `zh` that have no specialized profile yet
- **THEN** search/collation/TTS language hints, legacy dictionary lookup, and text normalization remain equivalent to their pre-profile behavior
- **AND** Phase 1 does not change book-language behavior while introducing the profile boundary

### Requirement: Reader content direction and font fallback application

Reader content surfaces SHALL apply the resolved book language profile's text direction and reader font fallbacks consistently. Original publisher styles in the reader SHALL remain preserved unless the user enables a font override, and profile data SHALL not force a content font onto the book by default.

#### Scenario: Reader content direction follows the book profile

- **WHEN** a book resolves to a right-to-left book language profile
- **THEN** reader content direction reflects that profile for the book content surface
- **AND** UI chrome direction remains controlled by the active UI locale descriptor rather than the book language

#### Scenario: Font overrides use profile fallbacks without replacing publisher styles by default

- **WHEN** a book resolves to a profile with script-specific reader font fallbacks
- **THEN** explicit reader font overrides can use those fallbacks
- **AND** the default original-font mode still preserves publisher styles
- **AND** UI chrome font fallbacks remain controlled by the active UI locale descriptor

### Requirement: Separation from UI localization

Changing the UI locale SHALL NOT change a book's language, search/collation locale, dictionary/TTS hints, or reading direction. Changing a book's language support profile SHALL NOT change the UI locale.

#### Scenario: UI locale switch leaves book profile intact

- **WHEN** the user changes the UI language while a book is open
- **THEN** the book's resolved language support profile and reading behavior remain unchanged
- **AND** UI chrome direction/fonts follow the new UI locale descriptor while reader content keeps the book profile

#### Scenario: Book language change leaves UI locale intact

- **WHEN** a book's language changes or its profile resolves differently
- **THEN** the UI locale and translated UI copy remain unchanged
- **AND** UI chrome direction/fonts remain controlled by the UI locale descriptor while reader content uses the new book profile

#### Scenario: UI locale and book language cross combinations stay independent

- **WHEN** a Chinese-localized UI opens an English book or an English UI opens a Chinese book
- **THEN** UI chrome uses the UI locale descriptor's direction/font/translations and reader content uses the book language profile's direction/font/search/dictionary/TTS hints independently

#### Scenario: Content segmentation is not driven by UI locale

- **WHEN** the UI locale changes while a book is open
- **THEN** reader content word/sentence segmentation and search locale remain book-language/content behavior rather than switching to UI locale formatting or translation rules
