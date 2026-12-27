# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What setting up writes in Firefox's folders (install.py), and that taking it out leaves what was yours."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent


class Install(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.profile = self.home / ".config/mozilla/firefox/x.default"
        (self.profile / "chrome").mkdir(parents=True)
        (self.profile.parent / "profiles.ini").write_text("[Profile0]\nPath=x.default\nDefault=1\n")
        (self.profile / "chrome/userChrome.css").write_text("#mine { color: red; }\n")
        (self.profile / "user.js").write_text('user_pref("mine", 1);\n')

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_it(self, *args: str) -> None:
        env = {**os.environ, "HOME": str(self.home), "TALARIS_CONFIG_DIR": str(self.home / "none")}
        subprocess.run([sys.executable, str(HERE / "install.py"), *args], env=env, check=True, capture_output=True)

    def test_put_in_twice_and_taken_out(self) -> None:
        self.run_it("--style")
        once = (self.profile / "chrome/userChrome.css").read_text()
        self.run_it("--style")
        self.assertEqual(once, (self.profile / "chrome/userChrome.css").read_text())
        self.assertTrue(once.startswith("/* Talaris: begin */\n@import"))
        self.assertIn("#mine", once)
        self.assertNotIn("@FONT@", (self.profile / "chrome/talaris.css").read_text())
        for root in (".mozilla", ".config/mozilla"):
            said = json.loads((self.home / root / "native-messaging-hosts/talaris.json").read_text())
            self.assertTrue(os.access(said["path"], os.X_OK))
            self.assertEqual(said["allowed_extensions"], [json.loads((HERE / "addon/manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"]])
        self.run_it("--remove")
        self.assertEqual((self.profile / "chrome/userChrome.css").read_text(), "#mine { color: red; }\n")
        self.assertEqual((self.profile / "user.js").read_text(), 'user_pref("mine", 1);\n')
        self.assertEqual(os.listdir(self.profile / "chrome"), ["userChrome.css"])
        self.assertFalse((self.home / ".mozilla/native-messaging-hosts/talaris.json").exists())

    def test_the_pack_holds_what_the_manifest_names(self) -> None:
        self.run_it()
        self.assertFalse((self.profile / "chrome/talaris.css").exists())
        m = json.loads((HERE / "addon/manifest.json").read_text())
        with zipfile.ZipFile(HERE / f"dist/talaris-{m['version']}.zip") as z:
            names = set(z.namelist())
        for n in [*m["background"]["scripts"], m["sidebar_action"]["default_panel"], m["options_ui"]["page"], m["icons"]["48"]]:
            self.assertIn(n, names)
        for page in ("sidebar.html", "options.html"):
            for n in __import__("re").findall(r'(?:src|href)="([^"]+)"', (HERE / "addon" / page).read_text()):
                self.assertIn(n, names)
        for n in __import__("re").findall(r"url\('([^']+)'\)", (HERE / "addon/sidebar.css").read_text()):
            self.assertIn(n, names)


if __name__ == "__main__":
    unittest.main()
