// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * What a request can be refused with, each its own status (server.ts, where every handler's error is answered). A
 * leaf — it imports nothing — so a module that refuses something needs no other module for the words: these lived in
 * projects.ts, and twenty modules imported it for them alone (spaghetti audit, 2026-12-14).
 */

/** Asked for something that is not there: 404. */
export class NotFound extends Error {}
/** Asked for something that cannot be, as things are: 409. */
export class Conflict extends Error {}
/** Asked wrongly — a value missing or of the wrong kind: 400. */
export class BadRequest extends Error {}
