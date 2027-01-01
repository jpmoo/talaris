// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { savesOver } from "../../scraps.ts";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { copyItems, duplicateItems } from "../../clipboard.ts";
import { openScript } from "../../scripts.ts";
import { PointerMenu } from "../PointerMenu.tsx";
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Image as ImageIcon } from "lucide-react";
import { commit, document_, pictureAt } from "../../api.ts";
import { addChild, addParent, addSibling, colorDescendants, flowOf, hasChildren, hasParent, mindOf, rootOf, setFlow, type Flow } from "../../mindmap.ts";
import { ROLES, isPinned, pinTask, type Role, type Summary } from "../../entities.ts";
import { runFieldClipboard, type FieldSelection } from "../../lib/field-clipboard.ts";
import { signal } from "../../signals.ts";
import { CustomColor } from "../CustomColor.tsx";
import { KindMark } from "../EntityPanel.tsx";
import { fieldEditor } from "../LongTextField.tsx";
import { ShapeMark } from "../ShapeMark.tsx";
import {
  BORDER_STYLES, BORDER_WIDTHS, NODE_COLORS, NODE_COLORS_MUTED, SHAPE_CHOICES, TEXT_COLORS, TEXT_SIZES,
  type CanvasNote, type NodeCtx, type Rect,
} from "./model.ts";
import type { EntityPanelAt, NodeMenuAt } from "./useMenus.ts";

interface NodeMenuProps {
  nodeMenu: NodeMenuAt;
  setNodeMenu: (m: NodeMenuAt | null) => void;
  setEditingNode: (id: string | null) => void;
  notes: CanvasNote[];
  rectOf: (id: string) => Rect | null;
  known: Record<string, Summary | null>;
  colorOf: (id: string) => string | null;
  setNodeColor: (id: string, color: string | null) => void;
  colorWords: (id: string, field: FieldSelection | null, color: string | null) => void;
  setShowImage: (id: string, on: boolean) => void;
  addPictureTo: (id: string) => void;
  choosePicture: (id: string, name: string) => void;
  setBorder: (id: string, patch: Pick<Partial<NodeCtx>, "stroke" | "strokeWidth" | "strokeStyle">) => void;
  setNodeShape: (id: string, shape: string | null) => void;
  setNodeAlign: (id: string, align: { hAlign?: string; vAlign?: string }) => void;
  isCanvasCard: (id: string) => boolean;
  cardOf: (id: string) => unknown;
  isChildCard: (id: string) => boolean;
  setEntityPanel: (p: EntityPanelAt | null) => void;
  setNodeEntity: (id: string, entity: string | null) => void;
  makeNodeEntity: (id: string, role: Role) => Promise<void>;
  armRemove: string | null;
  setArmRemove: (id: string | null) => void;
  askRemove: (ids: string[]) => void;
  removeMany: (ids: string[]) => Promise<void>;
  /** What a menu on one of several selected is for: all of them. */
  picked: string[];
  cutItems: (ids: string[]) => void;
}

/** Pin for today, or Unpin, for a card that is a task. Nothing until it is known which. */
function PinItem({ entity, close }: { entity: string; close: () => void }) {
  const [pinned, setPinned] = useState<boolean | null>(null);
  useEffect(() => { isPinned(entity).then(setPinned, () => {}); }, [entity]);
  if (pinned === null) return null;
  const said = (e: unknown) => (window.parent as unknown as { talarisStatus?: (s: string) => void }).talarisStatus?.(String((e as Error).message || e));
  return (
    <>
      <div className="menu-sep" />
      <button className="menu-item" onClick={() => { close(); pinTask(entity, !pinned).catch(said); }}>{pinned ? "Unpin" : "Pin for today"}</button>
    </>
  );
}

/** A node's own menu (a right-click on it): its clipboard, a mind map's moves, colors, pictures, border, shape, text, entity and removal. Moved out of CanvasView as it was. */
export function NodeMenu(p: NodeMenuProps) {
  const { nodeMenu, setNodeMenu, setEditingNode, notes, rectOf, known, colorOf, setNodeColor, colorWords, setShowImage, addPictureTo, choosePicture, setBorder, setNodeShape, setNodeAlign, isCanvasCard, cardOf, isChildCard, setEntityPanel, setNodeEntity, makeNodeEntity, armRemove, setArmRemove, askRemove, removeMany, picked, cutItems } = p;
  const menuNote = nodeMenu.id.startsWith("n:") ? notes.find((n) => n.id === nodeMenu.id) : null;
  const shapeNow = (menuNote ?? (rectOf(nodeMenu.id) as NodeCtx | null))?.shape;
  return createPortal(
    <PointerMenu x={nodeMenu.x} y={nodeMenu.y}>
      {nodeMenu.field && (nodeMenu.field.text || nodeMenu.field.writable) && (
        <>
          {(
            [
              ["Cut text", "cut", Boolean(nodeMenu.field.text) && nodeMenu.field.writable],
              ["Copy text", "copy", Boolean(nodeMenu.field.text)],
              ["Paste text", "paste", nodeMenu.field.writable],
            ] as const
          )
            .filter(([, , on]) => on)
            .map(([label, action]) => (
              <button
                key={action}
                className="menu-item"
                onClick={() => {
                  const f = nodeMenu.field;
                  setNodeMenu(null);
                  if (f) void runFieldClipboard(f, action);
                }}
              >
                {label}
              </button>
            ))}
          {/* Each line led by when it was written: what happens, as it happens (the editor's timelist.ts). */}
          {nodeMenu.field.writable && fieldEditor(nodeMenu.field.el)?.list && (
            <button
              className="menu-item"
              title="Ctrl+Shift+9"
              onClick={() => {
                const editor = fieldEditor(nodeMenu.field?.el);
                setNodeMenu(null);
                editor?.list?.("time");
              }}
            >
              Time list
            </button>
          )}
          <div className="menu-sep" />
        </>
      )}
      {(nodeMenu.id.startsWith("n:") || picked.length > 1) && (() => {
        // The items themselves, all that are selected: whole, with their scripts and what joins them (clipboard.ts).
        const many = picked.length > 1 ? ` ${picked.length} items` : "";
        const act = (f: () => void) => () => { setNodeMenu(null); f(); };
        return (
          <>
            <button className="menu-item" title="Ctrl+X" onClick={act(() => cutItems(picked))}>Cut{many}</button>
            <button className="menu-item" title="Ctrl+C" onClick={act(() => copyItems(picked))}>Copy{many}</button>
            <button className="menu-item" title="Ctrl+D" onClick={act(() => duplicateItems(picked))}>Duplicate{many}</button>
            {(() => { const over = savesOver(picked); return over && <button className="menu-item" title={over.name} onClick={act(() => signal("save-over", { x: nodeMenu.x, y: nodeMenu.y, name: over.name, selected: over.whole }))}>Update existing scrap…</button>; })()}
            <button className="menu-item" onClick={act(() => signal("save-scrap", { x: nodeMenu.x, y: nodeMenu.y, selected: picked }))}>{savesOver(picked) ? "Save as a new scrap…" : <>Save{many} as scrap…</>}</button>
            <div className="menu-sep" />
          </>
        );
      })()}
      {(() => {
        /*
         * A node of a mind map (mindmap.ts): a parent, a child, a brother
         * or sister before or after — only under a parent — and the way
         * the whole map flows. First, being what a map's node is for; everything after is as for any note.
         */
        const itemId = nodeMenu.id.startsWith("n:") ? nodeMenu.id.slice(2) : null;
        const doc = document_();
        const item = itemId ? doc.items.find((i) => i.id === itemId) : null;
        if (!itemId || !item || !mindOf(item)) return null;
        const under = hasParent(itemId);
        const flow = flowOf(doc, item);
        const act = (run: () => Promise<string | null | void>) => () => {
          setNodeMenu(null);
          // Nothing is typed into the node that was being written in while the new one is made.
          setEditingNode(null);
          (window.document.activeElement as HTMLElement | null)?.blur();
          void run().then((made) => {
            // Written in at once, as a new note is, once it is drawn.
            if (typeof made === "string") {
              let tries = 120;
              const wait = () => {
                if (window.document.querySelector(`[data-block-id="${CSS.escape(`n:${made}`)}"]`)) {
                  signal("edit-node", { id: made });
                } else if (tries-- > 0) requestAnimationFrame(wait);
              };
              requestAnimationFrame(wait);
            }
          });
        };
        const flows: [Flow, string, typeof ArrowRight][] = [["right", "Flows right", ArrowRight], ["down", "Flows down", ArrowDown], ["left", "Flows left", ArrowLeft], ["up", "Flows up", ArrowUp]];
        return (
          <>
            <div className="hint" style={{ padding: "4px 10px" }}>Mind map</div>
            <button className="menu-item" onClick={act(() => addChild(itemId))}>Add a child</button>
            <button className="menu-item" onClick={act(() => addParent(itemId))}>Add a parent</button>
            {under && <button className="menu-item" onClick={act(() => addSibling(itemId, false))}>Add a sibling before</button>}
            {under && <button className="menu-item" onClick={act(() => addSibling(itemId, true))}>Add a sibling after</button>}
            {hasChildren(itemId) && <button className="menu-item" onClick={act(() => colorDescendants(itemId))}>Send color down</button>}
            <div className="cv-menu-row">
              {flows.map(([key, name, Icon]) => (
                <button key={key} className={`cv-swatch cv-align${flow === key ? " is-on" : ""}`} title={name}
                  onClick={act(() => setFlow(rootOf(doc, item).id, key))}>
                  <Icon size={13} />
                </button>
              ))}
            </div>
            <div className="menu-sep" />
          </>
        );
      })()}
      <div className="cv-menu-row">
        {NODE_COLORS.map((c) => (
          <button
            key={c}
            className="cv-swatch"
            style={{ background: c }}
            onClick={() => {
              setNodeColor(nodeMenu.id, c === "#ffffff" ? null : c);
              setNodeMenu(null);
            }}
          />
        ))}
      </div>
      <div className="cv-menu-row">
        {NODE_COLORS_MUTED.map((c) => (
          <button
            key={c}
            className="cv-swatch"
            style={{ background: c }}
            onClick={() => {
              setNodeColor(nodeMenu.id, c);
              setNodeMenu(null);
            }}
          />
        ))}
        {/* Anything else: the system's own picker, which on a Mac is the
            one with the eyedropper and the palettes people already keep.
            The menu stays open while it's up — closing it would take the
            input away and the picker with it. */}
        <CustomColor title="Custom color…" value={colorOf(nodeMenu.id) ?? "#ffffff"} onPick={(c) => setNodeColor(nodeMenu.id, c)} />
      </div>
      {/* The words' color: what is selected, or the whole note. */}
      <div className="cv-menu-hint">{fieldEditor(nodeMenu.field?.el)?.selecting ? "Selected text" : "Text"}</div>
      <div className="cv-menu-row cv-text-colors">
        {TEXT_COLORS.map((c) => (
          <button
            key={c}
            className="cv-swatch"
            style={{ background: c }}
            title={c}
            onClick={() => {
              const f = nodeMenu.field;
              const id = nodeMenu.id;
              setNodeMenu(null);
              colorWords(id, f, c);
            }}
          />
        ))}
        <button
          className="cv-swatch cv-swatch-plain"
          title="The note's own color"
          onClick={() => {
            const f = nodeMenu.field;
            const id = nodeMenu.id;
            setNodeMenu(null);
            colorWords(id, f, null);
          }}
        />
      </div>
      {(() => {
        /*
         * Picture, or words — and which picture.
         *
         * The switch is Hermes' and so is its reasoning; what is new is
         * the list under it. A node can carry several pictures and only
         * one can be the face of it, so the others are named rather than
         * lost: choosing one is choosing what this node *looks like*,
         * which is a fact about the node and not about anything in the
         * library.
         */
        /*
         * The node itself, not just its box.
         *
         * `rectOf` answers the question every line and every drag asks —
         * where is this — and for a note it answers with four numbers.
         * The pictures are on the note, so a menu built from a rectangle
         * finds none and quietly offers nothing.
         */
        const nr = (nodeMenu.id.startsWith("n:")
          ? notes.find((n) => n.id === nodeMenu.id)
          : rectOf(nodeMenu.id)) as NodeCtx | null;
        const all = nr?.images ?? [];
        if (!all.length) return null;
        const showing = nr?.showImage === true;
        return (
          <>
            <div className="menu-sep" />
            <button
              className="menu-item menu-item-icon"
              onClick={() => {
                setShowImage(nodeMenu.id, !showing);
                setNodeMenu(null);
              }}
            >
              <ImageIcon size={14} />
              <span>{showing ? "Show text instead of the picture" : "Show the picture instead of text"}</span>
            </button>
            <button
              className="menu-item menu-item-icon"
              onClick={() => {
                addPictureTo(nodeMenu.id);
                setNodeMenu(null);
              }}
            >
              <ImageIcon size={14} />
              <span>Add a picture…</span>
            </button>
            {all.length > 1 && (
              <>
                <div className="hint" style={{ padding: "4px 10px" }}>Which picture</div>
                <div className="cv-menu-row">
                  {all.map((name) => (
                    <button
                      key={name}
                      className={`cv-swatch cv-pic${nr?.imageName === name ? " on" : ""}`}
                      title={name}
                      style={{ backgroundImage: `url("${pictureAt(name)}")` }}
                      onClick={() => {
                        choosePicture(nodeMenu.id, name);
                        setNodeMenu(null);
                      }}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        );
      })()}
      {(() => {
        // Read once. Every control below needs the node's current border,
        // and asking four times invites the four answers to disagree.
        const nr = rectOf(nodeMenu.id) as NodeCtx | null;
        const w = nr?.strokeWidth ?? null;
        const st = nr?.strokeStyle ?? "solid";
        // A width nobody has chosen is the hairline the node already has,
        // so that is what the row shows as current — not "none".
        const shownW = w ?? 1;
        return (
          <>
            <div className="menu-sep" />
            <div className="hint" style={{ padding: "4px 10px" }}>Border weight</div>
            <div className="cv-menu-row">
              {BORDER_WIDTHS.map((bw) => (
                <button
                  key={bw}
                  className={`cv-swatch cv-border-swatch${shownW === bw ? " is-on" : ""}`}
                  title={bw === 0 ? "No border" : `${bw}px`}
                  data-w={bw}
                  onClick={() => setBorder(nodeMenu.id, { strokeWidth: bw })}
                />
              ))}
              <CustomColor title="Border color…" value={nr?.stroke ?? "#5f6b74"} onPick={(c) =>
                    // Colouring a border there is none of has to make one,
                    // or the click changes nothing and reads as broken.
                    setBorder(nodeMenu.id, { stroke: c, strokeWidth: w || 1 })
                  } />
            </div>
            <div className="hint" style={{ padding: "4px 10px" }}>Border style</div>
            <div className="cv-menu-row">
              {BORDER_STYLES.map((bs) => (
                <button
                  key={bs}
                  className={`cv-swatch cv-border-swatch${st === bs && shownW > 0 ? " is-on" : ""}`}
                  title={bs}
                  data-style={bs}
                  onClick={() => setBorder(nodeMenu.id, { strokeStyle: bs, strokeWidth: w || 1 })}
                />
              ))}
            </div>
          </>
        );
      })()}
      <div className="menu-sep" />
      <div className="hint" style={{ padding: "4px 10px" }}>Shape</div>
      <div className="cv-menu-row">
        {SHAPE_CHOICES.map((c) => (
          <button
            key={c.name}
            className={`cv-swatch cv-align${(shapeNow ?? null) === c.key ? " is-on" : ""}`}
            title={c.name}
            aria-label={c.name}
            onClick={() => {
              setNodeShape(nodeMenu.id, c.key);
              setNodeMenu(null);
            }}
          >
            <ShapeMark shape={c.key ?? ""} />
          </button>
        ))}
      </div>
      {/* Talaris: "Convert to…" — making a library block from a note — is a
          plugin's to offer, and comes back with the Hermes plugin. */}
      {(() => {
        /*
         * Where the words sit in the box: across, and down. The note
         * already carries `hAlign` and `vAlign`; this is the control.
         */
        const nr = (nodeMenu.id.startsWith("n:")
          ? notes.find((n) => n.id === nodeMenu.id)
          : rectOf(nodeMenu.id)) as NodeCtx | null;
        const h = nr?.hAlign ?? "leading";
        const v = nr?.vAlign ?? "top";
        const across = [["leading", "Left", AlignLeft], ["center", "Center", AlignCenter], ["trailing", "Right", AlignRight]] as const;
        const down = [["top", "Top", AlignVerticalJustifyStart], ["middle", "Middle", AlignVerticalJustifyCenter], ["bottom", "Bottom", AlignVerticalJustifyEnd]] as const;
        return (
          <>
            <div className="menu-sep" />
            <div className="hint" style={{ padding: "4px 10px" }}>Text</div>
            {nodeMenu.id.startsWith("n:") && (() => {
              // Its words smaller or larger, all of them together (`sizeOf`).
              const item = document_().items.find((i) => i.id === nodeMenu.id.slice(2)) as ({ textSize?: number } & Record<string, unknown>) | undefined;
              if (!item) return null;
              const k = item.textSize ?? 1;
              const at = TEXT_SIZES.indexOf(TEXT_SIZES.reduce((best, s) => (Math.abs(s - k) < Math.abs(best - k) ? s : best), 1));
              const size = (step: number) => {
                const next = TEXT_SIZES[Math.max(0, Math.min(TEXT_SIZES.length - 1, at + step))]!;
                if (next === 1) delete item.textSize; else item.textSize = next;
                void commit();
              };
              return (
                <div className="cv-menu-row">
                  <button className="cv-swatch cv-align" title="Smaller text" disabled={at <= 0} onClick={() => size(-1)}>
                    <span style={{ fontSize: 10, fontWeight: 600 }}>A</span>
                  </button>
                  <span className="hint" style={{ minWidth: 38, textAlign: "center" }}>{Math.round(k * 100)}%</span>
                  <button className="cv-swatch cv-align" title="Larger text" disabled={at >= TEXT_SIZES.length - 1} onClick={() => size(1)}>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>A</span>
                  </button>
                </div>
              );
            })()}
            <div className="cv-menu-row">
              {across.map(([key, name, Icon]) => (
                <button key={key} className={`cv-swatch cv-align${h === key ? " is-on" : ""}`} title={name}
                  onClick={() => setNodeAlign(nodeMenu.id, { hAlign: key })}>
                  <Icon size={13} />
                </button>
              ))}
              <span className="cv-menu-gap" />
              {down.map(([key, name, Icon]) => (
                <button key={key} className={`cv-swatch cv-align${v === key ? " is-on" : ""}`} title={name}
                  onClick={() => setNodeAlign(nodeMenu.id, { vAlign: key })}>
                  <Icon size={13} />
                </button>
              ))}
            </div>
          </>
        );
      })()}
      {menuNote && !isCanvasCard(menuNote.id) && !cardOf(menuNote.id) && (() => {
        /*
         * What this note stands for. Unlinked, it can be made one or
         * pointed at one that exists — "this note is actually that
         * event". Linked, it can let go (the entity stays) or show what
         * the entity is connected to.
         */
        const id = menuNote.id;
        const at = { x: nodeMenu.x, y: nodeMenu.y };
        const linked = menuNote.entity ? known[menuNote.entity] : undefined;
        return (
          <>
            <div className="menu-sep" />
            <div className="hint cv-entity-hint">
              {menuNote.entity ? (
                <>
                  {linked && <KindMark kinds={linked.kinds} />}
                  <span>{linked?.title || "Entity"}</span>
                </>
              ) : (
                "Make it"
              )}
            </div>
            {menuNote.entity ? (
              <>
                <button className="menu-item" onClick={() => {
                  setNodeMenu(null);
                  setEntityPanel({ id, ...at, show: "connections" });
                }}>
                  Connections
                </button>
                <button className="menu-item" onClick={() => {
                  setNodeMenu(null);
                  setNodeEntity(id, null);
                }}>
                  Unlink
                </button>
              </>
            ) : (
              <>
                <div className="cv-menu-row">
                  {ROLES.map(({ role, label }) => (
                    <button key={role} className="seg" onClick={() => {
                      setNodeMenu(null);
                      void makeNodeEntity(id, role);
                    }}>
                      {label}
                    </button>
                  ))}
                </div>
                <button className="menu-item" onClick={() => {
                  setNodeMenu(null);
                  setEntityPanel({ id, ...at, show: "link" });
                }}>
                  Link to…
                </button>
              </>
            )}
          </>
        );
      })()}
      {menuNote?.entity && known[menuNote.entity]?.kinds.includes("task") && <PinItem entity={menuNote.entity} close={() => setNodeMenu(null)} />}
      {nodeMenu.id.startsWith("n:") && (
        <>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => {
            setNodeMenu(null);
            openScript({ ref: "item", id: nodeMenu.id.slice(2) });
          }}>
            Script…
          </button>
        </>
      )}
      {!isChildCard(nodeMenu.id) && <div className="menu-sep" />}
      {!isChildCard(nodeMenu.id) && <button
        className="menu-item"
        style={armRemove === nodeMenu.id ? { color: "var(--danger)" } : undefined}
        onClick={() => {
          const id = nodeMenu.id;
          if (!id.startsWith("n:") && armRemove !== id) {
            setArmRemove(id);
            return;
          }
          setArmRemove(null);
          setNodeMenu(null);
          if (id.startsWith("n:")) askRemove([id]);
          else void removeMany([id]);
        }}
      >
        {nodeMenu.id.startsWith("n:") ? "Delete note" : armRemove === nodeMenu.id ? "Remove it?" : "Remove from canvas"}
      </button>}
    </PointerMenu>,
    document.body,
  );
}
