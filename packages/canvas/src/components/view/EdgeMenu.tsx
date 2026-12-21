// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { createPortal } from "react-dom";
import { openScript } from "../../scripts.ts";
import { PointerMenu } from "../PointerMenu.tsx";
import { EDGE_COLORS, type CanvasEdge } from "./model.ts";

interface EdgeMenuProps {
  edgeMenu: { id: string; x: number; y: number };
  setEdgeMenu: (m: null) => void;
  edges: CanvasEdge[];
  patchEdge: (id: string, patch: Partial<CanvasEdge>) => void;
  saveEdges: (next: CanvasEdge[]) => void;
}

/** A line's menu: its dash, weight and color, and deleting it. Moved out of CanvasView as it was. */
export function EdgeMenu(p: EdgeMenuProps) {
  const { edgeMenu, setEdgeMenu, edges, patchEdge, saveEdges } = p;
  const menuEdge = edges.find((e) => e.id === edgeMenu.id);
  if (!menuEdge) return null;
  return createPortal(
    <PointerMenu x={edgeMenu.x} y={edgeMenu.y}>
      {/*
        * **No label and no arrow choice here.** A line in `canvas.json` keeps neither — every line is an arrow from
        * the first to the second, with no words on it (the MCP's canvas tools say the same). They were shown while
        * the component kept a copy of the document of its own, and lost with it; read from the document, a label
        * typed here was gone at the next key (spaghetti audit, 2026-12-14).
        */}
      {/*
        * **No Live/Ephemeral here.**
        *
        * In Hermes the distinction is real: a live edge *is* a relation
        * between two blocks and shows in both their info panels, while an
        * ephemeral one is decoration on the collection. Talaria's canvas
        * has only the second kind. Its lines live in `canvas.json`, which
        * has no word for a relation and no business inventing one — the
        * format is where a connection between blocks would be said, and
        * saying it here would be Talaria writing to Hermes around the
        * interchange.
        *
        * So the control is gone rather than disabled. A switch that can
        * only ever be on one setting is a question with one answer.
        */}
      <div className="cv-menu-row">
        {(["solid", "dashed", "dotted"] as const).map((d) => (
          <button
            key={d}
            className={`seg${(menuEdge.dash ?? "solid") === d ? " active" : ""}`}
            onClick={() => patchEdge(menuEdge.id, { dash: d })}
          >
            {d}
          </button>
        ))}
      </div>
      <div className="cv-menu-row">
        {[1, 2, 3, 4].map((w) => (
          <button
            key={w}
            className={`seg${(menuEdge.width ?? 2) === w ? " active" : ""}`}
            onClick={() => patchEdge(menuEdge.id, { width: w })}
          >
            {w}px
          </button>
        ))}
      </div>
      <div className="cv-menu-row">
        {EDGE_COLORS.map((c) => (
          <button key={c} className="cv-swatch" style={{ background: c }} onClick={() => patchEdge(menuEdge.id, { color: c })} />
        ))}
      </div>
      <div className="menu-sep" />
      <button className="menu-item" onClick={() => { setEdgeMenu(null); openScript({ ref: "connector", id: menuEdge.id }); }}>
        Script…
      </button>
      <div className="menu-sep" />
      <button
        className="menu-item"
        onClick={() => {
          saveEdges(edges.filter((e) => e.id !== menuEdge.id));
          setEdgeMenu(null);
        }}
      >
        Delete connection
      </button>
    </PointerMenu>,
    document.body,
  );
}
