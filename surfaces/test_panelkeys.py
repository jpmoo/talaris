# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The closing keys while a panel is out: taken, given back as they were, one panel a press. `python3 test_panelkeys.py`."""
import json
import os
import types

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
from PySide6.QtCore import QObject  # noqa: E402
from PySide6.QtWidgets import QApplication, QWidget  # noqa: E402

import hypr  # noqa: E402

app = QApplication([])
asked: list[str] = []


def b(key, dispatcher="killactive", mask=64, arg="", **more):
    return {"key": key, "dispatcher": dispatcher, "modmask": mask, "arg": arg, "submap": "", "mouse": False, **more}


binds = [b("Q"), b("F4", mask=8, locked=True), b("V", "exec", arg="foot"), b("X", submap="resize"), b("mouse:274", mouse=True)]


def ask(command):
    asked.append(command)
    return json.dumps(binds) if command == "j/binds" else "ok"


hypr.ask = ask
import panelkeys  # noqa: E402

assert panelkeys.closers(binds) == [("SUPER, Q", ""), ("ALT, F4", "l")], panelkeys.closers(binds)
# Left here by a crash with a panel out: still a closing key.
assert panelkeys.closers([b("Q", "exec", arg=panelkeys.CLOSE)]) == [("SUPER, Q", "")]
assert panelkeys.closers([b("Q", mask=65)]) == [("SUPER SHIFT, Q", "")]


class Thing:
    """A panel, as far as the keys know one."""

    def __init__(self, **says):
        self.__dict__.update(says)
        self.view = QWidget()
        self.away = 0

    def put_away(self):
        self.away += 1
        for name in ("up", "kind", "key"):
            if hasattr(self, name):
                setattr(self, name, False if name == "up" else "")


class Desktop(QObject):
    def __init__(self):
        super().__init__()
        self.tasks, self.news = Thing(up=False), Thing(up=False)
        self.launcher, self.settings = Thing(up=False), Thing(up=False)
        self.bar = types.SimpleNamespace(popup=Thing(kind=""))
        self.dock = types.SimpleNamespace(menu=Thing(key=""))

    def overlays(self):
        return [self.tasks, self.news]


d = Desktop()
keys = panelkeys.PanelKeys(d)
keys.rebind()
took = f"/keyword bind SUPER, Q, exec, {panelkeys.CLOSE}"
gave = "/keyword bind SUPER, Q, killactive,"
assert took not in asked, "nothing out: the key is the person's"

# One out, then another over it: the key taken once; a press puts away the one in front, then the other.
asked.clear()
d.news.up = True
keys.sync()
d.tasks.up = True
keys.sync()
assert asked.count(took) == 1 and gave not in asked, asked
keys.put_away()
assert (d.tasks.away, d.news.away) == (1, 0), "the one that came last goes first"
keys.sync()
assert gave not in asked, "one is still out"
keys.put_away()
assert d.news.away == 1
asked.clear()
keys.sync()
assert gave in asked and "/keyword bindl ALT, F4, killactive," in asked, asked
# Pressed as the last one went: nothing, and no window closed.
asked.clear()
keys.put_away()
assert not any("killactive" in a for a in asked), asked

# Popups and the dock's menu count; a panel stepped aside for a file chooser does not.
d.bar.popup.kind = "clipboard"
keys.sync()
assert keys.held
keys.put_away()
keys.sync()
assert d.bar.popup.away == 1 and not keys.held
d.tasks.up, d.tasks._aside = True, True
keys.sync()
assert not keys.held, "a file chooser in front: the keys are for it"
d.tasks._aside = False

# Escape: taken only while the keyboard is not the panel's own, and given back with the panel.
keys.sync()
keys.sync_escape()
assert keys.escape
window = types.SimpleNamespace()
d.tasks.view = types.SimpleNamespace(window=lambda: types.SimpleNamespace(windowHandle=lambda: window))
panelkeys.QGuiApplication = types.SimpleNamespace(focusWindow=lambda: window)
asked.clear()
keys.sync_escape()
assert not keys.escape and f"/keyword unbind {panelkeys.ESCAPE}" in asked, asked

# A config reload put the person's binds back: taken again. Leaving gives them back.
asked.clear()
keys.rebind()
assert took in asked and asked.index(gave) < asked.index(took), asked
asked.clear()
keys.leave()
assert gave in asked
print("ok")
