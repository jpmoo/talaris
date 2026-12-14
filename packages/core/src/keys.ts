// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * The keys Talaris writes on an entity, shared by more than one module. A leaf — it imports nothing — so any module
 * can take them without an import cycle: before it, threads.ts kept its own copy of SHORTCUT_TO because files.ts
 * imports it, and links.ts and files.ts each declared MISSING (spaghetti audit, 2026-12-14).
 */

/** A file entity that is a shortcut: the project it was made in. */
export const SHORTCUT = "talaris:shortcut";
/** A shortcut to a canvas or a thread rather than a file: what it leads to, by its glance key. */
export const SHORTCUT_TO = "talaris:shortcutTo";
/** A file whose file is gone: when it was found missing. */
export const MISSING = "talaris:missing";
/** A file kept where it is rather than copied in: where it is (links.ts). */
export const LINK = "talaris:link";
