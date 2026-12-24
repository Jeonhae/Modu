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

The suite never touches your library or your running Modu:

- each spec gets a temporary `HOME` and `XDG_DATA_HOME`/`XDG_CONFIG_HOME`/`XDG_CACHE_HOME`,
  so the app's data directory is new and empty;
- the app runs on a private D-Bus session bus (no service activation), so the
  single-instance plugin cannot find, or hand its arguments to, a Modu you
  have open;
- it runs on a private headless display (`mutter --headless`, or `Xvfb` with
  `MODU_E2E_DISPLAY=xvfb`), never on your desktop.
- every helper runs in a process group of its own (bus, display, and per spec
  tauri-driver with WebKitWebDriver and the app under it); teardown stops each
  group and waits until it is empty, a restart waits for the old app to exit,
  and each run uses its own display name, so back-to-back runs never race a
  previous one that is still shutting down (`e2e/lib/procs.mjs`).

`MODU_E2E_KEEP=1` keeps each spec's temporary folder (app log at
`home/.local/share/io.github.jeonhae.modu/logs/modu.log`). When a wait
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
| 7 | `07-backup-restore` | Create Backup File (save dialog, default name `modu-YYYY-MM-DD.modu-backup`) → wipe data dir → empty app → Restore from Backup → Replace Library → books and highlight back; a restored book opens |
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
they do not launch Modu, a browser or a compositor.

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
  launched.** The real Modu Vite app (`pnpm dev`, browser mode) was opened in Edge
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
2. Call `Page.setInterceptFileChooserDialog({enabled: true})`, then click
   `"Import Books"`, wait for `Page.fileChooserOpened`, and call
   `DOM.setFileInputFiles({files:[epubPath], backendNodeId})`.
3. Wait for a `button` whose `aria-label`/innerText includes `"Open Zoom Probe"` and
   click it; wait until
   `document.querySelector('foliate-view').renderer.getContents()[0].doc.body.innerText`
   is non-empty.
4. Reader hooks: `renderer = document.querySelector('foliate-view').renderer`;
   `doc = renderer.getContents()[0].doc`; `frame =
   doc.defaultView.frameElement` (reaches the iframe inside the closed shadow tree);
   `frame.parentElement` is the view element containing the overlay SVG;
   `frame.parentElement.parentElement` is `#container`. The annotation settings
   panel is the non-modal dialog named `Annotation settings`, queryable through
   `role="dialog"` / accessible name or
   `document.querySelector('[data-reader-annotation-panel]')`. The closed panel
   remains in the DOM with `inert`/`aria-hidden`, so callers must check
   visibility/inert or prefer the dialog role/name query. The split top-bar
   controls are named `Pen tool` / `Eraser tool` / `Highlight tool` / `Text tool`
   (primary tool toggle) and `Annotation settings` (disclosure); the panel close
   control is `Close annotation settings`. On desktop the panel is the top-right
   floating sheet; on narrow viewports it is a bottom sheet that leaves the
   reflowable `ReaderNavbar` reachable during drawing mode.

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

## Reflow geometric Zoom real-app E2E coverage and limits (2026-12-16)

The Linux WebKitGTK real-app spec `e2e/specs/reflow-ink-scaling.test.mjs` is behavior-based:
it drives only the visible app through accessibility labels, reader settings controls,
pointer/keyboard input, TOC/search panels and 1280×800 screenshots, and inspects stored
annotations through the app's SQLite IPC commands. Its reflow Zoom scenarios cover:

- **Typography versus Zoom separation:** paged and scrolled ink grows with font size and
  Layout Zoom while stored v2 ink anchors stay byte-for-byte unchanged; paged Zoom
  100% -> 110% leaves the page number and page count unchanged; media-box ink/image
  fractions stay aligned through font-size and Zoom changes in paged and scroll flows.
- **140% -> 150% regression:** a paged stroke drawn at 100% grows with ~1.5/1.4 ratio
  into 150%, keeps its left anchor within 20 px, does not change page or pagination, and
  its stored v2 anchor payload is identical after the Zoom step.
- **Saved non-100% Zoom reopen:** a paged book saved at 150% reopens on page 3 with the
  stage rendered at 1.5× (frame-height ratio against the 100% baseline); a TOC jump to
  Chapter 2 and back keeps the 150% scale and zoom slider value. A scroll book saved at
  50% in Chapter 2 reopens at 50% (frame-width ratio 0.5×) showing Chapter 2. Scaled
  stage geometry is measured through the public `foliate-view` renderer
  (`renderer.getContents()` → `doc.defaultView.frameElement.getBoundingClientRect()`),
  not by piercing closed shadow roots.
- **View-only keyboard pan:** at 150% paged Zoom, `Shift+ArrowRight` moves the visible
  ink left by more than 60 px while the page counter and all stored ink payloads remain
  unchanged.
- **Zoomed search navigation:** at 150%, searching for a chapter-4 paragraph and clicking
  the result lands in Chapter 4 with the stage still at 1.5×.

The reopen E2E assertions check the settled restored page and scale. First-frame
“no 100% flash” is inferred from the engine initial-typography Vitest assertions that
`view-scale` is applied before initial navigation, not sampled from the WebDriver first
frame. Settings/preset and gesture center/focal anchoring at paged and scroll zooms is
covered by the runtime/engine Vitest suites (`tests/foliate-paginator-view-scale.test.ts`
and `tests/reflow-gesture-runtime.test.tsx`). Native E2E does not sample the first paint
frame or measure extra pagination/anchor-resolution work during initial open.

Not covered by native E2E (recorded limitations; do not infer a pass for these):

- **Internal hyperlink and footnote target navigation at non-100% Zoom:** the generated
  `makeEpub` fixture has TOC navigation and body text but no in-chapter `<a href>` or
  footnote/aside markup; `tests/reflow-coordinate-consumers.test.tsx` and engine/runtime
  tests cover the scaled rect paths, and Task 0 confirmed the footnote postMessage path
  by code inspection only. Native E2E has no hyperlink/footnote fixture yet.
- **Transient popover dismissal via a selection popup + Zoom:** a mouse click on the
  settings control dismisses the selection picker through its document outside-pointer
  handler before Zoom changes; native touch pinch/double-tap WebDriver injection is not
  available through the current mouse-only `webdriver.mjs` pointer helper. The
  `modu-reader-stage-transform` dismissal path (selection actions, dictionary, note
  editor, highlight picker) is covered by `tests/reflow-coordinate-consumers.test.tsx`.
- **Selection-edge auto-pan/turn and Pen/Eraser multi-touch gestures:** mouse/pen
  selection-edge auto-pan versus touch no-auto-turn, two-finger pan/pinch while Pen or
  Eraser is active, second-finger stroke cancellation, double-tap suppression, focal
  pinch/tap anchoring and touch iframe gesture ownership are covered by
  `tests/reflow-gesture-runtime.test.tsx` and `tests/reflow-gesture-controller.test.ts`,
  not by real touch/pen hardware or Android WebView.
- **RTL, vertical writing, double-spread, mobile single-column and sticky layout-mode
  switches at non-100% Zoom:** covered by runtime/engine unit tests; the E2E fixture
  EPUB is LTR horizontal auto layout, and no E2E layout-variant fixture exists.
- **Synthetic RSS EPUB Zoom smoke:** covered by engine/unit tests
  (`reflow-geometric-zoom-compat.test.ts`); Feeds E2E would need a local feed/network
  fixture and is not in this spec.
- **100% identity frame/layer counts, fractional text crispness, in-flight animation
  smoothness, real WebView2 scrollbar/gutter widths and sustained stress:** only the
  Task 0 Edge 138 browser-mode probe and synthetic CSS probes exist; the native
  WebView2/WebKitGTK/Android baselines below remain required.
- **Windows Tauri WebView2 and macOS WKWebView:** no native WebDriver harness is wired
  here (Windows needs `msedgedriver`; macOS has no WKWebView driver). Only Linux
  WebKitGTK runs `pnpm e2e`.
- **Fixed-layout PDF/CBZ/CBR zoom and page ink:** unchanged compatibility is covered by
  Rust/TS unit tests and existing reader tests; no Zoom E2E expansion is added for
  fixed-layout files.

### WebView2 and WebKitGTK post-warm-up baseline methodology

The Task 0 table above is a single pre-patch Edge 138 browser-mode baseline, not a
post-patch WebView2 or WebKitGTK gate. Repeat that protocol on both native shells with
the runtime patches applied (WebKitGTK through the Linux E2E host; WebView2 through the
Windows Tauri shell with CDP/DevTools or an equivalent inspection hook) and record:

1. **Host record:** OS/build, WebView/engine name and exact version, CPU/RAM/GPU/DPR,
   app window size and app viewport, fixture recipe and EPUB size (use the Task 0
   `makeEpub` 3-chapter/30-paragraph recipe with an image, plus the very-long-chapter and
   multi-chapter stress fixture sizes), commit SHA and whether the build is debug or
   release.
2. **Warm-up and sampling:** open the fixture, wait for fonts/layers/caches to settle
   (~4 s in Task 0), capture an idle rAF baseline, then discard warm-up cycles (Task 0
   used 4 cycles of zoom/pan + flow switching). Collect multiple stable-interval samples
   after warm-up: at least three separate stable-interval runs, each with at least 10
   measured cycles, and record the exact cycle count, run count and wall-clock duration.
   Judge sustained trends from per-cycle/per-sample values and first-half versus
   second-half averages; ignore one-time warm-up growth and do not pass/fail from a
   single first/last point. A pass requires no sustained monotonic growth in memory,
   DOM nodes, listeners or compositor layers and no persistent long-frame stalls;
   unexplained sawtooth/oscillation is a failure to investigate, not a pass.
3. **Stress scenarios:** a very long chapter, multi-chapter scroll to the end, repeated
   150%-200% zoom/pan, and repeated flow switches. Record per-cycle or per-sample p95,
   p99 and max frame time, counts above `33.4 ms`, `50 ms` and `100 ms`, long tasks,
   heap used/total (and `performance.memory` if available), DOM node counts,
   event-listener counts, compositor layers, and first-half versus second-half deltas.
   Save the raw logs/artifacts path with the release verification record.
4. **Comparison rule:** keep the 100% identity and 150%/200% transform layer behavior
   (no extra layer at identity, stage layers expected only while scaled) and compare
   before/after on the same host and build type rather than mixing hosts. Report
   platform-specific limitations explicitly without silently changing layout or anchor
   semantics.

### Android device/emulator verification checklist and record

Android is not covered by Linux E2E or hosted CI, and browser-mode/Vitest passes do not
substitute for it. Before release/tagging, run on Android hardware and/or an emulator
and record the result in the release verification record and here.

**Record requirements (every run):** device model/SoC, Android version/API level,
Android System WebView/Chrome version, app version + commit SHA + APK/AAB artifact
(note ABI: `arm64-v8a` and 32-bit `armeabi-v7a` if shipped), display density/size and
orientation, exact EPUB/PDF/CBZ fixtures used, date/tester, and pass/fail per item with
screenshots/logcat/artifact paths for failures.

**Checklist:**

1. **100% identity:** existing paged swipe/page turns, scroll, selection, pen/eraser
   drawing and overlays/ink positions are unchanged at 100% (no extra transform layer,
   flash or crispness regression); Android back still closes panels/drawing mode.
2. **Zoomed rendering and extents:** paged 150% and 200% reach all four page corners by
   touch pan, wheel (if attached) and pan scrollbars; scrollbars appear only when
   overflowing; a page turn at the pan boundary works; 50% scroll fits/centers width
   with vertical scrolling and no horizontal scrollbar, and 150% scroll reaches the
   right/bottom edges and last line.
3. **Touch gestures:** two-finger pinch zooms around the gesture midpoint; double-tap
   toggles 100% <-> 130% anchored at the tapped point; Pen/Eraser suppress
   double-tap zoom; single-pointer draws/erases at the visually indicated location;
   two-finger pan/pinch works while Pen/Eraser is active; a second finger cancels an
   unfinished stroke/preview with no committed ink; touch gestures inside the iframe
   execute once (no duplicate page turns or stray strokes).
4. **Selection and overlays:** selection handles/rects, dictionary/action popovers,
   highlight picker, note editor, footnote/Modu Lens placement and search highlights
   align at 100%, 150% and 200%; touch selection handles may auto-pan but never
   auto-turn a page; starting a zoom/pan dismisses transient overlays while docked
   TOC/search/settings/annotation/Ink panels stay open; mouse/pen selection-edge
   auto-pan works where hardware supports it.
5. **Navigation and open/resume:** TOC, bookmark, text/Ink annotation, internal
   hyperlink, footnote/return link, search result, progress scrub/restore and TTS/Media
   Overlay auto-scroll land visibly at non-100% Zoom; initial open at saved 150% paged
   and 50% scroll shows the restored location at scale without a 100% flash; missing,
   invalid or DOM-unresolvable locations fall back to the start while retaining saved
   Zoom; flow switch clamps 50% -> 100% paged once without double scaling.
6. **Recovery and compatibility:** empty/zero-size sections, failed section loads and
   error fallbacks keep transforms/pan/scroll finite and recover when a valid section
   loads; persisted `fontSize`/`zoom`, v1 legacy ink, v2 anchors, and fixed-layout
   PDF/CBZ/CBR behavior remain intact (pre-paginated EPUB stays on the reflow path).
7. **Performance baseline:** follow the post-warm-up methodology above on the device:
   discard warm-up cycles, collect multiple stable-interval samples over a long chapter,
   multi-chapter scroll to end, repeated 150%-200% zoom/pan and flow switches; record
   device frame-time/jank metrics (p95/p99/max, long frames), memory/heap, DOM/listener
   or equivalent counts, first-half versus second-half trends, and thermal/battery
   conditions. Judge sustained trends, not a single sample; record raw artifact paths.

If no Android hardware or emulator is available, mark Android verification explicitly as
an unverified release blocker in the release record and in this document — never infer a
pass from Linux E2E, Vitest or browser-mode probes.

## Final verification record — 2026-12-17 (Windows host)

> **Status: release remains BLOCKED.** Static/unit gates pass on this Windows host, but
> Linux WebKitGTK E2E and Android device/emulator verification were not executed here.
> The Task 0 WebView2/WebKitGTK/Android performance baselines are still not established.
> Do not treat this record as release readiness.

Recorded at commit `650b2ab8b3e07c086b10d787cf05ec147d9e61b7` on branch
`reflow-geometric-zoom`.

### Host and toolchain

- **OS/runtime:** Windows 11 build 26300; Node v24.15.0; pnpm 10.18.1; `openspec`
  CLI from the user npm prefix; Rust toolchain from `%USERPROFILE%\.cargo\bin`
  (prepended to `PATH` for Cargo commands). Date: 2026-12-17.
- **Windows limitations observed:** `bash` on the default `PATH` resolves to the WSL
  launcher stub; `wsl --status`/`wsl --list --quiet` showed no usable Linux
  distribution on this host. `pnpm foliate:check` was therefore run through Git for
  Windows bash (`D:\Program Files\Git\bin\bash.exe scripts/sync-foliate-js.sh --check`).
  No `WebKitWebDriver`, `tauri-driver`, Linux display, Android SDK, `adb`, emulator,
  or Cargo NDK target was available. Running `pnpm e2e reflow-ink-scaling` on Windows
  failed before launching the app because `e2e/run.mjs` requires `sh` and
  `spawnSync("sh", ...)` returned no output (`TypeError: Cannot read properties of
  undefined (reading 'trim')` at `e2e/run.mjs:45`).

### Static and unit gates (all exited 0)

| Gate | Command | Result |
|---|---|---|
| Rust fmt | `cargo fmt --check` (from `src-tauri/`) | clean, no diff |
| Rust clippy | `cargo clippy --all-features --all-targets -- -D warnings` | clean (`EXIT=0`); only pre-existing Cargo manifest warnings (`redundant_homepage`, unused manifest dependencies) |
| Rust tests | `cargo test --workspace --lib --tests` | all passed: `modu` lib 520 passed / 9 ignored, `folder_import` 4 passed / 1 ignored, `modu-core` 47 passed, `modu-sync-core` 11 passed, Android TTS plugin 1 passed, remaining test binaries 0 tests. Total 583 passed, 10 ignored, 0 failed. |
| JS install | `pnpm install --frozen-lockfile` | lockfile up to date, no changes |
| Typecheck | `pnpm typecheck` | passed |
| Design rules | `pnpm check:design` | `[check-design] ok` |
| Vitest | `pnpm test` | 267 test files passed, 2572 tests passed (103.59 s; expected jsdom `HTMLCanvasElement.getContext()` notices only) |
| Build | `pnpm build` | passed typecheck, Vite build, pdf.js asset check (10 assets) and startup budget: **654 kB startup JS (budget 700 kB)**; `reader` chunk 406.31 kB (109.00 kB gzip) |
| Foliate runtime | `D:\Program Files\Git\bin\bash.exe scripts/sync-foliate-js.sh --check` | `foliate-js runtime matches submodule + patches` |
| OpenSpec | `openspec validate "reflow-geometric-zoom" --strict` | `Change 'reflow-geometric-zoom' is valid` |

Cargo build scripts regenerated tracked plugin permission files under
`src-tauri/plugins/{android-tts-audio,mobile-folder-scan}/permissions/` during the
Windows run; those unrelated generated diffs were restored and not committed.

### Linux real-app E2E — SKIPPED / NOT VERIFIED (release blocker)

`pnpm e2e reflow-ink-scaling` (and the full `pnpm e2e` suite, including the
geometric Zoom scenarios in `e2e/specs/reflow-ink-scaling.test.mjs`) could not run on
this Windows host. The attempted command failed at the Unix command lookup step
(see host limitations above) rather than executing any spec. Record status for every
Linux E2E case (typography/Zoom separation, 140%→150%, saved non-100% reopen, keyboard
pan, zoomed search, plus the pre-existing suite) is **not executed / unverified**, not
a pass. Release stays blocked until the complete suite runs on a Linux WebKitGTK host
against the final commit.

### Android device/emulator verification — NOT VERIFIED (release blocker)

No Android SDK, `adb`, emulator, AVD, or device was present on this host, so the
Android device/emulator smoke and performance checklist above was **not executed**.
The following checklist items remain **unverified release blockers**: 100% identity,
zoomed rendering/extents, touch gestures, selection/overlays, navigation/open/resume,
recovery/compatibility, and post-warm-up performance baseline. No device model, OS/WebView
version, APK/AAB artifact, multi-cycle trends, or performance numbers are claimed for
Android. Also still unverified: the post-patch Windows Tauri WebView2 and Linux WebKitGTK
performance baselines; only the Windows Edge 138 browser-mode pre-patch baseline exists
above. Release must not proceed until Linux E2E and Android verification are completed
on the final release commit.

### Re-review fix verification — 2026-12-17 (Windows host)

Fix commit `fb8f62279c6e69368d6820d54d9ccc1e341a3c2c` (parent
`d9b9e25ca948e34f4955a1215bfcdf491d077712`) addresses the final re-review findings:
initial non-100% Scroll open resets paged stage pan even when `view-scale` arrives before
`flow` (and engine open applies flow before view-scale), pending reading-axis scroll
relocation flushes before zoom focal correction, clamped outer pinch results keep one
`stage-transform-start` per gesture, `stageMetrics` stays finite for huge finite scales,
and the paginator em-dash comment/patch is restored as clean UTF-8.

Verified on this Windows host. The full Vitest run executed on the same behavioral code
before the final comment-only paginator comment edit and patch refresh; the targeted
104-test run executed after that edit and passed.

| Gate | Command | Result |
|---|---|---|
| Targeted Vitest | `pnpm test tests/foliate-paginator-view-scale.test.ts tests/reflow-gesture-runtime.test.tsx tests/reader-effective-typography.test.ts` | 3 files, 104 tests passed |
| Typecheck | `pnpm typecheck` | passed |
| Design rules | `pnpm check:design` | `[check-design] ok` |
| Vitest | `pnpm test` | 267 test files passed, **2600 tests passed** (120.72 s; expected jsdom `HTMLCanvasElement.getContext()` notices only; `tests/library-virtualization.test.ts` timing rerun alone passed 37/37) |
| Build | `pnpm build` | passed typecheck, Vite build, pdf.js asset check (10 assets) and startup budget: **654 kB startup JS (budget 700 kB)**; `reader` chunk 407.24 kB (109.29 kB gzip) |
| Foliate runtime | `D:\Program Files\Git\bin\bash.exe scripts/sync-foliate-js.sh --check` | `foliate-js runtime matches submodule + patches` |
| Whitespace | `git diff --check` / `git show --check` | clean; patch has no trailing whitespace |

Rust gates (`cargo fmt --check`, clippy, workspace tests) were not rerun for this
re-review because no Rust files changed; their last recorded results remain the earlier
650b2ab8 verification above. Linux WebKitGTK E2E (including
`e2e/specs/reflow-ink-scaling.test.mjs`) and Android device/emulator verification remain
**NOT EXECUTED / NOT VERIFIED release blockers**; Windows Tauri WebView2/Linux WebKitGTK
performance baselines also remain unestablished. Release stays blocked until those run
on the final release commit.

## Reflow pen input isolation manual verification checklist

> **Status: NOT EXECUTED in this implementation session.** The checklist below is
> required before release/tagging; no WebView2, Wacom, browser or Android results are
> claimed here. Record the host/app/fixture details and pass/fail evidence for each
> run (commit SHA, app version/build type, OS/build, WebView2 or Android System WebView
> version, Wacom model and Windows Ink setting, display size/DPR/orientation, EPUB/RSS
> fixtures, tester/date, screenshots/logs for failures).

### Windows WebView2 + Wacom with Windows Ink at default settings

Use a reflowable EPUB with multiple chapters, long paragraphs, links/footnotes and an
image, plus an RSS article if available. Keep Windows Ink enabled at its default settings
and run one session without restarting the app:

1. **Extended Pen/Eraser session:** draw and erase strokes continuously across several
   chapters and page turns for an extended period (past the point where the old iframe
   path stopped accepting pen input). Confirm the pen remains responsive after iframe
   section replacement, page/chapter navigation, zooming and switching Paged/Scroll.
   Confirm strokes commit on pen lift, previews clear on cancel/blur, and no partial ink
   is committed on cancellation.
2. **Highlighter and ordinary selection after drawing:** switch from Pen/Eraser to
   Highlighter and drag-select a sentence; confirm exactly one highlight is created with
   the active highlight color and no duplicate popup/selection commit. Switch to
   ordinary selection and select text after drawing; confirm Copy and Define work, the
   selection bubble caps at 2000 characters, and double-click/triple-click select a
   word/paragraph (whitespace/punctuation carets choose an adjacent word). Click/tap an
   existing highlight to open its popover; then confirm a mouse/pen drag beyond 10 px or
   a 200 ms touch long-press starting inside the highlight selects text instead and does
   not open the popover.
3. **Tool switching:** cycle Pen -> Eraser -> Highlighter -> ordinary selection (and back)
   repeatedly without restart; confirm the reflow surface immediately switches among the
   shared Precision Ink pen, eraser, and highlighter outline icon cursor values (unfilled
   panel-aligned glyphs with a light halo and small lime action dot), each ending with its
   native fallback, and returns to pointer/text/default hover cursors
   when no tool is active. Drawing and selection paths must not interfere, and iframe text
   selection remains usable after leaving Pen (both standalone and after opening/closing
   `Annotation settings`).
4. **Paged/Scroll pointer-driven touch/stylus scrolling:** in Scroll flow, touch/pen drag
   scrolls naturally, releases with momentum, hands off once to the next/previous section
   at the reading-axis boundary (including from momentum), ignores cross-axis clamp jitter
   and does not hand off at the first/last overscroll (reversing there stays in content).
   Confirm momentum cancels on new pointerdown, wheel/trackpad, keyboard navigation,
   page/section change, flow/zoom/layout change, panel/popover/dictionary/note/
   annotation-panel/selection-bubble opening, true window deactivation/hidden visibility,
   and unmount. In Paged mode at 100%, touch swipes follow the runtime swipe policy:
   20% page displacement or recent logical velocity >0.15 px/ms turns/snaps pages, slower
   sub-threshold drags snap back, RTL flips horizontal direction, and vertical writing
   uses the vertical axis; slow-hold-then-flick and fast reversals follow recent velocity.
   At >100% zoom, drag pans the stage without Scroll momentum; pinch zooms around the
   focal point (including after a page transform; a third touch keeps the pinch baseline);
   double-tap toggles 100% <-> previous zoom around the tap point and is skipped over
   links/highlights and while Pen/Eraser is active. Confirm `stage-transform-start`
   fires once per pinch/zoomed pan/double-tap/wheel burst/selection auto-pan sequence and
   self-scroll does not cancel momentum while external scroll does. In zoomed Paged,
   dragging a selection to the viewport edge auto-pans the stage; at the pan boundary (or
   with no pan room) mouse/pen may auto-turn after the 600 ms debounce only when the
   selection extends past the visible range, while touch never auto-turns and external
   Scroll selections do not auto-pan or auto-turn.
5. **Scrollbar dragging:** in Scroll flow drag the native content scrollbar thumb; in
   zoomed Paged drag the custom runtime pan-scrollbar thumbs (`#pan-scrollbar-x`/`y`
   bound by `paginator.js` `#bindPanScrollbar`). Confirm scrollbars remain layered above
   the content surface and operable without surface interception; dragging the Scroll
   content scrollbar produces an external scroll that cancels pointer momentum, while
   paged pan-scrollbar thumbs drive the runtime pan state directly.
6. **Cursor hover and auto-hide:** hover links, highlights, text, and blank space and
   confirm inactive pointer/text/default cursors and active shared icon cursors. Verify
   the 32×32 icon hotspots align with action points and that PDF Highlight stays usable over
   the page text layer (the link layer is absent while tools are active), PDF Text note
   markers/Cancel/Save show `pointer`, the editor panel `default`, and the textarea `text`,
   and comic paged/scroll page/image targets carry the icon while `.strip`, blank tail,
   unloaded placeholders, and retry controls keep normal cursors. Verify the current
   limitation: `ReaderSettings` has no cursor-autohide field, so auto-hide is off by
   default; when testing the API/attribute path (`setReflowCursorAutoHide` or the view's
   `autohide-cursor` attribute), confirm the cursor hides as `none` after 1000 ms of
   inactivity and returns as the active icon on hover/input/tool/flow changes.
7. **Focus loss and handoff:** click a toolbar/annotation-panel control and then drag in
   content; confirm the first gesture still works and focus moves into the section
   iframe/target without cancelling an in-flight gesture. Switch app/window or hide the
   reader (true deactivation/visibility hidden) and confirm unfinished stroke/selection
   is discarded without committing. Confirm keyboard selection (Shift+Arrow), Ctrl+A,
   Escape/Undo/Redo and `Shift+Arrow` panning still work with the iframe focused.
   On Windows/WebView2 with a Wacom pen, also make a pen stroke, keep the pen hovering
   over reflow content while Alt+Tabbing away and back, then confirm without reopening
   the reader that pen draw/erase, Highlight, ordinary selection and page interaction
   work, a second pointer is rejected while drawing, and a pen can drag re-displayed
   touch-origin handles (create or re-show them with a touch long-press after focus
   return if deactivation hid them).
8. **Section replacement and panels:** navigate chapters and replace a section while a
   stroke/selection/momentum is active; confirm cancellation with no stale geometry or
   ghost ink, surfaces/handles rebind to the new view, and handles stay above the surface
   below parent popovers. Open and close panels/popovers while momentum or a gesture is
   active; confirm cancellation on closed->open transitions (no repeated cancel on
   re-renders) and committed selection handles remain usable after `"panel"`
   cancellation. Unmount the reader and confirm listeners/timers/rAF/pointer capture and
   surface/handle elements are removed.
9. **No iframe listener/capture regression:** inspect the active section iframe/window
   listeners/pointer capture (DevTools or equivalent) while Pen/Eraser/Highlighter/
   ordinary selection is active; confirm the renderer carries `external-reflow-input`
   (and the section root `data-modu-reflow-external-input`), reflow ink attaches no iframe
   pointer listeners, capture or drawing styles, the patched paginator has detached its
   host touch and iframe gesture/wheel/selection listeners, and `view.js` overlay
   highlight activation is gated while keyboard/non-gesture selectionchange still work.
   Confirm external selection sets/clears `data-modu-external-selection-active` in the
   section root alongside expando flags, and `touch-action: none` is effective on the
   parent surface across Paged/Scroll/zoom/tool states with no duplicate page turn or
   stray gesture. Confirm runtime selection handles appear only for touch-origin
   selections/handle drags (mouse/pen selections are handle-free), can be dragged by
   mouse or pen including an idle non-primary pen after focus loss, clamp inward at the
   viewport edge with the 16 px inset, and disappear on non-editable keyboard input.

### Annotation tool cursor manual checklist (Windows/WebView2)

> **Status: NOT EXECUTED.** Record commit SHA, app version/build type, Windows/WebView2
> version, display scaling, reader themes, fixture files, tester/date, and pass/fail
> evidence after running this checklist. Do not mark a row passed without observing it.

Steps 1–4 run on the release desktop build (Windows/WebView2) across reflowable
EPUB/MOBI/AZW/AZW3/FB2 and RSS articles, PDFs, and CBZ/CBR comics in both Paged and Scroll
modes, on light, sepia, and dark reader themes, over light and dark PDF page images, at
100%, 150%, and 200% display scaling. Steps 5–6 require a debug/devtools-enabled build:
release builds omit Web DevTools, `ReaderSettings` has no cursor-autohide field, and
Windows pointer settings alone do not trigger the native fallback. If only a release build
is available, mark rows 5–6 blocked.

1. **Icon appearance and hotspots:** confirm Pen/Eraser/Highlight/PDF Text show their shared
   32×32 Precision Ink panel-aligned unfilled outline icon cursors in the ink/paper/lime
   palette, with a light halo behind the dark outline, a small lime action dot for
   Pen/Eraser/Highlight, and a plain ink/paper-only PDF Text `T` with no lime or action dot,
   at the action hotspot — Pen/Eraser/Highlight `(6, 26)`, PDF Text `(5, 5)`. Confirm
   drawing/click coordinates agree with the Pen rounded tip, Eraser lower-left leading edge,
   Highlight working edge, and PDF Text top-left anchor respectively. For Eraser, confirm
   its anchor dot sits on the visible lower-left leading edge and the recorded centerline
   bbox lower-left is within 1 px of `(6, 26)` on each axis. Confirm every glyph's halo and
   any action dot (Pen/Eraser/Highlight have three action-dot circles; PDF Text has none)
   stay fully inside the 32×32 canvas without edge clipping and with transparent margin,
   each glyph reads proportionate to its panel icon (fills most of the 32×32 canvas clearly
   without crowding or looking tiny, with visible transparent margin), and each is legible
   on light, sepia, and dark reader themes, over light and dark page images, and at
   100%/150%/200% display scaling.
2. **Highlight selection usability:** with PDF Highlight and reflowable/RSS Highlighter
   active, drag-select long English, CJK, and RTL text lines; confirm selection still commits
   highlights and the compact unfilled highlighter glyph above the line causes minimal
   occlusion of upcoming text.
3. **Switches, exit, and new pages:** switch every tool pair (including PDF
   Highlight↔Text) and exit to no tool; confirm cursors update immediately and pre-existing
   cursors restore. While a tool is active, load a new reflow section, mount virtualized PDF
   pages, and load/evict/reload comic pages; confirm each new or reloaded target gets the
   active cursor, and evicted targets restore their original cursor with no stale icon left
   behind.
4. **Content-only scope:** confirm reader chrome, toolbar/annotation panels, popovers,
   scrollbars, and space outside the page keep normal cursors. In continuous-scroll comics,
   confirm the `.strip` scroller, blank tail, unloaded page placeholders, and failed-page
   retry controls keep normal cursors, with retry showing a normal `pointer`; in PDFs,
   confirm Text note markers/Cancel/Save show `pointer`, editor panel `default`, and
   textarea `text`.
5. **Reflow auto-hide (debug/devtools build):** in DevTools, call
   `setReflowCursorAutoHide(true)` on the engine (the engine sets/removes the view's
   `autohide-cursor` attribute) or set/inspect the view's `autohide-cursor` attribute, then
   confirm the cursor hides to `none` after 1000 ms of inactivity and restores the active
   icon on hover/input/tool/flow changes.
6. **Fallback and accessibility (debug/devtools build):** in DevTools, override or block
   the data-URL image cursor (for example rewrite the element's `cursor` CSS to drop the
   `url(...)` term while keeping the native keyword, or reject the data-URL request), then
   confirm each tool falls back to its native keyword (`crosshair`/`crosshair`/`text`/`copy`)
   with the native cursor visible. With Windows large-pointer and high-contrast pointer
   settings, confirm the custom icons remain fixed at 32×32 and legible, the native fallback
   remains usable, and the documented limitation holds. Confirm there is no
   precise-crosshair preference in the UI.

### Browser and Android WebView touch/stylus regression

Run in browser mode (desktop Chromium/Edge) and on Android hardware/emulator (record
ABI, Android/WebView version, device details as in the Android checklist above):

1. **Touch scrolling and momentum:** single-finger Scroll drag pans naturally, momentum
   decays and stops cleanly, and cancels on wheel/keyboard/scrollbar/external scroll,
   new pointerdown, navigation/layout/flow/zoom, panel/popover opening, visibility/blur
   deactivation and unmount; self-scroll is ignored and no duplicate touch handling runs
   from `ReaderViewport` or iframe listeners.
2. **Touch page turns and zoom:** 100% Paged touch swipes use the runtime policy (20%
   displacement or recent flick velocity >0.15 px/ms; RTL and vertical-writing axis/sign
   handling; sub-threshold drags snap back; slow-hold-then-flick and fast reversals use
   recent velocity); zoomed Paged drag pans the stage in the natural direction; pinch
   focal zoom and commit-on-end stay anchored; double-tap toggles 100% <-> previous zoom
   around the tap point and is skipped on interactive/highlight targets, with Pen/Eraser
   suppressing it; two-finger pinch works while Pen/Eraser is active and a second finger
   cancels an unfinished stroke without committing.
3. **Touch selection and handles:** 200 ms long-press selects the word at the clamped
   caret immediately (no drag needed); releasing commits once after touch settle, and
   dragging afterwards moves the focused selection caret and still commits once.
   Long-press inside an existing highlight selects a word instead of opening the popover,
   while a clean tap opens the popover. Tap/drag on the start/end runtime handles updates
   selection, commits once on release, and `pointercancel`/lost capture cancels without
   committing or leaving stale handles; handles appear only for touch-origin selections
   or handle drags (mouse/pen selections stay handle-free) and a visible handle can be
   dragged by mouse or pen, including an idle non-primary pen after focus loss; they
   clamp inward at the viewport edge, reposition on zoom/scroll/page/section changes,
   sit above the surface below parent popovers, and disappear on non-editable keyboard
   input.
   Selection-edge auto-pan works in zoomed Paged, touch selections never auto-turn, and
   external Scroll selections do not auto-pan or auto-turn.
4. **Stylus and tool behavior:** test an Android stylus if available (and synthetic pen
   in Chromium): Pen/Eraser draw/erase at the visually indicated location across zoom/
   DPR, Highlighter and ordinary selection work after drawing, tool switching does not
   require restart, and no iframe listener/capture/style regression appears (renderer/
   section root external flags detach paginator iframe listeners and gate overlay
   highlight activation).
5. **Regression essentials:** mouse/touch/keyboard selection, Copy/Define bubble,
   existing-highlight activation (click/tap; drag/long-press starts selection), links/
   footnotes, viewport-tap chrome toggle, scrollbar dragging, focus handoff/deactivation,
   section replacement and reader unmount keep their documented behavior; no persisted
   annotation/ink format, sync protocol, backup or schema changes are expected.

## Reflow pen input isolation automated verification record

Recorded on 2026-12-23 (Windows host, Git for Windows bash) against the final
behavioral/code head `b2220bb1`. This record and the final documentation edits sit on
top of that code head; the worktree head also includes documentation-only commits.

| Check | Command | Result |
|---|---|---|
| Typecheck | `pnpm typecheck` | Passed |
| Design rules | `pnpm check:design` | `[check-design] ok` |
| Vitest | `pnpm test` | Passed: 290 test files, 3030 tests |
| Build | `pnpm build` | Passed; startup JS 641 kB (budget 700 kB); reader chunk 547.72 kB (138.52 kB gzip) |
| Foliate runtime | `D:\Program Files\Git\bin\bash.exe scripts/sync-foliate-js.sh --check` | Passed: `foliate-js runtime matches submodule + patches` |
| E2E selection | `pnpm e2e --list` | Passed; listed 23 specs including `reader-text-selection` and `reflow-ink-scaling` |
| E2E helper tests | `node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs` | Passed: 8/8 |
| Native E2E suite | `pnpm e2e ...` | **NOT RUN**: this Windows host has no Unix `sh` required by `e2e/run.mjs` (it fails before launching the app). Native E2E remains Linux WebKitGTK-only. |
| Manual WebView2 + Wacom / browser / Android checklists above | manual hardware | **NOT RUN**; no hardware or E2E results are claimed. |

Run the complete gates and the manual/Android checklists on the exact final release
commit before release/tagging.
