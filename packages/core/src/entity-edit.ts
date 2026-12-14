// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * An entity as the desktop reads and changes it over the socket, with what reading or changing one means beyond the
 * store: the one it was merged into read in its place, its project archived with it, a person marked edited here, a
 * file put in a field of one or of many. These lived in server.ts's handlers (spaghetti audit, 2026-12-14).
 */

import * as entities from "./entities.js";
import * as links from "./links.js";
import { archiveProject, restoreProject } from "./archive.js";
import { projectIdOf } from "./filing.js";
import { spokenName } from "./names.js";
import { Conflict } from "./errors.js";
import { mergedInto } from "./merge.js";
import { eventTimes } from "./context.js";
import { leavesOut, leftOut, shownSettings } from "./shown.js";

/** One entity, with its connections; `shown`, those Settings leaves out of a list of connections named. */
export function readEntity(asked: string, shown: boolean) {
  // One merged away (merge.ts) is read as the one it became.
  let id = asked;
  try { entities.getEntity(id); } catch (e) { const to = mergedInto(id); if (!to) throw e; id = to; }
  // Its linked files looked at as it is opened: changed or gone since, said (links.ts).
  links.refreshLinks([id]);
  const { entity, out, in: incoming } = entities.connections(id);
  // Asked with `?shown=1`, the ones Settings leaves out of a list of connections (shown.ts): the list leaves them out,
  // and says how many. Everything is still here, for what shows its fields.
  const s = shown ? shownSettings() : {};
  const hidden = leavesOut(s) ? [...new Set([...out, ...incoming].map((c) => c.entity.id))].filter((x) => { try { return leftOut(entities.getEntity(x), s); } catch { return false; } }) : [];
  // An event's start and whether it is all day, read through its type's profile (context.ts): what asks over the
  // socket (the desktop's tools) need not know the type's field names.
  const kinds = entities.profilesOf(entity);
  const when = kinds.includes("event") ? eventTimes(entity) : null;
  // Its links that are another machine's, said so (links.ts, `shownHere`): shown as there, not opened here.
  return { entity: links.shownHere(entity), title: entities.titleOf(entity), kinds, out, in: incoming, ...(when ? { when } : {}), ...(hidden.length ? { hidden } : {}), ...(id !== asked ? { mergedFrom: asked } : {}) };
}

/** An entity changed by hand. */
export function editEntity(id: string, patch: entities.Patch) {
  // A project's entity archived (Tasks' Archive): the project itself is, folder and all.
  const ws = projectIdOf(entities.getEntity(id));
  if (ws && patch.archived !== undefined) {
    if (patch.archived) archiveProject(ws);
    else {
      const back = restoreProject(ws);
      if (!back.done) throw new Conflict(`a project called ${back.clash.name} is in use: bring this one back from the archive, to keep both or merge them`);
    }
    const { archived: _a, ...rest } = patch;
    return Object.keys(rest).length ? entities.updateEntity(id, rest) : entities.getEntity(id);
  }
  // A person changed by hand here (People, a card, Morgan): edited in Talaris, whatever came from an address book.
  const person = entities.kindOfEntity(entities.getEntity(id)) === "person";
  // Their name only turned round ("Cruz, Melissa" made Melissa Cruz) is how it is written, nothing said of them.
  const keys = Object.keys(patch), props = (patch as { properties?: Record<string, unknown> }).properties ?? {};
  const turned = person && keys.length === 1 && Object.keys(props).length === 1 && Object.values(props)[0] === spokenName(entities.titleOf(entities.getEntity(id)));
  return entities.updateEntity(id, person && !turned ? { ...patch, "talaris:edited": new Date().toISOString() } as entities.Patch : patch);
}

/** A file kept; with `field`, put in it — a field of many gains it (once, by its hash), a field of one is it. */
export function attachFile(id: string, data: Buffer, filename: string, mediaType?: string, field?: string) {
  const value = entities.putFile(data, filename, mediaType);
  if (field) {
    const o = entities.getEntity(id);
    const many = entities.types().find((t) => t.id === o.type)?.fields.find((f) => f.key === field)?.many;
    const now = Array.isArray(o.properties[field]) ? (o.properties[field] as { sha256: string }[]) : [];
    if (!many) entities.updateEntity(id, { properties: { [field]: value } });
    else if (!now.some((a) => a.sha256 === value.sha256)) entities.updateEntity(id, { properties: { [field]: [...now, value] } });
  }
  return value;
}
