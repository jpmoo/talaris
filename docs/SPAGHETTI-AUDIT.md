# Spaghetti audit — 2026-12-14

Where Talaris has grown tangled, and where it special-cases instead of having a rule. Read-only: nothing here is
fixed yet. Five passes, one per area (the desktop's Python, the pages' JavaScript, the core, the canvas) and one across
all of it for hard-coded edge cases. The sharpest claims were checked by hand; those are marked **verified**.

About 85,000 lines: `surfaces/*.py` ~25k, `surfaces/ui/*.js` ~23k, `packages/core/src` ~25k, `packages/canvas/src` ~11k.

---

## 1. Live bugs found along the way (fix first)

These are not style: each did something wrong. All fixed 2026-12-14 (commits 15eb5d7 … b369ae9).

| # | What goes wrong | Where | Status |
|---|---|---|---|
| 1 | **Settings › Updates never saves.** `Settings.apply` merges only a fixed tuple of sections; `updates` (and `wallpaper`) are not in it, so the switch and the machines list are thrown away while the page says it worked. | `surfaces/settings.py:870`, `ui/settings.js:2567-2568` | **fixed** |
| 2 | **Dragging Review on the bar is refused** ("Not an order of the bar's items"): the bar's list has `review`, Settings' copy of it does not. | `settings.py:130` vs `ui/barlayout.js:16` | **fixed** |
| 3 | **Notes lost when Morgan makes a task, event or person.** The MCP tool writes `properties.body`; the types keep notes in `description` (Task) and `notes` (Event, Person). Only Note works. Breaks "types are user data". | `packages/core/src/mcp.ts:221-222` | **fixed** |
| 4 | **Undo can be partly undone by itself.** The canvas holds notes/edges/regions edits in its own 500 ms timer; Ctrl+Z calls the core's undo without flushing it, so an edit from the last half-second lands after the undo. | `CanvasView.tsx:745-757`, `:2869-2872` | **fixed** |
| 5 | **The canvas never learns the frosted-glass setting.** It asks `{talaria:"frost?"}` and listens for `{talaria:"frost"}`; nothing anywhere answers. `seeThrough` is always true. | `CanvasView.tsx:449-464` | **fixed** |
| 6 | **The calendar page replaces the browser's `window.open`** with its event editor (a top-level `function open` in a classic script). | `ui/calendar.js:643` | **fixed** |
| 7 | **Notes have no "Open in…" menu on links.** The drawer opens its own QWebChannel instead of `Surface.connect`, so `browserMenu` is never installed there. | `ui/drawer.js:2072`, `ui/surface.js:146` | **fixed** |
| 8 | **Settings' `el()` writes `"null"` into attributes** it is given as null (Kit's skips them). | `ui/settings.js:19-26` | **fixed** |
| 9 | **Location setup can open Ghostty on the Pi**, which only shows a render error: its terminal list lacks the OpenGL guard the other copy has. | `location.py:453` vs `machine.py:885` | **fixed** |
| 10 | **A listing writes.** `taskProjects()` creates/updates project entities and unfiles Home on every call — including plain GETs, the glance and listening. Three callers use it only for that side effect. (On a closer look the writes are only of what is missing or renamed — lazy mirroring, not a correctness bug; split into `syncProjectEntities()`.) | `core/src/tasks.ts:381-390`; `server.ts:255,273`, `archive.ts:312` | **fixed** |
| 11 | **Listen's key stays bound after quitting**: `unbind` leaves out `LISTEN_KEYS`. | `surfaces.py:899` vs `unbind` | **fixed** |
| 12 | **OSError from Hyprland escapes into Qt slots** where only `ValueError` is caught. | `notifications.py:145`, `workspace.py:79`, `screenshot.py:101,183` | **fixed** |
| 13 | **Screenshot's "open" launches outside a systemd scope**, so a Talaris restart kills what it opened — what `spawn.py` exists to prevent. | `screenshot.py:1104` | **fixed** |
| 14 | **`osd.level` reads brightness without `-c backlight`**, so it can read a keyboard LED. | `osd.py:60` | **fixed** |

---

## 2. The tangles, ranked

### Across the whole thing: the same list kept in many places

The single most common pattern. A thing — the panels, the bar's items, the message shapes, the terminals, the built-in
screen names — is written down in several files, and the copies have drifted (bugs 2, 7, 9, 11 above are all this).

- **Panels and commands**: mapped to Desktop attributes in at least eight places — `_command`'s 35-branch if/elif
  (`surfaces.py:1459-1563`), `verb()` (`:1413`), argv handling (`:1586-1651`, 33 ifs), `overlays()` (`:548`),
  `desktop_api.show` (`desktop_api.py:111-131`), `bar.describe`'s `panelsOpen` (`bar.py:875-881`), `_bind`/`unbind`/
  `key_list`. `verb("file-all")` already does less than `_command`'s file-all.
  → **One table** `{name, attr, keys, label, action}` that the dispatcher, argv, binds, key list and MCP all read.
- **Settings' schema**: Python validates against hand-copied lists of what the pages offer (`settings.py:99,113,121,123,
  130`; `barlayout.js:16,26`). → One shared JSON schema both read.
- **The canvas ↔ drawer messages**: about a dozen shapes in three key styles (`talaris:x`, `talaria:x`, `talarisX`),
  defined only where sent and received, sent to `"*"`, never checked; plus a second channel of `window.parent.talaris*`
  functions. → One `protocol.ts` with a typed union and a dispatcher each side.
- **Smaller lists**: terminals (×2), built-in screen prefixes `eDP/DSI/LVDS` (×5), `"Canvas"` as the top canvas's
  title (×2, different rules), `PAGES`/`DAILY` redeclared in the drawer and MCP, the phone breakpoint `760px` (×2),
  the core socket path (×2, different fallbacks), the XDG directory lookup (~25×).

### The desktop (Python)

1. **Desktop is a god object** — 1312 lines, 59 methods; `__init__` is 241 lines building ~50 subsystems in an order
   held only by comments ("before the bar"). Hence `getattr(self, "x", None)` guards everywhere (≈40 in surfaces.py and
   bar.py). → Build in explicit phases; subsystems emit `changed` rather than being polled.
2. **The bar pulls its state from ~15 subsystems**, and 16 places outside it repeat
   `bar.bridge.state.emit(json.dumps(bar.describe()))` though `Bar.changed()` exists. "Open" means `.up` for some
   panels and `up or windowed` for others. → `Overlay.is_open`; the bar re-describes itself.
3. **Two ways to save config**: `Settings.apply` (validated, reconfigures) and editing `desktop.config` in place plus
   `save_config` (neither) — dock, rotation, notifications, activity, surfaces. → One `config.change(section, patch)`.
4. **Hyprland parsed by hand**: `j/clients` at 17 sites, `j/monitors` at 19, "find a client by address" ×4, monitor
   choice disagreeing (first vs focused), rotation maths ×3. → `hypr.clients()`, `hypr.client(addr)`, `hypr.monitor()`.
5. **Programs started four ways** (`spawn.start`, `machine._detach`, raw `Popen`, `hypr dispatch exec`), and Talaris —
   its own notification server — still shells out to `notify-send` in places. → `spawn.start`; `notifications.own`.
6. **Modules reaching in**: globals of `core`, `hypr`, `machine` patched from outside; private members used across
   modules (`launcher._app_windows`, `service._queries`, `dock._span`, `files._launch`); `self.parent()` to find the
   Desktop; the zenity chooser written 7 times; `Bridge._going` copied 4 times with different "stay" lists.

### The pages (JavaScript)

1. **The bridge, three ways**: most pages use `Surface.connect` + `bridge.core`/`coreReply` (the same line pasted 11
   times, each wrapped as `api` or `core`); the drawer has its own channel and request protocol and copies parts of
   surface.js by hand (bug 7); project chat has a third. settings.js parses 34 replies, 1 guarded.
   → `Surface.connect()` returns `{bridge, api}`; the drawer moves onto it.
2. **Kit re-implemented per page, and drifting**: `el()` ×18 in four different behaviours (bug 8); the segmented control
   ×10 (Kit has none); date helpers (`startOfDay`, `addDays`, `sameDay`) copied ×9 though Kit exports them — one
   `startOfWeek` means a different thing under the same name; `store{}` ×5 plus ~37 raw localStorage calls; icons drawn
   locally though Icons has them; menus built by hand though `Kit.menu` exists; `failed` ×8; `pressedAt` ×12.
   → `Kit.el` everywhere, `Kit.seg`, `Kit.store`, the Kit date helpers; mostly mechanical.
3. **Giant files as one closure**: filespanel.js is one 2,149-line closure (a thing's card alone is ~600 lines);
   glanceview.js (1,243, with a 590-line graph inside), tasks.js, people.js likewise; settings.js has ~22 feature
   sections and 36 top-level `let`s; card factories of 350–520 lines. → One file per feature.
4. **drawer.js's shared state**: 26 top-level `let`s, `open` assigned in 16 places and shadowed by a local `open`,
   all page-global. → An IIFE; canvas/writing/daily state in separate objects with setters.
5. **`window.*` side channels** between scripts, the canvas iframe and Python, with no stated contract;
   `mentions.js` replaces the defaults instead of merging them, so a page passing options loses `openTask` etc.

### The core (TypeScript)

1. **Behaviour depends on which modules were imported**: hooks registered at import time (`mentions.ts:53` is loaded
   only by bare `import "./mentions.js"` lines; also suggest, tasks, sync-apply), wiring at load (`links`, `mcp`).
   → One explicit `startCore()` that registers every hook.
2. **Import cycles** (files↔tags, pages↔tags, mentionables↔threads; meaning↔project-describe), worked around by copying
   constants (`threads.ts:64-66`, verified). → A leaf module for shared keys and constants.
3. **The no-per-type rule broken in writes**: entities created with literal `title`/`body`/`start`/`end` keys in
   listen.ts, mcp.ts (bug 3), notes.ts, filing.ts, mentionables.ts, mentions.ts, tags.ts, files.ts, the canvas's
   BringIn and mentions.js; events read three different ways (`context.ts` through the slot, `own-calendar.ts`
   straight from `properties.start/end`). `entities.ts:1242` already shows the right pattern.
   → `writeSlots(type, profile, {...})` and `eventSpan(o)`, used by every create and read.
4. **server.ts holds business logic** in its handlers (archiving a project on PATCH, field cardinality, list
   placement, location state) — 1,269 lines, 284 routes. → Each into its module.
5. **Route order matters and nothing enforces it**: first match wins; 19 fixed paths must be declared before their
   param route, guarded by one comment. → Match fixed segments before params at registration.
6. **Errors and validation differ by route** (409 vs 400 for the same missing input; plain `throw` becomes 500;
   error classes scattered). → An `errors.ts` leaf and one validator.
7. **The same reads/writes done several ways**: JSON saved four ways (one atomic and encrypted, others raw);
   `listProjects()` rescans the disk on each of 25+ calls; the birthtime lookup copied three times; caches with their
   own TTLs (15 s, 20 s, 60 s, 2 min, 5 min) and few cleared on change. → One cache helper, cleared from `onChange`.
8. **Big modules doing several jobs**: entities.ts (store, types, a sealed key-value store, address-book cards, event
   mirroring, attachments), files.ts, meaning.ts.

### The canvas

1. **The document lives in two places, each with its own debounce**: React state (500 ms) and api.ts's held document
   (250 ms), reconciled by comparing JSON strings — the root of bug 4. → One store in api.ts, read with
   `useSyncExternalStore`, one debounce.
2. **Some writes skip the save queue** (`putDocument` called directly for text size and placing): not undoable, racing
   the queue, and able to make the next save look stale and reload the page. → A single `edit(fn)`.
3. **CanvasView is one 4,390-line function**: 49 `useState`, 14 `useRef`, 27 `useEffect`, 9 exhaustive-deps
   suppressions; a 1,220-line JSX return with 10 inline IIFEs. → Hooks (`useViewport`, `useCanvasDoc`, `useFind`,
   `useMenus`) and menu components.
4. **~500 lines that cannot run**: inherited Hermes features whose routes api.ts now refuses (links overlay, file-under,
   convert, add-from-search, query builder, the right panel's bottom slot, block events no one emits).
5. **Light/dark decided in five places**, one of them a MutationObserver undoing what the drawer writes.
6. **Parts talk through the DOM**: the viewport read back off `style.transform` by regex; untyped document events
   (`talaris-edit-node`, `talaria-drop-text`…); export clears selection by removing classes.
7. **Keyboard spread across 7 window listeners**, guessing "is Escape free?" from CSS classes; Ctrl+F handled twice.
8. **`location.reload()` is the error recovery** in four places — losing undo history and unsaved edits.

---

## 3. Hard-coded edge cases instead of systems

Good news first: no host names, user names, home paths or screen names in logic, and no `type.name === "Task"`.
What there is:

- **Field keys written literally** where the type's profile should decide (above, core 3) — the most important.
- **Defaults that belong to one deployment**: passkeys tied to `app.schoolahead.today` unless an env var is set
  (`web/src/auth.mjs:31`); a private service (`ragdoll`) gated in code and every OAuth token tagged
  `client: "claude"` (`web/src/oauth.mjs:38,115`, `server.mjs:450`); interchange checks defaulting to the
  hermesnotes checkout path (`core/backup.ts:55`, `measure.ts:49`). → Settings or required config, failing loudly.
- **Zoom has its own code path** while web meetings are a table (`listen.py:192-201,255-260`). → One meeting-app table
  (class, title pattern, microphone word, label). Also: `ZoomWatch` is now misnamed.
- **Locale fixed to en-US** in places not centralized: spell-check language (`spelling.py:20`), weeks start Sunday
  (`calendar.js:90`). → System locale or a setting. (Weeks: fixed — the locale's first day, `Kit.startOfWeek`.)
- **BlueBubbles found only as a Flatpak** (`bluebubbles.py:47`) — a deb or AppImage install silently gets no codes.
- **Syncthing devices matched by display name** (`settings.js:2358-2368`, `records.ts:47`): a renamed device drops out.
  → Store the device id. (Fixed: each machine keeps its device id, `setDevice`, and says it in machine.json; a name
  matched once before that is paired on the machine.)
- **Any DSI panel gets backlight-off** (`power.py:90`), generalized from the mini; `screenOffBy` overrides it.

Fine as they are: app tables already in one place (`OWN_POPUPS`, `WEB_MEETINGS`/`BROWSERS`, `CHROMIUM`); behaviour
derived from data (the task manager by desktop-file keywords; tray matching by program folder); dated incident comments
that led to general rules (location's coarse-fix rule; any untitled node as "Untitled"; any pen at ≤1%); named, commented
tuning constants (autobright, scribble).

---

## 4. Dead code

- **Python**: `hypr.workspace_is_empty`, `Listener.elapsed`, `Overlay.windows_changed`; the `toasts-away` alias.
- **Pages**: `EDGE_NAMES` (settings.js), `filesField` (people.js), `popPlace` (tasks.js); ~14 classes set from JS that
  no stylesheet mentions; stacked leftover comments in drawer.js.
- **Core**: exports never imported (`hasView`, `clipById`, `remirror`, `applyBatch`, `forgetClocks`, `tagsOf`,
  `dropSeries`) and ~50 used only inside their own file; ~15 routes with no caller in the repo (page versions, page
  transfer, `/sync/first`, `/threads/sync`, project describe/summarize, `/files/{folders,ignored}`, interchange export,
  `/demo`, `/review/adopt`, task group/project order, link restore) — some callers build paths at run time, so check
  each before deleting.
- **Canvas**: the ~500 lines of section 2's canvas item 4, plus unused exports in `lib/display.ts`, `lib/icons.tsx`,
  `scribble.ts`, `document.ts`.

---

## 5. Suggested order of work

1. **The live bugs** (section 1). Small, and each removes a real wrong behaviour.
2. **The field-key helper** (`writeSlots` / `eventSpan`) and every create/read moved onto it — the project's own rule.
3. **One table per list**: panels and commands; Settings' schema shared with the pages; the canvas message protocol.
   These are where drift turns into bugs.
4. **Mechanical page cleanup**: `Kit.el`, `Kit.seg`, `Kit.store`, the Kit date helpers everywhere; the drawer onto
   `Surface.connect`.
5. **The canvas's one document store** (fixes the undo race at its root) and removing the dead Hermes code.
6. **Core wiring**: `startCore()` for hooks, a leaf module for shared keys (ends the cycles), `errors.ts`, route
   matching by specificity, one cache helper.
7. **The big splits**, last and only where they pay: Desktop's construction phases, settings.js and filespanel.js by
   feature, CanvasView into hooks.

---

## 6. Progress

- **1 — live bugs**: all fixed (plus one found on the way: Talaris's own notifications raised in the notification
  server when closed).
- **2 — by slot, not field name**: done. `entities.slotted()` / `slotValue()`; every create in core, the canvas's Bring in
  and the pages' mentions; the own calendar's reads.
- **3 — one table per list**: done for the bar's items (`ui/barlist.js`, read by the pages and `settings.bar_list()`),
  the panels and commands (`PANELS`, `COMMANDS`, `Desktop._commands`, held together by `test_commands.py`) and the
  canvas ↔ drawer messages (`packages/canvas/src/protocol.ts`, the drawer's `fromCanvas`); the bar's `panelsOpen` from
  `PANELS`, and the Keys page from the constants that bind each key.
- **4 — pages onto Kit**: done. One `Kit.el` (booleans said as each attribute means them), `Kit.seg`, `Kit.store`, the
  day helpers; the drawer on `Surface.connect`; `Surface.outside` for the panels' put-away press. `failed` stays per
  page: one line over each page's own `say`. Icons drawn locally are Icons' now (the glance's kinds, the Library's
  folder, the page map, Kit's month arrows, the keyboard button); every page loading surface.js or kit.js loads
  icons.js. The screenshot's own 24-grid tools and the location map stay drawn where they are. `mentions.js` lays a
  picker's options over the page's defaults. The dead names and ~20 classes nothing styles or reads are gone (not
  `.table-scroll`: markdown.js means it to scroll a wide table, and no stylesheet gives it the overflow — a bug, left
  for its own fix). The drawer is one closure, its state in `canvas`, `writing` and `daily`, what other code reaches
  named on `window` at its top.
- **5 — canvas**: one debounce and one queue for every write (`commit()`, `save.test.ts`); ~320 lines of unreachable
  Hermes features gone. `lib/block-events.ts` (Hermes' live-sync bus, nothing listening) gone. Then: the document
  lives only in api.ts, read as a store (`useSyncExternalStore`); a refused save is recovered from, not reloaded — a
  stale one lays this page's changes over the newer document (`merge.ts`, `rebase`), undo steps too; light or dark
  decided once (`mode.ts`, told by the drawer); parts talk through typed signals (`signals.ts`), not the DOM; one
  keydown listener handing keys out by rank (`keys.ts`); CanvasView from 4,419 lines to 2,625, its view, document, find,
  menus and snapping in hooks and components of their own (`components/view/`). Not split: the drag gestures, which
  share too much state for a straight move. A line's label and arrow controls gone: canvas.json never kept them.
- **6 — core wiring**: `keys.ts` and `errors.ts` leaves; routes matched most particular first; state files written
  whole (`writeState`). Then: `startCore()` (start.ts) starts what keeps the store consistent — mentions as edges, what
  completing a task does, sync told of this machine's writes — where before each began when its module happened to be
  imported; cache-only hooks stay with their module. A request missing or wrong is a 400 (`BadRequest`), not a 409 or a
  500. One cache helper (`cache.ts`) for the timed caches — not for the project list, which is looked for on purpose
  each time outside a call (`withProjectsKept`): a cached one would miss what sync or a hand moved into place. An
  entity's read and edit (`entity-edit.ts`), where you are (`whereabouts.ts`), the catalog (`catalog.ts`) and a task
  landing in its list (`lists.landIn`) out of server.ts. Seven dead exports and eight uncalled routes gone;
  `/sync/first` kept — it is run by hand (SYNC.md). The backup's checker where `data.checker` says. Not done:
  entities.ts split — people, cards and the event mirror reach into the store's private `load`/`changed`/`sourcesOf`,
  and the store calls back into them; splitting would widen the store's surface for no behavior gained.
- **7 — the big splits**: Settings is a file per section (`settings-*.js`, `settings-main.js` last) — a straight split,
  so the sections still share the page's names; giving each its own state is a second pass. The Desktop is made in
  eight named phases (`_environment` … `_open`), each saying what it needs; the same statements in the same order.
  The `getattr` guards stay where a signal can still arrive before a later phase. The second pass: each
  settings-*.js is a closure of its own (`System`, `Picker`, … `Compare`) keeping its own state and returning what
  another calls; what all read is one object, `shared`, written only by settings-main.js and save(); Power is its own
  file. The Library is a file per part (`filespanel-*.js`, the card its own, `-main` last) — a straight split, sharing
  the page's names as Settings' first pass did. The glance's graph is glanceview-graph.js (`GlanceGraph`). Not done:
  tasks.js and people.js, closures on purpose (listeditor.js, taskviews.js, peek.js and mentions.js share their pages,
  and a second top-level `$` is a syntax error) with no inner piece over 100 lines.
- **The desktop's tangles** (section 2, Python): one meaning of open (`Overlay.is_open`) and the bar said again only by
  `Bar.changed()`; one way to change the configuration (`Desktop.change_config`, checked and reconfigured, or
  `remembered` for state kept in the file); programs started by `spawn.start`, or `hypr.launch` for what must land on
  the workspace in front; Talaris's notices its own (`notifications.own`), no `notify-send`; modules ask rather than
  reach in (one `files.choose` for the seven zenity choosers, one `_going`); the `getattr` guards nothing can reach
  before its phase, gone. Dead functions gone.
- **Hard-coded cases** (section 3): one table of meeting apps (`MEETING_APPS`; `ZoomWatch` is `MeetingWatch`); the
  spelling language the system's; BlueBubbles found however it was installed; a DSI panel's light put out only on the
  driver it was needed for (i915 — unconfirmed on the mini, which was off); the week's first day the locale's;
  Syncthing devices matched by id. The web app's deployment: its address and the services behind its sign-in in
  `web.config.json` (`config.mjs`), none assumed — without an address it does not start; a connector's key tagged
  `connector`, whichever connector it is (old `claude` keys still one).
