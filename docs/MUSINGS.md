# Morgan's Musings

**Status: a spec, not built.** Asked for 2026-12-30. The decisions still to make are at the end.

Morgan notices that what you are doing is connected to something you keep, says so once, quietly, and offers the one
thing that would help:

> You're meeting with Robert Hohn, and it seems to be about the Technology Plan. File this meeting there?

> This looks like *Draft the ESSA narrative*. I'll keep it up here while you write.

A musing is not a notification (nothing happened) and not a chat (nothing is asked of you). Ignored, it goes away.

## The rule

A musing must **name one thing you keep, say why, and offer one action**. Without all three it is not shown. "You seem
busy" is never a musing.

## What she can notice

| Looking at | Known from | Exists |
|---|---|---|
| A meeting being listened to | Morgan's running notes (live.ts), who is there, the event | yes |
| A page in Firefox | its title and address, from the add-on | yes; not yet sent as you go |
| A document in an application | its window's title, and the file where it is known (docs.py) | yes |
| A note or canvas in Talaris | the page itself | yes |
| What is coming | the calendar, and what is tied to each event | yes |

What a document **says** is a further step, with its own switch. For a file in a project, the words read for search
already do. For a web page, the add-on reads it only when asked today, and its list of pages never read stays as it is.
Whether a Google Doc's words can be read at all is to be tried first; its title often is enough.

## How she decides

Three sieves, the cheap ones first, so that the AI server is asked rarely:

1. **Settled.** The same document, page or subject for two minutes. Passing through is not doing.
2. **Alike.** Its title (and words, if allowed) against your open tasks, projects and coming events: by meaning
   (`likeness`, meaning.ts) and by shared words, as a listened todo is matched to tasks now. The project you are in,
   the people named and a near due date count for it. Most things stop here.
3. **Judged.** Only what is left goes to Morgan, with the few likeliest: *is this plainly that one, and why?* "None" is
   the usual answer.

Two alike and neither plainly the one: nothing is said. A wrong musing costs more than a missed one.

## The first musings

| Musing | Offers |
|---|---|
| This meeting is about a project | File it there: chosen already in the review |
| What you are writing is a task you have | Hold the task (below) |
| What you have open belongs to a project it is not in | Save the page, or a shortcut to the file, there |
| Someone was there who has no card, or an open task with them | Open it |
| The next meeting has last time's notes | Open them |

New kinds are rows here, each with its own switch, not new machinery.

## Where they appear

**The pill** (*Musings*, in the bar's library of pills) is where they live. Empty, it is a small quiet mark. With a task
held it shows the task's name and a box to check. A dot says something new is there.

**Its menu**: what is held, on top; then today's musings, each with its action, *Not now* and *Not this*; then *Quiet for
an hour* and *Settings*.

**The bubble**: a small thought bubble by the pill, one at a time, in Talaris's own look. It never takes the keyboard,
never covers what you are typing in, and goes by itself after twelve seconds; the musing stays in the menu. Pointed at,
it stays.

## The held task

The part most worth having. A task taken from a musing sits in the pill while you work on it:

- **checked off** there, as anywhere (so the next one of a repeating task comes, and it can be undone);
- pressed, it opens its card; its menu ties the document to it, so that the task knows where its work is;
- held until you check it off, let it go, or the day ends; leaving the document only dims it;
- one is shown and up to three are held. You can hold any task yourself, from its menu, with no musing at all.

Morgan never checks one off herself. She may ask, once, when the document has been closed: *Done with this?*

## When she says nothing

No bubble, only the menu, while: the screen is shared or a second display is in (snooze.py knows both), something is full
screen, notifications are snoozed, or you are typing. In a meeting, only that meeting's own musings, and none while it is
*Quiet*. At most three bubbles an hour, ten minutes apart.

**Turned down**: *Not this* is never said again of that pair. Three of one kind turned down in a row, and that kind goes
to the menu only, and says so. A project can be left out altogether.

## Privacy

- **Off until turned on**, apart from the activity log's own switch, with a switch for each row of the first table.
- **Titles by default**; words only with the further switch.
- **Nothing noticed is kept.** What is kept: the musings made, for a week, sealed, and what you turned down.
- **This computer, the home server and the AI server only. Never the Oracle**, as with the activity log.
- **Never looked at**: private windows, the browser's never-read pages, sealed projects while locked, and any application
  you name. Password managers are named from the start.
- No screenshots and no keystrokes, ever.

The bubble can be read over your shoulder: one about a person, or from a sealed project, shows only in the menu.

## How it is built

- `surfaces/musings.py`: what is in front of you (hypr.py's events, docs.py, the browser's helper), the two minutes, the
  quiet rules, the bubble and the pill.
- `packages/core/src/musings.ts`: the likeness, what is held, what was turned down; routes under `/musings`.
- heymorgan: one command, `muse`: what you are at and the likeliest few in, `{which, why}` or none out. Morgan down means
  no new musings; what is held still works.
- The web version shows what is held. It notices nothing.

## In what order

1. **Held tasks and the pill.** Useful alone, and nothing is watched.
2. **Meetings.** Morgan hears it already; this is asking during the meeting what the review asks after it.
3. **Documents and pages, by title.** A week in the menu only, no bubbles, to see how often she is right.
4. **Bubbles**, once more than about four in five are right.
5. **Words**, if titles prove too little; then the other musings.

## To decide

1. **Bubbles, or the menu alone, to begin with?** Suggested: the menu for a week, then bubbles.
2. **Titles only, or words too?** Suggested: titles.
3. **Does she hold a task by herself, or ask?** Suggested: ask, until she has been right about that kind for a while.
4. **At work, on which machines?** Suggested: this laptop and the Chuwi, each with its own switch.
