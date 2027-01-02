# Morgan's Musings

**Status (2026-12-30): built**, but for what is marked *Not built*. **Off until turned on** (Settings, Activity), each kind with its own switch.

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
   terminal's or a password manager's. *Built.* Where a title does not say what the program is for, you can (*What programs are
   for*: `Artisan: coffee, roasting`): then one of those words in a task's name is enough to ask Morgan, whatever the title.
6. **A picture of that one window**, its words read on this machine (Tesseract) and the picture let go at once. The last
   resort, off by default, for the applications you name (`pictured`, musings.py). *Built.* None is taken with anything over the
   window, while a meeting is listened to, with the screen shared or locked, or in an encrypted project: then its title is
   what there is. The date is underlined for a moment when one is.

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

## The musings

One at most from any one look, the first of these that there is. In brackets, its switch (`musings` in config.py); the first
two are Musings itself.

| Musing | Known from | Offers |
|---|---|---|
| What you are at is a task you have | its words, against your tasks | Pin it (below) |
| The page you have open belongs to a project | the same, against your projects | Save it there |
| A note in Home, or a file in no project, belongs to one (`belongs`) | the same | Move the note; a shortcut to the file |
| A task's work looks finished (`finished`) | Morgan, of what was matched to a task or is the work of one you pinned; said once it has been left alone for five minutes. An email's, when it is sent | Check it off |
| Something you said you would do (`promises`) | your own notes, canvases and emails, never a page read or a document; not a line with a box, nor what is a task already | Make it a task, with the day if you said one |
| Something you wrote before (`earlier`) | your notes, canvases, files and conversations alike by meaning, then Morgan; once a day for each thing you write | Open it |
| The meeting listened to is about a project (`meetings`) | Morgan's running notes of it, never the words; asked as they grow, unless it is in a project already | File it there: chosen already in the review |
| A meeting begins within ten minutes (`coming`) | no AI: the notes of last time (or of one of the same name in two months), and your open tasks with who is coming. Nothing, where there is neither | Open them |

| Something of your day (`day`) | day-notice.ts works out how last night, your readings and your gut check sit beside what is usual for you, your calendar and what is due; Morgan judges whether any of it is worth a word, and finds the words. No rule says what. Asked only when something has changed, and told what was said lately; three a day at most | Open today's note |
| The day's gut check is still to do (`gut`) | no AI: you have been keeping one, and have not said how you are by ten, or how it went by five | Open today's note |

An email is known to be sent by Gmail's own word for it, once the one being written closes (`settle.js`). So not a reply inside
its thread, nor one sent within twenty seconds of being begun: those are read as any page. *Someone was there who has no card*:
*Not built*, as the review of a meeting says it.

New kinds are rows here, each with its own switch, not new machinery.

## Where they appear

**The date pill** (*The live pill*, DESIGN.md; decided 2026-12-30, in place of a pill of their own). It already says the one
thing happening where the date is, and pressed, opens **Today**: what is on now, the day's events, what is due.

- **On the pill**: a new musing is said once (*“Document1” in WordCraft looks like Draft the narrative*), scrolling by if it is long;
  then the badge, until it is answered or the day is over. *Built.* With notifications snoozed, the badge alone. A task just pinned is said by name, once, as anything new there is; then
  the date is back, with a badge for as long as a task is pinned: a dot, a dot and number, or none, as you choose. It comes last of all the pill
  says: a meeting, a timer and listening are ahead of it, and the time never gives way.
- **In Today**: pinned tasks at the very top, over what is on now, each with its box; then today's musings, each with its
  action, *Not now* and *Ignore*.
- **By right-click**: *Quiet for an hour*, in the pill's one menu.

**Over a panel**, which covers the bar: a thought bubble in the dim above it, trailing up to the pill, with *Pin task* and
*Ignore* (`thought.js`, put into whichever panel is out). It takes neither the keyboard nor any of the panel, and goes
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

Morgan never checks one off herself. She asks, once, when it looks finished.

## When she says nothing

No bubble, only the dot, while: the screen is shared or a second display is in (snooze.py knows both), something is full
screen, notifications are snoozed, or you are typing. In a meeting, only that meeting's own musings, and none while it is
*Quiet*. Promises, things written before and notes to move are for later as much as now: at least ten minutes between two
said, the rest only in Today. *Built* (live.py, `_may_say`); full screen and typing are *Not built*.

**Turned down**: *Ignore* is never said again of that pair. Three of one kind turned down in a row, and that kind goes
to Today only (*Built*); but never a task you are at, which is what this is for. A project left out altogether: *Not built*.

## Privacy

- **Off until turned on**, on each machine by itself, apart from the activity log's own switch. Pages
  in the browser are one switch, what you write anywhere else another, and each kind of musing its own.
- **Nothing noticed is kept.** What is kept, sealed, on this machine alone: the musings made (a page's title and address), for
  a week, and what you turned down, for a year. The words are held while they are judged, and let go of.
- **This computer, the home server and the AI server only. Never the Oracle**, as with the activity log.
- **Never looked at**: private windows, any page while the screen is shared, the browser's never-read pages and the sites you name, sealed projects while locked, and any application
  you name. Password managers are named from the start.
- **Your health goes to Morgan's own model alone**, as figures already compared, with no event's or task's name; what she says of it is
  never given to Claude, nor filed as a memory.
- **No keystrokes, ever.** A picture of a window only as above: never the whole screen, never in a meeting or while the
  screen is shared, never kept, never sent from this machine; the pill shows when one was read.

The bubble can be read over your shoulder: one about a person, or from a sealed project, shows only in Today.

## How it is built

- `browser/addon/settle.js`, for both browsers: the 20 seconds, and what is never read. followers.py says whether pages are
  read at all (`reads`, in seconds), and host.py refuses one while they are not. *Built.*
- `surfaces/musings.py`: what is in front that is not a page (hypr.py's events, docs.py). *Built.* The bubble's quiet rules go
  are live.py's. Today is today.js's; what each kind says and offers, livepill.js's.
- `packages/core/src/musings.ts`: the likeness, what Morgan is asked, what was made and turned down; routes under `/musings`. *Built.*
- Aloud (2027-01-02): a musing as it is said on the pill is handed to Morgan (`mention`, protocol 1.32), who says it only where the
  camera is watched and sees you there alone, with nothing else going on; not snoozed, never in a meeting, never a page's title. Asked each minute until said, answered or over. Ten minutes before an event
  she says that too, with nothing to look at first; with others there, only that there is *something* (`reminder`). She then offers what its button in Today does (`OFFERS`: pin it, check it off, move it there, open it), and a yes does it. **What is worth
  saying of your day is decided here**: her own, by voice, is only hello, what she sees, and small talk. *Built.*
- heymorgan: one command, `muse`: what you are at and the likeliest few in, `{which, why}` or none out (protocol 1.28); and `notice`, for
  what is finished, promised or written before (1.29). *Built.* Morgan down means
  no new musings; what is pinned still works.
- The web version shows what is pinned. It notices nothing.
