# Modu Rebrand Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Theorem fork as an independent Windows reader named **Modu** (墨读) with a fresh Tauri identity/data namespace, the supplied 500x500 Modu icon, full active-visible rebranding, updater/support/announcement removal, preserved internal compatibility names, and verified MSI/NSIS Windows packaging.

**Architecture:** Execute the six OpenSpec phases as atomic vertical slices in a dedicated worktree/branch. Identity/config and an explicit WiX upgrade code establish the new namespace; the current 500x500 square `modu.png` is copied to `src-tauri/app-icon.png` as the single icon source; user-visible UI/Rust/CLI/docs strings switch to Modu/`Modu · 墨读` while internal identifiers (`theorem` CLI/DB/lock/env/storage/sync/DOM/CSS) and third-party labels remain stable; updater/support/announcements are removed; backup/vault naming switches to Modu without touching old Theorem files; Windows MSI/NSIS builds and installed `Modu.exe` CLI/GUI are verified explicitly. The approved design is `docs/superpowers/specs/2026-12-17-modu-rebrand-design.md`; the normative spec is `openspec/changes/modu-rebrand/`.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand, Vitest + jsdom, Tauri 2/WebView2, Rust workspace, Python 3.10 + Pillow (local icon generation only).

---

## Execution Preconditions

- Start implementation in an isolated git worktree/branch (for example branch `modu-rebrand`) using `superpowers:using-git-worktrees` or the harness worktree tool; give Cargo a separate `CARGO_TARGET_DIR`. Do not touch unrelated working-tree changes (OpenSpec archives/Android plugin permissions are already dirty in the main worktree).
- Do not merge to `main`, tag, or push without explicit maintainer approval.
- Source icon is the current `C:\Users\Jeonhae\Desktop\modu.png`, verified as **500x500 RGBA** with transparent corners. Do not use the obsolete 586x556 description.

## Task 1: Identity, data namespace, and WiX upgrade code

**Files:**
- Modify: `src-tauri/tauri.conf.json`
- Modify: `src-tauri/src/cli.rs`
- Modify: `src-tauri/tests/cli.rs`
- Modify: `src-tauri/src/tray.rs`, `src-tauri/src/linux_sandbox.rs`, `src-tauri/src/supertonic.rs`, `src-tauri/src/epub_parser.rs`, `src-tauri/src/stardict.rs`, `src-tauri/src/mdict.rs`

- [ ] **Step 1: Add the failing identity test and update the CLI sandbox APP_ID**

In `src-tauri/src/cli.rs`, add at the bottom of the file:

```rust
#[cfg(test)]
mod identity_tests {
    use super::APP_IDENTIFIER;

    #[test]
    fn app_identifier_is_modu() {
        assert_eq!(APP_IDENTIFIER, "io.github.jeonhae.modu");
    }
}
```

In `src-tauri/tests/cli.rs`, change:

```rust
const APP_ID: &str = "work.fundamentals.theorem";
```

to:

```rust
const APP_ID: &str = "io.github.jeonhae.modu";
```

Add this test near the existing usage/help tests:

```rust
#[test]
fn version_json_reports_theorem_cli_contract() {
    let sb = Sandbox::new();
    let out = sb.run(&["--json", "version"]);
    assert_ok(&out);
    assert_eq!(
        json(&out),
        serde_json::json!({ "name": "theorem", "version": env!("CARGO_PKG_VERSION") })
    );
}
```

- [ ] **Step 2: Run the focused test to verify it fails**

Run from `src-tauri/`:

```powershell
cargo test --lib identity_tests::app_identifier_is_modu
```

Expected: FAIL with left `"work.fundamentals.theorem"` vs right `"io.github.jeonhae.modu"`.

- [ ] **Step 3: Update CLI APP_IDENTIFIER and tauri.conf.json identity**

In `src-tauri/src/cli.rs` change:

```rust
const APP_IDENTIFIER: &str = "work.fundamentals.theorem";
```

to:

```rust
const APP_IDENTIFIER: &str = "io.github.jeonhae.modu";
```

In `src-tauri/tauri.conf.json` change these top-level and window values:

```json
"productName": "Modu",
"mainBinaryName": "Modu",
"version": "1.6.2",
"identifier": "io.github.jeonhae.modu",
```

and main window `"title": "Modu"`.

Inside `"bundle"`, add the pinned MSI upgrade code generated from `Modu.exe.app.x64`:

```json
"windows": {
  "wix": {
    "upgradeCode": "33ce22ab-c056-58c0-99c4-d51feb817236"
  }
},
```

Place it beside `"linux"`/`"android"` in `bundle`. Verify:

```powershell
pnpm tauri inspect wix-upgrade-code
```

Expected output: `33ce22ab-c056-58c0-99c4-d51feb817236`.

- [ ] **Step 4: Update old app-id test fixtures (do NOT touch `cli_install.rs`)**

Apply these exact replacements in the listed test fixtures:

```text
src-tauri/src/tray.rs:             "work.fundaments.theorem" -> "io.github.jeonhae.modu"
src-tauri/src/linux_sandbox.rs:    "work.fundaments.theorem" -> "io.github.jeonhae.modu"
src-tauri/src/linux_sandbox.rs:    "io.github.fundaments_work.Theorem-beta" -> "io.github.jeonhae.modu-beta"
src-tauri/src/supertonic.rs:       "/.local/share/work.fundamentals.theorem/tts" -> "/.local/share/io.github.jeonhae.modu/tts"
src-tauri/src/epub_parser.rs:      ".local/share/work.fundamentals.theorem/book-cache" -> ".local/share/io.github.jeonhae.modu/book-cache"
src-tauri/src/stardict.rs:         "/.local/share/work.fundamentals.theorem/dictionaries" -> "/.local/share/io.github.jeonhae.modu/dictionaries"
src-tauri/src/mdict.rs:            "/.local/share/work.fundamentals.theorem/dictionaries" -> "/.local/share/io.github.jeonhae.modu/dictionaries"
```

Leave `src-tauri/src/cli_install.rs` and its Linux-only test completely unchanged (out-of-scope).

- [ ] **Step 5: Verify identity config and tests**

Run from repo root:

```powershell
node -e "const c=require('./src-tauri/tauri.conf.json'); if(c.productName!=='Modu'||c.mainBinaryName!=='Modu'||c.identifier!=='io.github.jeonhae.modu'||c.app.windows[0].title!=='Modu'||c.bundle.windows.wix.upgradeCode!=='33ce22ab-c056-58c0-99c4-d51feb817236') process.exit(1); console.log('identity ok')"
```

Run from `src-tauri/`:

```powershell
cargo test --lib identity_tests::app_identifier_is_modu
```

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src-tauri/tauri.conf.json src-tauri/src/cli.rs src-tauri/tests/cli.rs src-tauri/src/tray.rs src-tauri/src/linux_sandbox.rs src-tauri/src/supertonic.rs src-tauri/src/epub_parser.rs src-tauri/src/stardict.rs src-tauri/src/mdict.rs
git commit -s -m "feat(identity): adopt Modu identity and data namespace" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 2: Icon pipeline, public assets, CI icon source, and in-app logo

**Files:**
- Create: `src-tauri/app-icon.png`
- Modify: `src-tauri/icons/*` (generated), `public/favicon.ico`, `public/favicon-16x16.png`, `public/favicon-32x32.png`, `public/favicon-48x48.png`, `public/apple-touch-icon.png`, `public/android-chrome-256x256.png`, `public/android-chrome-512x512.png`, `public/social-preview.png`, `public/site.webmanifest`, `index.html`
- Delete: `public/favicon.svg`, `src-tauri/icons/icon.svg`, `theorem.svg`, `src/shell/TheoremLogo.tsx`
- Create: `src/shell/ModuLogo.tsx`
- Modify: `src/shell/index.ts`, `src/ui/loading/SplashScreen.tsx`, `src/features/onboarding/OnboardingFrame.tsx`, `src/features/onboarding/OnboardingFlow.tsx`, `src/shell/layout/Sidebar.tsx`, `src/shell/AppTitlebar.tsx`, `src/features/share/ShareCard.tsx`, `tests/share-card.test.tsx`, `.github/actions/build-release-frontend/action.yml`, `README.md` logo line only

- [ ] **Step 1: Copy and verify the square icon source**

Run from repo root:

```powershell
Copy-Item 'C:\Users\Jeonhae\Desktop\modu.png' 'src-tauri/app-icon.png'
python -c "from PIL import Image; im=Image.open('src-tauri/app-icon.png'); assert im.size==(500,500) and im.mode=='RGBA'; print('source icon ok', im.size, im.mode)"
```

Expected: `source icon ok (500, 500) RGBA`.

- [ ] **Step 2: Create `ModuLogo` and replace TheoremLogo usages**

Create `src/shell/ModuLogo.tsx`:

```tsx
import moduIcon from "../../src-tauri/app-icon.png";

interface ModuLogoProps {
    className?: string;
    size?: number;
    alt?: string;
}

/** The official Modu mark, sourced from the single tracked app-icon.png. */
export function ModuLogo({ className, size = 32, alt = "Modu" }: ModuLogoProps) {
    return (
        <img
            src={moduIcon}
            width={size}
            height={size}
            alt={alt}
            className={className}
            draggable={false}
        />
    );
}

export default ModuLogo;
```

Update `src/shell/index.ts`: replace `export { TheoremLogo } from "./TheoremLogo";` with `export { ModuLogo } from "./ModuLogo";`.

Update imports/usages:
- `src/shell/AppTitlebar.tsx`: `import { ModuLogo } from "./ModuLogo";` and `<ModuLogo size={24} />`.
- `src/shell/layout/Sidebar.tsx`: `import { ModuLogo } from "../ModuLogo";` and `<ModuLogo size={24} className="shrink-0" />`.
- `src/features/onboarding/OnboardingFrame.tsx`: `import { ModuLogo } from "../../shell/ModuLogo";`; header becomes `<div className="flex items-center gap-3 text-lg ..."><ModuLogo size={28} /><span>Modu · 墨读</span></div>`.
- `src/features/onboarding/OnboardingFlow.tsx`: replace `TheoremLogo` import with `ModuLogo`; `WelcomeIllustration` uses `<ModuLogo size={96} />`; step icon uses `<ModuLogo size={20} />`; title becomes `"Welcome to Modu"`.
- `src/features/share/ShareCard.tsx`: replace `TheoremLogo` import/usages with `ModuLogo`; change `Theorem Reader` -> `Modu Reader`, standalone `Theorem` -> `Modu`, footer `theorem.fundaments.work` -> `github.com/Jeonhae/Modu`.
- Delete `src/shell/TheoremLogo.tsx`.

Update `src/ui/loading/SplashScreen.tsx`: import `moduIcon` from `../../../src-tauri/app-icon.png`; replace default message with `"Loading Modu…"`, `aria-label` with `"Modu Splash Screen"`, replace the inline Q.E.D. SVG block with:

```tsx
<div className="relative flex h-20 w-20 items-center justify-center bg-[var(--color-surface)] border border-[var(--color-border)]">
    <img src={moduIcon} alt="Modu" className="h-14 w-14" draggable={false} />
</div>
```

and heading text `Theorem` -> `Modu · 墨读`.

Update `tests/share-card.test.tsx`: replace expectations for `"Theorem"`/`"Theorem Reader"` with `"Modu"`/`"Modu Reader"` and rename descriptions that mention `TheoremLogo` to `ModuLogo`; assert footer contains `github.com/Jeonhae/Modu`.

Run:

```powershell
pnpm test tests/share-card.test.tsx
```

Expected: PASS.

- [ ] **Step 3: Generate Tauri icons and public favicon/PWA assets**

Run:

```powershell
pnpm tauri icon src-tauri/app-icon.png
```

Then run this Python script from repo root to regenerate public assets:

```python
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

src = Image.open("src-tauri/app-icon.png").convert("RGBA")
public = Path("public")
sizes = {
    "favicon-16x16.png": 16,
    "favicon-32x32.png": 32,
    "favicon-48x48.png": 48,
    "apple-touch-icon.png": 180,
    "android-chrome-256x256.png": 256,
    "android-chrome-512x512.png": 512,
}
for name, size in sizes.items():
    src.resize((size, size), Image.Resampling.LANCZOS).save(public / name)
src.save(public / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

preview = Image.new("RGB", (1200, 630), "#141416")
icon = src.resize((280, 280), Image.Resampling.LANCZOS)
preview.paste(icon, ((1200 - 280) // 2, 70), icon)
draw = ImageDraw.Draw(preview)
def load_font(size: int):
    for candidate in ("C:/Windows/Fonts/segoeuil.ttf", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()
draw.text((600, 440), "Modu", fill="#e8e6e1", font=load_font(84), anchor="mm")
draw.text((600, 525), "Local-first reader for PDFs, EPUBs, and RSS", fill="#a0a0a0", font=load_font(28), anchor="mm")
preview.save(public / "social-preview.png")
print("public icons regenerated")
```

Update `public/site.webmanifest` `"name"` and `"short_name"` to `"Modu"`.

Delete old marks:

```powershell
Remove-Item -Path public/favicon.svg
Remove-Item -Path src-tauri/icons/icon.svg
Remove-Item -Path theorem.svg
```

In `index.html`, delete the line `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />` (keep the ICO/PNG links). Update the README logo image line to:

```html
  <img src="./src-tauri/icons/128x128.png" alt="Modu logo" width="96">
```

Update `.github/actions/build-release-frontend/action.yml`:

```yaml
    - shell: bash
      run: pnpm tauri icon src-tauri/app-icon.png
```

- [ ] **Step 4: Verify generated assets and old removals**

Audit Windows-visible resource images (`src-tauri/resources/notify-success.png`/`.svg` are neutral checkmark art; leave unchanged if no old branding found):

```powershell
rg -n "Theorem|Q\.E\.D|QED" src-tauri/resources
```

Expected: no matches.

Run:

```powershell
python -c "from pathlib import Path; from PIL import Image; files=['public/favicon.ico','public/favicon-16x16.png','public/favicon-32x32.png','public/favicon-48x48.png','public/apple-touch-icon.png','public/android-chrome-256x256.png','public/android-chrome-512x512.png','public/social-preview.png','src-tauri/icons/icon.ico','src-tauri/icons/icon.icns','src-tauri/icons/icon.png','src-tauri/icons/32x32.png','src-tauri/icons/128x128.png','src-tauri/icons/128x128@2x.png']; [Image.open(f).verify() for f in files if f.endswith(('.png','.ico','.icns'))]; assert Image.open('public/social-preview.png').size==(1200,630); assert not Path('public/favicon.svg').exists() and not Path('src-tauri/icons/icon.svg').exists() and not Path('theorem.svg').exists(); print('icons ok')"
```

Expected: `icons ok`.

- [ ] **Step 5: Typecheck and commit**

```powershell
pnpm typecheck
git add -A src-tauri/app-icon.png src-tauri/icons public src/shell src/ui/loading/SplashScreen.tsx src/features/onboarding src/features/share/ShareCard.tsx tests/share-card.test.tsx index.html README.md theorem.svg .github/actions/build-release-frontend/action.yml
git commit -s -m "feat(icon): replace Theorem icon assets with Modu icon pipeline" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 3: Frontend visible copy and secondary UI strings

**Files:**
- Modify: `src/App.tsx`, `src/ui/TheoremBookCover.tsx`, `src/core/services/OpdsService.ts`, `src/features/catalogs/opds/OpdsAuthPanel.tsx`, `src/features/catalogs/opds/opds-ui-utils.ts`, `src/core/lib/book-export.ts`, `src/core/lib/share.ts`, `src/core/lib/reading-rhythm.ts`, `src/features/reader/components/FootnotePopover.tsx`, `src/features/settings/ReminderDeliveryNotice.tsx`, `src/features/settings/LibraryFoldersSection.tsx`, `src/features/settings/DeviceSync.tsx`, `src/features/feeds/FeedsPage.tsx`, `src/core/lib/i18n-resources/en.json`, `src/core/lib/i18n-resources/es.json`, `src/core/lib/i18n-resources/fr.json`
- Modify tests: `tests/book-cover-url-safety.test.tsx` (only if adding MODU assertion), `tests/css-and-startup-rules.test.ts`, `tests/settings-library-folders.test.tsx`

- [ ] **Step 1: Apply the visible frontend string replacements**

Apply these exact replacements:

```text
src/App.tsx
  "Theorem could not save your changes" -> "Modu could not save your changes"
  "Loading Theorem…" -> "Loading Modu…"
  <AppTitlebar title="Theorem" /> -> <AppTitlebar title="Modu" />

src/ui/TheoremBookCover.tsx
  import theoremIcon? no; add: import moduIcon from "../../src-tauri/app-icon.png";
  Replace bottom SVG + THEOREM span with:
    <img src={moduIcon} alt="" width={12} height={12} draggable={false} />
    <span className="text-[7px] text-[color:var(--cover-plate-emblem)] opacity-80">MODU</span>

src/core/services/OpdsService.ts
  "The catalog's response is larger than Theorem will accept." -> "... larger than Modu will accept."
  "This catalog does not allow web browsers to read it. Use the Theorem desktop or mobile app." -> "... Use the Modu desktop or mobile app."
  "Theorem could not import this file." -> "Modu could not import this file." (two occurrences)
  Keep title: "Fundaments Library" unchanged.

src/features/catalogs/opds/OpdsAuthPanel.tsx
  "This library signs in with a method Theorem can't use yet." -> "... Modu can't use yet."

src/features/catalogs/opds/opds-ui-utils.ts
  "This file is protected by DRM, which Theorem cannot open." -> "... which Modu cannot open."

src/core/lib/book-export.ts
  "Downloads/Theorem" -> "Downloads/Modu" (two messages)

src/core/lib/share.ts
  "Shared via Theorem" -> "Shared via Modu"
  mkdir("Theorem", ...) -> mkdir("Modu", ...)
  writeFile(`Theorem/${filename}` -> writeFile(`Modu/${filename}`

src/core/lib/reading-rhythm.ts
  "Reading progress is unavailable. Please restart Theorem." -> "... restart Modu."

src/features/reader/components/FootnotePopover.tsx
  {footnote.title || "Theorem Lens"} -> {footnote.title || "Modu Lens"}
  Keep export alias `FootnotePopover as TheoremLens` (internal identifier).

src/features/settings/ReminderDeliveryNotice.tsx
  "Notifications are off for Theorem, so the reminder cannot appear." -> "... off for Modu, ..."

src/features/settings/LibraryFoldersSection.tsx
  "add its books to Theorem" -> "add its books to Modu"
  "available in the Theorem desktop and mobile apps." -> "... in the Modu desktop and mobile apps."
  "from Theorem library" -> "from Modu library" (both occurrences)

src/features/settings/DeviceSync.tsx
  "other device's Theorem" -> "other device's Modu"

src/features/feeds/FeedsPage.tsx
  "read them right here in Theorem." -> "read them right here in Modu."
```

Update i18n resources (`en.json`, `es.json`, `fr.json`):
- `title`: `"Modu"`
- `pairing`: replace the word `Theorem` with `Modu` in each language sentence:
  - en: `"Scan the QR code with another device running Modu"`
  - es: `"Escanea el código QR con otro dispositivo que tenga Modu"`
  - fr: `"Scannez le code QR avec un autre appareil exécutant Modu"`

- [ ] **Step 2: Update affected frontend tests**

In `tests/css-and-startup-rules.test.ts` change the `index.html` expectation from `"Theorem"` to `"Modu"` (keep `theorem-loader-spin` unchanged). In `tests/book-cover-url-safety.test.tsx`, add an assertion that the fallback cover text contains `MODU` when rendered without a cover URL. Update any `tests/settings-library-folders.test.tsx` / `tests/ui-gallery.test.tsx` assertions that expect old visible copy.

Run:

```powershell
pnpm test tests/css-and-startup-rules.test.ts tests/book-cover-url-safety.test.tsx tests/settings-library-folders.test.tsx tests/diagnostics-logs.test.tsx
```

Expected: PASS after test assertion updates.

- [ ] **Step 3: Commit**

```powershell
git add src/App.tsx src/ui/TheoremBookCover.tsx src/core/services/OpdsService.ts src/features/catalogs/opds src/core/lib/book-export.ts src/core/lib/share.ts src/core/lib/reading-rhythm.ts src/features/reader/components/FootnotePopover.tsx src/features/settings/ReminderDeliveryNotice.tsx src/features/settings/LibraryFoldersSection.tsx src/features/settings/DeviceSync.tsx src/features/feeds/FeedsPage.tsx src/core/lib/i18n-resources tests/css-and-startup-rules.test.ts tests/book-cover-url-safety.test.tsx tests/settings-library-folders.test.tsx
git commit -s -m "feat(ui): rebrand visible frontend copy to Modu" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 4: Rust secondary outputs, CLI/TUI, logs, backup errors, and tests

**Files:**
- Modify: `src-tauri/src/http.rs`, `src-tauri/src/device_name.rs`, `src-tauri/src/audiobook_gen.rs`, `src-tauri/src/cbr.rs`, `src-tauri/src/diagnostics.rs`, `src-tauri/src/setup.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/app_lock.rs`, `src-tauri/src/cli.rs`, `src-tauri/src/cli_tui.rs`, `src-tauri/src/cli/card.rs`, `src-tauri/src/cli/feeds.rs`, `src-tauri/src/opds_net.rs`, `src-tauri/src/sync_commands/pairing.rs`, `src-tauri/src/database/schema.rs`, `src-tauri/src/db_backup.rs`, `src-tauri/src/tray.rs`, `src-tauri/tests/cli.rs`
- Modify TS: `src/core/lib/log-export.ts`, `tests/diagnostics-logs.test.tsx`, `tests/db-backup-ui.test.tsx`

- [ ] **Step 1: Update Rust user-visible strings**

Apply exact replacements:

```text
src-tauri/src/http.rs
  "Theorem/" -> "Modu/"
  " (+https://theorem.fundaments.work)" -> " (+https://github.com/Jeonhae/Modu)"
  test assertion: starts_with("Theorem/") -> starts_with("Modu/")

src-tauri/src/device_name.rs
  "Theorem Device" -> "Modu Device" (constant and doc comment)

src-tauri/src/audiobook_gen.rs
  const OPUS_VENDOR: &str = "Theorem"; -> "Modu";
  doc comment "the only place Theorem deletes from" -> "the only place Modu deletes from"

src-tauri/src/cbr.rs
  test ComicInfo <Series>Theorem Comics</Series> -> <Series>Modu Comics</Series>
  assertion "Theorem Comics" -> "Modu Comics"

src-tauri/src/diagnostics.rs
  LOG_FILE_NAME "theorem" -> "modu"
  "Theorem diagnostics\n" -> "Modu diagnostics\n"
  tests: theorem.log/theorem_... -> modu.log/modu_...
  log path test assertions update to modu
  test writeError log bundle filenames -> modu.log / modu_2026-01-01_00-00-00.log

src-tauri/src/setup.rs
  "[startup] Theorem {} on {} {}" -> "[startup] Modu {} on {} {}"
  "Theorem Reader" -> "Modu Reader"
  "[startup] Theorem ready." -> "[startup] Modu ready."

src-tauri/src/lib.rs
  "Theorem Reader" -> "Modu Reader"

src-tauri/src/app_lock.rs
  "cannot check whether Theorem is running: {e}" -> "cannot check whether Modu is running: {e}"

src-tauri/src/cli.rs
  "/// Change the library even while the Theorem app is running" -> "... Modu app ..."
  "/// Open a book in the Theorem GUI (bridge for rendering/TTS features)" -> "... Modu GUI ..."
  "Theorem is running. Quit the app (also from the tray) and run the " -> "Modu is running. ..."
  "sync commands run the sync engine inside the Theorem app, which needs a " -> "... inside the Modu app, ..."
  Keep `name = "theorem"` clap command and `version` JSON name "theorem" unchanged.

src-tauri/src/cli_tui.rs
  " Theorem " -> " Modu "
  " THEOREM " -> " MODU "
  "open the book in the Theorem GUI" -> "open the book in the Modu GUI"
  "Theorem TUI — Help" -> "Modu TUI — Help"

src-tauri/src/cli/card.rs
  comment "TheoremLogo + Theorem Reader" -> "Modu watermark + Modu Reader"
  Replace the old logo `<g ...><path ... TheoremLogo path .../></g>` block with an empty mark (remove it)
  text "Theorem Reader" -> "Modu Reader"
  set text_x from logo_x + 40 to logo_x

src-tauri/src/cli/feeds.rs
  <title>Theorem Feeds</title> -> <title>Modu Feeds</title>

src-tauri/src/opds_net.rs
  "The response is larger than Theorem will accept." -> "... larger than Modu will accept."
  "Theorem cannot open this file type ({kind})." -> "Modu cannot open this file type ({kind})."

src-tauri/src/sync_commands/pairing.rs
  "This pairing code is from an older version of Theorem. Update Theorem on the other device and show its QR code again."
    -> "This pairing code is from an older version of Modu. Update Modu on the other device and show its QR code again."
  "This pairing code is from a newer version of Theorem. Update Theorem on this device."
    -> "This pairing code is from a newer version of Modu. Update Modu on this device."

src-tauri/src/database/schema.rs
  "[database] Completed Theorem v1.5.3 relational migrations successfully" -> Modu
  "[database] Completed Theorem v1.5.4 relational migrations successfully" -> Modu
  "[database] Completed Theorem v1.5.9 migrations (rss_articles.is_saved)" -> Modu

src-tauri/src/db_backup.rs
  "This is not a Theorem backup file (not a valid archive)." -> "... Modu backup file ..."
  "This is not a Theorem backup file (no manifest)." -> "... Modu backup file ..."
  "This is not a Theorem backup file." -> "... Modu backup file."
  "Update Theorem to restore it." -> "Update Modu to restore it."
  "This backup was made by Theorem {}. Update Theorem (now {current_version}) to restore it."
    -> "This backup was made by Modu {}. Update Modu (now {current_version}) to restore it."
  "The backup's database is not a Theorem library." -> "... Modu library."
  default_backup_file_name format!("theorem-{}.{BACKUP_EXTENSION}", ...) -> format!("modu-{}.{BACKUP_EXTENSION}", ...)
  Keep BACKUP_FORMAT/BACKUP_EXTENSION "theorem-backup", SNAPSHOT_PREFIX "theorem-", DB_FILE_NAME "theorem.db", theorem.db.pre-restore.

src-tauri/src/tray.rs
  "Show Theorem" -> "Show Modu"
  tooltip("Theorem") -> tooltip("Modu")
  Leave Linux tray icon dir tests updated in Task 1.

src-tauri/src/supertonic.rs
  Keep external error "install Theorem Neural Voice on Android" unchanged.
```

Replace the CLI ASCII logo in `src-tauri/src/cli.rs` with:

```rust
const LOGO: &str = r"
███╗   ███╗ ██████╗ ██████╗ ██╗   ██╗
████╗ ████║██╔═══██╗██╔══██╗██║   ██║
██╔████╔██║██║   ██║██║  ██║██║   ██║
██║╚██╔╝██║██║   ██║██║  ██║██║   ██║
██║ ╚═╝ ██║╚██████╔╝██████╔╝╚██████╔╝
╚═╝     ╚═╝ ╚═════╝ ╚═════╝  ╚═════╝
";
```

- [ ] **Step 2: Update JS log export filename and backup UI copy/tests**

In `src/core/lib/log-export.ts` change `theorem-logs-` to `modu-logs-` in `buildLogExportFilename`.

In `src/core/lib/db-backup.ts` change:
- `defaultBackupFileName`: `` `theorem-${...}` `` -> `` `modu-${...}` ``
- save dialog title `"Save Theorem Backup"` -> `"Save Modu Backup"`
- filters name `"Theorem Backup"` -> `"Modu Backup"` (both occurrences)
- `describeManifest`: `"Made ${when} by Theorem ${manifest.appVersion}"` -> `"Made ${when} by Modu ${manifest.appVersion}"`

In `src/features/settings/BackupSection.tsx` replace visible `Theorem {version}` / `Theorem ${version}` labels with `Modu ...` (keep `theorem.db.pre-restore` internal name).

Update tests:
- `tests/diagnostics-logs.test.tsx`: `theorem-logs-` -> `modu-logs-`.
- `tests/db-backup-ui.test.tsx`: expected defaultPath regex `^theorem-` -> `^modu-`; visible text `"Theorem 1.6.0"` -> `"Modu 1.6.0"` (or `Modu 1.6.0` labels in UI); error fixture `"This is not a Theorem backup"` -> `not a Modu backup` and assertion; other dialog paths with `.theorem-backup` stay because extension preserved.

- [ ] **Step 3: Update `src-tauri/tests/cli.rs` assertions**

Change:
```rust
stderr(&refused).contains("Theorem is running") -> contains("Modu is running")
svg_content.contains("Theorem Reader") -> contains("Modu Reader")
```
Keep `--help` assertions `Usage: theorem` and `THEOREM_DATA_DIR` env var unchanged.

- [ ] **Step 4: Run targeted Rust and Vitest tests**

From repo root:

```powershell
pnpm test tests/diagnostics-logs.test.tsx tests/db-backup-ui.test.tsx
```

From `src-tauri/`:

```powershell
cargo test --lib http::tests
cargo test --lib diagnostics::tests
cargo test --lib db_backup::tests
cargo test --lib cbr::tests
cargo test --lib audiobook_gen::tests
```

Expected: PASS after test expectation updates.

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/src src-tauri/tests/cli.rs src/core/lib/log-export.ts src/core/lib/db-backup.ts src/features/settings/BackupSection.tsx tests/diagnostics-logs.test.tsx tests/db-backup-ui.test.tsx
git commit -s -m "feat(rust): rebrand secondary outputs and CLI/TUI copy" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 5: Remove updater, support prompt, upstream announcements, and update links

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`
- Modify: `src/features/settings/Settings.tsx`, `src/shell/AppTitlebar.tsx`, `src/shell/layout/Sidebar.tsx`, `src/App.tsx`, `src/core/lib/announcements.ts`
- Delete: `src/core/lib/app-update.ts`, `tests/app-update.test.ts`, `src/core/lib/support-prompt.ts`, `tests/support-prompt.test.ts`, `src/ui/MomoIcon.tsx`
- Modify tests: `tests/support-shell-integration.test.tsx`, `tests/announcements.test.ts`, `tests/announcement-bar.test.tsx`, `tests/app-update.test.ts` (delete)
- Modify: `.github/FUNDING.yml`

- [ ] **Step 1: Remove updater dependencies and Tauri config**

Run from repo root:

```powershell
pnpm remove @tauri-apps/plugin-updater
```

In `src-tauri/Cargo.toml`, delete the line:

```toml
tauri-plugin-updater = "2"
```

In `src-tauri/src/lib.rs`, delete the updater plugin block:

```rust
// Flatpak updates the app itself, and `/app` is read-only.
#[cfg(desktop)]
let builder = if linux_sandbox::flatpak_id().is_some() {
    builder
} else {
    builder.plugin(tauri_plugin_updater::Builder::new().build())
};
```

In `src-tauri/capabilities/default.json`, remove `"updater:default"` (and any trailing comma before it).

In `src-tauri/tauri.conf.json`:
- set `"createUpdaterArtifacts": false`
- remove the entire `"plugins": { "updater": { ... } }` block.

Update `src-tauri/Cargo.lock` by running `cargo check --workspace` from `src-tauri/` after the Cargo.toml edit (it regenerates the lockfile); confirm `rg "tauri-plugin-updater" src-tauri/Cargo.lock pnpm-lock.yaml` returns no matches.

- [ ] **Step 2: Remove app-update module and Settings update UI**

Delete `src/core/lib/app-update.ts` and `tests/app-update.test.ts`.

In `src/features/settings/Settings.tsx`:
- remove `RefreshCw` import if no longer used; keep `Download` because it is used elsewhere.
- remove state declarations `updateChecking` and `updateInfo`.
- delete `handleCheckForUpdates` and `handleInstallUpdate`.
- delete the `isFlatpak` / `isTauriDesktop()` update block inside Help, leaving `Report an Issue` and `<ExportLogsButton />`.
- update Help description from `"Get updates, save logs and report a problem"` to `"Save logs and report a problem"`.
- update About section:
  - title `"Theorem"` -> `"Modu"`
  - description `"Local-first reader for PDFs, EPUBs, and RSS"` (keep)
  - `Made by` value `"Fundaments"` -> `"Jeonhae · Based on Theorem by Fundamentals"`
  - GitHub repo link `https://github.com/fundaments-work/Theorem` -> `https://github.com/Jeonhae/Modu` (both href and openExternalUrl)
  - Help Releases link `https://github.com/fundaments-work/theorem/releases` -> `https://github.com/Jeonhae/Modu/releases`
  - Help Issues link `https://github.com/fundaments-work/theorem/issues` -> `https://github.com/Jeonhae/Modu/issues`
  - delete the Support Theorem/Buy Me Momo `<a>` block; remove `BUY_ME_MOMO_URL` and `MomoIcon` imports.
  - CLI description: `Expose Theorem's native engines` -> `Expose Modu's native engines`.

- [ ] **Step 3: Remove support prompt from shell and modules**

Delete `src/core/lib/support-prompt.ts`, `src/ui/MomoIcon.tsx`.

In `src/shell/layout/Sidebar.tsx`:
- remove `MomoIcon` and `useSupportPrompt` imports;
- remove `const { isEligible: showSupport, openSupport: handleSupportClick } = useSupportPrompt();`;
- delete the `{showSupport && (...)}` Support button block.

In `src/shell/AppTitlebar.tsx`:
- remove `MomoIcon` and `useSupportPrompt` imports;
- remove `showSupport`/`handleSupportClick` usage;
- delete the `{isMobileRuntime && showSupport && (...)}` Support button block.

Rewrite `tests/support-shell-integration.test.tsx` to assert the removal instead of supporting it:

```tsx
// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Sidebar } from "../src/shell/layout/Sidebar";
import { AppTitlebar } from "../src/shell/AppTitlebar";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../src/core/lib/env", () => ({
    isMobile: () => false,
    isTauri: () => false,
    isTauriMobile: () => false,
    isTauriDesktop: () => false,
}));

const mounted: Root[] = [];
function render(ui: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push(root);
    act(() => root.render(ui));
    return container;
}

afterEach(() => {
    while (mounted.length) act(() => mounted.pop()!.unmount());
    document.body.innerHTML = "";
});

describe("Modu shell has no upstream support prompt", () => {
    it("does not render a Buy Me Momo support button in the sidebar", () => {
        const container = render(<Sidebar />);
        expect(container.querySelector('[aria-label*="Buy Me Momo"]')).toBeNull();
        expect(container.textContent).not.toContain("Support Theorem");
    });

    it("does not render a Buy Me Momo support button in the titlebar", () => {
        const container = render(<AppTitlebar title="Modu" />);
        expect(container.querySelector('[aria-label*="Buy Me Momo"]')).toBeNull();
    });
});
```

Delete `tests/support-prompt.test.ts`.

- [ ] **Step 4: Disable upstream announcements and cached display**

In `src/core/lib/announcements.ts` replace the body of `fetchAnnouncements` with a disabled implementation and remove the upstream endpoint constant:

```ts
/** Upstream remote announcements are disabled in Modu. Never fetch or read cache. */
export async function fetchAnnouncements(
    _timeoutMs = 8000,
    _endpoint?: string,
): Promise<Announcement[]> {
    return [];
}
```

Keep helper exports (`parseAnnouncements`, `selectActive`, `linkifySegments`, `renderInlineBold`, dismissal helpers) only as needed by tests; if they are unused outside tests, leave them intact to minimize churn. In `src/App.tsx`, remove `<AnnouncementBar />` and its import if no runtime use remains; component tests can still test presentational helper behavior with explicit props.

Update `tests/announcements.test.ts`: remove the `ANNOUNCEMENT_ENDPOINT` default test and replace the three fetch/cache tests with:

```ts
it("never fetches upstream announcements and ignores cached upstream data", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    localStorage.setItem(ANNOUNCEMENTS_CACHE_KEY, JSON.stringify({
        data: [{ id: "cached", severity: "info", title: "Cached", body: "Body", publishedAt: "2026-10-08T00:00:00Z" }],
        timestamp: Date.now(),
    }));
    const result = await fetchAnnouncements(2000);
    expect(result).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
});
```

Also update `tests/announcement-bar.test.tsx` if it tests automatic fetching/cache; keep pure `AnnouncementBody` tests. If it asserts the bar fetches and displays remote/cached data, rewrite those assertions to render only an explicit `announcement` prop or assert no fetch. Run `pnpm test tests/announcements.test.ts tests/announcement-bar.test.tsx tests/support-shell-integration.test.tsx`.

- [ ] **Step 5: Clean `.github/FUNDING.yml`**

Replace `.github/FUNDING.yml` with no upstream entry (empty file or delete it; prefer delete entirely if GitHub accepts absent funding config):

```powershell
Remove-Item .github/FUNDING.yml
```

- [ ] **Step 6: Verify and commit**

Run:

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test tests/announcements.test.ts tests/announcement-bar.test.tsx tests/support-shell-integration.test.tsx
```

From `src-tauri/`: `cargo check --workspace`; confirm no `updater` references:

```powershell
rg -n "plugin-updater|updater:default|plugins\.updater|app-update" package.json pnpm-lock.yaml src-tauri package-lock.json 2>$null
```

Expected: no matches (command exits 1).

Commit:

```powershell
git add package.json pnpm-lock.yaml src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json src-tauri/src/lib.rs src-tauri/capabilities/default.json src/features/settings/Settings.tsx src/shell/AppTitlebar.tsx src/shell/layout/Sidebar.tsx src/App.tsx src/core/lib/announcements.ts src/ui/AnnouncementBar.tsx src/core/lib/app-update.ts src/core/lib/support-prompt.ts src/ui/MomoIcon.tsx tests/app-update.test.ts tests/support-prompt.test.ts tests/support-shell-integration.test.tsx tests/announcements.test.ts tests/announcement-bar.test.tsx .github/FUNDING.yml
git commit -s -m "feat(updater): remove upstream updater, support, and announcements" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 6: Vault export naming and minimal E2E sync

**Files:**
- Modify: `src/core/lib/vault-sync.ts`, `src-tauri/src/vault_export.rs`, `tests/vault-sync.test.ts`, `tests/vault-preset-golden.test.ts`, `tests/fixtures/vault/book-page-expected-obsidian.md`, `tests/fixtures/vault/book-page-expected-logseq.md`, `tests/fixtures/vault/book-page-expected-minimalist.md`, `tests/fixtures/vault/export-expected/Vocabulary.md`, and every `tests/fixtures/vault/export-expected/Books/*.md`
- Modify: `e2e/lib/app.mjs`, `e2e/specs/07-backup-restore.test.mjs`, `e2e/specs/reading-rhythm.test.mjs`

- [ ] **Step 1: Apply vault export naming changes**

In `src/core/lib/vault-sync.ts`:
```text
buildBookPageMarkdown:
  type: "theorem-book-highlights" -> "modu-book-highlights"
  tags: "  - theorem" -> "  - modu"
buildVocabularyMarkdown:
  title: "Theorem Vocabulary" -> "Modu Vocabulary"
  type: "theorem-vocabulary" -> "modu-vocabulary"
  tags: "  - theorem" -> "  - modu"
  "# Theorem Vocabulary" -> "# Modu Vocabulary"
  tags: ["reading/highlights", "theorem"] -> ["reading/highlights", "modu"] (custom KNAP data)
syncVault:
  const theoremDir = joinPath(vaultPath, "Theorem"); -> const moduDir = joinPath(vaultPath, "Modu");
  use moduDir for pagesDirectoryPath, vocabularyPath, mkdir, and returned paths
  keep legacy theorem-highlights.md cleanup line unchanged (only removes legacy flat index at vault root, never the old Theorem folder)
```

In `src-tauri/src/vault_export.rs`:
```text
build_book_markdown:
  "type: \"theorem-book-highlights\"" -> "type: \"modu-book-highlights\""
  "  - theorem" -> "  - modu"
build_vocabulary_markdown:
  "title: \"Theorem Vocabulary\"" -> "title: \"Modu Vocabulary\""
  "type: \"theorem-vocabulary\"" -> "type: \"modu-vocabulary\""
  "  - theorem" -> "  - modu"
  "# Theorem Vocabulary" -> "# Modu Vocabulary"
export_vault_snapshot_impl:
  let theorem_dir = vault_path.join("Theorem"); -> let modu_dir = vault_path.join("Modu");
  use modu_dir for pages_dir, vocab_path, manifest path/filter/removal checks
EXPORT_MANIFEST_FILE_NAME:
  ".theorem-export-manifest.json" -> ".modu-export-manifest.json"
Keep temp directory prefix "theorem-vault-" or leave internal; keep all other internal names.
```

Do not delete or write to `<vault>/Theorem`; tests must assert old folder remains untouched.

- [ ] **Step 2: Update vault tests and golden fixtures**

In `tests/vault-sync.test.ts` change expectations:
- vocabulary frontmatter/title/type/tags to Modu (`Modu Vocabulary`, `modu-vocabulary`, `  - modu`);
- path fixtures `/vault/Theorem/Books` -> `/vault/Modu/Books` and regex accordingly;
- add a test that `syncVault`/build path uses `Modu` and leaves an existing `/vault/Theorem` directory untouched (create a temp fixture with old file and assert its contents remain).

In `src-tauri/src/vault_export.rs` tests, replace fixture expectations of `.join("Theorem")` / `read_dir(self.0.join("Theorem")...)` and `vault.0.join("Theorem")` with `"Modu"`; add an assertion that a pre-existing `<vault>/Theorem/old.md` file is not modified or removed by a Modu export.

Update golden fixtures with this exact Python pass from repo root:

```python
from pathlib import Path
replacements = {
    'type: "theorem-book-highlights"': 'type: "modu-book-highlights"',
    '  - theorem': '  - modu',
    'title: "Theorem Vocabulary"': 'title: "Modu Vocabulary"',
    'type: "theorem-vocabulary"': 'type: "modu-vocabulary"',
    '# Theorem Vocabulary': '# Modu Vocabulary',
}
for path in Path("tests/fixtures/vault").rglob("*.md"):
    text = path.read_text(encoding="utf-8")
    updated = text
    for old, new in replacements.items():
        updated = updated.replace(old, new)
    if updated != text:
        path.write_text(updated, encoding="utf-8")
        print("updated", path)
```

In `tests/vault-preset-golden.test.ts`, change `"/vault/Theorem/Books"` to `"/vault/Modu/Books"`.

Run:

```powershell
pnpm test tests/vault-sync.test.ts tests/vault-preset-golden.test.ts
```

From `src-tauri/`: `cargo test --lib vault_export::tests`.

- [ ] **Step 3: Minimal E2E reference sync**

In `e2e/lib/app.mjs` change:

```js
export const APP_ID = "work.fundamentals.theorem";
```

to:

```js
export const APP_ID = "io.github.jeonhae.modu";
```

In `e2e/specs/07-backup-restore.test.mjs` change:

```js
assert.match(save.args.defaultPath, /^theorem-\d{4}-\d{2}-\d{2}\.theorem-backup$/);
```

to:

```js
assert.match(save.args.defaultPath, /^modu-\d{4}-\d{2}-\d{2}\.theorem-backup$/);
```

In `e2e/specs/reading-rhythm.test.mjs` change:

```js
const watermark=await app.find({text:/^Theorem$/,within:share});
```

to:

```js
const watermark=await app.find({text:/^Modu$/,within:share});
```

Do not execute E2E on Windows; only verify syntax/type by running the helper tests if available (`node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs`).

- [ ] **Step 4: Commit**

```powershell
git add src/core/lib/vault-sync.ts src-tauri/src/vault_export.rs tests/vault-sync.test.ts tests/fixtures/vault tests/vault-preset-golden.test.ts e2e/lib/app.mjs e2e/specs/07-backup-restore.test.mjs e2e/specs/reading-rhythm.test.mjs
git commit -s -m "feat(vault): rename vault exports to Modu and sync e2e references" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 7: Metadata, documentation, GitHub-facing files, and index metadata

**Files:**
- Modify: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/crates/theorem-core/Cargo.toml`, `src-tauri/crates/theorem-sync-core/Cargo.toml`, `index.html`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/*`, `docs/reader.md`, `docs/settings.md`, `ui-gallery.html`, `CHANGELOG.md`
- Delete: `.github/FUNDING.yml` if Task 5 deleted it

- [ ] **Step 1: Update package/Cargo/Tauri metadata and descriptions**

In `package.json`:
```json
"author": "Jeonhae",
"homepage": "https://github.com/Jeonhae/Modu",
"repository": { "type": "git", "url": "https://github.com/Jeonhae/Modu.git" },
"bugs": { "url": "https://github.com/Jeonhae/Modu/issues" }
```
Keep `"name": "theorem"`.

In `src-tauri/Cargo.toml`:
```toml
authors = ["Jeonhae"]
homepage = "https://github.com/Jeonhae/Modu"
repository = "https://github.com/Jeonhae/Modu"
```
Keep package name `theorem`, version `1.6.2`.

In `src-tauri/crates/theorem-core/Cargo.toml` description:
`"Pure computational algorithms for Modu (Markdown, fuzzy ranking, text normalization, vault formats)"`.

In `src-tauri/crates/theorem-sync-core/Cargo.toml` description:
`"Modu sync core library — device identity, QR pairing, and sync protocol types"`.

In `src-tauri/tauri.conf.json` bundle metadata:
```json
"publisher": "Jeonhae",
"homepage": "https://github.com/Jeonhae/Modu",
"shortDescription": "Local-first reader for PDFs, EPUBs, and RSS with markdown export.",
"longDescription": "Modu is a free, open-source, local-first reading app for PDFs, EPUBs and RSS. Highlight and annotate anything, capture vocabulary, and sync notes to local Markdown files for Obsidian or Logseq. No cloud account, no subscription, no vendor lock-in.",
"copyright": "Copyright (c) 2026 Jeonhae. Based on Theorem, Copyright (c) 2026 Fundamentals."
```
Keep `LICENSE` and `TRADEMARKS.md` unchanged.

- [ ] **Step 2: Update README, CONTRIBUTING, SECURITY, issue templates, docs**

`README.md`:
- tagline/heading -> Modu; remove the `Theorem`/Linux/macOS/Android platform badge and replace with `Platform: Windows` (link `https://github.com/Jeonhae/Modu/releases`);
- remove web-demo/Website/Docs upstream links and `read.fundaments.work`/`theorem.fundaments.work`; keep repo/Features/FAQ/Contribute links;
- remove `Screenshots/*`, `docs/user/*`, mobile screenshots/claims, Linux one-command install, macOS/Android manual-download rows, `pnpm package:linux` row, Linux audio prerequisites;
- keep Windows manual download row (`.exe` NSIS / `.msi`), clone URL `https://github.com/Jeonhae/Modu.git` and `cd Modu`;
- replace remaining Theorem product prose with Modu where current Windows/fork behavior is described; keep `Theorem Lens` -> `Modu Lens`, `theorem` CLI command, `.theorem-backup` literals where applicable;
- update Design section to: `Modu keeps the [Fundaments.work design system](https://github.com/Fundaments-Work/design-system) used by its upstream base, Theorem...`;
- update trademark License section to explain Modu uses its own name/icon, upstream Theorem/Fundaments marks belong to their owner, and `TRADEMARKS.md` is kept for upstream attribution;
- add `## Fork Notice` with `Modu is an independent fork, not affiliated with or endorsed by Fundaments.` and `Based on Theorem by Fundamentals.`
- include `Made by Jeonhae · Based on Theorem by Fundamentals` near the top/bottom attribution.

`CONTRIBUTING.md`: replace title/clone URL (`https://github.com/Jeonhae/Modu.git`, `cd Modu`), brand prose, issue/discussion/security links with `https://github.com/Jeonhae/Modu/...`, and remove/annotate Linux packaging prerequisites as out-of-scope; keep `@theorem/*` internal alias example and `Theorem Neural Voice` external name.

`SECURITY.md`: change `Theorem` -> `Modu`, advisory URL -> `https://github.com/Jeonhae/Modu/security/advisories/new`; Scope list -> `- Modu Windows desktop app (current supported platform)`, `- P2P sync (iroh stack)`, `- SQLite database`; note other upstream platforms are out-of-scope for this fork.

`.github/ISSUE_TEMPLATE/bug_report.yml`: label `Theorem version` -> `Modu version`; platform options:
```yaml
        - Windows (MSI)
        - Windows (NSIS)
        - Other/community build
```
logs description:
```yaml
        On Windows, logs are in:
        - `%LOCALAPPDATA%\io.github.jeonhae.modu\logs\`
        Use the exported log bundle (`modu-logs-*.zip`) or `modu.log` if available.
```
`feature_request.yml`: `make Theorem better` -> `make Modu better`, `Theorem` -> `Modu` in prose; `config.yml`: `Theorem Discussions` -> `Modu Discussions`, URL `https://github.com/Jeonhae/Modu/discussions`.

`docs/reader.md`: rewrite user-visible `Theorem Lens` -> `Modu Lens`; update product references/links to Modu/`Jeonhae/Modu`; preserve internal identifiers like `theorem-reader-stage-transform`, `theorem-comic-strip`, `__theorem_selection_attached`.

`docs/settings.md`: update log path `%LOCALAPPDATA%\io.github.jeonhae.modu\logs`, `theorem.log` -> `modu.log`, `theorem-logs-<date>.zip` -> `modu-logs-<date>.zip`, `theorem-YYYY-MM-DD.theorem-backup` -> `modu-YYYY-MM-DD.theorem-backup`; remove Check for Updates/Support Theorem (Buy Me Momo)/update-control sections; note update checks and upstream announcements are disabled; preserve inherited Android/mobile/Flatpak/Linux/macOS notes only with an explicit `(inherited upstream/out-of-scope)` marker, including Android `Downloads/Theorem`.

`ui-gallery.html` title -> `Modu UI gallery (dev only)`.

`index.html`:
- title/meta `Theorem` -> `Modu`;
- canonical/og:url/JSON-LD url -> `https://github.com/Jeonhae/Modu`;
- JSON-LD `"name": "Modu"`, `"operatingSystem": "Windows"`;
- all meta keywords/application-name/apple-title/og/twitter titles -> Modu;
- inline splash text `Theorem` -> `Modu · 墨读`, and replace old inline SVG emblem with generated Modu image or remove old mark; keep favicon references matching generated assets;
- remove/avoid stale `favicon.svg` reference if not already removed in Task 2.

`CHANGELOG.md`: add at the top under unreleased/all-changes a bullet:
```markdown
### Changed
- Rebrand the Windows fork as Modu (墨读): new `io.github.jeonhae.modu` identity/data namespace, Modu icon set, Modu-visible UI/CLI/docs, no upstream updater/support/announcements, and Modu vault/backup naming with old Theorem data untouched.
```

- [ ] **Step 3: Update README/index/docs tests**

Run:

```powershell
pnpm test tests/css-and-startup-rules.test.ts tests/ui-gallery.test.tsx
```

Update assertions expecting old `README`/`index.html`/`ui-gallery` copy where needed. Search active docs to confirm exceptions only:

```powershell
rg -n "fundaments-work/(Theorem|theorem)|theorem\.fundaments\.work|read\.fundaments\.work|buymemomo|announcements\.fundaments\.work" README.md CONTRIBUTING.md SECURITY.md docs/reader.md docs/settings.md index.html ui-gallery.html .github/ISSUE_TEMPLATE .github/FUNDING.yml
```

Expected: no matches.

- [ ] **Step 4: Commit**

```powershell
git add package.json src-tauri/Cargo.toml src-tauri/tauri.conf.json src-tauri/crates/theorem-core/Cargo.toml src-tauri/crates/theorem-sync-core/Cargo.toml index.html README.md CONTRIBUTING.md SECURITY.md .github/ISSUE_TEMPLATE docs/reader.md docs/settings.md ui-gallery.html CHANGELOG.md src/features/reader/components/FootnotePopover.tsx
git commit -s -m "docs(modu): update metadata, Windows docs, and GitHub-facing files" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 8: Internal compatibility checks, full gates, and Windows build

**Files:**
- Verify all; add/fix any remaining tests discovered by gates.

- [ ] **Step 1: Verify preserved internal contracts and active-doc leftovers**

Run searches and inspect results; fix only real leftover active-visible strings or stray old identities, not intentional exceptions:

```powershell
rg -n "work\.fundamentals\.theorem" src src-tauri/tests src-tauri/src README.md CONTRIBUTING.md SECURITY.md docs/reader.md docs/settings.md --glob '!**/cli_install.rs' --glob '!src-tauri/src/cli_install.rs'
rg -n "theorem-app\.lock|theorem\.db|THEOREM_|theorem://open-files|theorem-stardict|theorem-tts-cache|theorem-loader-spin|theorem-comic-strip|__theorem_selection_attached" src src-tauri/src | Select-Object -First 80
```

Keep intentional old names (`theorem.db`, `.theorem-backup`, `theorem-app.lock`, `THEOREM_*`, legacy `zustand:theorem-*`, `theorem-cover`, Android plugin IDs, `#theorem_*`, `theorem` CLI command, `theorem` CLI version JSON name).

- [ ] **Step 2: Run full backend and frontend gates**

From repo root:

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
```

From `src-tauri/`:

```powershell
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```

Expected: all pass. Fix real failures; never weaken/delete unrelated assertions.

- [ ] **Step 3: Build Windows app locally and verify packaging outputs**

Run from repo root:

```powershell
pnpm tauri build
```

Verify generated Windows bundles/executable and metadata:

```powershell
Get-ChildItem src-tauri\target\release\bundle\msi, src-tauri\target\release\bundle\nsis | Select-Object FullName
Test-Path src-tauri\target\release\Modu.exe
node -e "const c=require('./src-tauri/tauri.conf.json'); console.log(c.productName, c.mainBinaryName, c.version, c.bundle.createUpdaterArtifacts, c.bundle.windows.wix.upgradeCode); if(c.productName!=='Modu'||c.mainBinaryName!=='Modu'||c.version!=='1.6.2'||c.bundle.createUpdaterArtifacts!==false) process.exit(1)"
```

Verify installed/bundled `Modu.exe` CLI fast path (run from the built binary or installed path):

```powershell
& 'src-tauri\target\release\Modu.exe' version
& 'src-tauri\target\release\Modu.exe' --help
```

Expected: version/help work with `theorem` CLI usage/name compatibility and no updater artifacts/signatures are produced. Verify MSI upgrade code remains `33ce22ab-c056-58c0-99c4-d51feb817236` across a second rebuild.

- [ ] **Step 4: Run dev smoke**

```powershell
pnpm dev:tauri
```

Confirm the main window launches with `Modu` title and no crash from `mainBinaryName`; close only the process you started.

- [ ] **Step 5: Commit any gate/build fixes**

Commit any code/test fixes from this task separately with focused messages; do not commit build artifacts or unrelated files.

## Task 9: Real Windows WebView2, installer, and coexistence verification

**Files:** Verification notes only (record results in the final implementation report; no source changes unless a verified bug requires a focused fix and commit).

- [ ] **Step 1: Verify fresh data/local namespace isolation**

Install/inspect both MSI and NSIS outputs. Launch Modu and verify:
- `%APPDATA%\io.github.jeonhae.modu` is created/used;
- `%LOCALAPPDATA%\io.github.jeonhae.modu\EBWebView` and `\logs` are fresh;
- old `%APPDATA%\work.fundamentals.theorem` and `%LOCALAPPDATA%\work.fundamentals.theorem` remain unmodified;
- first launch does not load old localStorage/IndexedDB/session/window state/logs.

- [ ] **Step 2: Verify UI, links, removals, and secondary outputs**

Confirm:
- window/taskbar/tray/shortcut/installer icons use Modu; tray menu/tooltip show Modu;
- Splash/Onboarding/About/Settings show Modu / `Modu · 墨读`;
- Settings About links open `https://github.com/Jeonhae/Modu`, `/releases`, `/issues`;
- no Support Theorem/Buy Me Momo prompt/action, no upstream announcements (including cached), no update-check UI/network calls;
- CLI ASCII banner/help/error/OPDS/pairing/migration/installer description strings show Modu;
- `modu.log`, `modu-logs-*.zip`, Knap tags `modu`, default catalog title `Fundaments Library`, external `Theorem Neural Voice` label;
- User-Agent/product token uses `Modu/` and `github.com/Jeonhae/Modu`.

- [ ] **Step 3: Verify CLI, vault/backup, and coexistence**

- Run installed `Modu.exe` CLI read-only commands and confirm it resolves `%APPDATA%\io.github.jeonhae.modu`; compare with dev `theorem` CLI;
- Create backup via save dialog and confirm default name `modu-YYYY-MM-DD.theorem-backup`; restore a backup without touching old data;
- Run vault export to a temp vault containing an existing `Theorem/` folder; verify new export writes `Modu/` with `modu-*` frontmatter/tags/manifest and old `Theorem/` files remain byte-identical;
- Install Theorem + Modu side by side; verify independent Start Menu entries/install dirs/uninstall entries and data directories; record which app owns file associations after last install and that uninstalling one does not remove the other;
- Verify GitHub-facing docs: README Windows-only positioning/independent fork disclaimer/trademark notice/`cd Modu`/no old screenshots/docs/user links; issue templates use Modu log paths and Windows MSI/NSIS options; CONTRIBUTING/SECURITY links; `LICENSE`/`TRADEMARKS.md` unchanged; `docs/user/`, `Screenshots/`, `docs/screenshots/`, `CODE_OF_CONDUCT.md`, `context.md`, root `design.md`, `AGENTS.md`, release workflows/actions, and Linux-only `cli_install.rs` remain untouched.

- [ ] **Step 4: Record unverified items honestly**

Explicitly report what was not run/verified on Windows: non-Windows installers, actual E2E execution (Linux harness; only reference sync done), and any visual limitation at tiny icon sizes. Do not claim them passed.

## Plan Self-Review Notes

- Spec coverage: all OpenSpec `modu-identity` requirements and tasks 1–6 map to Tasks 1–9 above (identity/data, icons/brand assets, visible copy/metadata/docs, updater/support/announcements/links, vault/backup/e2e, gates/build/WebView2 verification).
- Placeholder scan: none; all changed files, literal replacements, commands, and expected outcomes are listed.
- Type/name consistency: `ModuLogo` is the only new component name; preserved names (`theorem` CLI/version JSON, `theorem.db`, `.theorem-backup`, `theorem-*` storage/env/DOM/CSS, `Theorem Neural Voice`, `Fundaments Library`) are called out consistently.
