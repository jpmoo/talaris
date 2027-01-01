// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The tool strip: what you put on the canvas, and where it goes.
 *
 * The Mac's, ported rather than invented — `CanvasToolStrip` in
 * `CanvasSurface.swift`. Four tools, each **dragged** onto the surface rather
 * than clicked: a tool that adds something in the middle of the screen is a tool
 * you then have to move, and on a canvas the placing *is* the work.
 *
 * Talaria's own code, not part of the fork. Hermes has no tool strip — it fills
 * a canvas from a collection — so there is nothing here to keep in step with it,
 * and the strip writes through the same seam everything else does.
 *
 * Where a drop lands is worked out from the view's pan and zoom as the canvas
 * keeps them (signals.ts, `viewport`): a screen point becomes a document point
 * without this having to know anything else about the surface it sits on.
 */
import { clipOf, middle, placeClip } from "../clipboard.ts";
import { ScrapsPanel, SaveScrap, UpdateScrap } from "./Scraps.tsx";
import { ShapeMark } from "./ShapeMark.tsx";
import type { Clip } from "@talaris/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { Calendar, CheckSquare, Eraser, FileText, Hash, Highlighter, Image as ImageIcon, Network, PenLine, PenOff, Puzzle, Redo2, Search, SquareDashed, StickyNote, Trash2, Undo2, User } from "lucide-react";
import { canRedo, canUndo, chooseColor, chooseSize, chooseTool, clearInk, inkState, INK_COLORS, INK_SIZES, onInk, redo, resolveColor, setInk, undo } from "../ink.ts";
import { CustomColor } from "./CustomColor.tsx";
import { ask, commit, document_, inkOf, keep, keepResized, onHistory, pictureAt, pictureKept, where } from "../api.ts";
import { hearDrawer, tellDrawer } from "../protocol.ts";
import { onCanvas, onSignal, selectArmed, signal, viewport } from "../signals.ts";
import { inField, useKey } from "../keys.ts";
import { exportCanvas } from "../export.ts";
import { type CanvasItem } from "../document.ts";
import { newMap } from "../mindmap.ts";
import { createPortal } from "react-dom";
import { BringIn, type BringKind } from "./BringIn.tsx";
import { TagPicker } from "./TagPicker.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { cardKind } from "../cards.ts";
import type { Summary } from "../entities.ts";

/** The six the format has, in the Mac's order. */
/*
 * The shapes, in the renderer's own names.
 *
 * This list used to carry `roundedRectangle` and `plain`, and `CanvasView` has
 * never heard of either: its vocabulary is an absent shape for the rounded
 * default, then `rectangle`, `ellipse`, `triangle` and `postIt`. A node dropped
 * as a "roundedRectangle" matched no rule at all and fell through to the sticky
 * styling underneath — which is how choosing Rounded produced a post-it.
 *
 * `""` is the absent one. It is stored as `null`, because that is what the
 * document says and what every reader of it expects.
 */
const SHAPES: { key: string; name: string }[] = [
  // Words on the canvas and nothing else. It is a real value in the document —
  // a picture is placed as one, meaning no paper behind and no line around —
  // and it differs from the rounded default only in wearing no border, which is
  // what `defaults` gives it.
  { key: "plain", name: "Plain text" },
  { key: "", name: "Rounded" },
  { key: "rectangle", name: "Rectangle" },
  { key: "ellipse", name: "Ellipse" },
  { key: "triangle", name: "Triangle" },
  { key: "postIt", name: "Post-it" },
];

/** What the daemon gives a shape when nobody has said otherwise. */
function defaults(shape: string): { fill: string | null; strokeWidth: number } {
  if (shape === "postIt") return { fill: "#fdf3b6", strokeWidth: 0 };
  // Zero is not the same as unset here — `borderOf` reads an explicit zero as
  // "no border" and an absent one as "whatever the stylesheet says". Plain text
  // means the first.
  if (shape === "plain") return { fill: null, strokeWidth: 0 };
  // Talaris: a shape comes in filled, so it reads as a thing on the canvas
  // rather than a loose outline. The fill is the theme's, named rather than
  // written as a color, so a light theme gets a light card; `readableOn` sees
  // no hex in it and leaves the ink to the stylesheet's text.
  return { fill: "var(--shape-fill)", strokeWidth: 1.5 };
}

const id = () => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A screen point, in document coordinates. */
function atPoint(clientX: number, clientY: number): { x: number; y: number } {
  const at = onCanvas(clientX, clientY);
  return { x: Math.round(at.x), y: Math.round(at.y) };
}
/** The canvas's surface on the screen. */
const wrapBox = () => viewport.get().wrap?.getBoundingClientRect();

const LATER = false as boolean;

export function CanvasTools() {
  const [shape, setShape] = useState("postIt");
  const [shapesOpen, setShapesOpen] = useState(false);
  const [fileOpen, setFileOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ id: string; title: string; typeName?: string }[]>([]);
  const [dragging, setDragging] = useState<string | null>(null);
  /*
   * The Select tool: a mode rather than an action.
   *
   * The Mac calls it "a mode tool that is currently on" and leaves it on until
   * it is turned off, which is what makes it worth having — arming it once and
   * sweeping three groups is the gesture; a tool that disarmed itself after one
   * would be a worse shift key.
   *
   * The flag lives on the root because the canvas is a sibling of this strip,
   * not a child of it, and a dataset attribute is the one channel both can see
   * without either owning the other.
   */
  const [selecting, setSelecting] = useState(false);
  // Ink (ink.ts): its tool, color and size, drawn again as they change.
  const [, inkChanged] = useState(0);
  useEffect(() => onInk(() => inkChanged((n) => n + 1)), []);
  useEffect(() => onHistory(() => inkChanged((n) => n + 1)), []);
  const ink = inkState();
  // The ink bar put out of the way, the pen still drawing: the pen's button brings it back.
  const [inkBarTucked, setInkBarTucked] = useState(false);
  const inkLeave = useRef<number | null>(null);
  // Every stroke at once is asked about first: the button is a finger's width from Undo.
  const [clearingInk, setClearingInk] = useState(false);
  // Told to the canvas (signals.ts), and on the root for the stylesheet's cursor.
  useEffect(() => {
    selectArmed.set(selecting);
    if (selecting) window.document.documentElement.dataset.select = "on";
    else delete window.document.documentElement.dataset.select;
  }, [selecting]);
  // Escape puts the Select tool down — a tool in hand (keys.ts). Not in a field, where Escape is the field's.
  useKey("tool", (e) => {
    if (e.key !== "Escape" || inField(e)) return;
    setSelecting(false);
    return true;
  }, selecting);
  const loader = useRef<HTMLInputElement>(null);
  const picture = useRef<HTMLInputElement>(null);

  /** Write one item into the document: drawn as the document changes, written now. */
  async function place(item: CanvasItem) {
    const doc = document_();
    doc.items = [...doc.items, item];
    await commit();
  }

  /*
   * A double-click on bare canvas drops one too, in whatever shape is selected.
   *
   * Asked for rather than duplicated. The canvas is a sibling of this strip and
   * neither owns the other (signals.ts): the canvas says where, and the strip,
   * which is the thing that knows what a new node is, makes it. Copying
   * `defaults` over there would have been a second answer to that question, free
   * to drift.
   */
  useEffect(() => onSignal("drop-text", (at) => dropText(at.x, at.y)));

  /*
   * "Bring in…", asked for by the canvas's own right-click menu — the same
   * sibling arrangement as the drop above. The canvas says where; the strip,
   * which owns placing things, opens the search there and places the card.
   */
  const [bringing, setBringing] = useState<{ x: number; y: number; kind?: BringKind } | null>(null);
  useEffect(() => onSignal("bring-in", (at) => setBringing(at)), []);
  const closeBringing = useCallback(() => setBringing(null), []);

  // The scraps, and saving one: asked for by the canvas's menus, as "Bring in…" is.
  const [scrapping, setScrapping] = useState<{ x: number; y: number; clip?: Clip; selected?: string[]; over?: string } | null>(null);
  useEffect(() => onSignal("scraps", (at) => setScrapping(at)), []);
  useEffect(() => onSignal("save-scrap", ({ x, y, selected }) => { const clip = clipOf(selected); if (clip) setScrapping({ x, y, clip, selected }); }), []);
  useEffect(() => onSignal("save-over", ({ x, y, name, selected }) => setScrapping({ x, y, selected, over: name })), []);
  const closeScraps = useCallback(() => setScrapping(null), []);

  /**
   * An entity, placed as a card at the point the canvas was right-clicked.
   *
   * `seen` is written now, from the search row, so the card has a title to draw
   * before the core is asked about it. A task or an event has its few lines
   * and no more, so they come in a little shorter than a note.
   */
  function bringIn(s: Summary, clientX: number, clientY: number) {
    const at = atPoint(clientX, clientY);
    const kind = cardKind(s.kinds ?? []);
    const h = kind === "task" ? 72 : kind === "event" ? 96 : kind === "contact" ? 76 : 110;
    void place({ id: id(), kind: "card", entity: s.id, x: at.x, y: at.y, w: 240, h, seen: { title: s.title, kind } });
  }

  /** The root of a mind map (mindmap.ts), in a map's own look, to be written in at once. */
  function dropMind(clientX: number, clientY: number) {
    const at = atPoint(clientX, clientY);
    const root = newMap(at.x, at.y);
    void place(root).then(() => signal("edit-node", { id: root.id }));
  }

  function dropText(clientX: number, clientY: number) {
    const at = atPoint(clientX, clientY);
    const { fill, strokeWidth } = defaults(shape);
    const made = id();
    void place({
      id: made,
      x: at.x - 110, y: at.y - 65, w: 220, h: 130,
      // The rounded default is an *absent* key, not a value — `canvas.json` says
      // so and `document.ts` reads it that way. Writing a name for the default
      // would put a shape in the file that nothing there has ever meant.
      text: "", ...(shape ? { shape } : {}), fill, strokeWidth,
    // Talaris: a new note is placed to be written in, so the canvas opens it
    // at once — asked of it, for the same sibling reason as the drop.
    }).then(() => signal("edit-node", { id: made }));
  }

  async function dropBlock(clientX: number, clientY: number, blockId: string) {
    const at = atPoint(clientX, clientY);
    await place({ id: id(), x: at.x - 115, y: at.y - 45, w: 230, h: 90, blockId });
  }

  /*
   * Searching the library — through the daemon, which reads the mirror.
   *
   * The Mac's `find` tool, and the distinction that matters: Hermes' own canvas
   * has a search box wired to its `/blocks/query`, which is Hermes' API and off
   * limits here. This asks the daemon, which answers from the local mirror
   * built out of the interchange — so it also works with the network down,
   * which the Hermes one could never do.
   */
  useEffect(() => {
    if (!finding) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const q = query.trim().toLowerCase();
      if (!q) return setFound([]);
      try {
        const spotlight = await ask<{ items: { id: string; title: string; typeName?: string }[] }>(
          "GET", "/spotlight",
        );
        if (cancelled) return;
        const taken = new Set(document_().items.map((i) => i.blockId).filter(Boolean));
        setFound(
          (spotlight.items ?? [])
            .filter((b) => !taken.has(b.id) && (b.title ?? "").toLowerCase().includes(q))
            .slice(0, 8),
        );
      } catch {
        setFound([]);
      }
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, finding]);

  /**
   * A picture, small enough to be one node among many.
   *
   * Resized before it is kept, to the Mac's own long edge: 380 is "big enough to
   * see, small enough that a screenshot of a whole display does not become the
   * canvas". It also has to fit down the only road there is — the body rides in
   * a header capped at 96 KB — so the quality steps down until it does, rather
   * than failing at the last moment on a picture somebody has already chosen.
   */
  /** The tool's own way in; the same road a paste takes. */
  async function addPicture(file: (Blob & { name?: string }) | string, at?: { x: number; y: number }) {
    let kept: { name: string; w: number; h: number };
    try { kept = await (typeof file === "string" ? pictureKept(file) : keepResized(file)); } catch (err) { say(String((err as Error).message || err)); return; }
    const box = wrapBox();
    const c = at ?? { x: (box?.left ?? 0) + (box?.width ?? 900) / 2, y: (box?.top ?? 0) + (box?.height ?? 600) / 2 };
    const mid = atPoint(c.x, c.y);
    // Several pasted one after another: each a little further on, not hidden exactly behind the next.
    const onto = () => document_().items.some((i) => Math.abs(i.x + i.w / 2 - mid.x) < 12 && Math.abs(i.y + i.h / 2 - mid.y) < 12);
    while (onto()) { mid.x += 32; mid.y += 32; }
    await place({
      id: id(),
      x: mid.x - Math.round(kept.w / 2), y: mid.y - Math.round(kept.h / 2), w: kept.w, h: kept.h,
      image: kept.name, images: [kept.name], showImage: true,
      // A picture is the node. No paper behind it and no line around it — the
      // photograph has its own edges.
      shape: "plain", fill: null, strokeWidth: 0,
    });
  }

  const say = (text: string) => tellDrawer({ talaris: "status", text });
  const isLocked = () => viewport.get().locked;
  const [pictureOpen, setPictureOpen] = useState(false);
  const onWeb = !!(window.parent as unknown as { TALARIS_WEB?: unknown }).TALARIS_WEB;

  /*
   * A picture pasted (Ctrl+V), wherever the keys are on the canvas: in the middle of what shows, or where "Paste
   * picture" was asked for. Not into words being written — a note's editor takes its own.
   */
  const pasteAt = useRef<{ x: number; y: number } | undefined>(undefined);
  const heard = useRef(false);
  const add = useRef(addPicture);
  add.current = addPicture;
  useEffect(() => {
    const pasted = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.defaultPrevented || isLocked() || t?.closest?.("input, textarea, [contenteditable=true], .cm-editor")) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (!file) return;
      e.preventDefault();
      heard.current = true;
      void add.current(file, pasteAt.current);
    };
    window.document.addEventListener("paste", pasted);
    return () => window.document.removeEventListener("paste", pasted);
  }, []);

  /** From a file: a browser's own chooser (a tablet's photographs, its camera); on the desktop, the drawer's (ui/drawer.js). */
  const drawer = window.parent as unknown as {
    talarisPickPictures?: (project: string, canvas: string) => void;
    talarisTakePictures?: (canvas: string) => string[];
  };
  function choosePicture() {
    setPictureOpen(false);
    if (isLocked()) return;
    if (onWeb || !drawer.talarisPickPictures) picture.current?.click();
    else drawer.talarisPickPictures(where.project, where.canvas);
  }
  useEffect(() => {
    const take = async () => { for (const path of drawer.talarisTakePictures?.(where.canvas) ?? []) await add.current(path); };
    const unhear = hearDrawer("pictures", () => void take());
    void take();
    return unhear;
  }, []);

  /** Pasted by a press, with no keyboard: the page asks for the clipboard itself (an iPad asks you first, with its own Paste). */
  async function pastePicture(at?: { x: number; y: number }) {
    setPictureOpen(false);
    if (isLocked()) return;
    // On the desktop the page may paste for itself, and hears it as Ctrl+V's.
    heard.current = false;
    pasteAt.current = at;
    if (!onWeb) {
      (window.document.activeElement as HTMLElement | null)?.blur?.();
      window.document.execCommand("paste");
    }
    pasteAt.current = undefined;
    if (heard.current) return;
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((x) => x.startsWith("image/"));
        if (type) { await addPicture(await item.getType(type), at); return; }
      }
      say("No picture on the clipboard");
    } catch {
      say(onWeb ? "The browser did not let the clipboard be read" : "No picture on the clipboard");
    }
  }
  const paste = useRef(pastePicture);
  paste.current = pastePicture;
  useEffect(() => onSignal("paste-picture", (at) => void paste.current(at)), []);

  /** Ask the shell for a picture of this canvas. */
  async function exportAs(kind: "png" | "pdf") {
    setFileOpen(false);
    setExporting(true);
    tellDrawer({ talaris: "status", text: `EXPORTING ${kind.toUpperCase()}…` });
    try {
      const { path, folder } = await exportCanvas(kind);
      tellDrawer({ talaris: "exported", path, folder });
    } catch (err) {
      tellDrawer({ talaris: "status", text: String((err as Error).message || err) });
    } finally {
      setExporting(false);
    }
  }

  /** One kept picture, as base64 — the shape a saved canvas carries. */
  function asBase64(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open("GET", url, true);
      x.responseType = "blob";
      x.onload = () => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("unreadable"));
        reader.readAsDataURL(x.response as Blob);
      };
      x.onerror = () => reject(new Error("gone"));
      x.send(null);
    });
  }

  /**
   * This canvas, as one file somebody can keep.
   *
   * The counterpart of `load`, and it was never written — the menu item pointed
   * at a bare `save` that is not a function, not an import and not a global, so
   * clicking it threw. `vite build` does not typecheck, so nothing said so; a
   * `tsc --noEmit` names it in one line.
   *
   * The pictures travel inside the file rather than beside it. A canvas whose
   * images live in the daemon's store is a canvas that means nothing on another
   * machine, and `load` already expects them carried this way and renames them
   * on the way back in.
   */
  async function save() {
    setFileOpen(false);
    const doc = document_();
    if (!doc) return;

    const wanted = new Set<string>();
    for (const item of doc.items ?? []) {
      if (typeof item.image === "string") wanted.add(item.image);
      for (const name of item.images ?? []) wanted.add(name);
    }
    const images: Record<string, string> = {};
    for (const name of wanted) {
      try {
        images[name] = await asBase64(pictureAt(name));
      } catch {
        // A picture that will not read is not a reason to refuse the canvas.
        // `load` shows nothing for a name it cannot find, which is the same
        // answer arrived at from the other side.
      }
    }

    /*
     * Offered as a download, which is the one way a page can produce a file —
     * and the shell is waiting for it: `_save_as` puts up the Save dialog and
     * says in its own comment that "the canvas saves a document by offering it
     * as a download". That half has been built the whole time.
     */
    const blob = new Blob([JSON.stringify({ document: doc, images }, null, 2)],
                          { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement("a");
    link.href = url;
    link.download = "canvas.json";
    window.document.body.appendChild(link);
    link.click();
    link.remove();
    // Let the download start before the blob is let go of.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  async function load(file: File) {
    setFileOpen(false);
    const text = await file.text();
    let read: { document?: unknown; items?: unknown };
    try {
      read = JSON.parse(text);
    } catch {
      return;
    }
    // A saved canvas, or a bare document. Both are things somebody might hand
    // you, and refusing the second on a technicality would be pedantry.
    const doc = (read.document ?? read) as { items?: Record<string, unknown>[] };
    if (!Array.isArray(doc.items)) return;

    /*
     * The pictures are put back first, and under new names.
     *
     * A saved canvas carries its images by the name it knew them by; this
     * machine may already have a different file under that name, or none. So
     * each one is handed to the daemon again and the document is rewritten to
     * point at whatever it is called here. Loading a canvas from another machine
     * is then the same as loading one from this one.
     */
    const carried = (read as { images?: Record<string, string> }).images ?? {};
    const renamed: Record<string, string> = {};
    for (const [was, base64] of Object.entries(carried)) {
      try {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const type = was.toLowerCase().endsWith(".png") ? "image/png"
          : was.toLowerCase().endsWith(".gif") ? "image/gif"
          : was.toLowerCase().endsWith(".webp") ? "image/webp" : "image/jpeg";
        renamed[was] = await keep(new Blob([bytes], { type }));
      } catch {
        // One picture that will not go back is not a reason to refuse the rest
        // of the canvas; the node keeps its name and shows nothing.
      }
    }
    if (Object.keys(renamed).length) {
      for (const item of doc.items) {
        if (typeof item.image === "string" && renamed[item.image]) item.image = renamed[item.image];
        if (Array.isArray(item.images)) {
          item.images = (item.images as string[]).map((n) => renamed[n] ?? n);
        }
      }
    }
    await commit(doc as never);
  }

  /*
   * The Person, Event, Task and Note tools drop a search rather than a node: what lands is
   * a card of somebody or something, found or made, so the drop point is where
   * the search opens and where its card goes.
   */
  const DROPS: Record<string, BringKind> = { person: "contact", event: "event", task: "task", note: "note" };
  const dropAt = (key: string, clientX: number, clientY: number) => {
    if (key === "text") dropText(clientX, clientY);
    else if (key === "mind") dropMind(clientX, clientY);
    else if (DROPS[key]) setBringing({ x: clientX, y: clientY, kind: DROPS[key] });
  };
  /** A click rather than a drag: the search opens in the middle of the canvas. */
  /*
   * Everything carrying a tag, put on the canvas at once: pages (a project's
   * and the undated notes), tasks, people — a card each, in a grid around the
   * middle of the view, leaving out what this canvas already shows. One write.
   */
  const [tagging, setTagging] = useState<{ x: number; y: number } | null>(null);
  async function placeTagged(tag: string) {
    setTagging(null);
    const things = await ask<{ id: string; title: string; kinds: string[] }[]>("GET", `/tags/things?tag=${encodeURIComponent(tag)}`).catch(() => []);
    const doc = document_();
    const there = new Set(doc.items.map((i) => (i as { entity?: string }).entity).filter(Boolean));
    const fresh = (things ?? []).filter((t) => !there.has(t.id));
    if (!fresh.length) return;
    const box = wrapBox();
    const mid = atPoint((box?.left ?? 0) + (box?.width ?? 800) / 2, (box?.top ?? 0) + (box?.height ?? 600) / 2);
    const cols = Math.min(4, Math.ceil(Math.sqrt(fresh.length)));
    const rows = Math.ceil(fresh.length / cols);
    const W = 240, H = 110, GAP = 30;
    const left = mid.x - (cols * W + (cols - 1) * GAP) / 2, top = mid.y - (rows * H + (rows - 1) * GAP) / 2;
    doc.items = [...doc.items, ...fresh.map((t, i) => {
      const kind = cardKind(t.kinds ?? []);
      const h = kind === "task" ? 72 : kind === "event" ? 96 : kind === "contact" ? 76 : H;
      return { id: id(), kind: "card", entity: t.id, x: left + (i % cols) * (W + GAP), y: top + Math.floor(i / cols) * (H + GAP), w: W, h, seen: { title: t.title, kind } } as CanvasItem;
    })];
    await commit();
  }

  const searchMiddle = (kind: BringKind) => {
    const box = wrapBox();
    setBringing({ x: (box?.left ?? 0) + (box?.width ?? 800) / 2, y: (box?.top ?? 0) + (box?.height ?? 600) / 2, kind });
  };

  // A pen's tap made a click here (below): the browser's own, if one comes too (Chromium's does), not a second.
  const penClicked = useRef(0);
  const tool = (key: string, title: string, node: React.ReactNode, onClick?: () => void) => (
    <button
      key={key}
      className={`tool${dragging === key ? " lifted" : ""}`}
      title={title}
      onClick={() => { if (performance.now() - penClicked.current > 700) onClick?.(); }}
      // Dragged onto the surface, in the Mac's own words: the placing is the
      // work. A plain click still drops one in the middle, for a pointer that
      // would rather not drag.
      onPointerDown={(e) => {
        if ((key !== "text" && key !== "mind" && !DROPS[key]) || e.button !== 0) return;
        e.preventDefault();
        setDragging(key);
        const button = e.currentTarget, sx = e.clientX, sy = e.clientY, pen = e.pointerType === "pen";
        const finish = (up: PointerEvent) => {
          window.removeEventListener("pointerup", finish);
          setDragging(null);
          const over = window.document.elementFromPoint(up.clientX, up.clientY);
          if (over?.closest(".cv-wrap")) { dropAt(key, up.clientX, up.clientY); return; }
          // A pen's tap, lifted where it went down: a click. Safari sends a pen no click once its press was kept from
          // starting a drag (preventDefault, above), where a finger's still comes — so the pen did nothing (2026-12-16).
          if (pen && onClick && over instanceof Node && button.contains(over) && Math.hypot(up.clientX - sx, up.clientY - sy) < 10) { penClicked.current = performance.now(); onClick(); }
        };
        window.addEventListener("pointerup", finish);
      }}
    >
      {node}
    </button>
  );

  // Escape puts an open menu of the strip's away (keys.ts), and is kept from zen while one is.
  useKey("menu", (e) => {
    if (e.key !== "Escape") return;
    setShapesOpen(false);
    setFileOpen(false);
    setPictureOpen(false);
    setFinding(false);
    setTagging(null);
    setBringing(null);
    setScrapping(null);
    return true;
  }, scrapping !== null || shapesOpen || fileOpen || pictureOpen || finding || tagging !== null || bringing !== null);

  return (
    <div className="tools">
      <div className="tool-row">
        {/*
          * One button, and it is a picture of what it will drop.
          *
          * There were two: a `Type` glyph you dragged, and a chevron beside it
          * that opened the list. Which meant the tool never showed what it was
          * about to make, and the list was a second target the width of a
          * thumbnail. Now the button wears the shape — drag it to place one,
          * click it to choose a different one — and there is nothing to aim at
          * twice.
          */}
        {tool(
          "text",
          `Drag onto the canvas — ${SHAPES.find((s) => s.key === shape)?.name}`,
          <ShapeMark shape={shape} />,
          () => setShapesOpen((o) => !o),
        )}
      </div>
      {shapesOpen && (
        // Talaris: the shapes as a row of their own pictures, named on hover —
        // the same marks the button wears, so the choice and the button agree.
        <div className="tool-menu shape-row">
          {SHAPES.map((s) => (
            <button
              key={s.key}
              className={`shape-pick${shape === s.key ? " on" : ""}`}
              title={s.name}
              aria-label={s.name}
              onClick={() => { setShape(s.key); setShapesOpen(false); }}
            >
              <ShapeMark shape={s.key} />
            </button>
          ))}
        </div>
      )}

      {/* Not yet in Talaris, each for its own reason: placing a library block
          is the Hermes plugin's; pictures need a place in the project to keep
          them; saving, loading and exporting come with the `export` verb. Kept
          here, switched off, so each returns where it was. */}
      {LATER && tool("find", "Put something from Hermes Notes here", <Search size={15} />, () => {
        setFinding((f) => !f);
        setFileOpen(false);
      })}
      {LATER && finding && (
        <div className="tool-menu wide">
          <input
            autoFocus
            className="tool-find"
            placeholder="Search the mirror…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {found.map((b) => (
            <button
              key={b.id}
              className="menu-item"
              onClick={async () => {
                setFinding(false);
                setQuery("");
                const wrap = wrapBox();
                await dropBlock((wrap?.width ?? 800) / 2, (wrap?.height ?? 600) / 2, b.id);
              }}
            >
              <span>{b.title}</span>
              {b.typeName && <span className="fine">{b.typeName}</span>}
            </button>
          ))}
        </div>
      )}

      {tool("person", "Drag onto the canvas — a person", <User size={15} />, () => searchMiddle("contact"))}
      {tool("event", "Drag onto the canvas — an event", <Calendar size={15} />, () => searchMiddle("event"))}
      {tool("task", "Drag onto the canvas — a task", <CheckSquare size={15} />, () => searchMiddle("task"))}
      {tool("note", "Drag onto the canvas — a note or page", <StickyNote size={15} />, () => searchMiddle("note"))}
      {tool("mind", "Drag onto the canvas — a mind map", <Network size={15} />, () => {
        const box = wrapBox();
        dropMind((box?.left ?? 0) + (box?.width ?? 800) / 2, (box?.top ?? 0) + (box?.height ?? 600) / 2);
      })}
      {tool("tag", "Everything with a tag, onto the canvas", <Hash size={15} />, () => {
        const box = wrapBox();
        setTagging({ x: (box?.left ?? 0) + (box?.width ?? 800) / 2, y: (box?.top ?? 0) + (box?.height ?? 600) / 2 });
      })}

      <button className="tool" title="Scraps" onClick={() => { const at = middle(); setScrapping((s) => (s ? null : at)); }}>
        <Puzzle size={15} />
      </button>

      <button
        className={`tool${selecting ? " armed" : ""}`}
        title={selecting ? "Selecting — drag to sweep, Escape to stop" : "Select: drag to sweep without holding Shift"}
        onClick={() => { setInk(false); setSelecting((on) => !on); }}
      >
        <SquareDashed size={15} />
      </button>

      {/* Ink (ink.ts): the pen, the highlighter and the eraser, with a color and a width. The pen and the mouse
          draw; a finger still pans and zooms. */}
      <button
        className={`tool${ink.on ? " armed" : ""}`}
        title={ink.on ? (inkBarTucked ? "Drawing — show the pen's tools" : "Drawing — put the tools away (the pen keeps drawing)")
          : "Draw with the pen"}
        onClick={() => {
          if (selecting) setSelecting(false);
          // Off: on, with its tools. On: its tools out of the way, or back. Put down from the tools, or Escape.
          if (!ink.on) { setInkBarTucked(false); setInk(true); }
          else setInkBarTucked((t) => !t);
        }}
      >
        {/* The tool in hand, in its color: what the pen will do. */}
        <span className="ink-now">
          {ink.on && ink.tool === "highlighter" ? <Highlighter size={15} /> : ink.on && ink.tool === "eraser" ? <Eraser size={15} /> : <PenLine size={15} />}
          {ink.on && ink.tool !== "eraser" && <span className="ink-now-dot" style={{ background: resolveColor(ink.color) }} />}
        </span>
      </button>
      {ink.on && !inkBarTucked && (
        <div
          className="tool-menu ink-bar"
          // Left by the pointer (a mouse, the pen), it goes out of the way a moment after; back over it, it stays.
          onPointerEnter={() => { if (inkLeave.current) { clearTimeout(inkLeave.current); inkLeave.current = null; } }}
          onPointerLeave={(e) => {
            if (e.pointerType === "touch") return;
            inkLeave.current = window.setTimeout(() => { inkLeave.current = null; setInkBarTucked(true); }, 450);
          }}
        >
          <div className="ink-row">
            {([["pen", "Pen — scribble over something to take it off", <PenLine size={15} key="p" />], ["highlighter", "Highlighter", <Highlighter size={15} key="h" />],
              ["eraser", "Eraser — touch a stroke to take it off", <Eraser size={15} key="e" />]] as const).map(([key, name, icon]) => (
              <button key={key} className={`ink-pick${ink.tool === key ? " on" : ""}`} title={name} aria-label={name}
                onClick={() => chooseTool(key)}>{icon}</button>
            ))}
          </div>
          <div className="ink-row ink-colors">
            {INK_COLORS.map((c) => (
              <button key={c} className={`ink-swatch${ink.color === c ? " on" : ""}`} title={c === "text" ? "The text's color" : c}
                style={{ background: resolveColor(c) }} onClick={() => chooseColor(c)} />
            ))}
            <CustomColor value={INK_COLORS.includes(ink.color) ? null : ink.color} onPick={(c) => chooseColor(c)} title="Another color…" />
          </div>
          <div className="ink-row">
            {[0, 1, 2].map((i) => {
              const w = INK_SIZES[ink.tool === "highlighter" ? "highlighter" : "pen"][i]!;
              return (
                <button key={i} className={`ink-pick${ink.size === i ? " on" : ""}`} title={["Fine", "Medium", "Broad"][i]}
                  onClick={() => chooseSize(i)}>
                  <span className="ink-dot" style={{ width: Math.min(16, 3 + w / 2), height: Math.min(16, 3 + w / 2),
                    background: resolveColor(ink.color), opacity: ink.tool === "highlighter" ? 0.5 : 1 }} />
                </button>
              );
            })}
          </div>
          <div className="ink-row">
            <button className="ink-pick" title="Undo (Ctrl+Z)" disabled={!canUndo()} onClick={() => undo()}><Undo2 size={15} /></button>
            <button className="ink-pick" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo()} onClick={() => redo()}><Redo2 size={15} /></button>
            <button className="ink-pick" title="Clear all ink…" disabled={!inkOf().length} onClick={() => setClearingInk(true)}><Trash2 size={15} /></button>
            <button className="ink-pick" title="Stop drawing (Escape)" onClick={() => setInk(false)}><PenOff size={15} /></button>
          </div>
        </div>
      )}

      {tool("image", "A picture, from the clipboard or a file", <ImageIcon size={15} />, () => { setFileOpen(false); setPictureOpen((o) => !o); })}
      {pictureOpen && (
        <div className="tool-menu export-menu">
          <button className="menu-item" onClick={() => void pastePicture()}>From clipboard</button>
          <button className="menu-item" onClick={choosePicture}>From file…</button>
        </div>
      )}

      {tool("file", "Export this canvas", <FileText size={15} />, () => {
        setFileOpen((o) => !o);
        setFinding(false);
      })}
      {fileOpen && (
        <div className="tool-menu export-menu">
          {/* Talaris: export draws the whole canvas into a file in the
              project's Exports folder — see export.ts. Saving and loading
              canvas files comes back later. */}
          <button className="menu-item" disabled={exporting} onClick={() => void exportAs("png")}>Export PNG</button>
          <button className="menu-item" disabled={exporting} onClick={() => void exportAs("pdf")}>Export PDF</button>
        </div>
      )}

      <input
        ref={picture}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void addPicture(file);
        }}
      />
      <input
        ref={loader}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }}
      />
      <ConfirmDialog
        open={clearingInk}
        title="Clear all ink?"
        message="Everything drawn on this canvas is taken off. Undo brings it back, until you leave the canvas."
        confirmLabel="Clear ink"
        onConfirm={() => { setClearingInk(false); clearInk(); }}
        onCancel={() => setClearingInk(false)}
      />
      {tagging &&
        createPortal(
          <TagPicker x={tagging.x} y={tagging.y} onClose={() => setTagging(null)} onPick={(t) => void placeTagged(t)} />,
          window.document.body,
        )}
      {scrapping && createPortal(
        scrapping.over && scrapping.selected
          ? <UpdateScrap key="over" x={scrapping.x} y={scrapping.y} name={scrapping.over} selected={scrapping.selected} onClose={closeScraps} say={say}
              onNew={() => { const { x, y, selected = [] } = scrapping, clip = clipOf(selected); if (clip) setScrapping({ x, y, clip, selected }); }} />
          : scrapping.clip && scrapping.selected
          ? <SaveScrap key="save" x={scrapping.x} y={scrapping.y} clip={scrapping.clip} selected={scrapping.selected} onClose={closeScraps} say={say} />
          : <ScrapsPanel key={`${scrapping.x},${scrapping.y}`} x={scrapping.x} y={scrapping.y} onClose={closeScraps} say={say}
              onPick={(s) => { closeScraps(); if (!isLocked()) void placeClip(s.clip, scrapping, s); }}
              onEdit={(s) => { closeScraps(); if (!isLocked()) void placeClip(s.clip, scrapping, s).then(() => say(`Change it, then right-click: Update existing scrap`)); }} />,
        window.document.body,
      )}
      {bringing &&
        createPortal(
          <BringIn
            // A new drop is a new search, not the last one moved.
            key={`${bringing.x},${bringing.y},${bringing.kind ?? ""}`}
            x={bringing.x}
            y={bringing.y}
            kind={bringing.kind}
            onClose={closeBringing}
            onPick={(s) => {
              setBringing(null);
              bringIn(s, bringing.x, bringing.y);
            }}
          />,
          window.document.body,
        )}
    </div>
  );
}
