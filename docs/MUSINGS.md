# Morgan's Musings

**Status (2026-12-30): built so far, pinned tasks, pages in Firefox and Chrome matched to tasks and projects, and documents, notes and canvases matched to tasks, shown on the pill and in Today. Off until turned on** (Settings, Activity)**.** The rest is a spec.

Morgan notices that what you are doing is connected to something you keep, says so once, quietly, and offers the one
thing that would help:

> You're meeting with Robert Hohn, and it seems to be about the Technology Plan. File this meeting there?

> This looks like *Draft the ESSA narrative*. I've pinned it up here while you write.

A musing is not a notification (nothing happened) and not a chat (nothing is asked of you). Ignored, it goes away.

## The rule

A musing must **name one thing you keep, say why, and offer one action**. Without all three it is not shown. "You seem
busy" is never a musing.

## What she can notice

| Looking at | Known from | Exists |
|---|---|---|
| A meeting being listened to | Morgan's running notes (live.ts), who is there, the event | yes |
| A page in Firefox or Chrome | its title, address and words, from the add-on or the extension | yes, once settled on |
| A document in a program | the file its window's title names (docs.py), as saved; a WordCraft draft | yes, once settled on |
| A note or canvas in Talaris | the page itself | yes, once written in |
| What is coming | the calendar, and what is tied to each event | yes |

What a document **says** is wanted from anything (decided 2026-12-30), with its own switch, by the first of these that
has it:

1. **Talaris's own notes and canvases**, directly, once written in for a while (a canvas by its notes, not its cards; and of a
   day's page, which is about the whole day, only the part last written in: `passage.js`). *Built.* **Every other panel and window of Talaris's** but Tasks, by what it
   says: never matched to a task it only lists, unless that is what the panel is for (the weekly review). Settings, the
   launcher and the clipboard are never read. *Built.*
2. **A web page**: the add-on in Firefox, the extension in Chrome (`browser/chrome`), only the tab in front and only once
   settled on, never one on the never-read list. A Google document's from Google itself (`docs.js`; tried and works).
3. **A file**: as saved, read as search reads it. *Built.* **A draft never saved, in WordCraft**: from the copy it keeps in case it
   stops, some seconds behind the screen (`surfaces/musings.py`). *Built.* A draft in any other
   program but LibreOffice is not read yet.
4. **Another application**: the desktop's accessibility service (AT-SPI), where it answers. *Built* for LibreOffice (`onscreen.py`): Writer,
   Calc's first corner and Impress, saved or not.
5. **Its title and the program's name**, for any other: matched only to a task that shares two words with it. Never a
   terminal's or a password manager's. *Built.*
6. **A picture of that one window**, its words read on this machine (Tesseract) and the picture let go at once. The last
   resort, off by default, for the applications you name.

## How she decides

Three sieves, the cheap ones first, so that the AI server is asked rarely:

1. **Settled.** The same document, page or subject for 20 seconds (two minutes at first, then 45 seconds: too long to wait for). A note or canvas, at the first pause of five seconds in writing, or after 20 without one, and half a minute apart; a look away of under a minute does not start it over.
   Passing through is not doing. Read again every two minutes it stays in front, if its words changed.
2. **Alike.** Its title (and words, if allowed) against your open tasks, projects and coming events: by meaning
   (`likeness`, meaning.ts) and by shared words, as a listened todo is matched to tasks now. The project you are in,
   the people named and a near due date count for it. Most things stop here.
3. **Judged.** Only what is left goes to Morgan, with the few likeliest: *is this plainly that one, and why?* "None" is
   the usual answer.

**What sort of thing it is counts** (`formOf`): a document, a presentation, a spreadsheet, a form, an email, a web page. A
task to do a presentation is not done in a spreadsheet, whatever they share. And a name said short is found where the page
has it in full: BOE, for Board of Education (`initials`).

Of **mail** (Gmail), only the message open or being written is read, never the list; and it is a task only where the task
is to write or answer it.

Two alike and neither plainly the one: nothing is said. A wrong musing costs more than a missed one.

## The first musings

| Musing | Offers |
|---|---|
| This meeting is about a project | File it there: chosen already in the review |
| What you are writing is a task you have | Pins the task (below) |
| What you have open belongs to a project it is not in | Save the page, or a shortcut to the file, there |
| Someone was there who has no card, or an open task with them | Open it |
| The next meeting has last time's notes | Open them |

New kinds are rows here, each with its own switch, not new machinery.

## Where they appear

**The date pill** (*The live pill*, DESIGN.md; decided 2026-12-30, in place of a pill of their own). It already says the one
thing happening where the date is, and pressed, opens **Today**: what is on now, the day's events, what is due.

- **On the pill**: a new musing is said once (*“Document1” in WordCraft looks like Draft the narrative*), scrolling by if it is long;
  then the badge, until Today is opened. *Built.* With notifications snoozed, the badge alone. A task just pinned is said by name, once, as anything new there is; then
  the date is back, with a badge for as long as a task is pinned: a dot, a dot and number, or none, as you choose. It comes last of all the pill
  says: a meeting, a timer and listening are ahead of it, and the time never gives way.
- **In Today**: pinned tasks at the very top, over what is on now, each with its box; then today's musings, each with its
  action, *Not now* and *Not this*.
- **By right-click**: *Quiet for an hour*, in the pill's one menu.

**Over a panel**, which covers the bar: a thought bubble in the dim above it, trailing up to the pill, with *Pin task* and
*Not this* (`thought.js`, put into whichever panel is out). It takes neither the keyboard nor any of the panel, and goes
after twenty seconds. *Built.*

**The bubble**, anywhere else: a small thought bubble under the pill, one at a time, in Talaris's own look. It never takes the keyboard,
never covers what you are typing in, and goes by itself after twelve seconds; the musing stays in Today. Pointed at, it
stays.

## The pinned task

The part most worth having. Morgan notices that what you are writing is a task you have, says so, and the task is there in
the pill while you work. Pinning is hers to do, not a chore of yours:

- **checked off** in Today, as anywhere (so the next one of a repeating task comes, and it can be undone);
- pressed, it opens its card; its menu ties the document to it, so that the task knows where its work is;
- there until you check it off, unpin it, or the day ends; leaving the document only dims it;
- three at most, the latest first. You can pin any task yourself too: right-click it wherever it is shown, or *Pin* on its card.

Morgan never checks one off herself. She may ask, once, when the document has been closed: *Done with this?*

## When she says nothing

No bubble, only the dot, while: the screen is shared or a second display is in (snooze.py knows both), something is full
screen, notifications are snoozed, or you are typing. In a meeting, only that meeting's own musings, and none while it is
*Quiet*. At most three bubbles an hour, ten minutes apart.

**Turned down**: *Not this* is never said again of that pair. Three of one kind turned down in a row, and that kind goes
to Today only, and says so. A project can be left out altogether.

## Privacy

- **Off until turned on**, on each machine by itself, apart from the activity log's own switch. Two switches so far: pages
  in the browser, words and all, and what you write anywhere else; each other row of the first table gets its own as it is built.
- **Nothing noticed is kept.** What is kept, sealed, on this machine alone: the musings made (a page's title and address), for
  a week, and what you turned down, for a year. The words are held while they are judged, and let go of.
- **This computer, the home server and the AI server only. Never the Oracle**, as with the activity log.
- **Never looked at**: private windows, any page while the screen is shared, the browser's never-read pages and the sites you name, sealed projects while locked, and any application
  you name. Password managers are named from the start.
- **No keystrokes, ever.** A picture of a window only as above: never the whole screen, never in a meeting or while the
  screen is shared, never kept, never sent from this machine; the pill shows when one was read.

The bubble can be read over your shoulder: one about a person, or from a sealed project, shows only in Today.

## How it is built

- `browser/addon/settle.js`, for both browsers: the 20 seconds, and what is never read. followers.py says whether pages are
  read at all (`reads`, in seconds), and host.py refuses one while they are not. *Built.*
- `surfaces/musings.py`: what is in front that is not a page (hypr.py's events, docs.py). *Built.* The bubble's quiet rules go
  here too. *Not built.* Today is today.js's.
- `packages/core/src/musings.ts`: the likeness, what Morgan is asked, what was made and turned down; routes under `/musings`. *Built.*
- heymorgan: one command, `muse`: what you are at and the likeliest few in, `{which, why}` or none out (protocol 1.28). *Built.* Morgan down means
  no new musings; what is pinned still works.
- The web version shows what is pinned. It notices nothing.

## In what order

1. **Pinned tasks, in the pill and Today**, pinned by you. *Built.* It is what the rest needs to stand on.
2. **Meetings.** Morgan hears it already; this is asking during the meeting what the review asks after it.
3. **Documents and pages, by title and words.** *Built.* A week on the pill and in Today only, no bubbles, to see how often she is right.
4. **Bubbles**, once more than about four in five are right.
5. **Other applications' words**, pictures last; then the other musings.

## To decide

1. **Bubbles, or Today alone, to begin with?** Suggested: Today for a week, then bubbles.
2. **At work, on which machines?** Suggested: this laptop and the Chuwi, each with its own switch.
