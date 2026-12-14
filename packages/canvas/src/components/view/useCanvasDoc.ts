// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * The canvas's notes, lines and regions as CanvasView draws them: read from the one document (api.ts), with what a
 * gesture is holding laid over it, and the ways each is written back. Moved out of CanvasView as it was.
 */

import { useEffect, useMemo, useState } from "react";
import { api, reading, type Collection } from "../../api.ts";
import type { CanvasEdge, CanvasNote, CanvasRegion, NodeCtx } from "./model.ts";

export function useCanvasDoc(collection: Collection) {
  const cid = collection.id;
  const props = collection.properties as Record<string, unknown>;
  /*
   * What a gesture has moved and not yet written, over the document: a note's box while it is dragged or resized
   * (written, and let go, as the gesture ends), and a placed block's look as last set.
   */
  const [local, setLocal] = useState<Record<string, NodeCtx>>({});
  /*
   * The notes, connections and regions: read from the document (api.ts) as it is now, never kept here. A note being
   * dragged is drawn where the gesture has it (`local`).
   *
   * No default color on a note, which is the Mac's rule rather than Hermes': on this canvas a node's look comes from
   * its shape — a post-it is paper, everything else a line round the outside with the canvas showing through.
   */
  const stored = useMemo(() => ({
    notes: Array.isArray(props.canvas_notes) ? (props.canvas_notes as CanvasNote[]) : [],
    // A link made over MCP may come without an id: given one from its place and ends, the same at every reading, so
    // choosing and changing it keys correctly. Missing sides are worked out as it is drawn (see edgePath).
    edges: Array.isArray(props.canvas_edges)
      ? (props.canvas_edges as CanvasEdge[]).map((e, i) => (e.id ? e : { ...e, id: `link-${i}-${e.from}-${e.to}` }))
      : [],
    regions: Array.isArray(props.canvas_regions) ? (props.canvas_regions as CanvasRegion[]) : [],
  }), [props.canvas_notes, props.canvas_edges, props.canvas_regions]);
  const notes = useMemo(
    () => stored.notes.map((n) => {
      const l = local[n.id];
      return l ? { ...n, x: l.x, y: l.y, w: l.w, h: l.h } : n;
    }),
    [stored.notes, local],
  );
  const edges = stored.edges;
  const regions = stored.regions;
  // A note's box over the document only for as long as a gesture holds it.
  const letGoOfNotes = () =>
    setLocal((p) => (Object.keys(p).some((k) => k.startsWith("n:")) ? Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith("n:"))) : p));
  // The document read anew, or put back by undo: what was held over it was about the one before.
  const readingNow = reading();
  useEffect(() => setLocal({}), [readingNow]);
  /*
   * An edit handed to the document at once (api.ts): its one debounce writes it, and makes a burst of edits one step
   * to undo. This had a debounce of its own in front of that one — two holding the same edits, and undo knowing only
   * the second, so an edit from the last half-second landed after the undo (spaghetti audit, 2026-12-14).
   */
  const persistProps = (patch: Record<string, unknown>) => { void api.patch(`/collections/${cid}`, patch); };
  const saveNotes = (next: CanvasNote[]) => persistProps({ canvas_notes: next });
  const saveEdges = (next: CanvasEdge[]) => persistProps({ canvas_edges: next });
  /**
   * Regions with dead members dropped, and regions left holding nothing dropped
   * in turn.
   *
   * In turn, because a region can hold a region: emptying an inner one can empty
   * the outer one that held only it, and that can go on. One pass would leave
   * the outer box naming something that is no longer in the file.
   *
   * Only *region* members are judged. A member id that was never a region is a
   * node, and this is not the place that knows which nodes exist.
   */
  const pruneRegions = (next: CanvasRegion[]): CanvasRegion[] => {
    const known = new Set([...regions, ...next].map((r) => r.id));
    let kept = next;
    for (;;) {
      const alive = new Set(kept.map((r) => r.id));
      const trimmed = kept
        .map((r) => ({
          ...r,
          memberIds: r.memberIds.filter((m) => m !== r.id && (!known.has(m) || alive.has(m))),
        }))
        .filter((r) => r.memberIds.length > 0);
      if (trimmed.length === kept.length) return trimmed;
      kept = trimmed;
    }
  };

  const saveRegions = (next: CanvasRegion[]) => {
    persistProps({ canvas_regions: pruneRegions(next) });
  };
  const patchRegion = (id: string, patch: Partial<CanvasRegion>) =>
    saveRegions(regions.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const persistMemberCtx = (blockId: string, ctx: NodeCtx) =>
    void api.patch(`/collections/${cid}/members/${blockId}`, {
      context: { x: ctx.x, y: ctx.y, w: ctx.w, h: ctx.h, color: ctx.color ?? null },
    });

  return {
    notes, edges, regions, local, setLocal, letGoOfNotes,
    persistProps, saveNotes, saveEdges, saveRegions, patchRegion, persistMemberCtx,
  };
}
