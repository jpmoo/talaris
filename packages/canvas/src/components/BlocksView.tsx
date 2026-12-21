// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * A script as blocks (docs/CANVAS-SCRIPT.md, "The block editor"): Blockly, drawn in
 * Scratch's shapes (the Zelos renderer) and Talaris's colors, holding only the
 * editor. The blocks and their palette come from the language's table
 * (@talaris/script's blocks.ts); what is saved is the text, printed from the tree
 * the blocks make, so the blocks and the text are the same script.
 *
 * Loaded only when asked for: Blockly is about a megabyte.
 */
import { useEffect, useRef } from "react";
import { ATTRIBUTES, CATEGORY_COLORS, blockDefinitions, fromBlocks, parse, print, toBlocks, toolbox, type BlockJSON, type Ref, type WorkspaceJSON } from "@talaris/script";
import { askText, scriptContext, scriptText, setScriptText } from "../scripts.ts";

type B = typeof import("blockly");
let loaded: Promise<B> | null = null;
/** Blockly, once, with the language's blocks and the attribute field defined in it. */
function blockly(): Promise<B> {
  loaded ??= import("blockly").then((Blockly) => {
    Blockly.common.defineBlocksWithJsonArray(blockDefinitions() as never);
    defineAttrField(Blockly);
    return Blockly;
  });
  return loaded;
}

/** Names typed in as new attributes this time: offered with the rest. */
const named = new Set<string>();
const NEW = "\u0000new";

/**
 * An attribute's name, chosen as Scratch chooses: a dropdown of the names there are — the built-in ones and those the
 * canvas's items have — and "New attribute…" for one that isn't yet.
 */
function defineAttrField(Blockly: B) {
  const options = (current?: string): [string, string][] => {
    const own = scriptContext().attributes;
    const all = [...new Set([...(current ? [current] : []), ...own, ...named, ...ATTRIBUTES.map((a) => a.name)])].filter(Boolean);
    return [...all.map((n) => [n, n] as [string, string]), ["New attribute…", NEW]];
  };
  class FieldAttr extends Blockly.FieldDropdown {
    constructor(value?: string) {
      super(function (this: FieldAttr) { return options(this.getValue?.() ?? value); } as never);
      if (value) { named.add(value); this.setValue(value); }
    }
    static override fromJson(o: object) { return new FieldAttr((o as { text?: string }).text); }
    protected override doClassValidation_(v?: string): string | null {
      if (v === NEW) {
        void askText("New attribute's name").then((name) => {
          const n = (name ?? "").trim().replace(/\s+/g, " ");
          if (n) { named.add(n); this.setValue(n); }
        });
        return null;
      }
      if (typeof v === "string" && v) named.add(v);
      return super.doClassValidation_(v) as string | null;
    }
  }
  Blockly.fieldRegistry.register("field_talaris_attr", FieldAttr as never);
}

/** Talaris's look, read from the page's tokens now: block colors by category, the rest the theme's. */
function themeOf(Blockly: B) {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
  const shade = (hex: string, by: number) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [n >> 16, (n >> 8) & 255, n & 255].map((x) => Math.max(0, Math.min(255, Math.round(x + (by > 0 ? (255 - x) * by : x * by)))));
    return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
  };
  const blockStyles: Record<string, { colourPrimary: string; colourSecondary: string; colourTertiary: string; hat: string }> = {};
  const categoryStyles: Record<string, { colour: string }> = {};
  // Talaris's own palette (tokens.css): the accent and its eight muted tints, which have their light-mode twins. A
  // touch deeper than the tints themselves, so a block's white words read on it.
  const hex = (c: string) => {
    if (/^#[0-9a-f]{6}$/i.test(c)) return c;
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
    return m ? `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("")}` : "";
  };
  const token = (name: string, fallback: string) => shade(hex(v(name, fallback)) || fallback, -0.18);
  const BY_CATEGORY: Record<string, [string, string]> = {
    events: ["--accent", "#c98a5b"], control: ["--tint-8", "#c99a6b"], looks: ["--tint-3", "#9c82b4"], motion: ["--tint-1", "#6f93ad"],
    make: ["--tint-2", "#7d9c6c"], attributes: ["--tint-5", "#c27a8f"], messages: ["--tint-4", "#b39b5f"], tests: ["--tint-6", "#5fa3a0"],
    ask: ["--tint-7", "#8a95c9"], go: ["--tint-1", "#6f93ad"], library: ["--tint-6", "#5fa3a0"], values: ["--muted", "#909699"],
    comments: ["--muted", "#909699"], broken: ["--danger", "#c26b6b"],
  };
  for (const cat of Object.keys(CATEGORY_COLORS)) {
    const [name, fallback] = BY_CATEGORY[cat] ?? ["--muted", "#909699"];
    const color = token(name, fallback);
    blockStyles[`cat_${cat}`] = { colourPrimary: color, colourSecondary: shade(color, 0.25), colourTertiary: shade(color, -0.25), hat: "" };
    categoryStyles[`cat_${cat}`] = { colour: color };
  }
  blockStyles.cat_events_hat = { ...blockStyles.cat_events!, hat: "cap" };
  return Blockly.Theme.defineTheme(`talaris-${Date.now()}`, {
    name: "talaris",
    base: Blockly.Themes.Classic,
    blockStyles,
    categoryStyles,
    componentStyles: {
      workspaceBackgroundColour: v("--desk", "#16181a"),
      toolboxBackgroundColour: v("--surface", "#222528"),
      toolboxForegroundColour: v("--text", "#d5d9dc"),
      flyoutBackgroundColour: v("--surface", "#222528"),
      flyoutForegroundColour: v("--text", "#d5d9dc"),
      flyoutOpacity: 0.96,
      scrollbarColour: v("--muted", "#909699"),
      scrollbarOpacity: 0.4,
      insertionMarkerColour: v("--accent", "#c98a5b"),
      cursorColour: v("--accent", "#c98a5b"),
      selectedGlowColour: v("--accent", "#c98a5b"),
    },
    fontStyle: { family: v("--font", "sans-serif"), weight: "500", size: 11 },
    startHats: true,
  } as never);
}

type BlockSvg = import("blockly").BlockSvg;
/**
 * The workspace's blocks as they stand, read off the blocks themselves rather than through Blockly's saving: that
 * keeps a slot's stand-in (a shadow, as every slot dragged out of the palette has) as it was first made, not as typed.
 */
function liveBlocks(ws: import("blockly").WorkspaceSvg): WorkspaceJSON {
  const one = (b: BlockSvg): BlockJSON => {
    const out: BlockJSON = { type: b.type };
    const fields: Record<string, string> = {};
    const inputs: NonNullable<BlockJSON["inputs"]> = {};
    for (const input of b.inputList) {
      for (const f of input.fieldRow) if (f.name) fields[f.name] = String(f.getValue() ?? "");
      const target = input.connection?.targetBlock() as BlockSvg | null | undefined;
      if (target && input.name) inputs[input.name] = { block: one(target) };
    }
    if (Object.keys(fields).length) out.fields = fields;
    if (Object.keys(inputs).length) out.inputs = inputs;
    if (b.data) out.data = b.data;
    const note = b.getCommentText();
    if (note) out.icons = { comment: { text: note } };
    const next = b.getNextBlock() as BlockSvg | null;
    if (next) out.next = { block: one(next) };
    return out;
  };
  const blocks = (ws.getTopBlocks(false) as BlockSvg[]).map((b) => ({ ...one(b), ...b.getRelativeToSurfaceXY() }));
  return { blocks: { languageVersion: 0, blocks } };
}

export function BlocksView({ owner, onText }: { owner: Ref; onText?: (text: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onText);
  latest.current = onText;
  useEffect(() => {
    let dead = false;
    let ws: import("blockly").WorkspaceSvg | null = null;
    let soon: ReturnType<typeof setTimeout> | null = null;
    let saveNow: (() => void) | null = null;
    let unlisten: (() => void) | null = null;
    let seen = ResizeObserver.prototype ? new ResizeObserver(() => { if (ws) (ws as unknown as { resize?: () => void }).resize?.(); }) : null;
    void blockly().then((Blockly) => {
      if (dead || !host.current) return;
      ws = Blockly.inject(host.current, {
        toolbox: toolbox() as never,
        renderer: "zelos",
        // Its pictures from beside the canvas (vite.config.ts copies them), not from Blockly's site.
        media: "./blockly-media/",
        theme: themeOf(Blockly),
        trashcan: true,
        sounds: false,
        zoom: { controls: true, wheel: false, startScale: 0.72, maxScale: 1.6, minScale: 0.35, scaleSpeed: 1.15 },
        move: { scrollbars: true, drag: true, wheel: true },
      });
      const { script } = parse(scriptText(owner));
      Blockly.serialization.workspaces.load(toBlocks(script) as never, ws);
      // Changed by hand: the blocks read back into the script, and the script saved as its text.
      saveNow = () => {
        if (soon) { clearTimeout(soon); soon = null; }
        if (!ws) return;
        const text = print(fromBlocks(liveBlocks(ws)));
        if (text === scriptText(owner)) return;
        setScriptText(owner, text);
        latest.current?.(text);
      };
      // Anything Blockly tells — a slot typed in tells nothing of its own, only what is selected after — is a moment
      // to read the blocks again: cheap, and saved only when the text they make is not what is kept.
      const later = () => { if (soon) clearTimeout(soon); soon = setTimeout(() => saveNow?.(), 300); };
      ws.addChangeListener((e: { type: string }) => {
        if (e.type === Blockly.Events.FINISHED_LOADING || e.type === Blockly.Events.VIEWPORT_CHANGE) return;
        later();
      });
      // And as a slot's own editor (Blockly's, over the page) is typed in, or put away.
      const typed = (e: Event) => { if ((e.target as Element | null)?.closest?.(".blocklyWidgetDiv")) later(); };
      document.addEventListener("keyup", typed, true);
      document.addEventListener("focusout", typed, true);
      unlisten = () => { document.removeEventListener("keyup", typed, true); document.removeEventListener("focusout", typed, true); };
      seen?.observe(host.current);
      // Light or dark changed (the drawer's `mode`): the blocks drawn again in the theme's colors for it.
      const mode = new MutationObserver(() => ws?.setTheme(themeOf(Blockly)));
      mode.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "class", "style"] });
      const stopMode = () => mode.disconnect();
      const was = unlisten;
      unlisten = () => { was?.(); stopMode(); };
      latest.current?.(scriptText(owner));
    });
    return () => {
      dead = true;
      // What was changed last is saved before the blocks go, so switching to the text loses nothing.
      saveNow?.();
      unlisten?.();
      seen?.disconnect();
      seen = null;
      ws?.dispose();
    };
    // One workspace per script: a new one when the pane shows another's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner.ref, owner.id]);
  return <div className="cv-script-blocks" ref={host} />;
}
