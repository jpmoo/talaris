# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
#
# Talaris' own sounds, made here rather than borrowed from a sound theme: one
# that is too loud or sounds like 2004 is changed by changing this, and
#   python3 sounds/make.py
# writes the .wav files beside it. Standard library only.

import math
import random
import struct
import wave
from pathlib import Path

RATE = 48000


def write(name: str, samples: list[float]) -> None:
    with wave.open(str(Path(__file__).with_name(name)), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1.0, min(1.0, s)) * 32767)) for s in samples))


def _two(notes: list[float]) -> list[float]:
    """Two low, round notes, a soft fourth apart, each eased in: nothing high, nothing sudden, no glide, no noise."""
    n = int(RATE * 0.55)
    out = [0.0] * n
    for (at, gain), f in zip(((0.0, 1.0), (0.12, 0.8)), notes):
        start = int(RATE * at)
        for i in range(n - start):
            t = i / RATE
            # A slow swell in (40 ms) and a gentle fall: no edge to it.
            attack = math.sin(min(1.0, t / 0.04) * math.pi / 2) ** 2
            decay = math.exp(-t * 7.0)
            # Round, like a soft mallet on wood: the note, a little of its octave, nothing above.
            v = math.sin(2 * math.pi * f * t) + 0.18 * math.sin(2 * math.pi * 2 * f * t) * math.exp(-t * 12)
            out[start + i] += gain * attack * decay * v
    # Quiet: well under the system's volume.
    peak = max(abs(s) for s in out) or 1.0
    fade = int(RATE * 0.08)
    return [s / peak * 0.22 * (min(1.0, (n - i) / fade)) for i, s in enumerate(out)]


def plug() -> list[float]:
    """
    Power connected: up a fourth, D4 to G4. The first, a bright glide to 1260 Hz with a sharp attack, set the dogs off
    (2026-11-16).
    """
    return _two([293.66, 392.0])


def unplug() -> list[float]:
    """Power taken away, on the battery now: the same two notes coming down, G4 to D4."""
    return _two([392.0, 293.66])


def _saw(phase: float, dt: float) -> float:
    """A sawtooth, its jump smoothed (polyBLEP) so it does not alias into a hiss."""
    v = 2.0 * phase - 1.0
    if phase < dt:
        x = phase / dt
        v -= x + x - x * x - 1.0
    elif phase > 1.0 - dt:
        x = (phase - 1.0) / dt
        v -= x * x + x + x + 1.0
    return v


def _run_of(scale: list[float], every: float, seconds: float, level: float) -> list[float]:
    """
    A synth's run, as an analog one plays it: each note two sawtooths a few cents apart and a soft square an octave
    down, through a resonant low-pass that opens at the note and closes as it rings — bright at the start, round by
    the end — so the run still blooms into a chord, warmer than a bell. (It was a bell until 2026-11-20.)
    """
    n = int(RATE * seconds)
    out = [0.0] * n
    for k, f in enumerate(scale):
        start = int(RATE * every * k)
        gain = 0.85 - 0.07 * k
        p1, p2, p3 = 0.0, random.Random(k).random(), 0.0
        d1, d2, d3 = f / RATE, f * 1.006 / RATE, f * 0.5 / RATE
        low = band = 0.0
        for i in range(n - start):
            t = i / RATE
            p1 = (p1 + d1) % 1.0
            p2 = (p2 + d2) % 1.0
            p3 = (p3 + d3) % 1.0
            sub = 1.0 if p3 < 0.5 else -1.0
            x = 0.5 * _saw(p1, d1) + 0.5 * _saw(p2, d2) + 0.18 * sub
            # The filter: a two-pole state-variable low-pass, its cutoff falling from bright to warm as the note rings.
            cutoff = 450.0 + 2600.0 * math.exp(-t * 7.0)
            c = 2.0 * math.sin(math.pi * min(cutoff, RATE / 6) / RATE)
            low += c * band
            band += c * (x - low - 0.55 * band)
            attack = min(1.0, t / 0.012)
            decay = math.exp(-t * 2.3)
            out[start + i] += gain * attack * decay * low
    for delay, g in ((int(RATE * 0.11), 0.18), (int(RATE * 0.23), 0.09)):
        for i in range(n - 1, delay - 1, -1):
            out[i] += g * out[i - delay]
    peak = max(abs(s) for s in out) or 1.0
    fade = int(RATE * 0.5)
    return [s / peak * level * min(1.0, (n - i) / fade) for i, s in enumerate(out)]


# A singing bowl's modes are not harmonics: roughly 1, 2.7, 5.2, 8.4 times the lowest. Each is really two a hair apart
# (no bowl is perfectly round), which is the slow "wah" a bowl has as it rings. (ratio, level, how fast it dies)
BOWL_MODES = [(1.0, 1.0, 0.55), (2.74, 0.42, 0.9), (5.21, 0.17, 1.6), (8.43, 0.06, 2.4)]


def _bowl(f0: float, swell: float, ring: float, level: float, brighten: float, strike: float, tap: float = 0.08) -> list[float]:
    """
    A singing bowl with the stick going round it: from almost nothing it swells for `swell` seconds, gathering faster
    as it goes and brightening as it grows (its upper modes come in more as it gets louder), is struck at the top — the
    peak — and is let go to ring for `ring` seconds, the upper modes dying first.
    """
    n = int(RATE * (swell + ring))
    out = [0.0] * n
    for k, (ratio, gain, rate) in enumerate(BOWL_MODES):
        f = f0 * ratio
        beat = 0.6 + 0.5 * k  # Hz between the pair
        for i in range(n):
            t = i / RATE
            if t < swell:
                e = ((t / swell) ** 2.6) ** (1.0 + brighten * k)
            else:
                d = t - swell
                e = math.exp(-d * rate * (3.0 / ring))
                e += strike * (0.6 + 0.5 * k) * math.exp(-d * (1.6 + 1.4 * k)) * (1 - math.exp(-d * 400))
            # A tap to start it, barely there.
            e += tap * math.exp(-t * (2.5 + k)) * (1 - math.exp(-t * 300))
            v = math.sin(2 * math.pi * (f - beat / 2) * t) + math.sin(2 * math.pi * (f + beat / 2) * t + k)
            out[i] += gain * e * v
    # A little room around it.
    for delay, g in ((int(RATE * 0.083), 0.22), (int(RATE * 0.171), 0.14), (int(RATE * 0.297), 0.08)):
        for i in range(n - 1, delay - 1, -1):
            out[i] += g * out[i - delay]
    peak = max(abs(s) for s in out) or 1.0
    fade = int(RATE * 0.6)
    return [s / peak * level * min(1.0, (n - i) / fade) for i, s in enumerate(out)]


def opening() -> list[float]:
    """
    Talaris come up: a singing bowl (A3) swelling for three seconds to a peak, struck there, and ringing away. (A synth's
    run up the A major pentatonic until 2026-12-20, which `unlocking` still is.)
    """
    return _bowl(220.0, swell=3.0, ring=3.0, level=0.2, brighten=0.9, strike=0.7)


def unlocking() -> list[float]:
    """Back from the lock screen: a short run up four notes (A4 C#5 E5 A5), quick and quiet."""
    return _run_of([440.0, 554.4, 659.3, 880.0], 0.06, 1.3, 0.11)


def closing() -> list[float]:
    """
    Talaris going (log out, restart, shut down): the bowl lower (E3), a shorter swell and peak, settling away — four
    seconds, which the session waits out before it goes.
    """
    return _bowl(164.8, swell=1.6, ring=2.4, level=0.2, brighten=0.6, strike=0.5)


if __name__ == "__main__":
    write("plug.wav", plug())
    write("unplug.wav", unplug())
    write("open.wav", opening())
    write("close.wav", closing())
    write("unlock.wav", unlocking())
