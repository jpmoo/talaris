// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * The canvas's menus — a node's, a line's, a region's, the canvas's own, and an entity's second page — which is open,
 * and their putting away: a press anywhere outside one, or Escape. Moved out of CanvasView as it was.
 */

import { useEffect, useState } from "react";
import type { FieldSelection } from "../../lib/field-clipboard.ts";
import { useKey } from "../../keys.ts";

export type NodeMenuAt = {
  id: string;
  x: number;
  y: number;
  /** The text field the right-click landed in, if any — see field-clipboard. */
  field: FieldSelection | null;
};
export type EntityPanelAt = { id: string; x: number; y: number; show: "link" | "connections" };

export function useMenus() {
  const [nodeMenu, setNodeMenu] = useState<NodeMenuAt | null>(null);
  const [edgeMenu, setEdgeMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [regionMenu, setRegionMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // A right-click on the canvas itself: its background.
  const [paneMenu, setPaneMenu] = useState<{ x: number; y: number } | null>(null);
  /** The node menu's second page for an entity: finding one, or its connections. */
  const [entityPanel, setEntityPanel] = useState<EntityPanelAt | null>(null);
  // Escape puts an open menu away (keys.ts): it is what Escape is for while one is open.
  const closeMenus = () => {
    setNodeMenu(null);
    setEdgeMenu(null);
    setRegionMenu(null);
    setEntityPanel(null);
    setPaneMenu(null);
  };
  useKey("menu", (e) => {
    if (e.key !== "Escape") return;
    closeMenus();
    return true;
  }, Boolean(nodeMenu || edgeMenu || regionMenu || entityPanel || paneMenu));
  useEffect(() => {
    if (!nodeMenu && !edgeMenu && !regionMenu && !entityPanel && !paneMenu) return;
    // pointerdown, not mousedown: canvas drags preventDefault() their
    // pointerdown, which suppresses derived mouse events — a canvas click
    // would never close the menu otherwise.
    const close = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".cv-menu")) closeMenus();
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [nodeMenu, edgeMenu, regionMenu, entityPanel, paneMenu]);

  return {
    nodeMenu, setNodeMenu, edgeMenu, setEdgeMenu, regionMenu, setRegionMenu, paneMenu, setPaneMenu,
    entityPanel, setEntityPanel,
  };
}
