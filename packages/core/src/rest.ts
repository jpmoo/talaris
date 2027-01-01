// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Work nobody is waiting for, put off while the screen is Morgan's alone (Morgan Appliance Mode, surfaces/resting.py):
// files read for search, conversations and linked folders looked at, and syncing every ten minutes, not every five
// seconds. Anything asked for is still done at once: only what runs by itself looks here.
//
// The screens say it again every few minutes, and it lapses if they stop: a Talaris that ended in the mode must not
// leave this machine behind the others for good.

/** How long one saying lasts; the screens say it again well within this (resting.py, `AGAIN_MS`). */
export const LASTS_MS = 15 * 60_000;
/** How often machines are synced with while resting. */
export const SYNC_EVERY_MS = 10 * 60_000;

let until = 0;

export function setResting(on: boolean, now = Date.now()): void { until = on ? now + LASTS_MS : 0; }
export function resting(now = Date.now()): boolean { return now < until; }
