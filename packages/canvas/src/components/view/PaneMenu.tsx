// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { createPortal } from "react-dom";
import { heldClip, pasteItems } from "../../clipboard.ts";
import { PointerMenu } from "../PointerMenu.tsx";
import { tellDrawer } from "../../protocol.ts";
import { signal } from "../../signals.ts";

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
      {!locked && <button className="menu-item" onClick={() => { setPaneMenu(null); signal("scraps", { x: paneMenu.x, y: paneMenu.y }); }}>Scraps…</button>}
      {!locked && heldClip() && <button className="menu-item" title="Ctrl+V" onClick={() => { setPaneMenu(null); void pasteItems({ x: paneMenu.x, y: paneMenu.y }); }}>Paste</button>}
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
