# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The hypridle file Talaris writes (power.py): nothing is started, nothing locked."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import config  # noqa: E402
import power  # noqa: E402


class IdleFile(unittest.TestCase):
    def test_the_lock_screen_outlives_its_hypridle(self) -> None:
        # A new hypridle is started as the charger comes or goes: a lock screen still writing to the old one's pipe died.
        for plugged in (True, False):
            lock = next(l for l in power._file(config.DEFAULTS["power"], plugged).splitlines() if "lock_cmd" in l)
            self.assertTrue(lock.endswith("hyprlock >/dev/null 2>&1"), lock)


if __name__ == "__main__":
    unittest.main()
