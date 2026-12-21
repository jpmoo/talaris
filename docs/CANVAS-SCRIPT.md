# Canvas scripts

The design of the language, agreed; nothing here is built yet.

A canvas can have scripts: one for the whole canvas, and one on any note, card,
shape, region or connector. The aim is **Scratch-level ease**, with blocks you
drag out of a palette and snap together, and the same script readable and
typeable as text. Two older programs shape what the scripts can do:

- **From HyperCard:** a script lives on the thing it belongs to (`me`). Clicks
  and other events arrive as **messages**, and a message nothing answers
  travels up from the item to its prototype, its region and the canvas.
- **From Tinderbox:** every item has **attributes**, built-in and your own.
  You can **ask the canvas for items** (`items where status is "late"`). A
  **heartbeat** keeps rules running while the canvas is open, and regions
  react as items enter and leave.

## What it's for

Collections and matrices say which things there are and where they sit.
Scripts add **behavior** (something happens when you act), **time** (things
change as it passes) and **flow** (connectors that carry something). The
design is meant to make these easy:

- **Boards with consequences.** Dropping a card into *Done* completes the real
  task. *Waiting on* gives it a follow-up date three days out. Every region
  stamps when a card came in.
- **Aging.** Cards in *Doing* turn amber after a week and red after two.
- **Decision trees and procedures.** A dot travels the connectors from
  *Start*. Each diamond asks a question, and the answer picks the line out.
- **Dependencies.** A "blocks" connector dims and locks the task at its far
  end until the one before it is done.
- **Stocks and flows.** Notes hold numbers, connectors carry rates, and each
  beat runs the model.
- **Clickable explainers.** Clicking a part of a diagram opens its detail and
  dims the rest.
- **Tours.** *Next* zooms from item to item in a set order, each saying its
  line, so a presentation can be the canvas itself.
- **Branching stories.** Scene cards joined by choices, played through on the
  canvas.
- **Totals that keep themselves.** "Open: 7 · Late: 2", a bar showing the share
  done, a chapter's words against its goal.
- **Arrange by attribute.** Scene cards laid along a timeline by date, or by
  priority top to bottom. They move as their attributes change.
- **Stamps.** A button note that gives the selected items a look and
  attributes at once ("mark as decision").
- **A running agenda.** Each item has its minutes. *Start* highlights the
  current one, counts it down, and nudges when it runs over.
- **Small tools.** Flashcards, dice, an initiative tracker, a deadline that
  changes color as it nears.

## One script, two views

- **What gets saved is the text.** The block view is the same script drawn as
  blocks. Switching views never loses anything, comments included.
- **Every construct has a block shape**, so text never holds anything the
  blocks can't show. The shapes are Scratch's:

  | Shape | What it is | Example |
  | --- | --- | --- |
  | **Hat** | an event; the blocks under it run when it happens | `when clicked` |
  | **Stack** | a command | `set fill of me to "green"` |
  | **C** | a block that holds others | `if … else … end`, `repeat 5`, `for each … in …` |
  | **Round** (reporter) | a value | `fill of me`, `count of (items where …)` |
  | **Hexagon** (boolean) | a test | `status of me is "done"`, `touching region "Done"` |

- **Text reads like the blocks.** A block's words are its text, with the slots
  filled in, so something learned in one view reads the same in the other.
  Short forms are accepted when typing (`me.fill`, `self`, `=` for `is`). The
  saved text is always written out the long way.
- **Slots know what goes in them.** An attribute slot is a menu of the
  attributes this item has. An item slot lists the canvas's items by name (or
  you can click one on the canvas). A color slot opens the color picker. A
  message slot lists the messages already used on this canvas, plus *New
  message…*.
- **Mistakes stay as blocks.** A typed line that doesn't parse becomes a red
  block holding its text, in place, until you fix it. You never lose the line,
  and the rest of the script still shows as blocks.
- **One table describes the language** (as Ogham's `script.ts` does). The
  parser, the block palette, the checker and this document's glossary are all
  generated from it, so they can't disagree.

Block categories and colors, after Scratch:

| Category | Color | Holds |
| --- | --- | --- |
| Events | yellow | hats, `broadcast`, `send` |
| Looks | purple | fill, text, shape, show/hide, `say` |
| Motion | blue | move, resize, glide, bring to front |
| Make | green | create a note or a connector, delete, duplicate |
| Control | orange | if, repeat, for each, wait, stop |
| Tests and math | light green | is, and/or/not, + − × ÷, round, random, join |
| Attributes | dark orange | set, change, attributes of any item, `items where` |
| Library | teal | cards' own fields: a task's status and due date, an event's time |

## How the text is written

**Words with `end`, as HyperCard wrote them.** A hat, an `if`, a `repeat` or a
`for each` opens a block, and `end` closes it. `end if`, `end repeat` and the
like are accepted too, and kept as written, for long scripts. Indentation is
only for looks: the saved text is indented by the printer, and a script whose
spacing got mangled still reads the same.

```
when clicked
  if status of me is "open"
    set status of me to "done"
  else
    set status of me to "open"
  end if
end
```

**`me` is the script's own thing.** `self` is accepted when typed and saved
as `me`, like the other short forms.

**Comments** start with `--`, as in HyperTalk, and run to the end of the
line. `//` is read too and written as `--`.

**A plain word that no block sets** reads as itself, as in HyperTalk:
`set status of me to done` sets the text "done". The checker warns, since
it's more often a typo than meant, and the printer leaves it as written.

**One syntax only.** Braces and `onClick()` (Ogham's) are not read. Two ways to
write everything would leave the blocks unsure which to print. The short forms
listed above (`me.fill`, `=`) are spellings of the same words, not a second
syntax, and the printer writes them out.

**Why:** the text view should be the blocks read aloud, so someone who knows
only the blocks recognizes every line. A missing `end` is reported on the line
that opened the block, not far down the script, as a missing brace would be.

## Where scripts live

| Script | Edited from | `me` is |
| --- | --- | --- |
| The canvas's | the canvas menu, *Canvas script…* | the canvas |
| An item's (note, shape, card, picture) | the item's menu, *Script…* | the item |
| A region's | the region's menu | the region |
| A connector's | the connector's menu | the connector |

An item with a script shows a small mark in its corner, so you can tell what
it does.

## Events (hats)

| Hat | Who has it | When |
| --- | --- | --- |
| `when clicked`, `when double-clicked` | any item, connector | clicked |
| `when hovered`, `when no longer hovered` | any item | the pointer comes over it, then leaves |
| `when moved`, `when resized` | any item | dragged or sized by you (not by a script) |
| `when text changes` | note | its text was edited |
| `when [attribute] changes` | any item | that attribute changed, by you or a script |
| `when connected`, `when disconnected` | any item | a connector to or from it was added or removed |
| `when created` | any item, connector | it was made: by you, by duplication, or by a script |
| `when an item enters`, `when an item leaves` | region | an item was moved into or out of it (Tinderbox's OnAdd); `the item` is the one |
| `when I receive [message]` | anything | that message was broadcast, or sent to it |
| `when canvas opens`, `when canvas closes` | canvas | |
| `when key [k] pressed` | canvas | with the canvas focused |
| `every [1] seconds` | canvas, any item | the heartbeat, see below |
| `at [9:00]`, `on [weekdays]` | canvas | a clock time, if the canvas is open then |

A hat can carry a condition: `when clicked if status of me is "open"`.

## Messages

- `broadcast "tally"`: every script with `when I receive "tally"` runs. This is
  Scratch's broadcast. `broadcast "tally" and wait` waits until they are done.
- `send "refresh" to item "Totals"` is HyperCard's: only that item gets it.
  If it has no handler for it, the message goes to its prototype, then its region, then the
  canvas. `pass` inside a handler sends it on up anyway.
- **Along connectors:** `send "pulse" along outgoing` delivers the message to
  every item at the far end of this item's outgoing connectors. The connectors'
  own scripts hear it on the way (`when a message passes`), and can count it
  or stop it there (`stop the message`). This makes a canvas into a working flow chart, where dots can run
  along the lines.
- A message can carry a value: `broadcast "score" with 5`, and `message value`
  reads it.

## Attributes

Every item has the built-in attributes:

- **Item:** `name` (the first line), `text`, `x`, `y`, `width`, `height`,
  `fill`, `stroke`, `text color`, `shape`, `kind`, `picture`, `tags`, `region`,
  `connectors`.
- **Connector:** `from`, `to`, `label`, `color`, `width`, `style`.
- **Region:** `title`, `members`.

**Your own attributes** are made by setting them: `set status of me to "open"`.
They stay with the item and sync with it. The canvas script can declare them
ahead of time:

```
attribute status, text, default "open", choices "open" "late" "done"
attribute cost, number, default 0
```

A declared attribute shows in every slot menu and in an item's card (an
*Attributes* section), where you can edit it by hand. An undeclared one works
anyway.

**A card's own fields** come from the Library. On a task, `status of card`
and `due of card` read what the Library holds. Setting them (`set status of
card to done`) changes the real task, just as ticking it would: the Library
does the work, recurrence included. Library blocks are their own category,
off until the canvas allows them (see *Safety*).

A page on the canvas also reads its writing: `words of card`, `title of
card`, `modified of card`. A chapter note can keep `words of card` against its
own `goal`.

## Prototypes

From Tinderbox, and much like HyperCard's backgrounds: **an item can be made
from another,** and it takes on whatever it doesn't set for itself.

- **Any item can be a prototype.** *Use as prototype* in its menu marks it, and
  it is shown with a small stamp. **Prototypes are system-wide:** one can sit
  on any canvas of any project, and every canvas can make from it, so a
  *Person* set up once serves every project. It stays an ordinary item that
  can be moved, edited and scripted, and it is changed only on its own canvas.
- **Making one:** *New from prototype* on the canvas menu (this canvas's
  first, then every other's, with the project each is in, and a filter when
  there are many), `create note "Call Ann" from prototype "Task"` in a script
  (this canvas's *Task* first, then any), or `set prototype of me to item
  "Task"` to change an existing item. *Detach from Task* in an item's menu
  takes it off.
- **What it passes on:** your own attributes and the looks (fill, stroke,
  text color, shape, size, and an empty note's starting text, when it has
  more than its own name). Not its place,
  its connectors or its region. An attribute is looked up on the item, then on
  its prototype, then the prototype's prototype, then the canvas's declared
  default.
- **What its script passes on:** a message the item doesn't answer goes next
  to its prototype's script, with `me` still the item, and then to the region
  and the canvas. So one `when clicked` on *Task* makes every task clickable,
  and an item with its own `when clicked` overrides it. `pass` inside the
  item's handler lets the prototype's run as well.
- **Live:** changing the prototype changes every item made from it at once,
  except for what they've set for themselves. Its looks are drawn, never copied
  into the item. A canvas open elsewhere hears the change as the prototype's
  canvas saves, and every canvas reads its prototypes again when it's shown.
- **Chains** are allowed (*Urgent task* made from *Task*), up to eight deep. A
  loop is refused when it is set.

**Everything inherited is visible where it lands,** so a note is never red for
a reason you can't find:

- In an item's *Attributes* section, an inherited value is shown dimmed, with
  "from *Task*" beside it. Changing it makes it the item's own. *Reset* goes
  back to the prototype's.
- In an item's script editor, the prototype's handlers are shown below its own,
  in both views, dimmed and read-only, with *Edit on Task*. A handler the item
  overrides is marked as overridden.
- The item's menu says *Made from Task*, which goes to the prototype: on this
  canvas, to it; on another, that canvas opens (another project's is looked
  through, as a mention's is).

**Deleting a prototype** asks first, with "12 notes here are made from it:
keep what they inherit" ticked. Kept, each gets its looks, attributes and
script (if it has none) as its own, and is made from whatever the prototype
was made from. Unticked, they're left with only what they set themselves.
Either way, one undo brings everything back. Only notes on the same canvas are
asked about: ones elsewhere lose what it gave them.

In scripts: `prototype of me`, `items made from "Task"` (those made from it at
any depth), `me is made from "Task"` (a test).

## Finding items

- `item "Budget"` (by name), `me`, `canvas`, `region "Q1"`, `the clicked item`.
- `the selection`: the items selected on the canvas now, for stamps and
  buttons that act on what you picked.
- `items where [test]`: a list, with `it` being the item under test:
  `items where fill of it is "red"`.
- `items in region "Done"`, `items connected to me`, `items from me` (my
  outgoing ends), `items to me`.
- `count of […]`, `sum of [attribute] of […]`, `average`, `min`, `max`,
  `first of`, `any of`.
- `for each [item] in […] … end`: a C-block.

- `sorted [list] by [attribute]`, and `in tour order` (see *Go*).

These are Tinderbox's agents and `collect()`, made into blocks.

## Dates and times

Dates are values like numbers and text, so scripts can compare them and do
arithmetic with them:

- `today`, `now`, `tomorrow`, `date "2027-01-15"`, `time "9:30"`.
- `today + 3 days`, `now - 2 hours`, `due of card - 1 week`.
- `days since [date]`, `days until [date]`, `minutes since`, `hours until`.
- Tests: `is before`, `is after`, `is today`, `is this week`, `is past`.
- `weekday of [date]`, `month of`, `hour of`, and `[date] as "Mon Jan 15"`
  to show it.
- A date attribute (`attribute entered, date`) gets a date picker in its slot
  and in the item's card.
- Counting down: `set text of me to join (minutes until end of me) " min left"`
  in an `every 1 seconds` hat. The heartbeat keeps it current.

## Commands (stack blocks)

- **Looks:** `set fill of [item] to [color]`, `set text of …`, `show`, `hide`,
  `say "Done!" for 2 seconds` (a bubble beside the item), `flash`, `set
  shape to …`.
- **Motion:** `move [item] to x y`, `move [item] by dx dy`, `glide to x y in 1
  second`, `resize to w h`, `bring to front`, `bring to back`, `put in region …`.
- **Make:** `create note "text" at x y` (the new note becomes `the new item`),
  `connect [a] to [b]`, `duplicate [item]`, `delete [item]`.
- **Control:** `if … else … end`, `repeat 5 … end`, `repeat until … end`,
  `for each`, `wait 1 second`, `wait until …`, `stop this script`, `stop all`.
- **Attributes:** `set [attr] of [item] to […]`, `change [attr] of [item] by
  [n]`, `variable` (a script's own, for the run), `canvas variable` (kept with
  the canvas).
- **Ask and tell:** `ask "Which?" with choices "A" "B"` (the answer is `answer`),
  `notify "…"` (a desktop notification), `play sound "chime"`.
- **Go:** `open [item]` (a card's thing, as a double click does), `go to
  canvas "…"`, `zoom to [item]` (with `in 1 second` it glides there).
- **Tours:** items have a `tour` attribute, a number, set in the item's menu
  (*Tour order…*) or by script. `next in tour` and `previous in tour` are
  the items after and before the one shown; `zoom to next in tour` is the
  *Next* button's whole script.
- **Arrange:** `arrange [items] by [attribute] along x from 100 to 900`, or
  `along y`, or `in a grid by [attribute]`. With `in 1 second` the items glide
  there. Run on a heartbeat, a layout keeps itself.
- **Stamps:** `stamp [items] like [item]` copies an item's looks and own
  attributes onto others. `stamp the selection with status "decision", fill
  "green"` sets them directly.
- **Along connectors:** `ask along outgoing` offers the labels of this item's
  outgoing connectors as the choices. `answer` is the connector picked, and
  `to of answer` is where it leads. A decision diamond is one block.

## The heartbeat

**There is one heartbeat, the system's.** Talaris keeps a single clock that
beats for the whole desktop. Canvases don't each run their own timer, so every
open canvas, and every item on it, ticks in step.

**A script runs only while its canvas is open,** whether in a drawer, on the
desk or full screen. A closed canvas hears nothing: no beats, no clock times,
no messages. Opening it doesn't catch up on the beats it missed, and its
`when canvas opens` runs instead. **Canvases are never agents doing work in
the background.**

The canvas script says how often its own beat hat runs: `every 1 seconds`,
`every 5 minutes`. An item's `every [n] seconds` counts the same system beats.
Heartbeats are how rules work: a note that recolors itself by its own due date,
a total that keeps itself up to date, a region that sorts what is dropped in.

**Scripts that run all the time belong somewhere else.** System-wide
shortcuts and rules that work with nothing open will be the same language in
another place, with their own hats (a key pressed anywhere, a time of day, a
project opened), and would be visible as such in Settings. That is not part
of this design.

## A sample, both ways

The canvas script:

```
attribute status, text, default "open", choices "open" "late" "done"

every 60 seconds
  for each task in items where kind of it is "card"
    if due of card of task is before today and status of card of task is not "done"
      set fill of task to "red"
    end
  end
end

when I receive "tally"
  set text of item "Total" to join "Open: " (count of items where status of it is "open")
end
```

A note's script, a button:

```
when clicked
  set status of me to "done"
  glide me to region "Done" in 0.5 seconds
  broadcast "tally"
end
```

In blocks, the note's script is a yellow `when clicked` hat with three blocks
under it: a dark orange *set*, a blue *glide* and a yellow *broadcast*. Each
slot is a menu.

## Running, and safety

- **One interpreter, `packages/script`,** written in TypeScript and run in the
  canvas page. It walks the script's own tree, so there is no `eval` and no
  JavaScript reaches it. The same package will serve the system-wide
  scripts later, wherever they run.
- **Limits:** each handler gets a step budget (Ogham's thousand times round a
  loop) and a time budget. Over budget, it stops and the item shows a red mark
  with the reason. `wait` hands control back, so a waiting script never holds
  up the canvas.
- **One thing at a time:** handlers run in turn, as in HyperCard, so two scripts
  never change one item at once.
- **Undo:** everything one event's scripts change is **one undo step**.
- **Saving:** script changes go into the document like hand edits, through the
  same save and its revision counter. A beat that changes nothing saves
  nothing.
- **What a canvas may reach:** by default, only itself. Library blocks (tasks,
  events), notifications, sounds and other canvases are each switched on in the
  canvas's settings. A canvas copied from someone else arrives with its scripts
  **off** until you turn them on.
- **No network and no shell,** not at the start.

## Morgan

Morgan can read and write scripts ("make this note turn red when it's late").
The language table is her vocabulary.

- **The same checker.** Her script must pass the same check as typed text.
  A script that doesn't parse, or that names an attribute nobody has, comes
  back to her as the error, and she fixes it before anything is saved.
- **She says what she did,** in words: "I gave the *Budget* note a script:
  when its due date passes, it turns red." The item shows the script mark, and
  the script can be opened in blocks.
- **One undo** takes it back, as with any other edit.
- **She gets nothing a script doesn't have:** her scripts run only while the
  canvas is open, within the same limits, and Library blocks stay off unless
  the canvas allows them.

## How it's stored

- **An item, connector or region:** `talaris:script` holds the text and
  `talaris:attrs` holds your attributes, as keys on the item.
  `talaris:prototype` holds the prototype's id: the item's own id when it's on
  the same canvas, `project/canvas/item` when it's on another, and
  `talaris:isPrototype` marks a prototype. The core lists every prototype in
  the system (`GET /prototypes`) from the canvases themselves. Builds that don't
  know scripts carry them through untouched.
- **The canvas:** `talaris:script` holds its text, at the top level of
  `canvas.json`.
- **Not stored:** the block layout. Blocks are drawn from the text each time.
  Only loose blocks lying unattached in the editor keep a position, in
  `talaris:blocks`.

## The block editor

**Blockly, as the editor only.** Its Zelos renderer gives Scratch's look, and it
already does dragging, snapping, the palette, slot menus, zoom, undo, keyboard
use and touch (the mini and the Pi deck).

- **The language stays ours.** The table generates Blockly's block definitions,
  and a small bridge turns our tree into Blockly's blocks and back. Blockly's
  own code generators and save format are not used: the text is what is saved.
  Blockly could be replaced without touching a single saved script.
- **Themed from Talaris's theme file,** like everything else: block colors,
  fonts and the workspace.
- **Loaded only when a script editor opens,** since it's about a megabyte.
- **Our own blocks where Blockly has none:** the red block that holds a line
  that didn't parse, and the dimmed, read-only handlers a prototype passes on.

## Order

1. **Done:** the language table, parser, printer and checker, with round-trip
   tests (text → tree → text is identical), in `packages/script`. Every entry
   in the table must have a sample in its tests, so nothing gets added
   untested.
2. **Done:** the interpreter, in `packages/script`: `World` is the canvas
   document as scripts see it (attributes, prototypes, regions, connectors),
   `Runtime` runs the scripts on it, and `Host` is what the page does for them
   (bubbles, questions, the clock). Tested with a fake clock and host, no
   screen.
3. **Done:** hooked into the canvas (`packages/canvas/src/scripts.ts`): clicks,
   double clicks, hovers and keys heard from the page; what you change by hand
   (typing, dragging, a card into a region) found by comparing the canvas with
   how it was; the heartbeat on the whole second, only while the canvas is
   showing. What one event's scripts change is one undo step. What the
   heartbeat changes is no undo step, and is written at most every 10 seconds
   (and when the canvas closes), so a ticking canvas doesn't write and sync
   its file each second. Items with a script show a mark, red with the reason
   when it stopped with a mistake.
4. **Done:** the text editor. *Script…* in an item's, a region's and a
   connector's menu, and the scroll button in the canvas's toolbar for its
   own script, open a pane beside the canvas: CodeMirror (the shared editor's
   `createCodeEditor`, which knows no language of its own), colored and
   offering blocks and values from the table as you type, a block's places
   filled with Tab, `end` and `else` stepping back to their block. What is
   wrong is tinted on its line and listed under it. An item's prototypes'
   scripts show below its own, read-only. Saved as typed, a burst of typing
   one undo step. Everything is drawn in the theme's tokens, light and dark.
5. **Done:** the block editor. *Text* and *Blocks* at the top of the pane, the
   same script either way. Blockly with the Zelos renderer, in the theme's
   own palette (the accent and its tints, light and dark), its menus,
   tooltips and fields drawn as Talaris's. The blocks and their palette come
   from the table (`packages/script/src/blocks.ts`): a block for each way of
   leaving out an entry's optional parts, a red one for a line that didn't
   read, attribute names chosen from what the canvas's items have, with *New
   attribute…*. Blocks read back into the text exactly (tested over every
   sample line); brackets, comments and `end if` ride along on the blocks'
   data. Blockly is a file of its own, loaded only for the blocks, its
   pictures beside it.
6. **Done:** the Library, sound, notifications and messages along connectors.
   The canvas's script pane has the switch (*Scripts may read and change this
   canvas's cards in the Library*, `talaris:library` on the canvas); on, a
   card's `status`, `due`, `start`, `done`, `title`, `words` and `modified`
   are read from the core (`GET /entities/:id/fields`, by what its type keeps,
   never its type's name), asked ahead for every card on the canvas, and set
   through the task routes the Tasks view uses: `done`, or a `status` of
   "done", completes it as a tick would. The palette has a Library category.
   A message sent along connectors is a dot traveling the line, delivered
   when it arrives. `play sound` and `notify` go through the drawer to the
   bridge.

## Still to come

- An item's prototype's scripts shown as read-only, dimmed blocks in the
  blocks view (they show as dimmed text there now).
- System-wide scripts, outside any canvas (*The heartbeat*).
