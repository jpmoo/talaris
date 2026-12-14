// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/**
 * What keeps the store consistent as it is written, started in one place rather than by whichever module happened to
 * be imported: mentions kept as edges (mentions.ts), what completing a task does (tasks.ts), sync told of this
 * machine's own writes (sync-apply.ts). Each is started once however often this is called. The core starts them
 * before anything is written (index.ts); a test that relies on one starts them too.
 *
 * Hooks that only clear a module's own cache (suggest.ts's names, plugins.ts's "changed") stay where they are: they
 * matter only once their module is in use, and then it is imported.
 */

import { startMentions } from "./mentions.js";
import { startTasks } from "./tasks.js";
import { startSyncApply } from "./sync-apply.js";

export function startCore(): void {
  startMentions();
  startTasks();
  startSyncApply();
}
