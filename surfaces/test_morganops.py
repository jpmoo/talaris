#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Everything Settings' Morgan pages ask of Morgan is something settings.py passes on (`MORGAN_OPS`)."""

import os
import re
import unittest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
import settings  # noqa: E402

PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui", "settings-morgan.js")


class MorganOps(unittest.TestCase):
    def test_what_the_page_asks_is_passed_on(self):
        with open(PAGE, encoding="utf-8") as f:
            asked = set(re.findall(r'\b(?:ask|change|morgan)\(\s*"([a-z]+(?:\.[a-zA-Z]+)+)"', f.read()))
        self.assertIn("client.listen", asked)
        self.assertEqual(asked - set(settings.MORGAN_OPS), set())


if __name__ == "__main__":
    unittest.main()
