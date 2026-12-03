# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The keys given back in the carousel (sides.py), the compositor made up: run with `python3 surfaces/test_keys.py`, and by `pnpm test`."""

import json
import os
import sys

os.environ["QT_QPA_PLATFORM"] = "offscreen"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PySide6.QtCore import QEvent, QEventLoop, QObject, QTimer, Signal  # noqa: E402
from PySide6.QtWidgets import QApplication, QWidget  # noqa: E402

app = QApplication([])
import hypr  # noqa: E402
import layershell as ls  # noqa: E402
import sensor  # noqa: E402
import sides  # noqa: E402

sent: list[str] = []
active = {"address": "0xa"}
WINDOWS = [{"address": "0xa", "workspace": {"id": 1}, "focusHistoryID": 0}, {"address": "0xb", "workspace": {"id": 1}, "focusHistoryID": 1}]


def ask(command: str) -> str:
    if "general:layout" in command:
        return '{"str":"scrolling"}'
    if command.startswith("[[BATCH]]"):
        sent.append(command.split("address:")[1].split(";")[0])
    return {"j/activewindow": json.dumps(active), "j/activeworkspace": '{"id":1}', "j/clients": json.dumps(WINDOWS)}.get(command, "{}")


hypr.ask = ask


class Events(QObject):
    focus, opened, closed, workspace = Signal(str), Signal(str), Signal(str), Signal(str)
    fullscreen, layer = Signal(), Signal(str, bool)


def surface(name: str, keyboard: int) -> ls.LayerSurface:
    w = QWidget()
    s = ls.LayerSurface(w, name, nudge=False)
    s.asked = s.placement = ls.Placement(ls.OVERLAY, 0, 10, 10, keyboard)
    w.show()
    return s


failed = 0


def check(name: str, want: list[str]) -> None:
    global failed
    sent.clear()
    loop = QEventLoop()
    QTimer.singleShot(250, loop.quit)
    loop.exec()
    if sent != want:
        failed += 1
        print(f"not ok: {name}: {sent}, not {want}")


events = Events()
keys = sides.Sides(events, lambda: True, lambda way: None)
bar = surface("talaris-bar", ls.KEYBOARD_ON_DEMAND)
effect = surface("talaris-winfx", ls.KEYBOARD_NONE)
launcher = surface("talaris-launcher", ls.KEYBOARD_EXCLUSIVE)
menu = surface("talaris-dock-menu", ls.KEYBOARD_ON_DEMAND)
menu.widget.hide()

events.layer.emit("talaris-launcher", False)
check("another panel has the keys", [])
launcher.widget.hide()
hypr.focus("0xb")
events.layer.emit("talaris-launcher", False)
check("the window the launcher brought, its effect still up", ["0xb"])
events.layer.emit("talaris-winfx", False)
check("an effect gone gives nothing", [])
events.layer.emit("talaris-dock-menu", False)
check("the dock's menu gone", ["0xa"])
active.clear()
events.layer.emit("talaris-launcher", False)
check("no window in use: the last used", ["0xa"])
sensor.Hover(bar.widget, keys.passed)
app.sendEvent(bar.widget, QEvent(QEvent.Type.Leave))
check("the pointer off the bar", ["0xa"])
menu.widget.show()
app.sendEvent(bar.widget, QEvent(QEvent.Type.Leave))
check("the pointer off the bar into a menu", [])

print("keys: ok" if not failed else f"keys: {failed} failed")
sys.exit(1 if failed else 0)
