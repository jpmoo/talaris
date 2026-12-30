# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The files app's colors (luciole.py): every one it knows, readable whatever the accent, written only when changed."""

from __future__ import annotations

import os
import re
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import luciole  # noqa: E402
from tokens import contrast  # noqa: E402

KNOWN = {f"{a}{n}{b}" for n in ("primary", "secondary", "tertiary", "error") for a in ("", "on_") for b in ("", "_container")} | {
    "surface", "on_surface", "on_surface_variant", "surface_container_low", "surface_container", "surface_container_high",
    "surface_container_highest", "outline_variant", "shadow", "scrim", "hover", "on_hover"}


class Palette(unittest.TestCase):
    def test_every_color_and_words_that_read(self) -> None:
        for mode in ("dark", "light"):
            for accent in ("#9fb094", "#c98a5b", "#ffffff", "#000000", "not a color"):
                file = tomllib.loads(luciole.palette({"mode": mode, "accent": accent}))
                self.assertEqual(set(file), {"colors", "dark", "light"})
                self.assertEqual(file["colors"], file[mode])
                for one in file.values():
                    self.assertEqual(set(one), KNOWN)
                    self.assertTrue(all(re.fullmatch(r"#[0-9a-fA-F]{6}", v) for v in one.values()))
                    for on, under, least in (("on_surface", "surface", 7), ("on_surface", "surface_container_highest", 4.5),
                                             ("on_surface_variant", "surface_container", 4.5), ("on_hover", "hover", 4.5),
                                             ("on_primary", "primary", 4), ("on_error", "error", 4),
                                             ("on_primary_container", "primary_container", 3), ("primary", "surface", 3)):
                        self.assertGreaterEqual(contrast(one[on], one[under]), least, (mode, accent, on, under))

    def test_written_where_luciole_is_and_only_when_changed(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            look = {"mode": "dark", "accent": "#9fb094"}
            self.assertFalse(luciole.write(look, os.path.join(d, "none")))
            self.assertTrue(luciole.write(look, d))
            self.assertFalse(luciole.write(look, d))
            self.assertTrue(luciole.write({**look, "mode": "light"}, d))
            self.assertEqual(os.listdir(d), ["colors.toml"])


if __name__ == "__main__":
    unittest.main()
