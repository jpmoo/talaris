// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// One machine of the shared clipboard's test (clipboard-share.test.ts): one step from argv[2], printed as JSON.

const D = new URL("../../src/", import.meta.url).href;
const records = await import(D + "records.js");
const clip = await import(D + "clipboard.js");
const share = await import(D + "clipboard-share.js");
const { syncFolder } = await import(D + "sync-folder.js");
const [, , step, a] = process.argv;
const arg = a ? JSON.parse(a) : {};
records.setSyncing(true);
const out = { machine: records.machine().id };
const said = (c) => c && { kind: c.kind, text: c.text, at: c.at, from: c.from, bytes: c.kind === "image" ? clip.clipPicture(c.id)?.bytes.toString() : undefined };
if (step === "copy") {
  const { clip: c } = clip.addClip(arg.clip);
  Object.assign(out, { id: c.id, sent: share.shareClip(c, arg.at) });
}
if (step === "take") out.clip = said(share.takeClip(arg.since ?? 0, undefined, arg.now)) ?? null;
if (step === "remove") { clip.removeClip(arg.id); share.unshareClip(arg.id); }
if (step === "forget") clip.clearClips();
if (step === "look") out.looks = [share.lookForClips(syncFolder(), arg.now), share.lookForClips(syncFolder(), arg.now)];
console.log(JSON.stringify(out));
