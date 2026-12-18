# Modu User Guide

Modu is a free, local-first reader for ebooks, PDFs, comics and RSS feeds that exports your highlights to Markdown. Modu currently ships and is verified on Windows; Linux, macOS and Android are inherited upstream/out-of-scope for this fork.

Download Modu from [github.com/Jeonhae/Modu](https://github.com/Jeonhae/Modu/) or the [releases page](https://github.com/Jeonhae/Modu/releases). [Install Modu](install.md) lists the files for each system.

Modu keeps your library, highlights, notes and reading progress on your own device. Local reading, your files, the free Fundaments catalog and peer-to-peer sync require no account and no cloud service sign-in. You can read DRM-free EPUB, MOBI, AZW, AZW3, FB2, PDF, CBZ and CBR files, follow RSS feeds, look words up in offline dictionaries, listen with text-to-speech, and write every highlight to plain Markdown files for Obsidian or Logseq.


## Where to start

1. If you have not installed Modu yet, read [Install Modu](install.md).
2. If you have just opened Modu for the first time, read [Getting started](getting-started.md) to add a book and learn the layout.
3. If you want to start reading, go to [Reading books, PDFs and comics](reading.md).
4. If you want your highlights in a notes app, read [Markdown export for Obsidian and Logseq](vault-sync.md).

## Guide pages

- **[All features](features.md)**
  One page listing everything Modu can do, grouped by task, with a link to the guide page for each.

- **[Install Modu](install.md)**
  Download Modu for Windows, with inherited upstream Linux, macOS and Android notes, and update manually from a new release.

- **[Modu on Linux](linux.md)**
  Packages, the install script, where your data lives, what works offline, and updating or removing Modu on Linux.

- **[Getting started](getting-started.md)**
  Walk through the first-run screens, add your first book, and learn the sidebar, top bar and search box.

- **[Library and import](library-and-import.md)**
  Add books and whole folders, find books with search and filters, edit book details, and act on many books at once.

- **[Reading books, PDFs and comics](reading.md)**
  Open a book, change the theme and text size, search inside a book, use the table of contents, and read PDFs and comics.

- **[Highlights and notes](highlights-and-notes.md)**
  Highlight text in six colors, add notes and bookmarks, draw on PDFs, and share a highlight as an image.

- **[Workbench and bookmarks](workbench.md)**
  Review every highlight, note, saved word and bookmark across your library in one place.

- **[Markdown export for Obsidian and Logseq](vault-sync.md)**
  Choose an export folder, pick a note style, and keep Markdown files of your highlights and vocabulary up to date. Desktop app only.

- **[Get ebook highlights into Obsidian](highlights-to-obsidian.md)**
  Step by step: pick your vault as the export folder, highlight in an EPUB or PDF, see the exact Markdown Modu writes, and set up Logseq or a custom template.

- **[Supported ebook, PDF and comic formats](supported-formats.md)**
  Exactly what opens, what each format supports, and what differs by platform.

- **[Annotate PDFs with highlights and a pen](annotate-pdfs.md)**
  Which PDF tools work on which platform, and what reaches your Markdown export.

- **[Dictionary and vocabulary](dictionary.md)**
  Look up words while reading, install offline dictionaries, and save words to your vocabulary list.

- **[Feeds and articles](feeds.md)**
  Subscribe to RSS and Atom feeds, read articles in the reader, save them offline, and control how long they are kept.

- **[Discover free books and online catalogs](discover.md)**
  Browse and search free public-domain books, add your school, university or library catalog or your own Calibre or Komga server, sign in to private libraries, and add books with one tap. Works on phones too.

- **[Listening with text-to-speech and audiobooks](listening.md)**
  Have a book read aloud, install the offline neural voice, attach an audiobook file, and generate an audiobook.

- **[Shelves, smart shelves and series](shelves.md)**
  Group books into shelves and sub-shelves, build rule-based smart shelves, and organize books into series.

- **[Sync between devices](device-sync.md)**
  Pair two devices with a QR code or pairing code and keep your library, notes and progress in step.

- **[Reading statistics and goals](statistics.md)**
  See your reading time, streaks and heatmap, set daily and yearly goals, and share a stats card.

- **[Settings and shortcuts](settings-and-shortcuts.md)**
  Find every setting by tab, learn the keyboard shortcuts, back up your data, and use the command line.

- **[Use Modu from the command line and with AI agents](command-line.md)**
  Find books, print chapters as text, search inside EPUB files, list highlights and get JSON for scripts and agents.

- **[Troubleshooting](troubleshooting.md)**
  Fix common problems with importing, opening, syncing, dictionaries, speech and exports.

## Browser fallback (development only)

There is no published browser demo. The Vite web build (`pnpm dev`) is a development fallback only, not a supported release target; features such as smart shelves, folder scanning, Markdown export and device sync need the desktop app.

## Compare Modu

Factual comparisons with sources, including when the other app is the better fit.

- **[Modu vs the Calibre E-book Viewer](vs-calibre-viewer.md)**
  Platforms, highlight export and library management.

- **[Modu vs KOReader](vs-koreader.md)**
  Target hardware, formats and where highlights go.

- **[Modu vs the Zotero Reader](vs-zotero-reader.md)**
  Sync, annotation export and what each app is built for.

- **[Modu vs Readwise Reader](vs-readwise-reader.md)**
  Keeping books and highlights on your device versus a hosted reading service.

- **[Modu vs Readest](vs-readest.md)**
  Highlight export, account-based sync, formats and platforms between two open-source readers.
