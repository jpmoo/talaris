// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

import { createPortal } from "react-dom";
import { PointerMenu } from "../PointerMenu.tsx";
import type { Summary } from "../../entities.ts";
import { EntityConnections, EntitySearch, type Placement } from "../EntityPanel.tsx";
import type { CanvasNote } from "./model.ts";
import type { EntityPanelAt } from "./useMenus.ts";

interface EntityPanelMenuProps {
  entityPanel: EntityPanelAt;
  setEntityPanel: (p: EntityPanelAt | null) => void;
  notes: CanvasNote[];
  learn: (s: Summary) => void;
  setNodeEntity: (id: string, entity: string | null) => void;
  placeEntities: (sourceId: string, rows: Placement[]) => void;
}

/** The node menu's second page for an entity: finding one to link, or its connections to place. Moved out of CanvasView as it was. */
export function EntityPanelMenu(p: EntityPanelMenuProps) {
  const { entityPanel, setEntityPanel, notes, learn, setNodeEntity, placeEntities } = p;
  return createPortal(
    <PointerMenu x={entityPanel.x} y={entityPanel.y}>
      {entityPanel.show === "link" ? (
        <EntitySearch
          onPick={(s) => {
            learn(s);
            setNodeEntity(entityPanel.id, s.id);
            setEntityPanel(null);
          }}
        />
      ) : (
        (() => {
          const entity = notes.find((n) => n.id === entityPanel.id)?.entity;
          return entity ? (
            <EntityConnections
              key={entity}
              id={entity}
              onPlace={(rows) => placeEntities(entityPanel.id, rows)}
            />
          ) : null;
        })()
      )}
    </PointerMenu>,
    document.body,
  );
}
