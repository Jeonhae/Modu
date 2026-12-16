# End-to-end tests

`pnpm e2e` drives the real desktop app (Rust backend + WebKitGTK webview) the
way a person does: it clicks buttons, types into fields, picks files and reads
what is on screen. The suite is also the behaviour spec for the 2.0 Svelte
interface: the same specs must pass against it unchanged.

## Running

Linux only (WebKitWebDriver exists for WebKitGTK; macOS has no WKWebView
driver, Windows would need msedgedriver and is not wired up).

Needs: `WebKitWebDriver` (Arch: part of `webkit2gtk-4.1`; Debian/Ubuntu:
`webkit2gtk-driver`), `tauri-driver` (`cargo install tauri-driver --locked`),
`dbus-daemon`, and `mutter` or `Xvfb` for a headless display.

```bash
pnpm e2e:build        # vite build + cargo build --features e2e, then run
pnpm e2e              # full suite against the existing build
pnpm e2e --smoke      # launch, import/search and reader-position smoke suite
pnpm e2e --smoke --list  # list the selected files without launching anything
pnpm e2e reader shelves   # only specs whose file name contains a word
```

Run heavy steps capped when other work shares the machine, e.g.
`resources/capped.sh 6G 600 env CARGO_BUILD_JOBS=4 cargo build --features e2e`.
The default runs every spec; `--smoke` selects the three existing launch,
import/search and reader-position files. Filters can narrow either selection.
A missing smoke file or empty selection fails instead of accidentally letting
Node discover unrelated tests. `--list` previews the selection without starting
a display, driver or app.

### Isolation

The suite never touches your library or your running Theorem:

- each spec gets a temporary `HOME` and `XDG_DATA_HOME`/`XDG_CONFIG_HOME`/`XDG_CACHE_HOME`,
  so the app's data directory is new and empty;
- the app runs on a private D-Bus session bus (no service activation), so the
  single-instance plugin cannot find, or hand its arguments to, a Theorem you
  have open;
- it runs on a private headless display (`mutter --headless`, or `Xvfb` with
  `THEOREM_E2E_DISPLAY=xvfb`), never on your desktop.
- every helper runs in a process group of its own (bus, display, and per spec
  tauri-driver with WebKitWebDriver and the app under it); teardown stops each
  group and waits until it is empty, a restart waits for the old app to exit,
  and each run uses its own display name, so back-to-back runs never race a
  previous one that is still shutting down (`e2e/lib/procs.mjs`).

`THEOREM_E2E_KEEP=1` keeps each spec's temporary folder (app log at
`home/.local/share/work.fundamentals.theorem/logs/theorem.log`). When a wait
times out, the failure prints the screen's accessible outline and saves a
screenshot to `e2e/.artifacts/`.

### The e2e build

`cargo build --features e2e` is a debug build that embeds `dist/` and swaps
the dialog plugin for a stand-in (`src-tauri/src/e2e_hooks.rs`). WebDriver
cannot reach native GTK file pickers or message boxes, and
`__TAURI_INTERNALS__` is frozen, so the stand-in answers `open`/`save`/`message`
from files the test writes (`app.queueDialog("open", [paths])`); unqueued
confirmations press OK. A `quit` file there triggers the tray's graceful quit.
Everything after the dialog runs for real. Normal and release builds do not
contain it.

## Layout

| Path | What |
|---|---|
| `e2e/run.mjs` | Entry: private bus + display, runs `e2e/specs/*.test.mjs` with `node --test`, one at a time |
| `e2e/lib/webdriver.mjs` | Minimal W3C WebDriver client (no dependencies) |
| `e2e/lib/a11y-page.js` | In-page queries by ARIA role + accessible name, label or visible text |
| `e2e/lib/app.mjs` | `Sandbox` (temp HOME, tauri-driver, launch/quit/wipe) and `App` (find, click, fill, waitFor, dialogs) |
| `e2e/lib/flows.mjs` | User-level steps shared by specs: skip onboarding, import books, open a book, highlight, open a Settings tab |
| `e2e/lib/fixtures.mjs` | Generated EPUBs with known titles, authors and a marker sentence |
| `e2e/explore.mjs` | Dev helper: run steps and print the accessible outline after each (`node e2e/run.mjs --explore`) |

## Rules for writing specs (so they survive the Svelte rewrite)

1. **Find things the way a user or a screen reader does.** Use
   `{ role, name }`, `{ label }` or `{ text }`. Never CSS classes, test ids,
   component names, store state or `window` internals.
2. **Act through the interface.** Click, type, press keys, drag. The only
   test-side hooks are the dialog stand-in and reading the filesystem the app
   writes to (exports, backups). `app.invoke` exists for setup and inspection
   only, never for the action under test.
3. **Assert what the user sees or gets**: visible text, a button's pressed
   state, a field's value, a file on disk.
4. **Wait for outcomes, not time.** Use `find`/`waitFor`/`waitGone`; a fixed
   `sleep` only where the app itself debounces (and say so in a comment).
5. **Quit like a user.** `box.quit()` is the tray's Quit (the app's graceful
   quit: every window flushes its writes, then exits); `box.quit({ hard: true })`
   is a crash. Killing the process right after a change loses writes still in
   the 350 ms persistence debounce, which is expected, not a bug.
6. **One sandbox per spec file**, tests inside a file run in order and may
   build on each other; keep specs independent of each other.
7. When the interface changes a label, change it in `flows.mjs` once; if a
   spec needs a new hook into the app, it belongs in the e2e feature, never in
   shipped code.

## Covered

| # | Spec | Flow |
|---|---|---|
| 1 | `01-first-launch` | onboarding shown on first launch, Skip → empty library; not shown again after a restart |
| 2 | `02-library-import-search` | Import Books (file picker) → 3 books listed; re-import is not duplicated; search by title, author, no match; clear |
| 3 | `03-reader-position` | open → page 1; Next/Previous page; back and reopen → same page; same page after restart |
| 4 | `04-highlight-workbench-export` | double-click a word, pick a colour → highlight; Workbench shows the highlight, book and author in Highlights, excludes it from Notes, and restores it when returning to Highlights; Settings → Markdown Export → Pick folder → Export now writes a `.md` with the highlight, title and author |
| 5 | `05-shelves` | Shelves empty; select a book → Add to shelf → new shelf; the shelf lists only that book; survives restart |
| 6 | `06-folder-scan` | Settings → Data & Storage → Add Library Folder → choose folder → organization chooser; scan with nested books, a book already in the library, an identical copy, a broken `.epub` and a `.txt`: "2 imported, 1 already in your library, 1 could not be imported" naming the broken file; rescanning imports nothing |
| 7 | `07-backup-restore` | Create Backup File (save dialog, default name `theorem-YYYY-MM-DD.theorem-backup`) → wipe data dir → empty app → Restore from Backup → Replace Library → books and highlight back; a restored book opens |
| 8 | `08-settings-persist` | theme, daily reading goal and article retention survive a restart |

## Not covered (gaps)

- **Device sync (pairing two instances).** Two sandboxes can run side by side,
  but pairing goes through iroh (relay servers / local discovery) and a QR or
  pasted code plus an approval prompt; it needs network access and is slow and
  timing-dependent, so it is left to manual testing (`docs/sync.md`).
- **Android, macOS, Windows.** No WebDriver for WKWebView; Android needs the
  emulator. Linux WebKitGTK only.
- **Native dialogs themselves.** The stand-in replaces them; their filters and
  titles are only checked through the recorded arguments.
- **Neural voice / TTS, audiobooks, OPDS catalogs, RSS feeds**: need downloads
  or network.
- **The tray icon.** Not reachable; the e2e build watches for a `quit` file in
  the dialog directory and runs the same graceful quit the tray's Quit runs.

## Known failures

- Opening a book seconds after importing it: the first click on the book
  occasionally does nothing (seen in 2 of about 12 runs). `openBook` in
  `e2e/lib/flows.mjs` clicks a second time and prints
  `[e2e] first click on "…" did not open the reader`; worth a look in the
  library grid (the card may be re-rendered while its metadata and cover land).

## CI

GitHub does not build or run the native E2E executable. There is no push,
nightly or manual hosted E2E job. CI retains frontend/Rust unit tests, lint,
typechecks, Android compilation checks and security scans. The fast Node helper
tests for spec selection and WebDriver timeouts still run when E2E files change;
they do not launch Theorem, a browser or a compositor.

Run relevant E2E specs locally while developing, and run the complete local
`pnpm e2e` suite on the exact final release commit before tagging. Use
`pnpm e2e --smoke` for an optional quick local check. The local suite and every
existing assertion remain available. Keep the gate log and full E2E result with
the release verification record. The tradeoff is that GitHub no longer provides
independent UI verification; revisit hosted E2E when a reliable runner is ready.


The reading-rhythm scenario chooses a goal, imports and opens a book, checks the
continue-reading icon inside its existing card, read-only Statistics, and the
Settings dropdown goal after restart. The shelf flow starts selection through a
real right-click context menu, and the folder flow connects and rescans through
Settings. Neither requires added toolbar actions. Run E2E against a fixed copy
of the `e2e` feature binary when other Cargo checks could rebuild the default
binary at the same output path. Never run two gate scripts against that path.

The Workbench scenario asserts book title and author independently because the
current card presents them as separate labels. It returns to Highlights after
checking Notes; the current section tabs are Highlights, Notes, Words, and
Bookmarks. These checks preserve the original content/filtering coverage without
requiring the retired All tab or a particular separator character.

The WebDriver client centers an option's enclosing select before its real
native option click. The [WebDriver click algorithm](https://www.w3.org/TR/webdriver2/#element-click)
scrolls the container into view and rejects an obscured center; nearest-edge
scrolling can leave the Settings retention control under the daily reminder
toast after 20:00. Centering the select keeps the notification visible and
preserves the native input/change events and persistence assertions, without
waiting for a fixed toast duration or hiding notifications.

Uppercase Latin text and shifted punctuation use explicit Shift key actions in the WebKit driver helper:
the element send-keys path under the headless compositor was observed to turn
“Evening Reading” into lowercase. The shelf flow checks the textbox value before
creating the shelf and still requires the exact name after restart. Cover URL
checks also assert the exact typed URL: the driver’s direct send-keys path was
observed to turn colons into semicolons without an explicit Shift modifier.

Daily Review regressions cover persisted dismissal/completion across navigation
and restart, plus actual viewport and overflow geometry. The cover URL flow
serves an image from a loopback HTTP server with no CORS header and an
octet-stream content type; it checks native validation, save/restart persistence
without another download, and preservation of the cover after an invalid URL.
The reading setup flow verifies that completion survives restart and Settings
has no replay entry. Fresh profiles capture every setup and guide step at
desktop and phone widths; controls must fit the viewport with 44px touch targets.
The E2E feature alone lowers the desktop minimum window size for phone layouts.

The previous hosted configuration used an isolated headless Mutter display and Mesa software rendering
(`LIBGL_ALWAYS_SOFTWARE=1`). Keep WebKit compositing enabled in the test fixture;
software rendering does not require disabling compositing. The fixture disables
DMA-BUF hardware buffers instead.

In [WebKitGTK 2.50.4’s automation implementation](https://github.com/WebKit/WebKit/blob/webkitgtk-2.50.4/Source/WebKit/UIProcess/Automation/WebAutomationSession.cpp),
`takeScreenshot` waits for `callAfterNextPresentationUpdate` before reading the
view snapshot. The old fixture disabled compositing, and hosted screenshot
requests stalled even though DOM assertions completed. Both Xvfb and Mutter
showed that failure on the runner; changing only the compositor was insufficient.
The fixture now preserves the presentation pipeline while using software GL.

The WebDriver client also bounds HTTP requests to 35 seconds, above the remote
30-second script timeout. A stalled driver is cancelled instead of waiting for
Node’s five-minute header timeout. `node --test e2e/lib/webdriver.test.mjs`
checks stalled and healthy screenshot responses. Existing UI and screenshot
assertions remain the regression coverage.

The isolated compositor follows [GNOME’s headless GTK testing setup](https://gnome.pages.gitlab.gnome.org/pygobject/guide/testing.html).

## Geometric zoom Chromium/Edge browser-mode pre-patch baseline (2026-12-16)

> **Status: Task 0 real-WebView acceptance is NOT completed.** The Windows Tauri
> WebView2 shell was not launched and the Linux WebKitGTK spike was not run; Android
> was not tested. Those remain release-blocking follow-ups before locking runtime
> patches and before release. This section records only a Microsoft Edge 138 headless
> browser-mode pre-patch baseline on a small fixture; it is not a substitute for
> WebView2, WebKitGTK, or Android measurements. No fabricated values for them are
> included.

This is the Task 0 post-warm-up perf/resource baseline for the reflow geometric
Layout Zoom plan, recorded alongside the coordinate findings in `docs/reader.md`.

### Verified host and method

- **Verified:** Windows 11 build 26300, Intel Core i5-11300H (4 cores / 8 threads),
  15.8 GB RAM, Node v24.15.0, Microsoft Edge 138.0.3351.95 headless
  (`HeadlessChrome/138.0.0.0`, `Edg/138.0.0.0`; ANGLE/Intel Iris Xe D3D11, DPR 1).
  Installed WebView2 Runtime is also 138.0.3351.95. **The Tauri/WebView2 app was NOT
  launched.** The real Theorem Vite app (`pnpm dev`, browser mode) was opened in Edge
  through CDP; a fixture EPUB was imported through the UI and opened in the reader
  (shape in the reproduction recipe below; 1404×801 app viewport, 1440×900 host
  window).
- **Not verified / host limitations:** the Tauri WebView2 shell itself (no prebuilt
  Rust target or Windows WebDriver wiring in this repo; Rust workspace build not
  attempted for this spike), Linux WebKitGTK (E2E host), and Android device/emulator.
  The Linux WebKitGTK spike, Linux E2E harness, Android emulator, and Tauri WebView2
  host are release-blocking follow-ups; no fabricated values for them are included.

The current runtime has no geometric stage yet, so the probe applied the planned
geometric transform to the paginator host (`transform: translate(-panX,-panY)
scale(s)` with `transform-origin: 0 0; will-change: transform`) without reparenting
the iframe. This is a pre-patch baseline; the pre-patch paginator measures
transformed `getBoundingClientRect()` values, so flow-switch cycles include that
measurement artifact and are not identical to the planned unscaled-container runtime.

### Reproduction recipe (browser-mode probe; repeat on WebView2/WebKitGTK/Android)

The ad-hoc CDP probe scripts were run from a temporary directory and are not
committed (this is a docs-only task). The exact recipe below is enough to repeat the
measurements on another host; source hooks are in `e2e/lib/fixtures.mjs` and the
reader's public `foliate-view.renderer` API.

Fixture (committed generator `e2e/lib/fixtures.mjs`, `makeEpub`):

```bash
node --input-type=module -e '
import { makeEpub } from "./e2e/lib/fixtures.mjs";
makeEpub("/tmp/probe.epub", {
  title: "Zoom Probe", author: "Spike", chapters: 3, paragraphsPerChapter: 30,
  marker: "Marker sentence for the zoom probe.", image: { afterParagraphs: 2 },
});
'
```

RTL/vertical variants for `docs/reader.md`: unzip that EPUB and in
`OEBPS/content.opf` replace `<spine>` with
`<spine page-progression-direction="rtl">`, and in `OEBPS/ch1.xhtml`/`OEBPS/ch2.xhtml`
add `dir="rtl"` to the opening `<html ...>`; for vertical, insert
`<style>html, body { writing-mode: vertical-rl; }</style>` before `</head>` in both
chapter files. Rezip the entries.

Start the web app with `pnpm dev --port 1420 --strictPort`, then launch Edge 138:

```bash
msedge.exe --headless=new --remote-debugging-port=9333 \
  --user-data-dir=<temp-profile> --window-size=1440,900 --no-first-run \
  --no-default-browser-check --disable-extensions --disable-background-networking \
  --enable-precise-memory-info --remote-allow-origins=* about:blank
```

Using Node v24's global `fetch`/`WebSocket`, fetch
`http://127.0.0.1:9333/json/list`, connect the `type === "page"` target, enable
`Page`, `Runtime`, `Log`, `Performance`, and `LayerTree`, and navigate to
`http://localhost:1420/`. UI route/selector recipe (ARIA/text only; no test ids):

1. Click `button` with `innerText.trim() === "Skip setup"`; wait for `"Import Books"`.
2. Dismiss the announcement button whose `aria-label` includes `"Dismiss
   announcement"` if present; call `Page.setInterceptFileChooserDialog({enabled:
   true})`, then click `"Import Books"`, wait for `Page.fileChooserOpened`, and call
   `DOM.setFileInputFiles({files:[epubPath], backendNodeId})`.
3. Wait for a `button` whose `aria-label`/innerText includes `"Open Zoom Probe"` and
   click it; wait until
   `document.querySelector('foliate-view').renderer.getContents()[0].doc.body.innerText`
   is non-empty.
4. Reader hooks: `renderer = document.querySelector('foliate-view').renderer`;
   `doc = renderer.getContents()[0].doc`; `frame =
   doc.defaultView.frameElement` (reaches the iframe inside the closed shadow tree);
   `frame.parentElement` is the view element containing the overlay SVG;
   `frame.parentElement.parentElement` is `#container`; annotation panel is
   `document.querySelector('[data-reader-annotation-panel]')`, with tool buttons
   `aria-label` `"Pen"`/`"Eraser"`.

Transform injection for the probe (no reparenting of the loaded iframe):

```js
const r = document.querySelector("foliate-view").renderer;
r.style.transformOrigin = "0 0";
r.style.transform = "scale(1.5)";          // or translate(-panX,-panY) scale(s) for perf cycles
r.style.willChange = "transform";
// identity: r.style.transform = ""; r.style.willChange = "";
```

Pointer/selection/pen probes use CDP `Input.dispatchMouseEvent` (visual viewport
`x/y`; double-click = `mousePressed`/`mouseReleased` clickCount 1 then clickCount 2;
`pointerType: "pen"` for pen, `Input.dispatchTouchEvent` for touch) and record
iframe events with `doc.defaultView.addEventListener(type, fn, true)` (window capture
runs before app document capture handlers that stop propagation). Overlay ink paths
are read via `frame.parentElement.querySelectorAll('[data-ink-layer] path')`.
Screenshot clips use `Emulation.setDeviceMetricsOverride({width:1440,height:900,
deviceScaleFactor:1,mobile:false})` then `Page.captureScreenshot({format:"png",
clip:{x,y,width,height,scale:1}})` around the marker Range rect after 550 ms settle.
CSS scroll/gutter probes create a fixed host in the same app document and read
`clientWidth/clientHeight`, `scrollWidth/scrollHeight`, `scrollTop/scrollLeft`, and
`getBoundingClientRect()` before/after scaling the child stage.

### Sampling protocol and per-cycle timing

1. Open the fixture book in Edge headless, wait ~4 s for fonts, layers, and caches to
   settle.
2. Idle frame baseline: 1 s of `requestAnimationFrame` deltas (`61` frames).
3. **Warm-up (discarded):** 4 cycles of zoom/pan + flow switching.
4. Clear samples; measure **10 stable-interval cycles** (~7.27 s, 436 frames).
   Each cycle has two phases:
   - `zoomPanCycle`: rAF-driven ping-pong pan at 150% for 180 ms (pan `0 → max → 0`
     with `max = viewport * (scale - 1)`), then at 200% for 180 ms, then reset to
     100%.
   - `flowSwitchCycle`: set 150%, `renderer.setAttribute("flow", "scrolled")`, wait
     120 ms, `renderer.setAttribute("flow", "paginated")`, wait 120 ms, reset to 100%.
   Nominal waits are `600 ms`/cycle; Node waited `80 ms` before sampling and issued
   three CDP metric calls per cycle (`Runtime.getHeapUsage`,
   `Memory.getDOMCounters`, and one page eval for element counts), giving observed
   `7266.6 ms / 10 = 726.7 ms` per cycle. Frame time was collected continuously with
   rAF timestamp deltas during the measurement window; long tasks via
   `PerformanceObserver("longtask")`; heap via CDP `Runtime.getHeapUsage` and
   `performance.memory`; DOM/listeners via CDP `Memory.getDOMCounters`, a pierced
   `DOM.getDocument`, and targeted `DOMDebugger.getEventListeners`; compositor layers
   via `LayerTree`.
5. Judge sustained trend and long frames, not first/last samples or warm-up growth.

### Measured values (one run; Windows Edge 138 headless, pre-patch)

| Metric | Baseline / measured values |
|---|---|
| Idle rAF baseline | 61 frames; median `16.7 ms`, p95 `16.9 ms`, max `16.9 ms` (60 Hz headless) |
| Measured frame time (aggregate over 10 cycles; per-cycle frame timestamps not retained) | 436 frames / `7266.6 ms`; median `16.7 ms`, p95 `16.8 ms`, p99 `16.9 ms`, max `17.0 ms`; `0` frames > `33.4 ms`, `0` > `50 ms`, `0` > `100 ms`; `0` long tasks |
| Heap (`Runtime.getHeapUsage`, post-warm-up start → end) | used `36,346,536 → 37,709,720 B` (`34.66 → 35.96 MiB`); total `52,854,784 → 63,340,544 B` (`50.41 → 60.41 MiB`); per-cycle used `36,480,848–48,119,552 B` (`34.79–45.89 MiB`) |
| `performance.memory.usedJSHeapSize` | per-cycle `78,771,402–90,408,707 B` (`75.12–86.22 MiB`; window-isolate measure; includes the app/iframe heap; separate from CDP `Runtime.getHeapUsage`) |
| DOM counters (`Memory.getDOMCounters`) | nodes start `949` → cycles `965..1013` → end `957`; documents `6`; main document elements `588` every cycle; iframe elements `41` every cycle; pierced DOM nodes `795` at start and `795` at end |
| Listeners | targeted (`mainWindow/mainDocument/renderer`): `16/6/9` at start and end; aggregate `Memory.getDOMCounters.jsEventListeners`: `350` start → per-cycle sawtooth `383..902` (periodic ramp/reset) → `383` end (`+33`) |
| Compositor layers (`LayerTree`) | `15` at start, every cycle, and end; a separate scale probe counted `15` at identity, `16` with `scale(1.5)`/`scale(2)` + `will-change: transform`, and `15` again after restoring identity |

Per-cycle samples (cycles 0–9; all in bytes except counts):

| Cycle | Heap used (`Runtime.getHeapUsage`) | `performance.memory` | DOM nodes | `jsEventListeners` | Layers |
|---:|---:|---:|---:|---:|---:|
| 0 | 40,151,448 | 82,451,762 | 965 | 443 | 15 |
| 1 | 38,636,404 | 80,926,958 | 981 | 565 | 15 |
| 2 | 36,480,848 | 78,771,402 | 997 | 687 | 15 |
| 3 | 41,381,036 | 83,671,600 | 1,013 | 809 | 15 |
| 4 | 38,482,192 | 80,772,491 | 957 | 414 | 15 |
| 5 | 43,297,352 | 85,586,507 | 973 | 536 | 15 |
| 6 | 48,119,552 | 90,408,707 | 989 | 658 | 15 |
| 7 | 39,467,912 | 81,757,067 | 1,005 | 780 | 15 |
| 8 | 44,156,092 | 86,445,247 | 1,021 | 902 | 15 |
| 9 | 37,707,268 | 79,993,887 | 957 | 383 | 15 |

First-half (cycles 0–4) vs second-half (cycles 5–9) averages: heap
`39,026,385.6` vs `42,549,635.2 B` (`37.22` vs `40.58 MiB`, peak cycle 6, end back
to `35.96 MiB`); DOM nodes `982.6` vs `989.0` (range `957..1021`, end `957` vs start
`949`); aggregate `jsEventListeners` `583.6` vs `651.8` (range `383..902`, end `383`
vs start `350`); layers `15` in every sample. Main/iframe element counts were
constant (`588`/`41`) in every cycle, and pierced DOM nodes were `795` at both
start and end.

Definitions: **pierced DOM nodes** = recursive count of nodes returned by CDP
`DOM.getDocument({depth:-1, pierce:true})`, walking `children`, `shadowRoots`, and
`contentDocument` (includes closed shadow DOM and iframe documents); it is not the
same population as `Memory.getDOMCounters.nodes` (`949`/`957`), which counts all
nodes/contexts differently. **Main/iframe elements** =
`document.querySelectorAll('*').length` and current iframe
`doc.querySelectorAll('*').length`. **Targeted listeners** =
`DOMDebugger.getEventListeners` count on main `window`, main `document`, and the
renderer element; aggregate `jsEventListeners` is CDP
`Memory.getDOMCounters.jsEventListeners`.

**Trend conclusion (softened to the sample size).** Over 10 measured cycles there was
no start-to-end growth in pierced DOM nodes (`795 → 795`), layers (`15 → 15`),
main/iframe element counts (`588/41`), or targeted listener counts (`16/6/9`), and
heap ended near its start (`34.66 → 35.96 MiB`). However, heap, CDP node counts, and
aggregate `jsEventListeners` oscillated and peaked mid-window (first-half vs
second-half averages above; aggregate listeners ended `+33` and sawtoothed
`383..902`), so this run does **not** establish leak-free or zero-growth sustained
behavior. The listener sawtooth and mid-window peaks are unexplained and observed to
monitor; re-run against the planned runtime without the pre-patch flow/render churn,
over more cycles and with a larger book. On this host/fixture/first run the frame
budget was below a `33.4 ms` long-frame threshold (p95 `16.8 ms`, matching the
`60 Hz` idle baseline `16.9 ms`); that is not a WebKitGTK/WebView2/Android or
long-chapter performance claim. Repeat this protocol on Linux WebKitGTK E2E, Android
hardware/emulator, and Tauri WebView2 before release and record per-cycle p95/max
frame time, long-frame counts, memory, DOM/listener/layer counts, and first-half vs
second-half trends.
