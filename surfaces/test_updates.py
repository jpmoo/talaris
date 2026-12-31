# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What Updates says of a machine it got nowhere with (updates.py): ssh is made up here, and nobody is asked."""

from __future__ import annotations

import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import updates  # noqa: E402


class Unreached(unittest.TestCase):
    def said(self, err: str, code: int = 255, host: str = "shed") -> str:
        done = types.SimpleNamespace(returncode=code, stdout=b"", stderr=err.encode())
        with mock.patch.object(updates.subprocess, "run", return_value=done):
            return updates.ask(host, "status")["error"]

    def test_turned_away_is_not_out_of_reach(self) -> None:
        self.assertEqual(self.said("me@shed: Permission denied (publickey,password).\n"), "couldn't sign in")
        self.assertEqual(self.said("No ED25519 host key is known for shed and you have requested strict checking.\nHost key verification failed.\n"), "couldn't sign in")
        self.assertEqual(self.said("ssh: connect to host shed port 22: No route to host\n"), "can't be reached")
        self.assertEqual(self.said("ssh: Could not resolve hostname shed: Name or service not known\n"), "can't be reached")
        # Reached, and the check itself failed: what it said.
        self.assertEqual(self.said("no python3\n", 127), "no python3")


if __name__ == "__main__":
    unittest.main()
