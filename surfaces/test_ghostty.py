# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The terminal's theme (ghostty.py): readable whatever the accent, and written only where Ghostty is, when changed."""

from __future__ import annotations

import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import ghostty  # noqa: E402
from tokens import contrast  # noqa: E402


class Theme(unittest.TestCase):
    def test_reads(self) -> None:
        for mode in ("dark", "light"):
            for accent in ("#9fb094", "#c98a5b", "#ffffff", "#000000", "not a color"):
                t = ghostty.theme({"mode": mode, "accent": accent})
                one = dict(re.findall(r"^([a-z-]+) = (#[0-9a-f]{6})$", t, re.M))
                sixteen = dict(re.findall(r"^palette = (\d+)=(#[0-9a-f]{6})$", t, re.M))
                self.assertEqual(sorted(map(int, sixteen)), list(range(16)))
                self.assertGreater(contrast(one["foreground"], one["background"]), 7)
                self.assertGreater(contrast(one["cursor-text"], one["cursor-color"]), 4)
                self.assertGreater(contrast(one["selection-foreground"], one["selection-background"]), 3)
                for i in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15):
                    self.assertGreaterEqual(contrast(sixteen[str(i)], one["background"]), 4.5, (mode, i))

    def test_the_modes_own_accent(self) -> None:
        look = {"mode": "light", "accent": "#111111", "accentLight": "#336655", "accentDark": "#9fb094"}
        self.assertIn("cursor-color = #336655", ghostty.theme(look))

    def test_written_where_ghostty_is_and_only_when_changed(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            look = {"mode": "dark", "accent": "#9fb094"}
            self.assertFalse(ghostty.write(look, os.path.join(d, "none")))
            self.assertEqual(os.listdir(d), [])
            self.assertTrue(ghostty.write(look, d))
            self.assertFalse(ghostty.write(look, d))
            self.assertTrue(ghostty.write({**look, "mode": "light"}, d))
            self.assertEqual(os.listdir(os.path.join(d, "themes")), ["talaris"])


if __name__ == "__main__":
    unittest.main()
