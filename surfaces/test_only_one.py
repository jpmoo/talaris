# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
One Talaris at a time (surfaces.py, `only_one`), and nothing started by a word it does not know. Never started bare
here: that would be a real one.
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ENV = {**os.environ, "QT_QPA_PLATFORM": "offscreen"}
sys.path.insert(0, str(HERE))
import surfaces  # noqa: E402

#: Takes the lock, starts something of its own as Talaris does, says so, and stays.
HOLDER = """
import subprocess, sys, time
sys.path.insert(0, sys.argv[1])
import surfaces
assert surfaces.only_one(sys.argv[2])
child = subprocess.Popen(["sleep", "8"], stdout=subprocess.DEVNULL)
print(child.pid, flush=True)
time.sleep(30)
"""


class OnlyOne(unittest.TestCase):
    def test_refused_while_one_is_up_and_free_once_it_is_killed(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            lock = f"{d}/lock"
            first = subprocess.Popen([sys.executable, "-c", HOLDER, str(HERE), lock], stdout=subprocess.PIPE, text=True, env=ENV)
            child = int(first.stdout.readline())
            try:
                self.assertFalse(surfaces.only_one(lock, .3))
                first.kill()
                first.wait()
                # What it had started is still going: that holds nothing.
                os.kill(child, 0)
                self.assertTrue(surfaces.only_one(lock, .3))
            finally:
                first.kill()
                first.stdout.close()
                os.kill(child, 15)

    def test_words_never_start_it(self) -> None:
        for args, code in ((["--help"], 0), (["--no-such-thing"], 2), (["news"], 2)):
            got = subprocess.run([sys.executable, str(HERE / "surfaces.py"), *args], capture_output=True, text=True, timeout=15, env=ENV)
            self.assertEqual(got.returncode, code, args)
            self.assertIn("--news", got.stdout + got.stderr)


if __name__ == "__main__":
    unittest.main()
