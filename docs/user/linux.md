# Modu on Linux: an Offline EPUB and PDF Reader

Modu is currently verified on Windows only; Linux packaging is inherited upstream/out-of-scope and unverified for this fork.

This page preserves the historical upstream v1.5.9 measurements (checked against that release's source code, release files and unpacked `.deb` package) and maps the old upstream names to current Modu naming/layout for reference. The upstream v1.5.9 build used the old upstream package/file names and `work.fundamentals.theorem` data directory; those artifacts were not Modu releases. For current install steps see [Install Modu](install.md).

## Which Linux packages does the release contain?

The historical upstream v1.5.9 release measured two Linux files for 64-bit x86 (amd64). Current Modu naming uses the Modu prefix:

| Current Modu naming | Use it for |
| :--- | :--- |
| `Modu_<version>_amd64.deb` | Debian, Ubuntu and derivatives |
| `Modu_<version>_amd64.AppImage` | Any other distribution |

No `.sig` signature files are published and Modu has no in-app updater. There is no `.rpm`, no Flatpak, no Snap and no ARM (arm64) Linux build. Fedora, openSUSE and RHEL users take the AppImage. The `docs/PKGBUILD` file in the source repository is a template for an Arch package, not a published package, so do not expect `modu` to be available from the AUR or any distribution repository.

## What does Modu need on Linux?

The `.deb` package declares three dependencies: `libayatana-appindicator3-1`, `libwebkit2gtk-4.1-0` and `libgtk-3-0`. The program is also linked against ALSA (`libasound.so.2`), which the neural voice and audiobook player use for sound. On other distributions, install the equivalents of WebKitGTK 4.1, GTK 3 and the Ayatana app-indicator library before you run the AppImage.

The historical upstream v1.5.9 release was built on Ubuntu 24.04. The program in the `.deb` needs glibc 2.39 or newer. That matches Ubuntu 24.04 and recent Fedora and Arch, but it is newer than Ubuntu 22.04 (glibc 2.35) and Debian 12 (glibc 2.36), where the program is expected to refuse to start with a "GLIBC_2.39 not found" error. This was read from the symbols in the unpacked `.deb` binary. The AppImage was not unpacked, so check it on your system.

For read-aloud with your system voice you also need speech-dispatcher, which provides the `spd-say` command. See [What works offline](#what-works-offline).

Books with their own synced narration (read along, added in versions after the upstream v1.5.9 measurement) play it through GStreamer, which WebKitGTK uses for audio. Narration recorded as AAC in an MP4 file, as in the Moby-Dick sample from IDPF's EPUB 3 samples, needs the MP4 demuxer from gst-plugins-good and an AAC decoder, such as the one in gst-libav. On Arch these are the `gst-plugins-good` and `gst-libav` packages. This was checked on Arch, in the app and by disabling each plugin in GStreamer. On Debian and Ubuntu the matching packages should be `gstreamer1.0-plugins-good` and `gstreamer1.0-libav`, but that was not tested. Other audio formats were not checked.

Attached audiobooks also use GStreamer on Linux, so their file format needs a
corresponding GStreamer decoder. The player reads the selected file directly
and does not copy the whole recording into app memory.

## How do I install it with the script?

1. Open a terminal and run:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/Jeonhae/Modu/main/scripts/install-linux.sh | bash -s -- --version <version>
   ```

2. If the script reports `Missing required command`, install `curl` and `bsdtar`. The script always needs `bsdtar`, even for a `.deb`. On Debian and Ubuntu it comes from the `libarchive-tools` package. It also needs `jq` unless you pass `--version`.
3. Start Modu from your application menu, or run `modu`.

Pass `--version <version>` to pick a release. Without it, the script installs the newest non-beta release. At the historical upstream v1.5.9 measurement, every upstream release from v1.5.1 to v1.5.9 was marked as a pre-release on GitHub, so the newest non-beta release was v1.5.0; use `--beta` to take the newest pre-release. Current Modu release channels are defined by the Modu repository.

| Option | What it does |
| :--- | :--- |
| `--version VERSION` | Install that version |
| `--beta` (or `--prerelease`) | Use the newest pre-release |
| `--bundle deb` or `--bundle appimage` | Force a package format. The script also accepts `rpm`, but no `.rpm` is published, so that download fails |
| `--print-latest` | Print the latest version number and stop (needs `jq`) |
| `-h`, `--help` | Show the usage text |

Current naming (mapped from the upstream v1.5.9 behavior): the script picks `deb` when `apt` or `dpkg` exists and `appimage` otherwise. It stops any running `modu` process first. For a `.deb` it runs `sudo apt install -y --reinstall` on the file. For an AppImage it needs no root access:

- the AppImage goes to `~/.local/lib/modu/Modu.AppImage`
- a `modu` link goes to `~/.local/bin/modu`
- a launcher goes to `~/.local/share/applications/modu.desktop`
- the icon goes to `~/.local/share/icons/hicolor/128x128/apps/modu.png`

The script maps `aarch64` to `arm64` and then downloads an `arm64` file that the release does not contain, so it fails with a download error on ARM machines.

## How do I install it by hand?

1. Download a package from the current [releases page](https://github.com/Jeonhae/Modu/releases) (the historical upstream v1.5.9 assets were not Modu releases and used old upstream naming).
2. For the `.deb`, run `sudo apt install ./Modu_<version>_amd64.deb`. The package puts the program at `/usr/bin/modu`, so the `modu` command works at once.
3. For the AppImage, run `chmod +x Modu_<version>_amd64.AppImage` and then start it. To get a menu entry and the `modu` command, use the install script instead, or see [command-line.md](command-line.md#how-do-i-put-modu-on-my-path).

The `.deb` and the AppImage installed by the script register Modu as a viewer for EPUB, MOBI, AZW, AZW3, FB2, CBZ, CBR and PDF files, so your file manager can offer to open a book with it.

## Where does Modu keep my data?

Everything lives in one current Modu folder:

```
~/.local/share/io.github.jeonhae.modu/
```

If you set `XDG_DATA_HOME`, the folder is under that location instead. These items were measured when the historical upstream v1.5.9 program imported a book; names below use the current Modu layout (the upstream build used the old data folder and database filename, which Modu leaves untouched):

| Item | What it holds |
| :--- | :--- |
| `modu.db` (plus `-wal` and `-shm` files) | The library, shelves, highlights, notes, settings and reading statistics (a SQLite database) |
| `book-cache/` | The copies of your books that Modu keeps |
| `iroh-key` | The identity key for [device sync](device-sync.md), created when sync starts |
| `dictionaries/` | Offline dictionaries you installed. See [Dictionary and vocabulary](dictionary.md) |
| `tts/` | The neural voice files, if you downloaded them. See [Listening](listening.md) |

Your original book files are not touched, and Modu does not need them after import. The Markdown notes exported for Obsidian or Logseq go to the folder you chose, not to this one. See [Markdown export](vault-sync.md).

## What works offline?

Once a book is in your library, reading needs no network. Searching inside a book, highlights, notes, bookmarks, shelves and reading statistics all work without it. The program contains the PDF engine and its fonts, so PDFs open offline too.

- **Dictionaries.** The online fallback needs a connection. After you download or import an offline dictionary, lookups run from disk. Downloading the English Wiktionary dictionary is the step that needs the network.
- **Read-aloud with your system voice.** Modu runs `spd-say` from speech-dispatcher. If the command is missing, nothing is spoken. Install speech-dispatcher and a speech engine, such as espeak-ng.
- **Neural voice.** The neural voice is supported on Linux x86-64. It needs a one-time download of about 400 MB from Settings, General, Neural Voice. After that it works offline. On Linux on ARM the neural voice is not available. See [Listening](listening.md).

These need a connection: Discover, feeds, catalogs, the online dictionary, and downloads of dictionaries and the neural voice. Modu has no in-app update checks. [Device sync](device-sync.md) works on the same network or through an encrypted relay.

## Does Modu work on Wayland, and what about graphics?

The source has no Wayland-specific code. At start-up on Linux, Modu sets two options for the WebKitGTK web view, unless you set them yourself: `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `GDK_DEBUG=gl-no-fractional`. They avoid common rendering problems with some graphics drivers. Hardware compositing stays on. To turn both workarounds off, start Modu with `MODU_WEBKIT_WORKAROUNDS=0`. If your setup needs compositing off, set `WEBKIT_DISABLE_COMPOSITING_MODE=1` before you start it; a comment in the source names that variable. These settings apply to the app window only, not to terminal commands.

## How do I update Modu?

Modu has no in-app updater or update check. Download the new package from the releases page and install it manually:

1. Open Settings, select Help, and click Download Latest Release to reach the releases page.
2. Run the install script again with the version you want. It stops Modu, replaces the files and keeps your data.
3. Or use `sudo apt install ./<new file>.deb` for a `.deb`, or replace the AppImage file.

Release builds are unsigned (`signing` is not configured yet).

## How do I move my library to another computer?

1. Close Modu on both computers.
2. Install the same Modu version on the new computer and start it once, then close it.
3. Copy the whole `io.github.jeonhae.modu` folder from the old computer into `~/.local/share/` on the new one, replacing the new folder.
4. Start Modu. Your books, highlights and settings should appear.

This was not tested end to end. The folder includes `iroh-key`, the sync identity, so if you use device sync, do not run the old and new copies side by side with the same key. For supported ways to share a library, pair the two computers with [device sync](device-sync.md), or create a backup file and restore it on the new computer. See [Settings and shortcuts](settings-and-shortcuts.md#back-up-your-library).

## How do I uninstall it?

1. Close Modu.
2. For the `.deb`, run `sudo apt remove modu`.
3. For the AppImage install, delete `~/.local/lib/modu`, `~/.local/bin/modu`, `~/.local/share/applications/modu.desktop` and the icon `~/.local/share/icons/hicolor/128x128/apps/modu.png`.
4. To delete your library as well, remove `~/.local/share/io.github.jeonhae.modu`. This cannot be undone. Export anything you need first.

## Troubleshooting

- **The script fails at once with a missing command.** Install `curl`, `bsdtar` and `jq`.
- **The script cannot download a file.** The release has no `.rpm` and no ARM Linux file. Use `--bundle appimage` on an RPM-based system, and use an x86-64 computer.
- **The program stops with "GLIBC_2.39 not found".** Your distribution is older than the build. Upgrade it.
- **The window is blank or flickers.** The default workarounds above are already on. Try `WEBKIT_DISABLE_COMPOSITING_MODE=1 modu`.
- **Nothing is spoken.** Install speech-dispatcher so that `spd-say` works. See [Troubleshooting](troubleshooting.md#speech-and-audiobooks).
- **The `modu` command is not found.** For an AppImage install, add `~/.local/bin` to your `PATH`.
- **You want logs.** Start Modu from a terminal. It writes messages to standard output and standard error.

## Sources

- Historical upstream v1.5.9 source code, release files and `.deb` package (old upstream naming and data folder; not a Modu release), used for the Linux measurements on this page.
- Current Modu install script in this repository: `scripts/install-linux.sh` (inherited upstream/out-of-scope on Linux).

Last checked: October 2026 (historical upstream v1.5.9 measurements; Modu naming mapped for this fork).
