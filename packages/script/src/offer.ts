// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * What the script editor offers as you type, and which words it colors: from the
 * table, like everything else, so a block added there is offered at once.
 *
 * At the start of a line, the blocks: a hat or a C-block comes with its `end` and
 * a place inside, a stack block with places for its slots (Tab goes from one to the
 * next). Anywhere else, values: the words (`me`, `today`), the reporters, and the
 * attributes. After `item`, `region` or `from prototype`, the canvas's own names;
 * after `broadcast`, `send` or `when I receive`, the messages already used.
 */
import { els, firstWords, type El } from "./pattern.js";
import { ATTRIBUTES, BLOCKS, COMMANDS, HATS, REPORTERS, WORDS, type Entry } from "./table.js";

export interface Offer {
  label: string;
  type: string;
  detail?: string;
  info?: string;
  snippet?: string;
}

export interface OfferContext {
  items?: string[];
  regions?: string[];
  prototypes?: string[];
  attributes?: string[];
  sounds?: string[];
}

/** A pattern's words, with a place to fill for each slot; parts that may be left out, left out. */
function snippetOf(el: El[]): string {
  const out: string[] = [];
  for (const e of el) {
    if (e.k === "lit") out.push(e.show);
    else if (e.k === "slot") out.push(e.kind === "choice" ? `\${${e.choices!.join("/")}}` : `\${${e.name}}`);
  }
  return out.join(" ");
}

/** The pattern as the palette shows it: `set [attr] of [item] to [value]`. */
function labelOf(el: El[]): string {
  const out: string[] = [];
  for (const e of el) {
    if (e.k === "lit") out.push(e.show);
    else if (e.k === "slot") out.push(e.kind === "choice" ? e.choices!.join("/") : `[${e.name}]`);
  }
  return out.join(" ");
}

const lineStart = (list: Entry[], type: string, body: boolean): Offer[] =>
  list.map((e) => {
    const el = els(e.pattern);
    const head = snippetOf(el);
    return { label: labelOf(el), type, info: e.help, snippet: body ? `${head}\n\t\${}\nend` : head };
  });

const LINE_START: Offer[] = [
  ...lineStart(HATS, "hat", true),
  ...lineStart(BLOCKS, "block", true),
  { label: "else", type: "block", info: "What happens when the “if” doesn't hold." },
  { label: "else if [test]", type: "block", snippet: "else if ${test}", info: "Another test, when the one before didn't hold." },
  { label: "end", type: "block", info: "Closes the hat or block above." },
  ...lineStart(COMMANDS, "command", false),
  { label: "attribute [name]", type: "command", snippet: "attribute ${name}, ${text}", info: "The canvas's script: an attribute every item can have, with a type, a default and choices." },
];

const VALUES: Offer[] = [
  ...WORDS.map((w) => ({ label: w.w, type: "value", info: w.help })),
  ...REPORTERS.map((r) => ({ label: labelOf(els(r.pattern)), type: "reporter", info: r.help, snippet: snippetOf(els(r.pattern)) })),
  { label: "true", type: "value" },
  { label: "false", type: "value" },
];

const quoted = (names: string[] | undefined, type: string): Offer[] =>
  [...new Set(names ?? [])].filter(Boolean).map((n) => ({ label: `"${n}"`, type }));

/** The messages a script names: broadcast, sent, or listened for. */
function messagesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:broadcast|send|receive)\s+["“]([^"”]+)["”]/gi)) out.add(m[1]!);
  return [...out];
}

export function offers(before: string, text: string, ctx: OfferContext = {}): Offer[] {
  const b = before.replace(/\s+$/, " ");
  const trimmed = before.trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmed) return LINE_START;
  // The first words of a block typed (`when `, `bring me to `): the blocks that begin so, as well as what may fill a slot there.
  const begun = LINE_START.filter((o) => o.label.toLowerCase().startsWith(trimmed + " "));
  if (/\b(item|items connected to|items from|items to)\s$/i.test(b) || /\bstamp\b.*\blike\s$/i.test(b)) return [...quoted(ctx.items, "item"), ...VALUES.filter((v) => v.type === "value")];
  if (/\b(region|in region|items in)\s$/i.test(b)) return quoted(ctx.regions, "region");
  if (/\b(prototype|made from)\s$/i.test(b)) return quoted(ctx.prototypes, "prototype");
  if (/\b(broadcast|receive)\s$/i.test(b) || /^\s*send\s$/i.test(b)) return quoted(messagesIn(text), "message");
  if (/\bplay sound\s$/i.test(b)) return quoted(ctx.sounds, "sound");
  // The canvas's own first: a `status` its items have is theirs, though a card has one too.
  const own = [...new Set(ctx.attributes ?? [])].filter((a) => !ATTRIBUTES.some((x) => x.name === a && x.of !== "card"));
  const attrs: Offer[] = [
    ...own.map((a) => ({ label: a, type: "attribute", detail: "its own" })),
    ...ATTRIBUTES.filter((a, i, all) => all.findIndex((x) => x.name === a.name) === i && !own.includes(a.name))
      .map((a) => ({ label: a.name, type: "attribute", detail: a.of, info: a.help || undefined })),
  ];
  // Straight after `set`, `change`, `when`, `sorted … by`: an attribute's name.
  if (/^(set|change)\s$/i.test(b.trimStart()) || /^when\s$/i.test(b.trimStart()) || /\bby\s$/i.test(b) && /\b(sorted|arrange)\b/i.test(b)) return [...begun, ...attrs];
  return [...begun, ...VALUES, ...attrs];
}

/** The words the editor colors, by kind. */
export const WORDS_TO_COLOR = {
  keywords: ["when", "every", "at", "if", "else", "end", "repeat", "for", "each", "until", "while", "times", "attribute"],
  commands: [...new Set([...COMMANDS, ...BLOCKS].flatMap((e) => firstWords(els(e.pattern)) ?? []))],
  values: ["me", "self", "canvas", "it", "card", "answer", "today", "tomorrow", "yesterday", "now", "true", "false", "yes", "no", "selection"],
  operators: ["and", "or", "not", "is", "of", "contains", "as", "mod", "to", "by", "with", "in", "where", "from", "like", "the", "along", "before", "after"],
};
