// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { savesOver } from "../../scraps.ts";
import { copyItems, duplicateItems } from "../../clipboard.ts";
import { signal } from "../../signals.ts";
import { createPortal } from "react-dom";
import { openScript } from "../../scripts.ts";
import { PointerMenu } from "../PointerMenu.tsx";
import { CustomColor } from "../CustomColor.tsx";
import { hexOf, REGION_COLORS, REGION_COLORS_MUTED, type CanvasRegion } from "./model.ts";

interface RegionMenuProps {
  regionMenu: { id: string; x: number; y: number };
  setRegionMenu: (m: null) => void;
  regions: CanvasRegion[];
  patchRegion: (id: string, patch: Partial<CanvasRegion>) => void;
  saveRegions: (next: CanvasRegion[]) => void;
}

/** A region's menu: its title, its color, and dissolving it. Moved out of CanvasView as it was. */
export function RegionMenu(p: RegionMenuProps) {
  const { regionMenu, setRegionMenu, regions, patchRegion, saveRegions } = p;
  const rg = regions.find((r) => r.id === regionMenu.id);
  if (!rg) return null;
  return createPortal(
    <PointerMenu x={regionMenu.x} y={regionMenu.y}>
      <input
        className="cv-edge-label-input"
        placeholder="Region title…"
        value={rg.title}
        onChange={(e) => patchRegion(rg.id, { title: e.target.value })}
      />
      <div className="cv-menu-row">
        {REGION_COLORS.map((c) => (
          <button
            key={c}
            className="cv-swatch"
            style={{ background: c }}
            onClick={() => patchRegion(rg.id, { color: c })}
          />
        ))}
      </div>
      <div className="cv-menu-row">
        {REGION_COLORS_MUTED.map((c) => (
          <button
            key={c}
            className="cv-swatch"
            style={{ background: c }}
            onClick={() => patchRegion(rg.id, { color: c })}
          />
        ))}
        <CustomColor title="Custom color…" value={hexOf(rg.color) ?? "#5fa4b5"} onPick={(c) => patchRegion(rg.id, { color: c })} />
      </div>
      <div className="menu-sep" />
      <button className="menu-item" onClick={() => { setRegionMenu(null); openScript({ ref: "region", id: rg.id }); }}>
        Script…
      </button>
      <button className="menu-item" onClick={() => { setRegionMenu(null); copyItems([rg.id]); }}>Copy</button>
      <button className="menu-item" onClick={() => { setRegionMenu(null); duplicateItems([rg.id]); }}>Duplicate</button>
      {(() => { const over = savesOver([rg.id]); return over && <button className="menu-item" title={over.name} onClick={() => { setRegionMenu(null); signal("save-over", { x: regionMenu.x, y: regionMenu.y, name: over.name, selected: over.whole }); }}>Update existing scrap…</button>; })()}
      <button className="menu-item" onClick={() => { setRegionMenu(null); signal("save-scrap", { x: regionMenu.x, y: regionMenu.y, selected: [rg.id] }); }}>{savesOver([rg.id]) ? "Save as a new scrap…" : "Save as scrap…"}</button>
      <div className="menu-sep" />
      <button
        className="menu-item"
        onClick={() => {
          saveRegions(regions.filter((r) => r.id !== rg.id));
          setRegionMenu(null);
        }}
      >
        Delete region (keeps the blocks)
      </button>
    </PointerMenu>,
    document.body,
  );
}
