// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The language, as one table (docs/CANVAS-SCRIPT.md, "One script, two views").
 *
 * The parser reads by it, the printer writes by it, the checker checks by it, and
 * the block palette and the glossary are drawn from it — so none of them can say
 * something the others don't. A block's pattern is its words, with its slots:
 *
 *   word         a word of the block, written as it is
 *   {name}       a slot for a value, which may run on (`items where …`)
 *   {name:atom}  a slot for one value: a number, a text, `fill of me`, `(…)`
 *   {name:attr}  an attribute's name: `fill`, `text color`, `status`
 *   {name:ident} a new variable's name
 *   {name:a|b}   one of these words
 *   {name:many}  one or more values in a row
 *   {name:pairs} `status "decision", fill "green"`
 *   [ … ]        a part that may be left out
 *
 * Where two patterns could both read a line, the first in the table wins, so the
 * longer go first.
 */

export type ScriptKind = "canvas" | "item" | "connector" | "region";

export type Category =
  | "events" | "looks" | "motion" | "make" | "control" | "tests"
  | "attributes" | "messages" | "ask" | "go" | "library";

export interface Entry {
  id: string;
  category: Category;
  pattern: string;
  /** One line, for the palette's tooltip and the glossary. */
  help: string;
}

export interface HatEntry extends Entry {
  /** The scripts it may be in. Messages nothing answers travel up, so the canvas hears most. */
  in: ScriptKind[];
}

const ANY: ScriptKind[] = ["canvas", "item", "connector", "region"];
const THINGS: ScriptKind[] = ["canvas", "item", "region"];

export const HATS: HatEntry[] = [
  { id: "clicked", category: "events", in: ANY, pattern: "when clicked", help: "Clicked." },
  { id: "double-clicked", category: "events", in: ANY, pattern: "when double-clicked", help: "Double-clicked." },
  { id: "hovered", category: "events", in: ANY, pattern: "when hovered", help: "The pointer comes over it." },
  { id: "unhovered", category: "events", in: ANY, pattern: "when no longer hovered", help: "The pointer leaves it." },
  { id: "moved", category: "events", in: THINGS, pattern: "when moved", help: "You dragged it (not a script)." },
  { id: "resized", category: "events", in: THINGS, pattern: "when resized", help: "You sized it (not a script)." },
  { id: "changes", category: "events", in: ANY, pattern: "when {attr:attr} changes", help: "That attribute changed, by you or a script." },
  { id: "connected", category: "events", in: THINGS, pattern: "when connected", help: "A connector to or from it was added." },
  { id: "disconnected", category: "events", in: THINGS, pattern: "when disconnected", help: "A connector to or from it was taken away." },
  { id: "created", category: "events", in: ANY, pattern: "when created", help: "It was made: by you, by duplicating, or by a script." },
  { id: "enters", category: "events", in: ["canvas", "region"], pattern: "when an item enters", help: "An item was moved into the region. `the item` is the one." },
  { id: "leaves", category: "events", in: ["canvas", "region"], pattern: "when an item leaves", help: "An item was moved out of the region. `the item` is the one." },
  { id: "receive", category: "events", in: ANY, pattern: "when I receive {message:atom}", help: "That message was broadcast, or sent here." },
  { id: "passes", category: "events", in: ["canvas", "connector"], pattern: "when a message passes", help: "A message sent along connectors is passing along this one." },
  { id: "opens", category: "events", in: ["canvas"], pattern: "when canvas opens", help: "The canvas was opened." },
  { id: "closes", category: "events", in: ["canvas"], pattern: "when canvas closes", help: "The canvas is closing." },
  { id: "key", category: "events", in: ["canvas"], pattern: "when key {key:atom} pressed", help: "A key was pressed with the canvas in front." },
  { id: "every", category: "events", in: ANY, pattern: "every {interval}", help: "On the heartbeat, this often, while the canvas is open." },
  { id: "at", category: "events", in: ["canvas"], pattern: "at {time:atom} [on {days:atom}]", help: "At a time of day, if the canvas is open then." },
];

/** The C-blocks: they hold other blocks, down to their `end`. */
export const BLOCKS: Entry[] = [
  { id: "if", category: "control", pattern: "if {test}", help: "Only if the test holds. Can have `else` and `else if`." },
  { id: "repeat-until", category: "control", pattern: "repeat until {test}", help: "Over and over, until the test holds." },
  { id: "repeat-while", category: "control", pattern: "repeat while {test}", help: "Over and over, while the test holds." },
  { id: "for-each", category: "control", pattern: "for each {var:ident} in {list}", help: "Once for each item of a list, with the variable set to it." },
  { id: "repeat", category: "control", pattern: "repeat {count} [times]", help: "So many times." },
];

export const COMMANDS: Entry[] = [
  // Attributes
  { id: "set-attr", category: "attributes", pattern: "set {attr:attr} of {item} to {value}", help: "Set an item's attribute, its own or a built-in one." },
  { id: "set-var", category: "attributes", pattern: "set {var:ident} to {value}", help: "Set a variable, for this run of the script." },
  { id: "change-attr", category: "attributes", pattern: "change {attr:attr} of {item} by {by}", help: "Add to an item's attribute (take away with a minus)." },
  { id: "change-var", category: "attributes", pattern: "change {var:ident} by {by}", help: "Add to a variable." },
  { id: "stamp-like", category: "attributes", pattern: "stamp {items} like {item}", help: "Give items another item's looks and own attributes." },
  { id: "stamp-with", category: "attributes", pattern: "stamp {items} with {pairs:pairs}", help: "Give items these attributes at once." },
  // Looks
  { id: "show", category: "looks", pattern: "show {item}", help: "Show a hidden item." },
  { id: "hide", category: "looks", pattern: "hide {item}", help: "Hide an item." },
  { id: "say", category: "looks", pattern: "say {text} [for {duration}]", help: "A speech bubble beside this item." },
  { id: "flash", category: "looks", pattern: "flash {item}", help: "Flash an item, to draw the eye." },
  // Motion
  { id: "front", category: "motion", pattern: "bring {item} to front", help: "Above everything else." },
  { id: "back", category: "motion", pattern: "bring {item} to back", help: "Below everything else." },
  { id: "move-to", category: "motion", pattern: "move {item} to {x:atom} {y:atom}", help: "Put an item at a place." },
  { id: "move-by", category: "motion", pattern: "move {item} by {dx:atom} {dy:atom}", help: "Move an item so far." },
  { id: "glide-xy", category: "motion", pattern: "glide {item} to {x:atom} {y:atom} in {duration}", help: "Move an item to a place, smoothly." },
  { id: "glide", category: "motion", pattern: "glide {item} to {target} in {duration}", help: "Move an item to another item or a region, smoothly." },
  { id: "resize", category: "motion", pattern: "resize {item} to {w:atom} {h:atom}", help: "Give an item a size." },
  { id: "put-in", category: "motion", pattern: "put {item} in {region}", help: "Move an item into a region." },
  { id: "arrange-grid", category: "motion", pattern: "arrange {items} in a grid by {attr:attr} [in {duration}]", help: "Lay items out in a grid, in an attribute's order." },
  { id: "arrange", category: "motion", pattern: "arrange {items} by {attr:attr} along {axis:x|y} from {from:atom} to {to:atom} [in {duration}]", help: "Lay items along a line by an attribute: a timeline, a ranking." },
  // Make
  { id: "create", category: "make", pattern: "create note {text:atom} [at {x:atom} {y:atom}] [from prototype {prototype:atom}]", help: "Make a note. It is `the new item` after." },
  { id: "connect", category: "make", pattern: "connect {from:atom} to {to:atom} [with label {label:atom}]", help: "Draw a connector between two items." },
  { id: "duplicate", category: "make", pattern: "duplicate {item}", help: "Copy an item. The copy is `the new item`." },
  { id: "delete", category: "make", pattern: "delete {item}", help: "Delete an item (one undo brings it back)." },
  // Control
  { id: "wait-until", category: "control", pattern: "wait until {test}", help: "Wait until the test holds." },
  { id: "wait", category: "control", pattern: "wait {duration}", help: "Wait so long." },
  { id: "stop-script", category: "control", pattern: "stop this script", help: "Stop here." },
  { id: "stop-all", category: "control", pattern: "stop all", help: "Stop every script on the canvas." },
  { id: "stop-message", category: "messages", pattern: "stop the message", help: "Under “when a message passes”: the message goes no further along." },
  { id: "pass", category: "control", pattern: "pass", help: "Let the message go on up: to the prototype, the region, the canvas." },
  // Messages
  { id: "broadcast", category: "messages", pattern: "broadcast {message:atom} [with {value:atom}] [and wait]", help: "Every script listening for the message runs." },
  { id: "send-along", category: "messages", pattern: "send {message:atom} along {dir:outgoing|incoming} [with {value:atom}]", help: "Send a message down this item's connectors, to the items at their ends." },
  { id: "send", category: "messages", pattern: "send {message:atom} to {item} [with {value:atom}]", help: "Send a message to one item. If it doesn't answer, it goes on up." },
  // Ask and tell
  { id: "ask-along", category: "ask", pattern: "ask [{question:atom}] along {dir:outgoing|incoming}", help: "Offer this item's connectors, by their labels. `answer` is the one picked." },
  { id: "ask", category: "ask", pattern: "ask {question:atom} [with choices {choices:many}]", help: "Ask a question. `answer` is the reply." },
  { id: "notify", category: "ask", pattern: "notify {text}", help: "A desktop notification." },
  { id: "play", category: "ask", pattern: "play sound {sound:atom}", help: "Play one of Talaris's sounds." },
  { id: "log", category: "ask", pattern: "log {value}", help: "Write a value to the script's log, to see what is going on." },
  // Go
  { id: "open", category: "go", pattern: "open {item}", help: "Open an item's thing, as a double click does." },
  { id: "go-canvas", category: "go", pattern: "go to canvas {canvas:atom}", help: "Go to another canvas." },
  { id: "zoom", category: "go", pattern: "zoom to {item} [in {duration}]", help: "Bring an item to the middle of the view." },
];

/** The reporters: values made by a block with slots of its own. */
export const REPORTERS: Entry[] = [
  { id: "items-where", category: "attributes", pattern: "items where {test}", help: "Every item on the canvas the test holds for. `it` is the item tested." },
  { id: "items-in", category: "attributes", pattern: "items in {region:atom}", help: "The items in a region." },
  { id: "items-connected", category: "attributes", pattern: "items connected to {item:atom}", help: "The items at the other end of an item's connectors." },
  { id: "items-made", category: "attributes", pattern: "items made from {prototype:atom}", help: "The items made from a prototype, at any depth." },
  { id: "items-from", category: "attributes", pattern: "items from {item:atom}", help: "The items an item's connectors go to." },
  { id: "items-to", category: "attributes", pattern: "items to {item:atom}", help: "The items whose connectors come to this one." },
  { id: "items", category: "attributes", pattern: "items", help: "Every item on the canvas." },
  { id: "item", category: "attributes", pattern: "item {name:atom}", help: "An item, by its name." },
  { id: "region", category: "attributes", pattern: "region {name:atom}", help: "A region, by its title." },
  { id: "count", category: "tests", pattern: "count of {list:atom}", help: "How many." },
  { id: "sum", category: "tests", pattern: "sum of {list:atom}", help: "All the numbers added up: `sum of cost of items`." },
  { id: "average", category: "tests", pattern: "average of {list:atom}", help: "The average." },
  { id: "min", category: "tests", pattern: "min of {list:atom}", help: "The smallest." },
  { id: "max", category: "tests", pattern: "max of {list:atom}", help: "The largest." },
  { id: "first", category: "tests", pattern: "first of {list:atom}", help: "The first." },
  { id: "last", category: "tests", pattern: "last of {list:atom}", help: "The last." },
  { id: "any", category: "tests", pattern: "any of {list:atom}", help: "One, at random." },
  { id: "sorted", category: "tests", pattern: "sorted {list:atom} by {attr:attr}", help: "A list in an attribute's order." },
  { id: "join", category: "tests", pattern: "join {a:atom} {b:atom}", help: "Two texts as one." },
  { id: "round", category: "tests", pattern: "round {n:atom}", help: "To the nearest whole number." },
  { id: "random", category: "tests", pattern: "random {from:atom} to {to:atom}", help: "A whole number, at random, from one to the other." },
  { id: "date", category: "tests", pattern: "date {text:atom}", help: "A date: `date \"2027-01-15\"`." },
  { id: "time", category: "tests", pattern: "time {text:atom}", help: "A time of day: `time \"9:30\"`." },
  { id: "since", category: "tests", pattern: "{unit:days|hours|minutes|weeks} since {date:atom}", help: "How long ago, in whole units." },
  { id: "until", category: "tests", pattern: "{unit:days|hours|minutes|weeks} until {date:atom}", help: "How long to go, in whole units." },
  { id: "next-tour", category: "go", pattern: "next in tour", help: "The item after the one shown, in tour order." },
  { id: "previous-tour", category: "go", pattern: "previous in tour", help: "The item before the one shown, in tour order." },
];

/** Values that are a word or two of their own. */
export const WORDS: { w: string; help: string }[] = [
  { w: "me", help: "The thing this script is on." },
  { w: "canvas", help: "The canvas." },
  { w: "it", help: "In `items where`: the item being tested." },
  { w: "card", help: "This item's card in the Library: `status of card`." },
  { w: "the selection", help: "The items selected on the canvas now." },
  { w: "the clicked item", help: "The item clicked, in a script it reached by going up." },
  { w: "the item", help: "In `when an item enters` or `leaves`: the item." },
  { w: "the new item", help: "The item last made by `create` or `duplicate`." },
  { w: "answer", help: "The reply to the last `ask`." },
  { w: "message value", help: "What came with the message (`broadcast \"score\" with 5`)." },
  { w: "today", help: "Today's date." },
  { w: "tomorrow", help: "Tomorrow's date." },
  { w: "yesterday", help: "Yesterday's date." },
  { w: "now", help: "This moment." },
];

/** Things `me` and `self` name the same; the short forms are read and written out long. */
export const SYNONYMS: Record<string, string> = { self: "me", yes: "true", no: "false" };

export const UNITS = ["second", "seconds", "minute", "minutes", "hour", "hours", "day", "days", "week", "weeks"];

/** Built-in attributes, by what has them. Your own are any other name. */
export const ATTRIBUTES: { name: string; of: string; help: string; readOnly?: boolean }[] = [
  { name: "name", of: "item", help: "The first line of its text." },
  { name: "text", of: "item", help: "All of its text." },
  { name: "x", of: "item", help: "Across, from the canvas's left." },
  { name: "y", of: "item", help: "Down, from the canvas's top." },
  { name: "width", of: "item", help: "" },
  { name: "height", of: "item", help: "" },
  { name: "fill", of: "item", help: "Its color." },
  { name: "stroke", of: "item", help: "Its border's color." },
  { name: "text color", of: "item", help: "" },
  { name: "shape", of: "item", help: "rectangle, rounded, ellipse, diamond …" },
  { name: "kind", of: "item", help: "note, card, shape, picture, canvas.", readOnly: true },
  { name: "picture", of: "item", help: "" },
  { name: "tags", of: "item", help: "" },
  { name: "region", of: "item", help: "The region it is in.", readOnly: true },
  { name: "connectors", of: "item", help: "Its connectors.", readOnly: true },
  { name: "prototype", of: "item", help: "The item it is made from." },
  { name: "tour", of: "item", help: "Its place in the tour: a number." },
  { name: "card", of: "item", help: "Its card in the Library.", readOnly: true },
  { name: "from", of: "connector", help: "The item it starts at." },
  { name: "to", of: "connector", help: "The item it goes to." },
  { name: "label", of: "connector", help: "" },
  { name: "color", of: "connector", help: "" },
  { name: "style", of: "connector", help: "solid, dashed, dotted." },
  { name: "title", of: "region", help: "" },
  { name: "members", of: "region", help: "The items in it.", readOnly: true },
  { name: "status", of: "card", help: "A task's status, from the Library." },
  { name: "due", of: "card", help: "A task's due date." },
  { name: "words", of: "card", help: "A page's word count.", readOnly: true },
  { name: "done", of: "card", help: "Whether a task is done. Set it to true or false." },
  { name: "start", of: "card", help: "When a task is available from." },
  { name: "modified", of: "card", help: "When it last changed.", readOnly: true },
  { name: "weekday", of: "date", help: "Monday, Tuesday …", readOnly: true },
  { name: "day", of: "date", help: "", readOnly: true },
  { name: "month", of: "date", help: "", readOnly: true },
  { name: "year", of: "date", help: "", readOnly: true },
  { name: "hour", of: "date", help: "", readOnly: true },
  { name: "minute", of: "date", help: "", readOnly: true },
  { name: "length", of: "text", help: "How many letters.", readOnly: true },
];

/** The infix operators, by how tightly they bind (higher first in a sum: `*` before `+`). */
export const INFIX: { op: string; prec: number; help: string }[] = [
  { op: "or", prec: 1, help: "Either holds." },
  { op: "and", prec: 2, help: "Both hold." },
  { op: "is", prec: 4, help: "The same (`=` reads the same)." },
  { op: "is not", prec: 4, help: "Not the same (`!=` reads the same)." },
  { op: "<", prec: 4, help: "" },
  { op: ">", prec: 4, help: "" },
  { op: "<=", prec: 4, help: "" },
  { op: ">=", prec: 4, help: "" },
  { op: "contains", prec: 4, help: "A text holds another, or a list an item." },
  { op: "is before", prec: 4, help: "A date before another." },
  { op: "is after", prec: 4, help: "A date after another." },
  { op: "is in", prec: 4, help: "An item in a region, or a value in a list." },
  { op: "is made from", prec: 4, help: "An item made from a prototype." },
  { op: "as", prec: 5, help: "A date shown so: `today as \"Mon Jan 15\"`." },
  { op: "+", prec: 6, help: "" },
  { op: "-", prec: 6, help: "" },
  { op: "*", prec: 7, help: "" },
  { op: "/", prec: 7, help: "" },
  { op: "mod", prec: 7, help: "What is left over." },
];

/** Tests with nothing after them. */
export const POSTFIX: { op: string; help: string }[] = [
  { op: "is today", help: "" },
  { op: "is past", help: "A date or time already gone." },
  { op: "is this week", help: "" },
  { op: "is empty", help: "No text, no items, nothing set." },
  { op: "is not today", help: "" },
  { op: "is not past", help: "" },
  { op: "is not empty", help: "" },
];

/** Operators as they may be typed, and as they are written. */
export const OP_SPELLINGS: Record<string, string> = {
  "=": "is", "==": "is", "!=": "is not", "≠": "is not", "≤": "<=", "≥": ">=", "×": "*", "÷": "/",
};

export const PREC = { test: 0, not: 3, compare: 4, as: 5, sum: 6, product: 7, neg: 8, atom: 9 } as const;

export const ATTR_TYPES = ["text", "number", "date", "color", "yes or no"] as const;

/** Words that are the language's own: none is a variable's name or an attribute's (but those `ATTRIBUTES` allow). */
export const RESERVED = new Set([
  "when", "every", "at", "if", "else", "end", "repeat", "for", "each", "in", "until", "while", "times",
  "to", "of", "by", "with", "and", "or", "not", "is", "contains", "as", "mod", "me", "self", "it",
  "the", "true", "false", "yes", "no", "attribute", "where", "along", "from", "like", "into",
]);
