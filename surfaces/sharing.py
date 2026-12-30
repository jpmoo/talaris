# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Whether the screen, or a window, is being shared or recorded: by Zoom, a browser, OBS.

Each asks the desktop's portal for it, and the portal (xdg-desktop-portal-hyprland) gives a PipeWire stream, there
from when you choose what to share until the sharing ends. Those are what is watched for, as PipeWire says what comes
and goes (`pw-mon`). Only their being there: nothing of them is read. A browser sharing one of its own tabs asks no
one, and is not seen; nor does that show anything else of the screen.
"""

from __future__ import annotations

import re

from PySide6.QtCore import QObject, QProcess, QTimer, Signal

from views import log

_ID = re.compile(r"^\s+id: (\d+)")
_NAME = re.compile(r'^[\s*]*(?:node|media)\.name = "xdph-streaming-')


class Streams:
    """What `pw-mon` says, line by line: the portal's streams there are."""

    def __init__(self) -> None:
        self.ids: set[str] = set()
        self._at, self._removed = "", False

    def line(self, text: str) -> None:
        if not text[:1].isspace():
            self._at, self._removed = "", text.startswith("removed:")
        elif not self._at and (m := _ID.match(text)):
            self._at = m[1]
            if self._removed:
                self.ids.discard(self._at)
        elif self._at and not self._removed and _NAME.match(text):
            self.ids.add(self._at)


class Sharing(QObject):
    #: Sharing, or no longer (said again at times: the same may be said twice).
    changed = Signal(bool)

    def __init__(self, parent: QObject) -> None:
        super().__init__(parent)
        self._streams, self._buffer, self._was = Streams(), b"", False
        # An end waits a moment: an app may let one stream go and ask for another.
        self._settle = QTimer(self)
        self._settle.setSingleShot(True)
        self._settle.setInterval(1000)
        self._settle.timeout.connect(lambda: self.changed.emit(bool(self._streams.ids)))
        self._process = QProcess(self)
        self._process.setProgram("pw-mon")
        self._process.setArguments(["-N", "-a"])
        self._process.setStandardErrorFile(QProcess.nullDevice())
        self._process.readyReadStandardOutput.connect(self._read)
        self._process.finished.connect(self._ended)
        self._process.errorOccurred.connect(
            lambda e: log("sharing: no pw-mon, so sharing is not seen") if e == QProcess.ProcessError.FailedToStart else None)
        self._start()

    def _start(self) -> None:
        self._streams, self._buffer = Streams(), b""
        self._process.start()
        self._settle.start()

    def _ended(self, *_args) -> None:
        """PipeWire restarted, taking it along."""
        self._streams = Streams()
        self._was = False
        self._settle.start()
        QTimer.singleShot(5000, self._start)

    @property
    def on(self) -> bool:
        return bool(self._streams.ids)

    def stop(self) -> None:
        self._process.finished.disconnect(self._ended)
        self._process.kill()
        self._process.waitForFinished(500)

    def _read(self) -> None:
        self._buffer += bytes(self._process.readAllStandardOutput())
        *lines, self._buffer = self._buffer.split(b"\n")
        for line in lines:
            self._streams.line(line.decode("utf-8", "replace"))
        now = bool(self._streams.ids)
        if now == self._was:
            return
        self._was = now
        if now:
            self._settle.stop()
            self.changed.emit(True)
        else:
            self._settle.start()
