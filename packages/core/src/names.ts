// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/**
 * A person's name as it is said: "Groninger, Margaret" — as an address book
 * files it — is Margaret Groninger. Only a name of two parts with one comma
 * is turned round ("John Smith, Jr." is not); anything else is as written.
 */
export function spokenName(title: string): string {
  const m = /^([^,]+),\s*([^,]+)$/.exec(title.trim());
  return m && !/^(jr|sr|i{2,3}|iv|ph\.?d|ed\.?d|m\.?d|esq|m\.?ed|m\.?a|cpa)\.?$/i.test(m[2]!.trim()) ? `${m[2]!.trim()} ${m[1]!.trim()}` : title.trim();
}
