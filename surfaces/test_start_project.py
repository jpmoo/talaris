# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Started on a project's desktop before the core could say what projects there are: that project once it can, not Home."""
import json
import unittest
from unittest import mock

import surfaces
from surfaces import Desktop

HOME, SHED = {"id": "prj_home", "name": "Home", "home": True}, {"id": "prj_shed", "name": "Shed"}


class StartProject(unittest.TestCase):
    def start(self, desktop: str) -> tuple[list, object]:
        """A desktop that started with no core, then learned Home; what it was told of where it is, and itself."""
        d, told = mock.MagicMock(), []
        d.project = {"id": "", "name": "Home"}
        d.workspaces = {}
        d.one_desktop = lambda: False
        d._home = lambda: Desktop._home(d)
        d._workspace_changed = lambda name: Desktop._workspace_changed(d, name)
        d.go_to_project = lambda pid, **_k: told.append(pid)
        d._go_by_desktop = lambda: Desktop._go_by_desktop(d)
        with mock.patch.object(surfaces.core, "projects", lambda: [HOME, SHED]), \
                mock.patch.object(surfaces.hypr, "ask", lambda _q: json.dumps({"name": desktop})), \
                mock.patch.object(surfaces.QTimer, "singleShot", lambda _ms, f: f()):
            Desktop._learn_home(d)
        return told, d

    def test_a_projects_desktop_is_that_project(self):
        self.assertEqual(self.start("prj_shed")[0], ["prj_shed"])

    def test_an_ordinary_one_is_home(self):
        told, d = self.start("2")
        self.assertEqual((told, d.project["id"], d._ordinary), ([], "prj_home", "2"))


if __name__ == "__main__":
    unittest.main()
