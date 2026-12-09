// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The canvas, mounted.
 *
 * Everything Hermes' page did around the component — routing, panels, the block
 * editor — is either answered locally or absent. What is left is the loop that
 * matters: read `canvas.json`, ask the mirror about every block it places,
 * render, and hand edits back to the same file.
 */
import { Component, StrictMode, useCallback, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { CanvasView } from "./components/CanvasView.tsx";
import { CanvasTools } from "./components/CanvasTools.tsx";
import { api, document_, flush, hold, loadPictures, onRestored, where, type BlockType, type Collection, type Member } from "./api.ts";
import { getDocument, getLinked, toCollection, toMembers } from "./document.ts";
import "./canvas-forked.css";
import "./canvas.css";
import { wearTheme } from "./talaris-theme.ts";
import { refreshCards } from "./cards.ts";
import { longPressIsRightClick } from "./longpress.ts";

longPressIsRightClick();

function Canvas() {
  const [state, setState] = useState<{
    collection: Collection;
    members: Member[];
    types: BlockType[];
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const read = useCallback(async () => {
    try {
      /*
       * **Anything pending goes out first.**
       *
       * Edits are written on a pause, and `onChanged` fires the moment the
       * component has finished changing things — well inside that pause. Reading
       * then hands back the document as it was *before* the edit and `hold`
       * replaces the live one with it, so the pending write lands on a document
       * that has forgotten what it was about to say.
       *
       * Converting a note showed it plainly: the note was removed, the block was
       * placed, both were thrown away by the re-read, and the canvas came back
       * empty.
       */
      await flush();
      const doc = await getDocument();
      const linked = await getLinked(
        doc.items.map((i) => i.blockId).filter((id): id is string => Boolean(id)),
      );
      // The document is held by the api module and edited in place; this only
      // ever hands out a rendering of it.
      hold(doc, () => {});
      // Entity cards ask the core again — once per reading, never on a timer.
      refreshCards();
      const types = await api.get<BlockType[]>("/types").catch(() => [] as BlockType[]);
      const draw = () => setState({ collection: toCollection(document_()), members: toMembers(document_(), linked), types });
      draw();
      // Its pictures after, drawn in as they come: a canvas of many is not kept waiting for them.
      void loadPictures(doc.items.flatMap((i) => [i.image ?? "", ...(i.images ?? [])])).then((came) => { if (came) draw(); });
    } catch (err) {
      setFailure(String((err as Error).message || err));
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);
  // An undo or redo (api.ts) wrote the canvas back as it was: read it again, so what is drawn is that.
  useEffect(() => onRestored(() => void read()), [read]);

  if (failure) return <div className="canvas-waiting">{failure}</div>;
  if (!state) return <div className="canvas-waiting">Reading the canvas…</div>;
  return (
    <>
      <CanvasView
        collection={state.collection}
        members={state.members}
        types={state.types}
        onChanged={() => void read()}
      />
      {/* The strip sits over the canvas rather than inside it: the surface
          knows about items, links and regions, and the strip is none of those. */}
      {!forExport && <CanvasTools onPlaced={() => read()} />}
    </>
  );
}

/*
 * A canvas that throws says so.
 *
 * Without this the page goes blank and the console holds React's own error
 * reporter rather than the component that failed — which is a long way from
 * "the canvas is broken" to "the canvas is broken *here*". The message is shown
 * rather than swallowed: this is somebody's arrangement of their own notes, and
 * a surface that quietly renders nothing is indistinguishable from an empty
 * canvas.
 */
class Boundary extends Component<{ children: ReactNode }, { failure: Error | null }> {
  state = { failure: null as Error | null };
  static getDerivedStateFromError(failure: Error) {
    return { failure };
  }
  componentDidCatch(failure: Error, info: { componentStack?: string | null }) {
    console.error("canvas:", failure.message, failure.stack, info.componentStack);
  }
  render() {
    if (!this.state.failure) return this.props.children;
    return (
      <div className="canvas-waiting">
        <div>
          <p>The canvas could not be drawn.</p>
          <pre>{this.state.failure.message}</pre>
        </div>
      </div>
    );
  }
}

/*
 * Whether this canvas is a window or a surface on the desk.
 *
 * The shell's pages get this from `ui/api.js`, which every one of them imports;
 * the canvas has its own transport and so never picked it up — which meant the
 * frosting rules keyed on `.framed` sat in the stylesheet doing nothing, and the
 * canvas painted itself solid inside a desk built to show through it.
 */
if (window.parent !== window) document.documentElement.classList.add("framed");
wearTheme();

/*
 * Export mode: the same canvas, with nothing on it that is not the drawing.
 *
 * The shell opens this page a second time, off-screen, to take its picture — so
 * this is where the tool strip, the chat and the toolbar go away, and where the
 * page says how big the drawing actually is. Everything about *how* the canvas
 * looks is unchanged, which is the point: what comes out is what you were
 * looking at, rendered by the same code at a different size.
 */
const forExport = new URLSearchParams(location.search).has("export");
if (forExport) {
  document.documentElement.classList.add("exporting");
  /**
   * The extent of the drawing, in document points.
   *
   * Read off the nodes rather than the layer, because the layer is a fixed span
   * centred on the origin — the size of the *stage*, not of what is on it.
   */
  (window as unknown as { __exportSize: () => { w: number; h: number } }).__exportSize = () => {
    // The connections as well as the things they connect. A curve is pulled off
    // the straight line between its ends and can bow well outside both of them,
    // so a window sized on the nodes alone is a window the drawing does not fit
    // in — and the fit then has to shrink everything to compensate.
    const boxes = [...document.querySelectorAll<HTMLElement | SVGGraphicsElement>(
      ".cv-node, .cv-region, .cv-svg path, .cv-ink path",
    )].filter((el) => !el.closest("defs"));
    if (!boxes.length) return { w: 900, h: 600 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of boxes) {
      const b = el.getBoundingClientRect();
      minX = Math.min(minX, b.left);
      minY = Math.min(minY, b.top);
      maxX = Math.max(maxX, b.right);
      maxY = Math.max(maxY, b.bottom);
    }
    return { w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) };
  };
}

/*
 * Zen (the drawer's, ui/drawer.js): the keys are heard here, in the frame, so F11 is passed on, and an Escape nothing
 * here wants — no pen or select mode in hand, no menu, dialog or field open. Looked at before anything acts on it.
 */
addEventListener("keydown", (e) => {
  if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    window.parent.postMessage({ talaris: "zen" }, "*");
  } else if (e.key === "Escape" && !e.defaultPrevented) {
    const t = e.target as HTMLElement;
    const wanted = t.closest?.("input, textarea, [contenteditable=true], .cm-editor")
      || document.querySelector(".tool.armed, .cv-region-add.on, .menu, .tool-menu, .modal-backdrop");
    if (!wanted) window.parent.postMessage({ talaris: "zen", leave: true }, "*");
  }
}, true);

/*
 * Canvas cards — a child canvas, or a link to any canvas — open on a
 * double-click instead of being edited. The drawer does the opening: it knows
 * the tree and which project a link points into.
 */
function itemOf(node: Element | null) {
  const id = node?.getAttribute("data-block-id") ?? "";
  if (!id.startsWith("n:")) return null;
  return document_().items.find((i) => i.id === id.slice(2)) as
    | { kind?: string; canvas?: string; project?: string; entity?: string; seen?: { kind?: string } }
    | undefined;
}
addEventListener("dblclick", (e) => {
  const item = itemOf((e.target as Element).closest?.(".cv-node") ?? null);
  /*
   * An entity card opens the same way, onto the entity: the drawer shows its
   * card. A note may also be a page, which only the drawer can tell, so it is
   * asked to open one first — and it ignores that for a note that is not.
   */
  if (item?.kind === "card" && item.entity) {
    e.preventDefault();
    e.stopPropagation();
    if (item.seen?.kind === "note") window.parent.postMessage({ talaris: "open-entity", id: item.entity }, "*");
    window.parent.postMessage({ talaris: "peek", id: item.entity }, "*");
    return;
  }
  if (!item || !item.kind?.startsWith("canvas") || !item.canvas) return;
  e.preventDefault();
  e.stopPropagation();
  window.parent.postMessage({ talaris: "open-canvas", canvas: item.canvas, project: item.project ?? where.project }, "*");
}, true);
// Which nodes are canvas cards and entity cards, for the stylesheet — re-marked
// as the canvas redraws, and as a node's own classes are set again: selecting one
// has React write its class list whole, which took the mark off (2026-12-09). A
// toggle that changes nothing is no change, so marking does not wake it again.
const markCards = () => {
  for (const node of document.querySelectorAll(".cv-node")) {
    const item = itemOf(node);
    node.classList.toggle("cv-canvascard", Boolean(item?.kind?.startsWith("canvas")));
    node.classList.toggle("cv-entitycard", item?.kind === "card");
  }
};
new MutationObserver(markCards).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });

createRoot(document.getElementById("canvas-root")!).render(
  <StrictMode>
    <Boundary>
      <Canvas />
    </Boundary>
  </StrictMode>,
);
