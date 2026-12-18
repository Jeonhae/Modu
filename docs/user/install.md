# Install Modu

Download Modu for Windows from the GitHub releases page and install the `.exe` or `.msi` package. Modu currently ships and is verified on Windows only; Linux, macOS and Android sections are inherited upstream/out-of-scope for this fork.

Every build is listed on the [releases page](https://github.com/Jeonhae/Modu/releases). Pick the file for your system from the table below.

| System | File to download |
| :--- | :--- |
| Windows (64-bit) | `Modu_<version>_x64-setup.exe` or `Modu_<version>_x64_en-US.msi` |
| Linux, Debian and Ubuntu (inherited upstream/out-of-scope) | `Modu_<version>_amd64.deb` |
| Linux, any distribution (inherited upstream/out-of-scope) | `Modu_<version>_amd64.AppImage` |
| macOS, Apple Silicon (inherited upstream/out-of-scope) | `Modu_<version>_aarch64.dmg` |
| macOS, Intel (inherited upstream/out-of-scope) | `Modu_<version>_x64.dmg` |
| Android, most phones (inherited upstream/out-of-scope) | `app-arm64-release.apk` |

The release page also lists older 32-bit Android and x86/x86_64 emulator builds. Modu currently ships unsigned installers; signing is not configured yet.

## Install on Windows

1. Download the `.exe` setup file from the release page. From 1.6.0 there is also an `.msi` package, for IT departments that deploy with Group Policy, Intune or `msiexec`. Install one or the other, not both.
2. Run it and follow the installer. If Windows shows a SmartScreen warning for an unsigned build, confirm that you downloaded it from the official releases page.
3. Start Modu from the Start menu.

## Install on macOS

Inherited upstream/out-of-scope and unverified for this Windows-focused fork.

1. Download the `.dmg` that matches your Mac. Choose `aarch64` for Apple Silicon (M1 and later) or `x64` for Intel.
2. Open the `.dmg` and drag Modu to the Applications folder.
3. Start Modu from Applications.

Release builds are not signed with an Apple developer certificate in this fork; macOS may warn about an unidentified developer the first time you open the app. If that happens, open System Settings, go to Privacy and Security, and allow the app to open.

## Install on Linux (inherited upstream/out-of-scope)

### With the install script

Run this command in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/Jeonhae/Modu/main/scripts/install-linux.sh | bash
```

The script downloads the latest stable release and installs it (see [Stable and beta releases](#stable-and-beta-releases): right now that is not necessarily the newest version). It uses the `.deb` package when `apt` or `dpkg` is available, and asks for root access through `sudo`. On other distributions it installs the AppImage under `~/.local/lib/modu` and puts a `modu` launcher in `~/.local/bin`. Make sure `~/.local/bin` is on your `PATH`.

These options go after `bash -s --`:

| Option | What it does |
| :--- | :--- |
| `--version <version>` | Install one specific version |
| `--beta` | Install the newest beta (pre-release) instead of the newest stable release |
| `--bundle deb` or `--bundle appimage` | Force a package format |
| `--print-latest` | Print the latest version number and stop |

For example, to install the newest beta:

```bash
curl -fsSL https://raw.githubusercontent.com/Jeonhae/Modu/main/scripts/install-linux.sh | bash -s -- --beta
```

Only `.deb` and `.AppImage` files are published; there are no `.rpm` files or `.sig` signatures. Fedora, RHEL and openSUSE users get the AppImage.

### Manually

- For a `.deb`, run `sudo apt install ./Modu_<version>_amd64.deb`.
- For an AppImage, make the file executable with `chmod +x Modu_<version>_amd64.AppImage` and run it.

The published Linux builds are for 64-bit x86 (amd64). See [Modu on Linux](linux.md) for the historical v1.5.9 details and data folder layout.

## Install on Android (inherited upstream/out-of-scope)

Modu for Android is distributed as an APK file on the release page. It is not in an app store.

1. On your phone, open the release page and download `app-arm64-release.apk`. Use `app-arm-release.apk` only if your phone is a 32-bit device.
2. Open the downloaded file. Android may ask you to allow installs from your browser or file manager. Allow it for this install.
3. Tap Install, then open Modu.

Modu for Android needs Android 7.0 (API level 24) or newer. Android updates are manual: download and install the newer APK over the old one.

## Stable and beta releases

Versions that end in `.0`, such as 1.5.0, are stable releases. Other versions, such as 1.5.9 or 1.6.2, are published as betas (pre-releases). The Linux install script installs the latest stable release unless you pass `--beta`.

As of October 2026 every release after 1.5.0 has been published as a beta, so the latest stable release is 1.5.0 and the plain install command installs 1.5.0. To get the newest version, pass `--beta` or an explicit `--version`. Once a stable release is published, the plain command installs that one.

## Update Modu

Modu has no in-app updater or update check. Download the newer release manually from the [releases page](https://github.com/Jeonhae/Modu/releases) and install it over the old version; Settings → Help has a Download Latest Release link that opens the releases page.

- **Windows:** run the newer `.exe` or `.msi` installer over the existing install.
- **Android (inherited upstream/out-of-scope):** download and install the newer APK over the old one.
- **Linux (inherited upstream/out-of-scope):** run the install script again with the version you want, or install the newer `.deb`/AppImage manually.

## Next step

Continue with [Getting started](getting-started.md).
