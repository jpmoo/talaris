// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { newFromPrototype, prototypes, subscribeCatalog } from "../../scripts.ts";
import { onCanvas } from "../../signals.ts";
import { PointerMenu } from "../PointerMenu.tsx";
import { tellDrawer } from "../../protocol.ts";
import { signal } from "../../signals.ts";

let catalogTick = 0;
const tick = () => catalogTick;
const watch = (f: () => void) => subscribeCatalog(() => { catalogTick++; f(); });

/** *New from prototype*: this canvas's prototypes, then every other canvas's in the system, filtered when there are many. */
function FromPrototype({ at, done }: { at: { x: number; y: number }; done: () => void }) {
  useSyncExternalStore(watch, tick);
  const [filter, setFilter] = useState("");
  const { mine, elsewhere } = prototypes();
  if (!mine.length && !elsewhere.length) return null;
  const f = filter.trim().toLowerCase();
  const hit = (p: { name: string; canvasTitle: string; projectName: string }) => !f || `${p.name} ${p.canvasTitle} ${p.projectName}`.toLowerCase().includes(f);
  const make = (id: string) => {
    done();
    const spot = onCanvas(at.x, at.y);
    signal("edit-node", { id: newFromPrototype(id, spot.x, spot.y) });
  };
  const many = mine.length + elsewhere.length > 8;
  const shownMine = mine.filter(hit);
  const shownElsewhere = elsewhere.filter(hit).slice(0, many ? 12 : undefined);
  return (
    <>
      <div className="cv-menu-hint">New from prototype</div>
      {many && (
        <input className="cv-menu-filter" placeholder="Find a prototype" value={filter} autoFocus
          onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      )}
      {shownMine.map((p) => (
        <button key={p.id} className="menu-item" onClick={() => make(p.id)}>{p.name}</button>
      ))}
      {shownElsewhere.map((p) => (
        <button key={p.id} className="menu-item cv-menu-proto" title={`On ${p.canvasTitle} · ${p.projectName}`} onClick={() => make(p.id)}>
          {p.name}<span className="where">{p.projectName}</span>
        </button>
      ))}
      {!shownMine.length && !shownElsewhere.length && <div className="cv-menu-empty">No prototype called that</div>}
    </>
  );
}
import { CustomColor } from "../CustomColor.tsx";
import { CANVAS_BACKGROUNDS } from "./model.ts";

interface PaneMenuProps {
  paneMenu: { x: number; y: number };
  setPaneMenu: (m: null) => void;
  locked: boolean;
  background: string | null;
  pickBackground: (color: string | null) => void;
}

/** The canvas's own menu, a right-click on bare canvas: bring in, paste, this canvas as the drawer offers it, its background. Moved out of CanvasView as it was. */
export function PaneMenu(p: PaneMenuProps) {
  const { paneMenu, setPaneMenu, locked, background, pickBackground } = p;
  return createPortal(
    <PointerMenu x={paneMenu.x} y={paneMenu.y}>
      {/* Asked of the tool strip, which owns placing things — the same
          sibling arrangement as a double-click's new note. */}
      {!locked && (
        <button
          className="menu-item"
          onClick={() => {
            setPaneMenu(null);
            signal("bring-in", { x: paneMenu.x, y: paneMenu.y });
          }}
        >
          Bring in…
        </button>
      )}
      {!locked && (
        <button
          className="menu-item"
          onClick={() => {
            setPaneMenu(null);
            signal("paste-picture", { x: paneMenu.x, y: paneMenu.y });
          }}
        >
          Paste picture
        </button>
      )}
      {!locked && <FromPrototype at={paneMenu} done={() => setPaneMenu(null)} />}
      {/* This canvas, as its row in the drawer's list offers it (drawer.js, canvasMenu): asked of the drawer. */}
      <div className="cv-menu-hint">This canvas</div>
      {([["rename", "Rename…"], ["move", "Move…"], ["glance", "Glance"], ["delete", "Delete…"]] as const).map(([act, label]) => (
        <button key={act} className="menu-item" onClick={() => {
          setPaneMenu(null);
          tellDrawer({ talaris: "this-canvas", act, x: paneMenu.x, y: paneMenu.y });
        }}>{label}</button>
      ))}
      <div className="cv-menu-hint">Background</div>
      <div className="cv-menu-row cv-text-colors">
        {CANVAS_BACKGROUNDS.map((c) => (
          <button key={c} className="cv-swatch" style={{ background: c }} title={c}
            onClick={() => { setPaneMenu(null); pickBackground(c); }} />
        ))}
        <button className="cv-swatch cv-swatch-plain" title="The theme's"
          onClick={() => { setPaneMenu(null); pickBackground(null); }} />
        <CustomColor title="Custom color…" value={background ?? "#fdfaf3"} onPick={(c) => pickBackground(c)} />
      </div>
    </PointerMenu>,
    document.body,
  );
}
