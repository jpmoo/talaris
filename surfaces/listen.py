# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
Listening to a meeting (DESIGN, *Listening to a meeting*; the core's listen.ts): only when you start it, until you
stop it, and nothing of it kept but what you approve.

**What is heard**: two sounds, each apart. Your microphone — Morgan's echo-cancelled one where Morgan made it, so the
call coming out of the speakers is not heard twice — and the call: whatever plays to the output in use, headphones
wired or Bluetooth, or the speakers (PipeWire's monitor of the default sink, followed if it changes). What plays is
the other people on a call, so the two sounds also say who is in the room and who is not.

**Cut into stretches of speech** (a plain loudness gate over the room's own noise) and each stretch, as it ends,
handed to Morgan (heymorgan's `hear`, protocol 1.15): its words, and its voiceprint. The sound is let go as soon as
it is sent; only the words and voiceprints are held, here, in memory.

**Stopped**, the voices are told apart (alike voiceprints, on the same sound, are one speaker), and the words and
speakers handed to the core, which matches the voices to people's cards, finds the meeting on the calendar, has
Morgan distill it, and lets the words go. What comes back is a draft, unreviewed, for the review (ListenPanel).
"""

from __future__ import annotations

import base64
import json
import math
import re
import subprocess
import threading
import time
from array import array
from concurrent.futures import ThreadPoolExecutor

from PySide6.QtCore import QObject, QTimer, Signal, Slot
from PySide6.QtWebEngineCore import QWebEngineProfile

from core import Bridge, ask_json
from morgan import command as morgan_command
from overlay import Overlay
from views import log

RATE = 16000
#: 20 ms frames, 16-bit mono.
FRAME = RATE // 50 * 2
#: Speech ends after this much quiet; a stretch is cut at most this long, and kept only if at least this long.
QUIET_S = 0.7
LONGEST_S = 25.0
SHORTEST_S = 0.6
#: Speech stands this far above the room's own noise, and above this at the least (RMS of 16-bit samples).
OVER_NOISE = 3.2
FLOOR = 180.0
#: Morgan out of reach (the network, Tailscale, home-server down): what could not be heard is held, in memory only,
#: and tried again — first soon, then at most this far apart; after stopping, for this long before it is given up;
#: and no more than this much held at once (the oldest let go past it, and said to have been missed).
RETRY_MOST_S = 30
RETRY_AFTER_STOP_S = 10 * 60
HOLD_MOST_S = 60 * 60
#: Morgan's answers that say the stretch itself was wrong, not that Morgan was out of reach: not tried again.
NOT_AGAIN = re.compile(r"^hear (takes|wants)")
#: Voiceprints this alike, on the same sound, are one speaker.
SAME_VOICE = 0.68
#: Shorter than this, a stretch's voiceprint is too unsure to be someone new: it joins the likeliest voice already heard.
UNSURE_S = 2.5
#: Once all is heard, voices whose whole prints are this alike are one (a whole voice's print is surer than a stretch's).
MERGE_VOICE = 0.6
#: A voice heard for less than this in all is folded into the likeliest other: a cough, a laugh, a voice that drifted.
TINY_S = 8.0
#: What whisper says of silence and noise, not anybody's words.
NOT_WORDS = re.compile(r"^\W*$|^\s*[\[(].*[\])]\s*$|^(thank you\.?|thanks for watching\.?|you)$", re.I)


def _rms(frame: bytes) -> float:
    a = array("h")
    a.frombytes(frame[: len(frame) // 2 * 2])
    return math.sqrt(sum(x * x for x in a) / len(a)) if a else 0.0


def _node(which: str) -> str:
    """The default sink's or source's node name, as WirePlumber has it now."""
    try:
        out = subprocess.run(["wpctl", "inspect", which], capture_output=True, text=True, timeout=3).stdout
        m = re.search(r'node\.name = "([^"]+)"', out)
        return m.group(1) if m else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def _morgan_mic() -> str:
    """Morgan's echo-cancelled microphone, where Morgan made one."""
    try:
        out = subprocess.run(["pw-cli", "ls", "Node"], capture_output=True, text=True, timeout=3).stdout
        return "heymorgan.mic" if 'node.name = "heymorgan.mic"' in out else ""
    except (OSError, subprocess.SubprocessError):
        return ""


class _Ear:
    """One sound — the microphone, or the call — read, gated into stretches of speech, each handed on as it ends."""

    def __init__(self, channel: str, target: str, sink: bool, heard) -> None:
        self.channel, self.target, self.sink, self.heard = channel, target, sink, heard
        self.proc: subprocess.Popen | None = None
        self.seconds = 0.0
        self._stop = False
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop = True
        if self.proc:
            self.proc.terminate()

    def _run(self) -> None:
        args = ["pw-record", "--rate", str(RATE), "--channels", "1", "--format", "s16"]
        if self.target:
            args += ["--target", self.target]
        if self.sink:
            args += ["-P", "{ stream.capture.sink = true }"]
        try:
            self.proc = subprocess.Popen([*args, "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except OSError as error:
            log(f"listen: {self.channel} could not be heard ({error})")
            return
        noise = 400.0
        speech: list[bytes] = []
        quiet = 0
        began = 0.0
        t = time.time()
        while not self._stop and self.proc.stdout:
            frame = self.proc.stdout.read(FRAME)
            if not frame:
                break
            self.seconds += 0.02
            level = _rms(frame)
            loud = level > max(FLOOR, noise * OVER_NOISE)
            if not speech:
                # The room's noise, followed while nobody speaks: slowly up, quickly down.
                noise = noise * 0.995 + level * 0.005 if level > noise else noise * 0.9 + level * 0.1
            if loud:
                if not speech:
                    began = t + self.seconds
                    speech.append(frame)
                else:
                    speech.append(frame)
                quiet = 0
            elif speech:
                speech.append(frame)
                quiet += 1
                if quiet * 0.02 >= QUIET_S:
                    self._hand(speech, began)
                    speech, quiet = [], 0
            if speech and len(speech) * 0.02 >= LONGEST_S:
                self._hand(speech, began)
                speech, quiet = [], 0
        if speech:
            self._hand(speech, began)

    def _hand(self, frames: list[bytes], began: float) -> None:
        pcm = b"".join(frames)
        if len(pcm) / 2 / RATE >= SHORTEST_S:
            self.heard(self.channel, began, pcm)


#: A Zoom meeting's own window, by its title: the app's (class zoom) "Zoom Meeting" or "Zoom Webinar" — not its home
#: window ("Zoom Workplace"), its settings, or a chat.
ZOOM_MEETING = re.compile(r"\bZoom (Meeting|Webinar)\b", re.I)
#: How often the windows are looked at for one.
ZOOM_EVERY_MS = 4000


def _zoom_on_mic() -> bool:
    """Zoom recording from the microphone (PipeWire): in a meeting, whatever its window is called."""
    try:
        nodes = json.loads(subprocess.run(["pw-dump"], capture_output=True, text=True, timeout=3).stdout or "[]")
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    for o in nodes:
        p = (o.get("info") or {}).get("props") or {}
        if str(o.get("type", "")).endswith("Node") and str(p.get("media.class", "")).startswith("Stream/Input/Audio") \
                and "zoom" in f"{p.get('application.name', '')} {p.get('application.process.binary', '')}".lower():
            return True
    return False


def zoom_meeting(clients: list, on_mic=_zoom_on_mic) -> str:
    """
    The address of a Zoom meeting's window, if one is on; else "". Its title says so ("Zoom Meeting"), or, the app's
    window open, Zoom is on the microphone — the mic asked only while Zoom has a window.
    """
    zoom = [c for c in clients if str(c.get("class", "")).lower() in ("zoom", "zoom workplace")]
    for c in zoom:
        if ZOOM_MEETING.search(str(c.get("title", ""))):
            return str(c.get("address", ""))
    return str(zoom[0].get("address", "")) if zoom and on_mic() else ""


class ZoomWatch(QObject):
    """
    A Zoom meeting begun: listening offered, never started by itself — a notification with Listen on it. Ended while
    listening that began with it: Stop offered the same way. Each meeting offered once; the offer taken away if the
    meeting ends unanswered.
    """

    def __init__(self, desktop, listener: "Listener") -> None:
        super().__init__(desktop)
        self.desktop, self.listener = desktop, listener
        self.meeting = ""         # the meeting window's address, while one is open
        self.offered = 0          # the notification offering to listen, while it is up
        self.with_it = False      # listening started from that offer (or while the meeting was on)
        self._timer = QTimer(self)
        self._timer.setInterval(ZOOM_EVERY_MS)
        self._timer.timeout.connect(self._look)
        self._timer.start()

    def _look(self) -> None:
        import hypr
        try:
            now = zoom_meeting(json.loads(hypr.ask("j/clients") or "[]"))
        except ValueError:
            return
        if now and not self.meeting:
            self.meeting = now
            self.with_it = self.listener.up
            if not self.listener.up:
                self.offered = self.desktop.notifications.own(
                    "Zoom meeting started", "Listen to it? A summary, decisions and todos for your review; nothing recorded.",
                    [("listen", "Listen")], self._answer, prominent=True)
            log("listen: a Zoom meeting began")
        elif now and self.listener.up and not self.with_it:
            # Listening started some other way during the meeting: it is this meeting's too.
            self.with_it = True
            if self.offered:
                self.desktop.notifications.dismiss(self.offered)
                self.offered = 0
        elif not now and self.meeting:
            self.meeting = ""
            log("listen: the Zoom meeting ended")
            if self.offered:
                self.desktop.notifications.dismiss(self.offered)
                self.offered = 0
            if self.listener.up and self.with_it:
                self.desktop.notifications.own("Zoom meeting ended", "Still listening.", [("stop", "Stop listening")],
                                               lambda key: self.listener.stop() if key == "stop" and self.listener.up else None,
                                               prominent=True)
            self.with_it = False

    def _answer(self, key: str) -> None:
        self.offered = 0
        if key == "listen" and not self.listener.up:
            self.listener.start()
            self.with_it = True


class Listener(QObject):
    """Listening: started and stopped by you only (the launcher, the bar's dot, the calendar's Listen, Super+Alt+L)."""

    #: Up, or not; and how long it has been, for the bar.
    changed = Signal()
    #: The draft the core made of it, when it is stopped.
    done = Signal(str)
    #: What is held for Morgan changed (from the hearing threads): the bar told.
    held_changed = Signal()

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        self.began = 0.0
        self.busy = False
        self._ears: list[_Ear] = []
        self._pool: ThreadPoolExecutor | None = None
        self._said: list[dict] = []
        self._lock = threading.Lock()
        self._sink = ""
        #: The earlier meeting this continues after a break (a draft's id, or an approved meeting's), or "".
        self.continues = ""
        #: Seconds of speech held, waiting for Morgan to be in reach again; and given up on.
        self.held_s = 0.0
        self.lost_s = 0.0
        self.stopped_at = 0.0
        #: Whether Morgan was muted for this listening (its wake word not listened for meanwhile), to unmute after.
        self._muted_morgan = False
        self._follow = QTimer(self)
        self._follow.setInterval(5000)
        self._follow.timeout.connect(self._follow_sink)
        self.done.connect(self._finished)
        self.held_changed.connect(self.changed.emit)

    # ------------------------------------------------------------ on and off

    def toggle(self) -> None:
        self.stop() if self.up else self.start()

    def start(self) -> None:
        if self.up or self.busy:
            return
        self.up, self.began = True, time.time()
        self._said = []
        self.continues = ""
        self.held_s = self.lost_s = 0.0
        self._quiet_morgan(True)
        self._pool = ThreadPoolExecutor(max_workers=3)
        mic = _morgan_mic() or _node("@DEFAULT_AUDIO_SOURCE@")
        self._sink = _node("@DEFAULT_AUDIO_SINK@")
        self._ears = [_Ear("mic", mic, False, self._heard)]
        if self._sink:
            self._ears.append(_Ear("call", self._sink, True, self._heard))
        for ear in self._ears:
            ear.start()
        self._follow.start()
        # Kept awake while it listens: the desktop display may come, nothing else (power.py).
        self.desktop.power.keep_awake("Listening to a meeting")
        log(f"listen: started (mic {mic or 'default'}, call {self._sink or 'none'})")
        self.desktop.notifications.own("Listening", "Until you stop it. Nothing is recorded; the draft waits for your review.", [], None)
        self.changed.emit()

    def stop(self) -> None:
        if not self.up:
            return
        self.up = False
        self.busy = True
        self.stopped_at = time.time()
        self._follow.stop()
        self.desktop.power.let_sleep()
        self._quiet_morgan(False)
        for ear in self._ears:
            ear.stop()
        self.changed.emit()
        threading.Thread(target=self._finish, daemon=True).start()

    def _quiet_morgan(self, on: bool) -> None:
        """
        Morgan's wake word not listened for while a meeting is: "Morgan" said in it (a name, a mention) does not wake
        it to answer into the meeting. Muted only if it was not already, and unmuted after only if muted here.
        """
        def run() -> None:
            if on:
                try:
                    status = json.loads(morgan_command("status", timeout=5) or "{}")
                except ValueError:
                    status = {}
                if status.get("ok") and not status.get("muted"):
                    self._muted_morgan = json.loads(morgan_command("mute on", timeout=5) or "{}").get("ok", False) is not False
            elif self._muted_morgan:
                self._muted_morgan = False
                morgan_command("mute off", timeout=5)
        threading.Thread(target=run, daemon=True).start()

    def cancel(self, restart: bool = False) -> None:
        """Everything heard so far let go, unsent and unkept; and stopped, or started again afresh."""
        if not self.up:
            return
        self.up = False
        self._follow.stop()
        if not restart:
            self.desktop.power.let_sleep()
            self._quiet_morgan(False)
        self.held_s = self.lost_s = 0.0
        for ear in self._ears:
            ear.stop()
        self._ears = []
        if self._pool:
            self._pool.shutdown(wait=False, cancel_futures=True)
            self._pool = None
        with self._lock:
            self._said = []
        log("listen: discarded" + (", and started again" if restart else ""))
        self.changed.emit()
        if restart:
            QTimer.singleShot(300, self.start)

    def menu(self) -> dict:
        """For the pill's menu: which earlier meeting this continues, and the recent ones it could."""
        got, why = ask_json("GET", "/listenings/recent", None, timeout=5)
        return {"continues": self.continues, "recent": [] if why or not isinstance(got, list) else got[:6]}

    def _follow_sink(self) -> None:
        """Headphones plugged in or out, Bluetooth come or gone: the call heard where it now plays."""
        now = _node("@DEFAULT_AUDIO_SINK@")
        if now and now != self._sink:
            self._sink = now
            for ear in [e for e in self._ears if e.channel == "call"]:
                ear.stop()
                self._ears.remove(ear)
            ear = _Ear("call", now, True, self._heard)
            self._ears.append(ear)
            ear.start()
            log(f"listen: the call now heard from {now}")

    def elapsed(self) -> int:
        return int(time.time() - self.began) if self.up else 0

    # ------------------------------------------------------------ hearing

    def _heard(self, channel: str, began: float, pcm: bytes) -> None:
        if self._pool:
            self._pool.submit(self._hear, channel, began, len(pcm) / 2 / RATE, pcm)

    def _hear(self, channel: str, began: float, seconds: float, pcm: bytes) -> None:
        pool = self._pool
        line = "hear " + json.dumps({"pcm": base64.b64encode(pcm).decode()})
        del pcm
        wait, held = 3.0, False
        while True:
            try:
                got = json.loads(morgan_command(line, timeout=90) or "{}")
            except ValueError:
                got = {}
            if got.get("ok") or NOT_AGAIN.match(str(got.get("error") or "")):
                break
            # Out of reach: held, and tried again — while this listening is still this one, and not given up on.
            if pool is not self._pool and not self.busy:
                return
            if not self.up and time.time() - self.stopped_at > RETRY_AFTER_STOP_S:
                self._hold(seconds, -1 if held else 0, lost=True)
                return
            if not held:
                if not self._hold(seconds, +1):
                    self._hold(seconds, 0, lost=True)
                    return
                held = True
                log(f"listen: Morgan out of reach ({str(got.get('error') or 'no answer')[:80]}); holding what was said")
            time.sleep(wait)
            wait = min(RETRY_MOST_S, wait * 2)
        if held:
            self._hold(seconds, -1)
        text = str(got.get("text") or "").strip()
        if not got.get("ok") or NOT_WORDS.match(text):
            return
        with self._lock:
            # Discarded meanwhile (or started again): this belongs to nothing now.
            if pool is not self._pool and not self.busy:
                return
            self._said.append({"t": began, "channel": channel, "seconds": seconds, "text": text, "vector": got.get("vector")})

    def _hold(self, seconds: float, change: int, lost: bool = False) -> bool:
        """What is held, waiting for Morgan (`change`: +1 held, -1 no longer), for the pill; what was given up on, for the draft."""
        with self._lock:
            if change > 0 and self.held_s + seconds > HOLD_MOST_S:
                return False
            self.held_s = max(0.0, self.held_s + change * seconds)
            if lost:
                self.lost_s += seconds
        self.held_changed.emit()
        return True

    # ------------------------------------------------------------ stopped

    def _finish(self) -> None:
        try:
            if self._pool:
                self._pool.shutdown(wait=True)
            with self._lock:
                said = sorted(self._said, key=lambda x: x["t"])
                self._said = []
            if not said:
                self.done.emit(json.dumps({"error": "Nothing was heard"}))
                return
            lines, speakers = self._speakers(said)
            del said
            got, why = ask_json("POST", "/listenings", json.dumps({"from": int(self.began * 1000), "to": int(time.time() * 1000),
                                                               "lines": lines, "speakers": speakers, "lost": round(self.lost_s),
                                                               **({"continues": self.continues} if self.continues else {})}), timeout=30)
            self.done.emit(json.dumps({"error": why} if why else got))
        except Exception as error:  # noqa: BLE001 — whatever went wrong, said, and listening let go
            self.done.emit(json.dumps({"error": str(error)}))

    @staticmethod
    def _speakers(said: list[dict]) -> tuple[list[dict], list[dict]]:
        """
        Alike voices on the same sound as one speaker. Heard as it went, one voice comes out as many (a short stretch's
        print is unsure; a voice drifts over a meeting), so: a short stretch never starts someone new; then, all heard,
        voices whose whole prints are alike are merged, likeliest first; then the barely-heard folded into the likeliest
        other. A stretch with no print at all is the one heard there just before.
        """
        groups: list[dict] = []
        last: dict[str, dict] = {}
        lines = []

        def unit(v: list) -> list[float]:
            n = math.sqrt(sum(x * x for x in v)) or 1.0
            return [x / n for x in v]

        def like(a: dict, b: dict) -> float:
            return sum(x * y for x, y in zip(unit(a["sum"]), unit(b["sum"]))) if a["sum"] and b["sum"] else -1.0

        def new(channel: str, n: int) -> dict:
            g = {"channel": channel, "sum": [0.0] * n, "seconds": 0.0, "lines": [], "into": None}
            groups.append(g)
            return g
        for s in said:
            v = unit(s["vector"]) if isinstance(s.get("vector"), list) and s["vector"] else None
            g = None
            if v:
                best, score = None, -1.0
                for c in groups:
                    if c["channel"] != s["channel"] or not c["sum"]:
                        continue
                    sim = sum(a * b for a, b in zip(unit(c["sum"]), v))
                    if sim > score:
                        best, score = c, sim
                g = best if best and (score >= SAME_VOICE or s["seconds"] < UNSURE_S) else None
                if g is None:
                    g = new(s["channel"], len(v))
                g["sum"] = [a + b * s["seconds"] for a, b in zip(g["sum"], v)] if g["sum"] else [b * s["seconds"] for b in v]
            else:
                g = last.get(s["channel"]) or new(s["channel"], 0)
                if not g["sum"]:
                    g["sum"] = []
            g["seconds"] += s["seconds"]
            g["lines"].append(s["text"])
            last[s["channel"]] = g
            lines.append((g, s["text"]))

        def merge(a: dict, b: dict) -> None:
            a["sum"] = [x + y for x, y in zip(a["sum"], b["sum"])] if a["sum"] and b["sum"] else a["sum"] or b["sum"]
            a["seconds"] += b["seconds"]
            a["lines"] += b["lines"]
            b["into"] = a
            groups.remove(b)
        # The alike merged, the likeliest pair first, until no two are alike enough.
        while True:
            pairs = [(like(a, b), a, b) for i, a in enumerate(groups) for b in groups[i + 1:] if a["channel"] == b["channel"]]
            best = max(pairs, key=lambda p: p[0], default=None)
            if not best or best[0] < MERGE_VOICE:
                break
            _, a, b = best
            merge(a, b) if a["seconds"] >= b["seconds"] else merge(b, a)
        # The barely heard folded into the likeliest voice heard longer, on the same sound.
        for g in sorted(groups, key=lambda c: c["seconds"]):
            if g["seconds"] >= TINY_S:
                continue
            others = [c for c in groups if c is not g and c["channel"] == g["channel"] and c["seconds"] >= TINY_S]
            if others:
                merge(max(others, key=lambda c: like(g, c)), g)

        def final(g: dict) -> dict:
            while g["into"] is not None:
                g = g["into"]
            return g
        groups.sort(key=lambda c: -c["seconds"])
        for i, g in enumerate(groups):
            g["label"] = f"Speaker {i + 1}"
        speakers = [{"label": g["label"], "channel": g["channel"], "seconds": round(g["seconds"]),
                     "sample": max(g["lines"], key=lambda x: min(len(x.split()), 14)),
                     **({"vector": unit(g["sum"])} if g["sum"] else {})} for g in groups]
        return [{"speaker": final(g)["label"], "text": t} for g, t in lines], speakers

    @Slot(str)
    def _finished(self, text: str) -> None:
        self.busy = False
        self.changed.emit()
        got = json.loads(text)
        if got.get("error"):
            log(f"listen: {got['error']}")
            self.desktop.notifications.own("Listening stopped", str(got["error"]), [], None)
            return
        log("listen: stopped, draft made")
        self.desktop.listen_panel.count()
        self.desktop.listen_panel.open_on(str(got.get("id") or ""))


# ---------------------------------------------------------------- the review

#: What the review may ask of the core: the drafts, people and projects to choose from.
ALLOWED = re.compile(r"^/listenings(/|$|\?)")


class ListenBridge(Bridge):
    @Slot(str, str, str, str)
    def core(self, ident: str, method: str, path: str, body: str) -> None:
        """Answered later, on `coreReply` (core.Bridge.answer_core)."""
        # Told to Morgan: read by the brain's model, which may take minutes on a long meeting.
        wait = 360 if path.endswith("/revise") else 30
        self.answer_core(ident, method, path, body, ALLOWED, timeout=wait, who="the listening review")


class ListenPanel(Overlay):
    """The review of what listening made: nothing of it appears anywhere until approved here."""

    _counted = Signal(int)

    NAME = "listen"
    LAZY = True
    UNLOAD_AFTER_MS = 60_000
    TITLE = "Listening"
    IDLE_MS = 30 * 60 * 1000

    def __init__(self, profile: QWebEngineProfile, desktop) -> None:
        super().__init__(profile, desktop, "talaris-ui://ui/listen.html", ListenBridge(None, None))
        self._counted.connect(self._took_count)
        self.bridge.owner = self
        self.bridge.setParent(self)
        self.chosen = ""
        #: Drafts waiting for review: the bar's pill says how many.
        self.waiting = 0
        QTimer.singleShot(20_000, self.count)
        self._count = QTimer(self)
        self._count.setInterval(10 * 60 * 1000)
        self._count.timeout.connect(self.count)
        self._count.start()

    def count(self) -> None:
        """How many drafts wait, read off the screen's thread and told to the bar."""
        def run() -> None:
            got, why = ask_json("GET", "/listenings", None, timeout=10)
            self._counted.emit(len(got) if not why and isinstance(got, list) else self.waiting)
        threading.Thread(target=run, daemon=True).start()

    @Slot(int)
    def _took_count(self, n: int) -> None:
        if n != self.waiting:
            self.waiting = n
            self.desktop.bar.changed()

    def describe(self) -> dict:
        return {**super().describe(), "chosen": self.chosen}

    def open_on(self, ident: str) -> None:
        self.chosen = ident
        if self.up:
            self.bridge.state.emit(json.dumps(self.describe()))
        self.open()

    def opened(self) -> None:
        self.desktop.bar.changed()

    def closed(self) -> None:
        self.count()
