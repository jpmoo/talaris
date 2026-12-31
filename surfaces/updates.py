# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Updates (docs/UPDATES.md): Talaris and Morgan kept up to date, on this machine and on the others named in Settings,
Updates (the servers, reached by ssh). bin/talaris-update does the work on each; this asks it, offers what it finds
in a notification, and, on your word, has it done.

- **Checked** a few minutes after Talaris starts, then every four hours, and from Settings at any time. Each set of
  changes is offered once; Later leaves it to Settings.
- **This machine's surfaces** are this process: never restarted by the updater's own hand (`--hold`), but from
  outside it a moment later, and only when nothing would go with them — not while listening (nor the core then),
  and not while anything but Talaris's own helpers is in its service. Held, it is offered again: Restart now.
"""

from __future__ import annotations

import json
import os
import subprocess
import threading
import time

from PySide6.QtCore import QObject, QTimer, Signal, Slot

from views import log

SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin", "talaris-update")
FIRST = 5 * 60 * 1000
EVERY = 4 * 3600 * 1000
#: What lives in the surfaces' service by right: Talaris itself and its helpers, and what the updater runs.
HELPERS = {"python3", "talaris-surface", "talaris-surfaces", "QtWebEngineProc", "nmcli", "pw-mon", "wl-paste", "wl-copy",
           "sleep", "systemd-inhibit", "gammastep", "hypridle", "bash", "sh", "git", "ssh", "node", "pnpm", "npm",
           "hyprctl", "notify-send", "grim", "slurp", "cliphist", "systemd-run", "systemctl", "sync",
           # The sensors' (rotation.py, autobright.py: a restart on the mini was held by it for good) and the rest the
           # surfaces run for a moment: the bar's Bluetooth, brightness, sound and clock.
           "monitor-sensor", "bluetoothctl", "busctl", "gdbus", "brightnessctl", "wpctl", "pw-cli", "pw-dump",
           "timedatectl", "pgrep"}
NAMES = {"talaris": "Talaris", "heymorgan": "Morgan"}


def unreached(err: str) -> str:
    """Why ssh got nowhere: it answered and this machine could not sign in (no key there, or not known here), or it did not."""
    refused = ("Permission denied", "Host key verification failed", "Too many authentication failures")
    return "couldn't sign in" if any(r in err for r in refused) else "can't be reached"


def ask(host: str, *args: str, timeout: int = 1800) -> dict:
    """bin/talaris-update here ("" host) or on another machine, its script sent over ssh: its JSON, or {"error"}."""
    try:
        if host:
            with open(SCRIPT, "rb") as script:
                p = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", host, "python3", "-", *args],
                                   stdin=script, capture_output=True, timeout=timeout)
        else:
            p = subprocess.run(["python3", SCRIPT, *args], stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
        out = p.stdout.decode(errors="replace").strip()
        if p.returncode or not out:
            err = p.stderr.decode(errors="replace")
            said = (err.strip().splitlines() or ["it did not answer"])[-1]
            return {"error": unreached(err) if host and p.returncode == 255 else said}
        return json.loads(out)
    except (OSError, ValueError, subprocess.TimeoutExpired) as e:
        return {"error": str(e)}


def strangers() -> list[str]:
    """What, in the surfaces' own service, is not Talaris's: what a restart would end with them."""
    try:
        cg = subprocess.run(["systemctl", "--user", "show", "-p", "ControlGroup", "--value", "talaris-surfaces"],
                            capture_output=True, text=True, timeout=5).stdout.strip()
        with open(f"/sys/fs/cgroup{cg}/cgroup.procs", encoding="utf-8") as f:
            pids = f.read().split()
    except (OSError, subprocess.SubprocessError):
        return []
    found = set()
    for pid in pids:
        try:
            with open(f"/proc/{pid}/comm", encoding="utf-8") as f:
                comm = f.read().strip()
        except OSError:
            continue
        if comm not in HELPERS:
            found.add(comm)
    return sorted(found)


class Updates(QObject):
    #: From the threads: what a check found, or what an update did.
    _checked = Signal(object)
    _applied = Signal(object)

    def __init__(self, desktop) -> None:
        super().__init__()
        self.desktop = desktop
        self.machines: list[dict] = []   # [{host, repos | error}] from the last check
        self.at = 0                      # when it was, ms
        self.checking = False
        self.updating = ""               # the machine being updated ("here" for this one), while it is
        self.results: list[dict] = []    # what the last update did, per machine
        self.held: list[str] = []        # this machine's services updated but not restarted yet
        self.offered = ""
        self._checked.connect(self._on_checked)
        self._applied.connect(self._on_applied)
        self._timer = QTimer(self)
        self._timer.timeout.connect(lambda: self.check(offer=True))
        QTimer.singleShot(FIRST, self._begin)

    def settings(self) -> dict:
        return {"auto": True, "machines": [], **self.desktop.config.get("updates", {})}

    def _begin(self) -> None:
        self._timer.start(EVERY)
        if self.settings()["auto"]:
            self.check(offer=True)

    # ------------------------------------------------------------ checking

    def check(self, offer: bool = False) -> None:
        if self.checking or self.updating:
            return
        if offer and not self.settings()["auto"]:
            return
        self.checking = True
        hosts = [""] + [h for h in self.settings()["machines"] if h]

        def run() -> None:
            out = [None] * len(hosts)

            def one(i: int, host: str) -> None:
                # The machine as Settings names it, reached by that name: not its own hostname, which its answer
                # also says (home-ai calls itself gx10-f752, which nothing here resolves) — that is `name`.
                got = ask(host, "status", timeout=180)
                out[i] = {**got, "host": host, **({"name": got["host"]} if got.get("host") else {})}
            threads = [threading.Thread(target=one, args=(i, h), daemon=True) for i, h in enumerate(hosts)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
            self._checked.emit({"machines": out, "offer": offer})
        threading.Thread(target=run, daemon=True).start()

    @Slot(object)
    def _on_checked(self, got: dict) -> None:
        self.checking = False
        self.machines, self.at = got["machines"], int(time.time() * 1000)
        ready = [(m["host"], r) for m in self.machines for r in m.get("repos", []) if r.get("can")]
        log(f"updates: checked; {len(ready)} to update" + "".join(f", {m['host'] or 'here'}: {m['error']}" for m in self.machines if m.get("error")))
        key = "|".join(f"{h}:{r['name']}:{r['new'][0]['hash'] if r.get('new') else ''}" for h, r in ready)
        if got["offer"] and ready and key != self.offered:
            self.offered = key
            body = " · ".join(f"{NAMES.get(r['name'], r['name'])}, {r['behind']} change{'s' * (r['behind'] != 1)} {'on ' + h if h else 'here'}"
                              for h, r in ready)
            self.desktop.notifications.own("Updates ready", body, [("update", "Update"), ("later", "Later")],
                                           lambda key: self.update() if key == "update" else None)

    # ------------------------------------------------------------ updating

    def update(self, only: str | None = None) -> None:
        """Every machine with something to update, or the one named ("" this one)."""
        if self.updating or self.checking:
            return
        hosts = [m["host"] for m in self.machines if any(r.get("can") for r in m.get("repos", []))
                 and (only is None or m["host"] == only)]
        if not hosts:
            return
        listening = bool(getattr(self.desktop, "listener", None) and self.desktop.listener.up)
        holds = "talaris-surfaces" + (",talaris-core" if listening else "")
        self.updating = hosts[0] or "here"
        self.results = []

        def run() -> None:
            done = []
            for host in hosts:
                self.updating = host or "here"
                got = ask(host, "apply", *(["--hold", holds] if not host else []))
                done.append({**got, "host": host, **({"name": got["host"]} if got.get("host") else {})})
            self._applied.emit(done)
        threading.Thread(target=run, daemon=True).start()

    @Slot(object)
    def _on_applied(self, done: list[dict]) -> None:
        self.updating = ""
        self.results = done
        updated, trouble = [], []
        for m in done:
            where = f"on {m['host']}" if m["host"] else "here"
            if m.get("error"):
                trouble.append(f"{m['host'] or 'This machine'}: {m['error']}")
                continue
            for r in m.get("repos", []):
                name = NAMES.get(r["name"], r["name"])
                bad = next((s for s in r.get("steps", []) if not s["ok"]), None)
                if bad:
                    trouble.append(f"{name} {where}: {bad['do']} failed")
                elif r.get("to"):
                    updated.append(f"{name} {where}")
                trouble += [f"{name} {where}: run {n}" for n in r.get("needs", [])]
                if not m["host"]:
                    self.held = sorted(set(self.held) | set(r.get("held", [])))
        log(f"updates: updated {', '.join(updated) or 'nothing'}" + (f"; {'; '.join(trouble)}" if trouble else ""))
        self.desktop.notifications.own("Updated" if not trouble else "Updated, with a problem" if updated else "Not updated",
                                       " · ".join(updated + trouble) or "Nothing needed it.", [], None)
        self.check()
        if self.held:
            QTimer.singleShot(1500, self.restart_held)

    def restart_held(self) -> None:
        """This machine's services the update held, restarted from outside this process — when nothing goes with them."""
        if not self.held:
            return
        waits = (["listening"] if getattr(self.desktop, "listener", None) and self.desktop.listener.up else []) + strangers()
        if waits:
            log(f"updates: restart held for {', '.join(waits)}")
            self.desktop.notifications.own("Talaris restart waiting", f"For {', '.join(waits)}.", [("now", "Restart now")],
                                           lambda key: self.restart_held() if key == "now" else None)
            return
        units = [u for u in ("talaris-core", "talaris-surfaces") if u in self.held]
        self.held = []
        log(f"updates: restarting {', '.join(units)}")
        subprocess.Popen(["systemd-run", "--user", "--collect", "--quiet", "sh", "-c",
                          "; ".join(f"systemctl --user restart {u}.service" for u in units)],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)

    # ------------------------------------------------------------ Settings

    def state(self) -> dict:
        return {"machines": self.machines, "at": self.at, "checking": self.checking, "updating": self.updating,
                "results": self.results, "held": self.held, "settings": self.settings()}
