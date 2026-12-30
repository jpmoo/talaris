#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Talaris in Firefox and Chrome, set up on this machine (browser/README.md).

  browser/install.py            the helper they start to reach Talaris, the add-on packed to browser/dist, and Chrome's
                                extension put together in browser/dist/chrome
  browser/install.py --style    Talaris's shape for Firefox's own window as well, in the profile Firefox opens
  browser/install.py --remove   both taken out again, and nothing of yours with them

It writes in Firefox's folders only what is Talaris's, or a line of its own between marks in a file that may be yours
(`userChrome.css`, `user.js`). The add-on itself is Firefox's to install: see the README.
"""

from __future__ import annotations

import argparse
import configparser
import json
import os
import re
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.realpath(__file__))
UI = os.path.join(os.path.dirname(HERE), "surfaces", "ui")
HOME = os.path.expanduser("~")
ADDON = "talaris@jpmoo.github.io"
#: Firefox's own folders: the old one, and where one begun since it follows the desktop's rules keeps its profiles.
ROOTS = (os.path.join(HOME, ".config", "mozilla"), os.path.join(HOME, ".mozilla"))
#: Chrome's extension, by the key in its manifest; and where Chrome, and Chromium, look for a helper.
CHROME_ID = "fpbdokjaecngpabbmmagdhahdmdegfnp"
CHROMES = tuple(os.path.join(HOME, ".config", n) for n in ("google-chrome", "chromium"))
CHROME_MANIFEST = os.path.join("NativeMessagingHosts", "talaris.json")
#: What Chrome's extension shares with Firefox's add-on.
SHARED = ("plan.js", "look.js", "docs.js", "settle.js", "read.js", "sidebar.css")
MANIFEST = os.path.join("native-messaging-hosts", "talaris.json")
CONFIG = os.path.join(os.environ.get("TALARIS_CONFIG_DIR") or os.path.join(HOME, ".config", "talaris"), "config.json")


def write(path: str, text: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".talaris-tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


def fonts() -> list[str]:
    folder = os.path.join(UI, "fonts")
    # The text's own faces and their licenses; the icons' are not used here.
    return sorted(os.path.join(folder, n) for n in os.listdir(folder) if re.search(r"\.(woff2|LICENSE)$", n) and "tabler" not in n)


def pack(out: str = os.path.join(HERE, "dist")) -> str:
    """The add-on as Firefox takes it: its files, and Talaris's fonts beside them. The same files, the same zip."""
    source = os.path.join(HERE, "addon")
    version = json.loads(read(os.path.join(source, "manifest.json")))["version"]
    files = [(os.path.join(source, n), n) for n in sorted(os.listdir(source)) if not n.startswith(".")]
    files += [(f, f"fonts/{os.path.basename(f)}") for f in fonts()]
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, f"talaris-{version}.zip")
    tmp = f"{path}.{os.getpid()}"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for f, name in files:
            with open(f, "rb") as data:
                z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), data.read(), zipfile.ZIP_DEFLATED)
    os.replace(tmp, path)
    return path


def chrome(out: str = os.path.join(HERE, "dist", "chrome")) -> str:
    """Chrome's extension as a folder it can load: its own files, those it shares with the add-on, and the fonts."""
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(os.path.join(out, "fonts"))
    own = os.path.join(HERE, "chrome")
    for f in [os.path.join(own, n) for n in sorted(os.listdir(own)) if not n.startswith(".")] + [os.path.join(HERE, "addon", n) for n in SHARED]:
        shutil.copy(f, out)
    for f in fonts():
        shutil.copy(f, os.path.join(out, "fonts"))
    return out


def helper() -> list[str]:
    """The helper named to each browser, and to Talaris's own add-on in it alone."""
    text = json.dumps({"name": "talaris", "description": "Talaris, for its add-on", "path": os.path.join(HERE, "host.py"),
                       "type": "stdio", "allowed_extensions": [ADDON]}, indent=2) + "\n"
    # Which of the two Firefox reads depends on where it began; ~/.mozilla always is.
    places = [os.path.join(r, MANIFEST) for r in ROOTS if r.endswith(".mozilla") or os.path.isdir(r)]
    for p in places:
        write(p, text)
    for r in CHROMES:
        if os.path.isdir(r):
            write(p := os.path.join(r, CHROME_MANIFEST), json.dumps({"name": "talaris", "description": "Talaris, for its extension", "path": os.path.join(HERE, "host.py"),
                                                                    "type": "stdio", "allowed_origins": [f"chrome-extension://{CHROME_ID}/"]}, indent=2) + "\n")
            places.append(p)
    return places


def profile() -> str | None:
    """The profile Firefox opens: the install's own, else the one marked default (as surfaces/docs.py finds it)."""
    for root in (os.path.join(r, "firefox") for r in ROOTS):
        ini = configparser.ConfigParser(interpolation=None)
        if not ini.read(os.path.join(root, "profiles.ini")):
            continue
        said = next((ini[s]["Default"] for s in ini.sections() if s.startswith("Install") and ini[s].get("Default")), None) \
            or next((ini[s]["Path"] for s in ini.sections() if s.startswith("Profile") and ini[s].get("Default") == "1"), None)
        if said and os.path.isdir(path := os.path.join(root, said)):
            return path
    return None


def marked(path: str, body: str | None, start: str, end: str, first: bool = False) -> None:
    """Talaris's own lines in a file that may be yours, between its marks: put in, put right, or (None) taken out."""
    had = read(path)
    rest = re.sub(re.escape(start) + r".*?" + re.escape(end) + r"\n?", "", had, flags=re.S)
    block = f"{start}\n{body}\n{end}\n" if body is not None else ""
    # An @import has to stand before anything else in a style file.
    text = block + rest if first else (rest + ("" if not rest or rest.endswith("\n") else "\n") + block)
    if text == had:
        return
    if text.strip():
        write(path, text)
    elif os.path.exists(path):
        os.remove(path)


CSS = ("/* Talaris: begin */", "/* Talaris: end */")
JS = ("// Talaris: begin", "// Talaris: end")


def style(into: str) -> None:
    try:
        font = json.loads(read(CONFIG) or "{}").get("theme", {}).get("font") or ""
    except (ValueError, AttributeError):
        font = ""
    font = re.sub(r"[^\w .-]", "", str(font)) or "Barlow Semi Condensed"
    chrome = os.path.join(into, "chrome")
    write(os.path.join(chrome, "talaris.css"), read(os.path.join(HERE, "firefox.css")).replace("@FONT@", font))
    os.makedirs(os.path.join(chrome, "talaris-fonts"), exist_ok=True)
    for f in fonts():
        shutil.copy(f, os.path.join(chrome, "talaris-fonts"))
    marked(os.path.join(chrome, "userChrome.css"), '@import url("talaris.css");', *CSS, first=True)
    marked(os.path.join(into, "user.js"), 'user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);', *JS)


def unstyle(into: str) -> None:
    chrome = os.path.join(into, "chrome")
    marked(os.path.join(chrome, "userChrome.css"), None, *CSS)
    marked(os.path.join(into, "user.js"), None, *JS)
    if os.path.exists(os.path.join(chrome, "talaris.css")):
        os.remove(os.path.join(chrome, "talaris.css"))
    shutil.rmtree(os.path.join(chrome, "talaris-fonts"), ignore_errors=True)
    if os.path.isdir(chrome) and not os.listdir(chrome):
        os.rmdir(chrome)


def main() -> int:
    parser = argparse.ArgumentParser(description="Talaris in Firefox, set up on this machine.")
    parser.add_argument("--style", action="store_true", help="Talaris's shape for Firefox's own window too")
    parser.add_argument("--remove", action="store_true", help="take it all out again")
    parser.add_argument("--profile", help="a profile's folder, rather than the one Firefox opens")
    a = parser.parse_args()
    into = a.profile or profile()
    if a.remove:
        for r in ROOTS:
            if os.path.exists(os.path.join(r, MANIFEST)):
                os.remove(os.path.join(r, MANIFEST))
        for r in CHROMES:
            if os.path.exists(os.path.join(r, CHROME_MANIFEST)):
                os.remove(os.path.join(r, CHROME_MANIFEST))
        if into:
            unstyle(into)
        print("Taken out. The add-on itself is removed in Firefox, under Add-ons; and in Chrome, under Extensions.")
        return 0
    for p in helper():
        print(f"Helper: {p}")
    print(f"Add-on: {pack()}")
    print(f"Chrome: {chrome()}")
    if a.style:
        if not into:
            print("No Firefox profile found: open Firefox once, or say --profile", file=sys.stderr)
            return 1
        style(into)
        print(f"Style: {into}/chrome (in effect when Firefox is next started)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
