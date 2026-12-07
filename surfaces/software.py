# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Applications installed, and taken away (Settings, Applications): every application the launcher offers, with what
put it on the machine — a Debian package, a snap, a flatpak, an AppImage, or a launcher entry of your own — its
size, and Remove, done the way that source does it.

- **Applications, not packages.** What is listed is what the launcher lists (apps.py, `launchable`): libraries,
  system parts and command-line tools never are, so nothing the desktop stands on is a button away.
- **The source** is read from where the entry is: snapd's and flatpak's export folders; your own folder, where an
  entry starting an `.AppImage` is that AppImage; anywhere else, the package that owns the file (`dpkg -S`). An entry
  nobody owns (put there by hand, or by `make install`) is listed and not removed here.
- **Before a package goes**, apt is asked what else would (`apt-get -s remove`). Removing is refused when that takes
  a package the desktop needs (`NEEDED`), an essential one, or a required or important one; otherwise what else goes
  is said, to agree to.
- **Your password or fingerprint** for anything system-wide, through the desktop's polkit agent (`pkexec`, and
  flatpak's own polkit for a system flatpak): Talaris holds no rights of its own. Your own AppImages and entries
  are yours to delete.
"""

from __future__ import annotations

import glob
import os
import re
import shlex
import subprocess

HOME = os.path.expanduser("~")
OWN = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.join(HOME, ".local/share"), "applications")
#: What the desktop stands on: a removal that would take any of these is refused.
NEEDED = re.compile(r"^(hyprland|hypr(lock|idle|paper|polkitagent|cursor|utils|lang|graphics|wayland-scanner|land-qt.*)|"
                    r"xdg-desktop-portal.*|pipewire.*|wireplumber|network-manager|sudo|polkitd|pkexec|systemd.*|"
                    r"python3(\.\d+)?(-minimal)?|python3-pyside6.*|nodejs|git|openssh-(server|client)|greetd|dbus.*|"
                    r"gnome-keyring|libpam-.*|login|apt|dpkg|snapd|flatpak|syncthing|tailscale|linux-(image|generic).*|"
                    r"ubuntu-(minimal|standard|desktop.*)|grub.*|shim-signed|wl-clipboard|grim|slurp|gammastep)$")


def _run(args: list[str], timeout: int = 60) -> tuple[int, str, str]:
    try:
        p = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, "", str(e)


def _program(exec_line: str) -> str:
    try:
        words = shlex.split(exec_line)
    except ValueError:
        words = exec_line.split()
    words = [w for w in words if not w.startswith("%")]
    while words and (words[0] == "env" or "=" in words[0] and not words[0].startswith("/")):
        words.pop(0)
    return words[0] if words else ""


def source_of(path: str, exec_line: str) -> dict:
    """Where an entry came from, as far as its own place says: {kind, name, …}; "deb" ones are found by dpkg after."""
    base = os.path.basename(path)[: -len(".desktop")] if path.endswith(".desktop") else os.path.basename(path)
    if "/snapd/desktop/applications/" in path:
        return {"kind": "snap", "name": base.split("_", 1)[0]}
    if "/flatpak/exports/share/applications/" in path:
        return {"kind": "flatpak", "name": base, "scope": "user" if path.startswith(HOME) else "system"}
    if path.startswith(OWN + "/") or path.startswith(HOME + "/"):
        program = os.path.expanduser(_program(exec_line))
        if program.lower().endswith(".appimage"):
            return {"kind": "appimage", "name": base, "file": program}
        return {"kind": "own", "name": base}
    return {"kind": "deb", "name": ""}


def _system_entry(filename: str) -> str:
    """The system's own entry of that name, under one of yours: "" if there is none."""
    dirs = [d for d in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if d]
    for base in [*dirs, "/var/lib/snapd/desktop", "/var/lib/flatpak/exports/share"]:
        path = os.path.join(base, "applications", filename)
        if os.path.isfile(path) and not path.startswith(HOME + "/"):
            return path
    return ""


def _owners(paths: list[str]) -> dict[str, str]:
    """The package owning each file, by `dpkg -S` (one call for all): {path: package}."""
    if not paths:
        return {}
    _code, out, _err = _run(["dpkg", "-S", *paths], timeout=60)
    owners: dict[str, str] = {}
    for line in out.splitlines():
        pkgs, _, path = line.partition(": ")
        if path and pkgs and "diversion" not in pkgs:
            owners[path.strip()] = pkgs.split(",")[0].strip().split(":")[0]
    # A file reached through a link (/usr/share and /usr/local/share both, or a merged /usr) is owned under its real name.
    for p in paths:
        if p not in owners:
            real = os.path.realpath(p)
            if real != p:
                _c, o, _e = _run(["dpkg", "-S", real], timeout=20)
                if o.strip():
                    owners[p] = o.split(":", 1)[0].split(",")[0].strip()
    return owners


def _deb_sizes(pkgs: list[str]) -> dict[str, int]:
    if not pkgs:
        return {}
    _code, out, _err = _run(["dpkg-query", "-W", "-f=${Package}\t${Installed-Size}\n", *pkgs])
    sizes = {}
    for line in out.splitlines():
        name, _, kb = line.partition("\t")
        if kb.strip().isdigit():
            sizes[name] = int(kb) * 1024
    return sizes


def _snap_size(name: str) -> int:
    rev = os.path.realpath(f"/snap/{name}/current")
    path = f"/var/lib/snapd/snaps/{name}_{os.path.basename(rev)}.snap"
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def _flatpak_size(name: str, scope: str) -> int:
    _code, out, _err = _run(["flatpak", "info", f"--{scope}", name], timeout=20)
    m = re.search(r"Installed:\s*([\d.]+)\s*([kMG]B)", out)
    if not m:
        return 0
    return int(float(m[1]) * {"kB": 1e3, "MB": 1e6, "GB": 1e9}[m[2]])


def catalog(apps: list[dict]) -> list[dict]:
    """Every application the launcher lists, with what put it here and its size: [{id, name, icon, kind, name…}]."""
    out = []
    for a in apps:
        path = a.get("path", "")
        src = source_of(path, a.get("exec", ""))
        if src["kind"] == "own":
            # Your copy of an entry the system has too (LibreOffice's, edited): the application is the system's.
            under = _system_entry(os.path.basename(path))
            if under:
                path, src = under, source_of(under, a.get("exec", ""))
            elif re.search(r"--app-id=|--app=", a.get("exec", "")):
                src["web"] = True
        out.append({"id": a["id"], "title": a["name"], "icon": a.get("icon", ""), "path": path, **src})
    owners = _owners([x["path"] for x in out if x["kind"] == "deb"])
    for x in out:
        if x["kind"] == "deb":
            x["name"] = owners.get(x["path"], "")
            if not x["name"]:
                x["kind"] = "other"
    sizes = _deb_sizes(sorted({x["name"] for x in out if x["kind"] == "deb"}))
    flatpaks: dict[tuple[str, str], int] = {}
    for x in out:
        if x["kind"] == "deb":
            x["size"] = sizes.get(x["name"], 0)
        elif x["kind"] == "snap":
            x["size"] = _snap_size(x["name"])
        elif x["kind"] == "flatpak":
            key = (x["name"], x["scope"])
            x["size"] = flatpaks.setdefault(key, _flatpak_size(*key))
        elif x["kind"] == "appimage":
            try:
                x["size"] = os.path.getsize(x["file"])
            except OSError:
                x["size"] = 0
        else:
            x["size"] = 0
        # One package or snap can bring several entries (a browser and its private window): each says what it shares.
    shared: dict[tuple[str, str], list[str]] = {}
    for x in out:
        if x["kind"] in ("deb", "snap", "flatpak"):
            shared.setdefault((x["kind"], x["name"]), []).append(x["title"])
    for x in out:
        x["with"] = [t for t in shared.get((x["kind"], x["name"]), []) if t != x["title"]]
    return sorted(out, key=lambda x: x["title"].lower())


def plan(item: dict) -> dict:
    """What removing it means: {ok, also: [other packages that go], refused: why not, purge: settings can go too}."""
    kind = item.get("kind")
    if kind == "deb":
        code, out, err = _run(["apt-get", "-s", "remove", item["name"]], timeout=60)
        if code:
            return {"ok": False, "refused": (err.strip().splitlines() or ["apt could not say"])[-1]}
        gone = re.findall(r"^Remv (\S+)", out, re.M)
        if "WARNING" in out and "essential" in out.lower():
            return {"ok": False, "refused": "It would remove a package the system calls essential."}
        needed = [p for p in gone if NEEDED.match(p.split(":")[0])]
        if needed:
            return {"ok": False, "refused": f"It would also remove {', '.join(needed[:4])}, which the desktop needs."}
        _c, prio, _e = _run(["dpkg-query", "-W", "-f=${Priority} ${Essential}", item["name"]])
        if re.search(r"\b(required|important)\b|\byes\b", prio):
            return {"ok": False, "refused": "It is part of the system, not an application of its own."}
        return {"ok": True, "also": [p.split(":")[0] for p in gone if p.split(":")[0] != item["name"]], "purge": True}
    if kind == "snap":
        return {"ok": True, "also": [], "purge": False}
    if kind == "flatpak":
        return {"ok": True, "also": [], "purge": True}
    if kind in ("appimage", "own"):
        return {"ok": True, "also": [], "purge": False}
    return {"ok": False, "refused": "Nothing on the system says what installed it, so it is not removed here."}


def remove(item: dict, purge: bool = False) -> dict:
    """Removed as its source removes things: {ok, error}. Asks for your password or fingerprint where it must."""
    kind, name = item.get("kind"), item.get("name", "")
    if kind == "deb":
        if not plan(item).get("ok"):
            return {"ok": False, "error": "Not removed: it is needed"}
        code, _out, err = _run(["pkexec", "env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "purge" if purge else "remove",
                                "-y", name], timeout=900)
    elif kind == "snap":
        code, _out, err = _run(["pkexec", "snap", "remove", *(["--purge"] if purge else []), name], timeout=900)
    elif kind == "flatpak":
        code, _out, err = _run(["flatpak", "uninstall", "-y", "--noninteractive", f"--{item.get('scope', 'system')}",
                                *(["--delete-data"] if purge else []), name], timeout=900)
    elif kind == "appimage":
        try:
            os.remove(item["file"])
        except FileNotFoundError:
            pass
        except OSError as e:
            return {"ok": False, "error": str(e)}
        return _drop_entry(item)
    elif kind == "own":
        return _drop_entry(item)
    else:
        return {"ok": False, "error": "Not something removed here"}
    if code == 126 or code == 127 and "pkexec" in err:
        return {"ok": False, "error": "Not allowed: the password was not given"}
    if code:
        return {"ok": False, "error": (err.strip().splitlines() or ["it did not finish"])[-1]}
    return {"ok": True}


def _drop_entry(item: dict) -> dict:
    """Your own launcher entry deleted (only ever one in your own folder), and the icons beside it named for it."""
    path = item.get("path", "")
    if not path.startswith(HOME + "/") or not path.endswith(".desktop"):
        return {"ok": False, "error": "Not an entry of yours"}
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
    except OSError as e:
        return {"ok": False, "error": str(e)}
    stem = os.path.basename(path)[: -len(".desktop")]
    for icon in glob.glob(os.path.join(HOME, ".local/share/icons/**", f"{glob.escape(stem)}.*"), recursive=True):
        try:
            os.remove(icon)
        except OSError:
            pass
    return {"ok": True}
