// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Work put off while the screen is Morgan's (rest.ts): on, off, and lapsing by itself if nobody says it again.

import { test } from "node:test";
import assert from "node:assert/strict";
import { LASTS_MS, resting, setResting, SYNC_EVERY_MS } from "../src/rest.js";

test("at rest when told, until told otherwise", () => {
  assert.equal(resting(), false);
  setResting(true);
  assert.equal(resting(), true);
  setResting(false);
  assert.equal(resting(), false);
});
test("lapses when it is not said again, and not before machines are synced with", () => {
  setResting(true, 1000);
  assert.equal(resting(1000 + LASTS_MS - 1), true);
  assert.equal(resting(1000 + LASTS_MS), false);
  assert.ok(SYNC_EVERY_MS < LASTS_MS);
});
