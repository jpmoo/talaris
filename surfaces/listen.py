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
handed to Morgan (heymorgan's `hear`, protocol 1.18), which cuts it where the speaker changes and answers each turn's
words and voiceprint. The sound is let go as soon as it is sent; the words and voiceprints
go on to the core as they come, which keeps them sealed (live.ts): Talaris restarted, or the machine, none of it is
lost, and going on with it is offered.

**Paused**, nothing is heard at all: the microphone is let go until you go on.

**Stopped**, the core tells the voices apart (voices.ts), matches them to people's
cards, finds the meeting on the calendar, has Morgan distill it, and lets the words go. What comes back is a draft,
unreviewed, for the review (ListenPanel).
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
from dataclasses import dataclass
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
#: Held sound is sealed on disk by the core (live.ts, `held`) as soon as it is held — you chose this, 2026-12-15, after a
#: school network that blocks Tailscale nearly cost a meeting — and gone once Morgan has heard it. Stopped while some
#: is still held, the meeting waits: after this long it is left to the core, the draft made when Morgan has heard the
#: last of it (a drain, here and at every start), and nothing is given up.
WAIT_AFTER_STOP_S = 2 * 60
def _turns(got: dict, channel: str, began: float, seconds: float) -> list[dict]:
    """Morgan's answer to a stretch heard, as turns for the core. A Morgan before 1.18 answers the stretch whole: one."""
    turns = got.get("turns") if isinstance(got.get("turns"), list) else [{"at": 0, "seconds": seconds, "text": got.get("text"), "vector": got.get("vector")}]
    said = [{"t": began + float(x.get("at") or 0), "channel": channel, "seconds": round(float(x.get("seconds") or 0), 2), "text": str(x.get("text") or "").strip(),
             "vector": [round(n, 5) for n in x.get("vector") or []] or None} for x in turns]
    return [x for x in said if not NOT_WORDS.match(x["text"])]


#: Morgan's answers that say the stretch itself was wrong, not that Morgan was out of reach: not tried again.
NOT_AGAIN = re.compile(r"^hear (takes|wants)")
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


#: The browsers a meeting may be in, by a word in the window's class and in the program PipeWire names.
BROWSERS = ("chrome", "chromium", "firefox", "brave", "edge", "vivaldi", "opera")


@dataclass(frozen=True)
class MeetingApp:
    """Where a meeting is held, and how the windows and the microphone say one is on."""

    #: What it is, as the offer to listen says it.
    label: str
    #: Its windows, by a word in their class.
    classes: tuple[str, ...]
    #: A window's title while a meeting is on.
    title: re.Pattern
    #: Its program's word on the microphone (PipeWire); empty: the word its window's class was found by (a browser's).
    mic: str = ""
    #: An application of its own, whose windows are only its: the title alone says a meeting is on, or a window of it
    #: open while it is on the microphone, whatever that window is called — looked at afresh each time. Otherwise a
    #: page in a browser: begun when the title says so (its tab in front) and that browser is on the microphone, so an
    #: open home page is not one; going on, whichever tab is in front, while that browser stays on the microphone.
    own_app: bool = False


#: Every meeting app, in the order looked for.
MEETING_APPS = (
    # Zoom's meeting window ("Zoom Meeting", "Zoom Webinar"), not its home window ("Zoom Workplace"), settings or chat.
    MeetingApp("Zoom meeting", ("zoom",), re.compile(r"\bZoom (Meeting|Webinar)\b", re.I), mic="zoom", own_app=True),
    # Google Meet's tab ("Meet - abc-defg-hij", "Meet – Weekly sync") and Teams on the web's ("… | Microsoft Teams").
    MeetingApp("Google Meet", BROWSERS, re.compile(r"^Meet\s[-–]\s")),
    MeetingApp("Teams meeting", BROWSERS, re.compile(r"\bMicrosoft Teams\b")),
)
#: How often the windows are looked at for one.
MEETING_EVERY_MS = 4000


class NotSaid(Exception):
    """PipeWire did not say who is on the microphone: not the same as no one."""


def _on_mic() -> set[str]:
    """
    What is recording from a microphone now (PipeWire): each by its application's name and program, lowercased.
    NotSaid where PipeWire does not answer, as while a browser begins to share a screen (2026-12-24).
    """
    try:
        nodes = json.loads(subprocess.run(["pw-dump"], capture_output=True, text=True, timeout=3).stdout or "[]")
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        raise NotSaid from e
    out = set()
    for o in nodes:
        p = (o.get("info") or {}).get("props") or {}
        if str(o.get("type", "")).endswith("Node") and str(p.get("media.class", "")).startswith("Stream/Input/Audio"):
            out.add(f"{p.get('application.name', '')} {p.get('application.process.binary', '')}".lower())
    return out


def find_meeting(clients: list, on_mic=_on_mic, going: tuple[str, str] = ("", "")) -> tuple[str, str]:
    """
    The meeting on now (MEETING_APPS): its window's address and its app's label, or ("", ""). `going`: the one already
    on, kept while it lasts. The microphone asked only once a window of a meeting app is there.
    """
    mic = None

    def on(word: str) -> bool:
        nonlocal mic
        if mic is None:
            mic = on_mic()
        return bool(word) and any(word in a for a in mic)

    def word(app: MeetingApp, c: dict) -> str:
        return next((w for w in app.classes if w in str(c.get("class", "")).lower()), "")

    address, label = going
    app = next((a for a in MEETING_APPS if a.label == label), None)
    if address and app and not app.own_app:
        c = next((c for c in clients if str(c.get("address", "")) == address), None)
        return going if c is not None and word(app, c) and on(app.mic or word(app, c)) else ("", "")
    for app in MEETING_APPS:
        windows = [c for c in clients if word(app, c)]
        for c in windows:
            if app.title.search(str(c.get("title", ""))) and (app.own_app or on(app.mic or word(app, c))):
                return str(c.get("address", "")), app.label
        if windows and app.own_app and on(app.mic):
            return str(windows[0].get("address", "")), app.label
    return "", ""


class MeetingWatch(QObject):
    """
    A meeting begun, in any of the meeting apps (MEETING_APPS): listening offered, never started by
    itself — a notification with Listen on it. Ended while listening that began with it: Stop offered the same way.
    Each meeting offered once; the offer taken away if the meeting ends unanswered.

    Looked for on a thread of its own: PipeWire can take seconds to say who is on the microphone, and asked on the
    desktop's thread it froze the whole desktop for them, every four seconds, as a screen began to be shared.
    """

    #: What a look found: the meeting's window and its app's label, or two empties.
    _found = Signal(str, str)

    def __init__(self, desktop, listener: "Listener") -> None:
        super().__init__(desktop)
        self.desktop, self.listener = desktop, listener
        self.meeting = ""         # the meeting window's address, while one is open
        self.what = ""            # what it is: its meeting app's label
        self.offered = 0          # the notification offering to listen, while it is up
        self.with_it = False      # listening started from that offer (or while the meeting was on)
        self._timer = QTimer(self)
        self._timer.setInterval(MEETING_EVERY_MS)
        self._timer.timeout.connect(self._look)
        self._found.connect(self._now)
        self._looking: threading.Thread | None = None
        self._timer.start()

    def _look(self) -> None:
        """One look, unless the last is still waiting for its answer."""
        if self._looking and self._looking.is_alive():
            return
        self._looking = threading.Thread(target=self._find, args=((self.meeting, self.what),), daemon=True)
        self._looking.start()

    def _find(self, going: tuple[str, str]) -> None:
        import hypr
        # Not hypr.clients(): Hyprland not answering (a reload) is not every window gone, which would end the meeting.
        try:
            clients = json.loads(hypr.ask("j/clients") or "[]")
        except (OSError, ValueError):
            return
        # Nor is PipeWire not answering the microphone let go of: whatever was so stays so.
        try:
            found = find_meeting(clients, going=going)
        except NotSaid:
            return
        self._found.emit(*found)

    def _now(self, now: str, what: str) -> None:
        if now and not self.meeting:
            self.meeting, self.what = now, what
            self.with_it = self.listener.up
            # In a meeting is in use: no dimming, lock, sleep or desktop display till it ends (power.py).
            self._awake(True)
            if not self.listener.up:
                self.offered = self.desktop.notifications.own(
                    f"{what} started", "Listen to it? A summary, decisions and todos for your review; nothing recorded.",
                    [("listen", "Listen")], self._answer, prominent=True, through=True)
            log(f"listen: a {what} began")
        elif now and self.listener.up and not self.with_it:
            # Listening started some other way during the meeting: it is this meeting's too.
            self.with_it = True
            if self.offered:
                self.desktop.notifications.dismiss(self.offered)
                self.offered = 0
        elif not now and self.meeting:
            what = self.what
            self.meeting, self.what = "", ""
            self._awake(False)
            log(f"listen: the {what} ended")
            if self.offered:
                self.desktop.notifications.dismiss(self.offered)
                self.offered = 0
            # Listening, however it began (with this call, before it, by hand): asked whether to stop. Asked only with the
            # call it began with, a call that flickered off and on before listening began went unasked, and the listening
            # ran on, the lid shut, till the battery died (2026-12-16).
            if self.listener.up:
                self.desktop.notifications.own(f"{what} ended", "Still listening.", [("stop", "Stop listening")],
                                               lambda key: self.listener.stop() if key == "stop" and self.listener.up else None,
                                               prominent=True, through=True)
            self.with_it = False

    def _awake(self, on: bool) -> None:
        power = getattr(self.desktop, "power", None)
        if power is None:
            return
        if on:
            power.keep_awake(f"In a {self.what}", key="meeting")
        else:
            power.let_sleep("meeting")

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
    #: Started over: the meeting as the core has it now.
    _again = Signal(object)
    #: A meeting left unfinished, as the core has it (live.ts, `liveBrief`).
    _unfinished = Signal(object)

    def __init__(self, desktop) -> None:
        super().__init__(desktop)
        self.desktop = desktop
        self.up = False
        self.paused = False
        self.began = 0.0
        self.busy = False
        #: The core's name for this meeting (live.ts), "" until it has answered; and what it has yet to be sent.
        self.live = ""
        self._sending = threading.Lock()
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
        #: A meeting stopped while sound was still held for Morgan: its id, its draft made once she has heard the rest.
        self.waiting = ""
        self._draining = threading.Lock()
        #: Whether Morgan was muted for this listening (its wake word not listened for meanwhile), to unmute after.
        self._muted_morgan = False
        self._follow = QTimer(self)
        self._follow.setInterval(5000)
        self._follow.timeout.connect(self._follow_sink)
        self.done.connect(self._finished)
        self.held_changed.connect(self.changed.emit)
        self._unfinished.connect(self._offer)
        self._again.connect(lambda m: self.start(m if m["id"] else None))
        # One being listened to when Talaris went down: going on with it offered, never done by itself.
        QTimer.singleShot(15_000, lambda: threading.Thread(target=self._left, daemon=True).start())

    # ------------------------------------------------------------ on and off

    def toggle(self) -> None:
        self.stop() if self.up else self.start()

    def start(self, again: dict | None = None) -> None:
        """Begun; `again`, going on with one already begun: {"id", "from" (ms)}, as the core has it."""
        if self.up or self.busy:
            return
        if self.waiting and not again:
            # The core keeps one meeting at a time: a new one would end the one waiting, without what is still held.
            self.desktop.notifications.own("Not yet", "The last meeting is still waiting for Morgan: its draft is made when she can hear the rest.",
                                           [], None, through=True)
            return
        self.up, self.paused, self.began = True, False, again["from"] / 1000 if again else time.time()
        self.live = str(again["id"]) if again else ""
        self._said = []
        if not again:
            self.continues = ""
        self.held_s = self.lost_s = 0.0
        self._quiet_morgan(True)
        self._pool = ThreadPoolExecutor(max_workers=3)
        self._listen()
        # Kept awake while it listens: the desktop display may come, nothing else (power.py).
        self.desktop.power.keep_awake("Listening to a meeting")
        if again and again.get("last"):
            # Not listened to since it was cut off.
            def gap() -> None:
                for body in ({"on": True, "at": int(again["last"])}, {"on": False, "at": int(went_on * 1000)}):
                    ask_json("POST", "/live/pause", json.dumps(body), timeout=20)
            went_on = time.time()
            threading.Thread(target=gap, daemon=True).start()
        threading.Thread(target=self._begin, daemon=True).start()
        if not again:
            self.desktop.notifications.own("Listening", "Until you stop it. Nothing is recorded; the draft waits for your review.",
                                           [("page", "Take notes")], lambda key: self.desktop.meeting.open() if key == "page" else None,
                                           through=True)
        self.changed.emit()

    def _listen(self) -> None:
        """The microphone and the call heard, from now."""
        mic = _morgan_mic() or _node("@DEFAULT_AUDIO_SOURCE@")
        self._sink = _node("@DEFAULT_AUDIO_SINK@")
        self._ears = [_Ear("mic", mic, False, self._heard)]
        if self._sink:
            self._ears.append(_Ear("call", self._sink, True, self._heard))
        for ear in self._ears:
            ear.start()
        self._follow.start()
        log(f"listen: started (mic {mic or 'default'}, call {self._sink or 'none'})")

    def pause(self, on: bool) -> None:
        """The microphone and the call let go of, the meeting still this one; and heard again."""
        if not self.up or on == self.paused:
            return
        self.paused = on
        if on:
            self._follow.stop()
            for ear in self._ears:
                ear.stop()
            self._ears = []
            log("listen: paused")
        else:
            self._listen()
        at = int(time.time() * 1000)
        threading.Thread(target=lambda: ask_json("POST", "/live/pause", json.dumps({"on": on, "at": at}), timeout=20), daemon=True).start()
        self.changed.emit()

    # ------------------------------------------------------------ the core's keeping of it

    def _begin(self) -> bool:
        """The core told one has begun, and what it calls it; again as the first of it is sent, if it did not answer."""
        with self._sending:
            if self.live:
                return True
            began = self.began
            got, why = ask_json("POST", "/live", json.dumps({"from": int(began * 1000)}), timeout=20)
            if why or began != self.began:
                return False
            self.live = str(got.get("id") or "")
            return bool(self.live)

    def _send(self) -> bool:
        """What was heard and not yet kept, to the core. False: kept here still, to go with the next."""
        if not self._begin():
            return False
        with self._sending:
            with self._lock:
                turns, live = list(self._said), self.live
            if not turns:
                return True
            _got, why = ask_json("POST", "/live/heard", json.dumps({"id": live, "turns": turns}), timeout=20)
            if why:
                log(f"listen: the core did not take what was heard ({why[:80]}); kept to be sent again")
                return False
            with self._lock:
                self._said = [x for x in self._said if x not in turns]
            return True

    def _left(self) -> None:
        got, why = ask_json("GET", "/live?brief", None, timeout=30)
        if why or not isinstance(got, dict) or not got.get("on") or self.up:
            return
        if got.get("waiting"):
            # Stopped before, waiting for Morgan: finished by itself when she has heard the rest. Nothing to ask.
            self.waiting = str(got["id"])
            threading.Thread(target=self._drain, args=(self.waiting, int(got["waiting"])), daemon=True).start()
            return
        if got.get("held"):
            # Cut off with sound still held: heard into it as Morgan can, whatever you choose to do with it.
            threading.Thread(target=self._drain, args=(str(got["id"]), None), daemon=True).start()
        self._unfinished.emit(got)

    def _drain(self, live: str, stop_at: int | None) -> None:
        """
        What is held for `live`, handed to Morgan as she can be reached, and what she hears put into the meeting; then,
        if it was stopped (`stop_at`, ms), the draft made. Tried again at most every RETRY_MOST_S; never given up.
        """
        with self._draining:
            wait = 5.0
            while True:
                held, why = ask_json("GET", "/live/held", None, timeout=20)
                mine = [h for h in held or [] if isinstance(h, dict) and h.get("live") == live] if not why else None
                if mine == []:
                    break
                with self._lock:
                    self.held_s = sum(float(h.get("seconds") or 0) for h in mine or [])
                self.held_changed.emit()
                for h in mine or []:
                    one, why = ask_json("GET", f"/live/held/{h['key']}", None, timeout=30)
                    if why or not isinstance(one, dict):
                        break
                    try:
                        got = json.loads(morgan_command("hear " + json.dumps({"pcm": one["pcm"], "turns": True}), timeout=90) or "{}")
                    except ValueError:
                        got = {}
                    if not got.get("ok") and not NOT_AGAIN.match(str(got.get("error") or "")):
                        break  # still out of reach: the rest waits with it
                    said = _turns(got, str(one.get("channel")), float(one.get("began") or 0), float(one.get("seconds") or 0)) if got.get("ok") else []
                    if said:
                        _, why = ask_json("POST", "/live/heard", json.dumps({"id": live, "turns": said}), timeout=20)
                        if why:
                            break  # kept, to be heard and sent again
                    ask_json("DELETE", f"/live/held/{h['key']}", None, timeout=20)
                    wait = 5.0
                else:
                    continue
                time.sleep(wait)
                wait = min(RETRY_MOST_S, wait * 2)
            with self._lock:
                self.held_s = 0.0
            self.held_changed.emit()
            if stop_at is None:
                return
            got, why = ask_json("POST", "/live/stop", json.dumps({"id": live, "to": stop_at}), timeout=120)
            self.waiting = ""
            log("listen: the waiting meeting heard at last; draft made" if not why else f"listen: the waiting meeting not finished: {why}")
            self.done.emit(json.dumps({"error": why} if why else got))

    @Slot(object)
    def _offer(self, left: dict) -> None:
        if self.up or self.busy:
            return
        if not left.get("turns") and not left.get("notes"):
            threading.Thread(target=lambda: ask_json("DELETE", f"/live?id={left['id']}", None), daemon=True).start()
            return
        minutes = max(1, round(left.get("seconds", 0) / 60))

        def answer(key: str) -> None:
            if key == "on" and not self.up and not self.busy:
                self.start(left)
            elif key == "draft" and not self.up and not self.busy:
                self.live, self.began, self.busy = str(left["id"]), left["from"] / 1000, True
                self.stopped_at = 0.0
                self.changed.emit()
                threading.Thread(target=self._finish, args=(True,), daemon=True).start()
        at = time.strftime("%-I:%M %p", time.localtime(left["from"] / 1000))
        self.desktop.notifications.own("Listening was cut off", f"Talaris restarted during the meeting begun at {at}. What was heard until then ({minutes} min of talk) is kept.",
                                       [("on", "Go on listening"), ("draft", "Make the draft")], answer, prominent=True, through=True)

    def stop(self) -> None:
        if not self.up:
            return
        self.up = self.paused = False
        self.busy = True
        self.stopped_at = time.time()
        # The last of the notes, typed a moment ago: saved now.
        self.desktop.meeting.flush()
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
        it to answer into the meeting. Held for now only, so that what the user chose is as it was after; a Morgan from
        before it could be held (1.30) is muted only if it was not already, and unmuted only if muted here.
        """
        # Nor is the camera watched in one: who is there is the meeting's.
        link = getattr(self.desktop, "morgan_link", None)
        if link:
            link.hold_camera("meeting", on)

        def run() -> None:
            if on:
                try:
                    status = json.loads(morgan_command("status", timeout=5) or "{}")
                except ValueError:
                    status = {}
                if status.get("ok") and ("held" in status or not status.get("muted")):
                    self._muted_morgan = json.loads(morgan_command("mute on hold", timeout=5) or "{}").get("ok", False) is not False
            elif self._muted_morgan:
                self._muted_morgan = False
                morgan_command("mute off hold", timeout=5)
        threading.Thread(target=run, daemon=True).start()

    def cancel(self, restart: bool = False, keep_notes: bool = False) -> None:
        """Everything heard so far let go, unkept; and stopped, or started again afresh (with your notes)."""
        if not self.up:
            return
        self.desktop.meeting.flush()
        self.up = self.paused = False
        live, self.live = self.live, ""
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

        def let_go() -> None:
            # After the last of the notes has landed.
            time.sleep(0.5)
            got, _why = ask_json("DELETE", f"/live?id={live}{'&again' if restart else ''}{'&notes=keep' if keep_notes else ''}", None, timeout=30) if live else (None, None)
            if restart:
                self._again.emit({"id": str((got or {}).get("id") or ""), "from": int(time.time() * 1000)})
        threading.Thread(target=let_go, daemon=True).start()
        if not restart:
            self.desktop.meeting.over()

    def menu(self) -> dict:
        """For the pill's menu: which earlier meeting this continues, and the recent ones it could."""
        got, why = ask_json("GET", "/listenings/recent", None, timeout=5)
        now, _ = ask_json("GET", "/live?brief", None, timeout=5)
        return {"continues": self.continues, "paused": self.paused, "notes": bool(isinstance(now, dict) and now.get("notes")),
                "recent": [] if why or not isinstance(got, list) else got[:6]}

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

    # ------------------------------------------------------------ hearing

    def _heard(self, channel: str, began: float, pcm: bytes) -> None:
        if self._pool:
            self._pool.submit(self._hear, channel, began, len(pcm) / 2 / RATE, pcm)

    def _hear(self, channel: str, began: float, seconds: float, pcm: bytes) -> None:
        pool = self._pool
        sound = base64.b64encode(pcm).decode()
        line = "hear " + json.dumps({"pcm": sound, "turns": True})
        del pcm
        wait, held, key = 3.0, False, ""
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
            if not self.up and key and time.time() - self.stopped_at > WAIT_AFTER_STOP_S:
                # Sealed in the core: left to it, the draft made when Morgan has heard it (_drain).
                return
            if not self.up and not key and time.time() - self.stopped_at > RETRY_AFTER_STOP_S:
                self._hold(seconds, -1 if held else 0, lost=True)
                return
            if not held:
                if not self._hold(seconds, +1):
                    self._hold(seconds, 0, lost=True)
                    return
                held = True
                log(f"listen: Morgan out of reach ({str(got.get('error') or 'no answer')[:80]}); holding what was said")
            if not key and self._begin():
                # Sealed on disk, so that nothing held is lost to a restart or a long wait; gone once heard.
                kept, why = ask_json("POST", "/live/held", json.dumps({"id": self.live, "channel": channel, "began": began, "seconds": seconds, "pcm": sound}), timeout=30)
                key = "" if why else str((kept or {}).get("key") or "")
            time.sleep(wait)
            wait = min(RETRY_MOST_S, wait * 2)
        if held:
            self._hold(seconds, -1)
        if not got.get("ok"):
            if key:
                ask_json("DELETE", f"/live/held/{key}", None, timeout=20)
            return
        said = _turns(got, channel, began, seconds)
        if key:
            # Heard: no longer kept. Sent with the rest just below, as if never held.
            ask_json("DELETE", f"/live/held/{key}", None, timeout=20)
        if not said:
            return
        with self._lock:
            # Discarded meanwhile (or started again): this belongs to nothing now.
            if pool is not self._pool and not self.busy:
                return
            self._said.extend(said)
        self._send()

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

    def _finish(self, left: bool = False) -> None:
        """Stopped: the last of it heard and sent, and the draft made. `left`: one cut off before, which ended when last heard."""
        try:
            if self._pool and not left:
                self._pool.shutdown(wait=True)
            # The core away (starting again, say): waited for, rather than any of it lost. What it has, it keeps.
            until = time.time() + 5 * 60
            while not self._send() and time.time() < until:
                time.sleep(5)
            held, _ = ask_json("GET", "/live/held", None, timeout=20)
            mine = [h for h in held or [] if isinstance(h, dict) and h.get("live") == self.live]
            if mine:
                # Some still held for Morgan: the meeting waits, sealed, and is finished when she has heard it.
                to = int(self.stopped_at * 1000) if not left else 0
                ask_json("PATCH", "/live", json.dumps({"id": self.live, "waiting": to or int(time.time() * 1000)}), timeout=20)
                self.waiting, live = self.live, self.live
                self.live = ""
                minutes = max(1, round(sum(float(h.get("seconds") or 0) for h in mine) / 60))
                self.done.emit(json.dumps({"waiting": True, "minutes": minutes}))
                threading.Thread(target=self._drain, args=(live, to), daemon=True).start()
                return
            got, why = ask_json("POST", "/live/stop", json.dumps({"id": self.live, "lost": round(self.lost_s), **({} if left else {"to": int(self.stopped_at * 1000)}),
                                                              **({"continues": self.continues} if self.continues else {})}), timeout=60)
            self.live = ""
            if why and "nothing was heard" in why:
                why = "Nothing was heard"
            self.done.emit(json.dumps({"error": why} if why else got))
        except Exception as error:  # noqa: BLE001 — whatever went wrong, said, and listening let go
            self.done.emit(json.dumps({"error": str(error)}))

    @Slot(str)
    def _finished(self, text: str) -> None:
        self.busy = False
        self.changed.emit()
        self.desktop.meeting.over()
        got = json.loads(text)
        if got.get("waiting"):
            log(f"listen: stopped; {got['minutes']} min still held for Morgan, the draft made when she has heard it")
            self.desktop.notifications.own("Waiting for Morgan", f"{got['minutes']} min of the meeting could not reach her yet. It is kept, sealed, and the draft is made "
                                           "as soon as she can hear it.", [], None, through=True)
            return
        if got.get("error"):
            log(f"listen: {got['error']}")
            self.desktop.notifications.own("Listening stopped", str(got["error"]), [], None, through=True)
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
