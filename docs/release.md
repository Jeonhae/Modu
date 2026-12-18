# Release

## Versioning & Stability Convention

- **Stable Releases**: Only `X.Y.0` versions (e.g. `1.0.0`, `1.1.0`, `1.2.0`, `1.3.0`, `1.4.0`, `1.5.0`) are designated as **stable** production releases.
- **Beta / Pre-releases**: All minor/patch versions (`X.Y.Z` where `Z > 0`, e.g. `1.5.1`, `1.5.2`, `1.5.3`, etc.) are designated as **beta / pre-release** versions.
- Whenever releasing or editing any `X.Y.Z` (`Z > 0`) tag on GitHub, always ensure it is marked as a pre-release:
  ```bash
  gh release edit v<version> --prerelease
  ```

## Scope and verified target

The current verified build target for Modu is a **local Windows build** (`pnpm build`,
`pnpm tauri build`; `pnpm foliate:check` is also required when changing the reader
runtime and runs on Windows via Git Bash). Linux, macOS and Android release jobs,
packaging and native E2E remain inherited upstream work and are **out of scope /
unverified** for this fork.

Modu signing keys and release secrets are **not configured yet**. Local Windows builds
are unsigned, the in-app updater is removed, and no `.sig` signatures, `latest.json`
manifest or landing-page deploy hook are produced. The release workflow's Android job
still validates signing secrets (`Validate Android signing secrets` exits 1 when they
are missing), and `publish-release` requires `build-android.result == 'success'` along
with every other platform build; **tag-triggered publishing is therefore blocked until
signing secrets are configured or the workflow is adjusted**. Never read, share or
commit real keys or secrets.

## Before tagging a release

1. **Merge branches into `main` first**:
   Always merge feature/fix branches into `main` before tagging. Releases and documentation builds depend on commits being present on the `main` branch.

2. **Run full local quality gates**: every step of [Quality Gates](../AGENTS.md#quality-gates-before-every-commit) applies to the Windows target, including `pnpm foliate:check` for reader-runtime changes (run it with Git Bash on Windows). Genuinely platform-specific gates (`pnpm e2e`, Android clippy/NDK checks) are inherited upstream/out-of-scope and unverified on Windows.

3. **Bump version in all 5 files**:
   - `package.json` — `version` field
   - `src-tauri/Cargo.toml` — `version` field
   - `src-tauri/tauri.conf.json` — `version` field
   - `src-tauri/crates/modu-sync-core/Cargo.toml` — `version` field
   - `src-tauri/crates/modu-core/Cargo.toml` — `version` field

4. **Update `CHANGELOG.md`** with the new version, release date, and detailed change entries.

5. **Regenerate icons** from `src-tauri/app-icon.png` (the source used by CI):
   ```bash
   pnpm tauri icon src-tauri/app-icon.png
   ```

6. **Landing page notification**: the former `notify-landing` workflow/action and `CLOUDFLARE_DEPLOY_HOOK_URL` hook were removed. Modu does not trigger a landing rebuild from releases; update the landing page manually if needed.

7. **Tag and push**:
   ```bash
   git tag v<version>
   git push origin v<version>
   ```
   CI (`release.yml`) triggers on tags matching `v[0-9]+.*` and builds the workflow's platform targets. Modu signing is not configured yet: the Android job's `Validate Android signing secrets` step exits 1 without secrets, and `publish-release` requires `build-android.result == 'success'` along with the other platform jobs, so tag-triggered publishing is currently blocked until signing secrets are configured or the workflow is adjusted. Windows installers are unsigned; no updater artifacts are produced.
   If the release is a minor/patch version (`X.Y.Z` where `Z > 0`), mark it as a pre-release in GitHub:
   ```bash
   gh release edit v<version> --prerelease
   ```

## Release CI troubleshooting

**Current signing status blocks publishing.** The Android job runs `Validate Android
signing secrets` and exits 1 when `ANDROID_KEY_BASE64` (or `ANDROID_KEYSTORE_BASE64`),
`ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` are not configured. `publish-release`
requires `needs.build-android.result == 'success'` together with the other platform
jobs, so a tag push currently cannot publish a release until Android signing secrets
are configured or the workflow is adjusted. Do not assume a tag produces a published
unsigned release. This matches the signing-status note in
[SIGNING-KEYS.md](SIGNING-KEYS.md).

For a new release, the workflow creates a draft and publishes that draft by its
release ID after the platform jobs succeed. It refuses to start if any published
release or draft already uses the tag. A failed run can therefore leave a draft
that blocks a fresh run: inspect the draft and run history, preserve any needed
assets, and agree on a recovery procedure before deleting or modifying anything.
Do not rerun against a published tag to replace assets: `publish-release` verifies
uploaded platform assets (`assertReleaseAssets`) before clearing draft status, and
no `.sig` files or `latest.json` updater manifest are built or accepted. Manual asset
replacement outside the workflow lacks an automated recovery flow.
Tag-triggered workflows run the workflow definition at the tagged revision. Old
tags do not acquire this guard merely because it is added to `main`; do not push
or rerun an old tag as a recovery shortcut. A manual dispatch must use a reviewed
workflow revision that includes the guard.

The 1.6.1 rebuild exposed why this matters: the public desktop assets are older
than the tagged fix even though the rebuild reported success. Do not assume that
the public assets match the tag, or that a deleted draft can be recovered. Keep
the existing release untouched until a replacement is separately approved.

**Android builds fail intermittently with a Maven Central `403`** (seen on 1.5.9):
```
Could not GET 'https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/...'
Received status code 403 from server: Forbidden
> A problem occurred configuring project ':buildSrc'
```
This is Gradle failing to download the Kotlin plugin — a network/upstream issue, **not** a code defect. Re-run the failed job and it will pass:
```bash
gh run rerun <run-id> --failed
```
Do not "fix" this in the Rust code. To confirm the Rust side is genuinely healthy for Android before re-running:
```bash
cd src-tauri && cargo clippy --target aarch64-linux-android
```
Notes for debugging: Android logs are only downloadable **after** the whole run completes (`gh run view --job <id> --log-failed`), and the real Gradle cause sits *above* the verbose `Io(...)` wrapper error — search the log for `What went wrong`. Job IDs via `gh run view <run-id> --json jobs --jq '.jobs[].databaseId'`. Android takes ~20 min; Windows is usually the long pole.

## Android adaptive icon

The Android icon files in `src-tauri/gen/android/` are normally
auto-generated by `tauri android init` with Tauri defaults and then
ignored by `.gitignore`. Our customizations to these files must be
committed via the gitignore exceptions at `.gitignore:46-57`.

After running `tauri android init --ci`, CI regenerates these files
from the template. The `pnpm tauri icon src-tauri/app-icon.png` command
regenerates platform PNGs but does NOT regenerate the vector drawables
in `drawable-v24/`. These XML files are our permanent customization.


## Screenshot assets

The old root and docs screenshot directories and their `fundaments-agent-harness`
capture workflow were removed for the Modu rebrand. No screenshot placement guide
or manifest is kept in the repository; refresh screenshots manually if needed
before a future publication.

## Workflow selection and shared builds

Automatic CI runs on pushes and pull requests to `main`; manual CI remains
available for maintainer-designated release branches before integration. The
maintainer approved retiring `1.6.1`; the release tag remains. The rebuilt
desktop assets were not confirmed on the public release. Dependabot version PRs now target `main`. Publishing
still requires the maintainer’s approval of the release/tag step.

`scripts/ci-changes.sh` selects web, Rust, Android and workflow checks by changed paths.
A main push compares against the last successful main CI run rather than the
immediately preceding commit: cancelling an older run cannot drop its unchecked
changes. PRs compare against their base; manual runs, an unavailable baseline or
an API failure select every gate. Documentation-only changes skip build jobs.
Run `node --test scripts/ci-changes.test.mjs scripts/ci-result.test.cjs scripts/release-tag.test.mjs scripts/release-target.test.cjs scripts/check-release-assets.test.mjs e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs` to verify
selection, required-check results, existing release detection, unavailable
baselines, release-tag checkout, prerelease classification and request timeouts.
A selected workflow-check job runs these selection tests and pinned actionlint
and ShellCheck when workflows, local actions or the selector change.
Local actionlint validation must have ShellCheck on PATH (or pass its path with
`-shellcheck`) to match the hosted check. Validate locally with
`actionlint` (v1.7.12) or `go run github.com/rhysd/actionlint/cmd/actionlint@v1.7.12`.

The web job uploads one verified `dist` artifact. The Rust job restores it for
all-feature linting without building a runnable E2E executable. Windows import
regressions restore the same artifact and install frozen frontend dependencies:
Tauri bundles PDF.js resources directly from `node_modules` even for Rust unit
tests, so restoring `dist` alone is insufficient. The Rust formatting step uses
Cargo's `--check` option, matching the local gate and including path dependencies.
GitHub has no
native E2E job, nightly schedule or manual E2E mode. Frontend-only changes do
not trigger native E2E builds. Fast Node helper tests still protect workflow
selection and the local E2E tooling. Run the complete native suite locally on
the exact release commit before tagging; see `docs/testing-e2e.md`.

Windows test executables need the Common Controls v6 activation manifest before
the loader can resolve Tauri's native dialog imports. In the locked dependency
chain, `tauri-build` 2.7.2 calls `tauri-winres` 0.3.6's `compile()`, which calls
`embed-resource` 3.0.11's `compile()`. When a crate has an application binary,
that function emits `cargo:rustc-link-arg-bins`, excluding the library unit-test
harness. The resulting test executable exits with `0xc0000139` before running
tests. `src-tauri/build.rs` therefore disables only Tauri's own manifest resource
and passes `/MANIFEST:EMBED` and `/MANIFESTINPUT` to every artifact in Windows
MSVC builds (the shipped Windows toolchain).
`src-tauri/windows-app-manifest.xml` preserves Tauri's default Common Controls
dependency; icons and version resources still come from Tauri. This follows the
[Tauri maintainer's workaround](https://github.com/tauri-apps/tauri/issues/13419).
The hosted native import tests verify executable startup and queue/ingestion/
archive behavior; Linux gates cannot validate the Windows loader.

The release workflow shares frontend preparation and restoration actions.
There is no release dry-run workflow.
One Linux job checks the Foliate runtime, builds/verifies the frontend, generates
platform icons, and uploads both. All native platform jobs restore that artifact
and use `src-tauri/tauri.ci.conf.json` to bypass the already completed frontend
hook. Normal local builds retain `pnpm build`. Native jobs install frozen
frontend dependencies for the Tauri CLI and bundled resources. Release jobs do
not restore or save Cargo/pnpm caches: release builds use fresh dependencies
and do not populate the default branch cache with a dispatched tag checkout.
Routine CI retains its caches. This follows the
[CodeQL cache-poisoning guidance](https://codeql.github.com/codeql-query-help/actions/actions-cache-poisoning-direct-cache/).
The Vite production build has no target-platform conditional, so these assets
are shared across platforms.

Release runs resolve the requested tag to an immutable commit, use
that revision for release notes and every platform build, and serialize attempts
for the same tag without cancelling builds/uploads. Only `X.Y.0` without a
suffix is stable; all patch releases are prereleases. A requested tag must resolve
to a commit already on `origin/main` before any tagged source is built. Each
desktop build disables parallel per-job updater uploads
(`uploadUpdaterJson: false`) and checks every installer pattern through
`scripts/check-release-assets.sh`; no `.sig` signatures are expected, and the
Android job verifies all split APKs and `.aab` through `assertAndroidReleaseFiles`.
Before clearing draft status (once all platform jobs, including Android signing,
succeed), `publish-release` verifies the live GitHub Release asset set
(`assertReleaseAssets`) and publishes by `release_id`; there is no `latest.json`
manifest. Patterns stay literal until expansion inside the bundle
directory, so unmatched patterns cannot silently disappear. There is no separate
dry-run workflow. The shared-action workflows
must exist at the selected tag; tags predating these actions need their original
workflow. No workflow optimization itself grants permission to tag or publish.

CodeQL keeps its weekly/manual scans and dependency/workflow-triggered main
scans. It analyzes JavaScript/TypeScript, Rust, Actions, the Homebrew Ruby
formula and our Android Kotlin plugins; the empty Python analysis job is removed.
The Java/Kotlin job compiles the two maintained plugin libraries with the Tauri
Android API selected by `Cargo.lock`. Its isolated Gradle project lives in
`.github/codeql/android`; it has no Rust, APK, signing or instrumentation tasks.
This scan covers plugin code, not the generated Android application scaffolding.
Kotlin needs compilation for CodeQL analysis ([GitHub build modes](https://docs.github.com/en/code-security/concepts/code-scanning/codeql/codeql-for-compiled-languages)).
To reproduce locally, resolve the API path with the workflow's `cargo metadata`
command, then run its Gradle compilation command from `.github/codeql/android`
with Java 17, Gradle 8.14.3 and Android SDK 36. Use a clean checkout without
signing configuration. The reminder receiver regression tests run with
`gradle :folder:testDebugUnitTest` from the same project. They exercise the real
receiver method with mocked Android boundaries, checking every allowed action
and rejecting missing, unknown and lookalike actions before any context access.

## Documentation and landing notifications

The upstream `notify-landing` workflow and shared action were removed. Releases and documentation pushes no longer notify or rebuild the landing page or studio docs; there is no automated cross-repo notification hook.

## Ubuntu GStreamer build dependencies

CI, CodeQL and release builds explicitly request `libunwind-dev` alongside
`libgstreamer1.0-dev`. GitHub runners can ship an LLVM-specific libunwind
development package that conflicts with the system package; requesting the
system package directly lets APT resolve that replacement instead of reporting
an unsatisfied transitive dependency. Keep this selection in all three workflows.
See the [runner-image diagnosis](https://github.com/actions/runner-images/issues/9546).
