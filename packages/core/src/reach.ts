// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * Whether what is on a drive can be looked at now, found out off the core's thread.
 *
 * Linked files and folders may be on a network drive (a mounted cloud folder), where one look can take seconds, or
 * never answer. Looked at on the core's thread, every few minutes, that held the whole core, and the desktop waiting
 * on it (2026-12-02: ten seconds, several times a morning). So before a pass over them each is looked at here first:
 * answered, the drive has it to hand and the pass is quick; not answered in time, it is left out of this pass.
 */
import { readdir, stat } from "node:fs/promises";

/** What is being looked at still: never asked again meanwhile, so a drive that does not answer holds one look, not many. */
const looking = new Map<string, Promise<void>>();

async function inTime(key: string, look: () => Promise<void>, ms: number): Promise<boolean> {
  let going = looking.get(key);
  if (!going) {
    going = look().catch(() => undefined).finally(() => { looking.delete(key); });
    looking.set(key, going);
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((ok) => { timer = setTimeout(() => ok(false), ms); });
  try { return await Promise.race([going.then(() => true as const), late]); } finally { clearTimeout(timer); }
}

/** A folder and all in it looked at; `skip` says which names are not gone into. A folder that is not there is answered. */
export function folderReached(folder: string, skip: (name: string) => boolean, most: number, ms = 60_000): Promise<boolean> {
  return inTime(folder, async () => {
    let seen = 0;
    const walk = async (dir: string): Promise<void> => {
      const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of names) {
        if (seen >= most || skip(e.name)) continue;
        const full = `${dir}/${e.name}`;
        if (e.isDirectory()) { await walk(full); continue; }
        seen++;
        await stat(full).catch(() => undefined);
      }
    };
    await walk(folder);
  }, ms);
}

/** Of these files, those that could be looked at (there or not), each drive's one after another. */
export async function filesReached(paths: string[], ms = 60_000): Promise<Set<string>> {
  const done = new Set<string>();
  await inTime(`files:${paths.length}:${paths[0] ?? ""}`, async () => {
    for (const p of paths) { await stat(p).catch(() => undefined); done.add(p); }
  }, ms);
  return new Set(done);
}
