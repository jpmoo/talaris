// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * Whether a path is on a network filesystem: a cloud drive mounted by rclone, a share over SMB or NFS, a folder over
 * SSH. Reading such a file is a download, slow and limited by the service (Google Drive answered "Too Many Requests"
 * when every file of a linked Drive folder was read for search, 2026-12-01), and one that stalls stalls whatever reads
 * it. So a file there is found by its name, not read for its words (meaning.ts).
 *
 * From the mount table (`/proc/self/mounts`), read again at most once a minute: the mount whose point is the longest
 * that holds the path says what it is.
 */

import { readFileSync } from "node:fs";
import { cache } from "./cache.js";

const NETWORK = /^(fuse\.(rclone|sshfs|s3fs|gcsfuse|davfs|onedriver|google-drive-ocamlfuse)|fuse\.gvfsd-fuse|nfs4?|cifs|smb3?|smbfs|9p|davfs|afs|ceph|glusterfs)$/;
const mounts = cache(60_000, (): { at: string; type: string }[] => {
  try {
    return readFileSync("/proc/self/mounts", "utf8").split("\n").map((l) => l.split(" ")).filter((p) => p.length > 2)
      .map(([, at, type]) => ({ at: at!.replace(/\\040/g, " "), type: type! })).sort((a, b) => b.at.length - a.at.length);
  } catch { return []; }
});
const table = () => mounts.get();

/** For tests: a folder taken to be a network drive. */
let pretended = "";
export function pretendNetwork(folder: string): void { pretended = folder; }

export function onNetwork(path: string): boolean {
  if (pretended && path.startsWith(`${pretended}/`)) return true;
  const m = table().find((x) => path === x.at || path.startsWith(x.at.endsWith("/") ? x.at : `${x.at}/`));
  return Boolean(m && NETWORK.test(m.type));
}
