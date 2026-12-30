# Talaris in Firefox

Your own Firefox, with its add-ons, bookmarks and logins as they are, and Talaris in it:

- **Project tabs.** A tab belongs to the project it was opened in. Where projects share one desktop, changing project
  in Talaris changes the tabs in sight; where each has its own, a window is its project's. A tab is moved by its
  right-click menu, *Move to project*. Tabs from before the add-on are in every project.
- **Links.** The sidebar lists every web link in the project's notes, tasks and canvases, and in today's events.
  *Save page* (`Ctrl+Alt+S`, or the toolbar button) puts the page in the project's Bookmarks folder, a file of its own; its arrow, in any note,
  task or canvas.
- **Tasks and notes** of the project, beside the page.
- **Closed tabs** of a project, to open again.
- **Logins of its own** for a project that needs them (the project's name in the sidebar): new tabs only.
- **Morgan** (`Ctrl+Alt+M`). Morgan sees a page only when you press *Read page*, for that one question. Never a bank's, a
  health record's, a password manager's, one asking for a password or a card, or a site you list in the settings.
- **Talaris's colors**, dark or light, and accent, as they change.

`Ctrl+Alt+T` shows and hides the sidebar. Private windows are left alone entirely.

## What leaves Firefox

Only to Talaris and Morgan on your own machines, never to Mozilla or the add-on's author: the address and title of a page
you save, the words of a page you give Morgan, what you type in the sidebar, and, only while Musings are on (below), the
title, address and words of a page you settle on. Firefox says so when the add-on is
installed (*browsing activity*, *website content*), since Mozilla counts anything handed to another program. Morgan's
brain may be on another of your machines, and uses whichever model you have given it.

## Setting up

```bash
browser/install.py --style
```

Leave out `--style` to keep Firefox's own window as it is. Then the add-on, from `browser/dist/talaris-<version>.zip`:

- **To try it:** in Firefox, `about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, and choose the zip. It
  goes when Firefox closes.
- **To keep it:** Firefox installs only add-ons Mozilla has signed. At <https://addons.mozilla.org/developers/>,
  *Submit a New Add-on*, *On your own* (it is not listed publicly), and give it the zip. Open the signed `.xpi` it gives
  back in Firefox. Each new version is signed again, with a higher `version` in `addon/manifest.json`.

`browser/install.py --remove` takes the helper and the style out again.

## In Chrome

A button (`Ctrl+Shift+Y`): it shows what is read of the page in front, and saves the page to the project. With Musings on
(below), pages are read without it. Never what Firefox's never reads. A Google document's words are not in its page, so
Google is asked for them, by the document's address and the sign-in you have there; not where its owner has turned off
downloads. The words the button shows stay in Chrome.

`browser/install.py` puts it together in `browser/dist/chrome`. In Chrome, `chrome://extensions`: *Developer mode* on,
*Load unpacked*, and choose that folder. It stays from then on. After an update of Talaris, run `install.py` again and
press the extension's reload there.

## Musings

Turned on in Talaris (Settings, Activity, *Notice what I'm working on*), the page you have been on for two minutes is
handed to Talaris, in either browser, to be matched to your tasks and projects; what comes of it is in Today. Off, nothing
is read by itself. docs/MUSINGS.md says what is never read, and what is kept (not the words).

Firefox asks once, as the add-on is updated, to let it read pages on all sites.

## The window's layout

With `--style`, in `about:config` (each a boolean you add, `true` for on):

| | |
|---|---|
| `talaris.hide.tabs` | no row of tabs along the top |
| `talaris.hide.toolbar` | the toolbar only when the pointer is at the top, or typing an address |
| `talaris.hide.bookmarks` | no bookmarks bar |

The typeface is the one Talaris has when it is set up; run it again after changing it.

**Where projects share one desktop**, also set `browser.tabs.closeWindowWithLastTab` to `false`: otherwise closing the
last tab in sight closes the window, and the other projects' tabs with it (they can be opened again from the sidebar).

## Checking it

`pnpm test:browser` runs it in a real Firefox, on a home, a profile and a Talaris made for the test; `pnpm test:chrome`
does the same in Chrome (with `--google`, on Google's own public sample document too).
