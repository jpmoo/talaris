# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What an update restarts, installs and builds (bin/talaris-update, `plan`): `python3 bin/test_update.py`, and by `pnpm test`."""

import importlib.machinery
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
loader = importlib.machinery.SourceFileLoader("talaris_update", os.path.join(HERE, "talaris-update"))
spec = importlib.util.spec_from_loader("talaris_update", loader)
tu = importlib.util.module_from_spec(spec)
loader.exec_module(tu)

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


T = "/home/u/Documents/Scripts/talaris"
M = "/home/u/heymorgan"
svcs = [
    {"unit": "talaris-core", "scope": "user", "files": ["/usr/bin/node", f"{T}/packages/core/dist/src/index.js"]},
    {"unit": "talaris-web", "scope": "user", "files": ["/usr/bin/node", f"{T}/packages/web/src/server.mjs"]},
    {"unit": "talaris-surfaces", "scope": "user", "files": [f"{T}/surfaces/talaris-surfaces"]},
    {"unit": "heymorgan", "scope": "system", "files": ["/usr/bin/node", f"{M}/daemon.mjs"]},
    {"unit": "heymorgan-speech", "scope": "system", "files": ["/usr/bin/node", f"{M}/speech.mjs"]},
    {"unit": "ssh", "scope": "system", "files": ["/usr/sbin/sshd"]},
]


def units(path, name, changed):
    p = tu.plan(path, name, changed, svcs)
    return sorted(r["unit"] for r in p["restart"]), p["install"], p["build"]


check("a page's change restarts the surfaces only", units(T, "talaris", ["surfaces/ui/morgan/index.html"]), (["talaris-surfaces"], False, False))
check("a panel's Python, whose routes the web reads as it starts, restarts the web too", units(T, "talaris", ["surfaces/morgan.py"]),
      (["talaris-surfaces", "talaris-web"], False, False))
check("the core's model restarts the core, built", units(T, "talaris", ["packages/model/src/a.ts"]), (["talaris-core"], False, True))
check("the web side restarts the web, not built", units(T, "talaris", ["packages/web/src/morgan.mjs"]), (["talaris-web"], False, False))
check("the canvas is built into the surfaces", units(T, "talaris", ["packages/canvas/src/x.tsx"]), (["talaris-surfaces"], False, True))
check("docs and tests restart nothing", units(T, "talaris", ["docs/WEB.md", "packages/web/test/ask.test.mjs", "surfaces/test_snooze.py", "README.md"]),
      ([], False, False))
check("the lockfile is everything", units(T, "talaris", ["pnpm-lock.yaml"]), (["talaris-core", "talaris-surfaces", "talaris-web"], True, True))
check("Morgan's code restarts all it runs", units(M, "heymorgan", ["sort.mjs"]), (["heymorgan", "heymorgan-speech"], False, False))
check("Morgan's docs, tests and Pi restart nothing", units(M, "heymorgan", ["docs/protocol.md", "tests/sayable.mjs", "pi/lights.py"]), ([], False, False))
check("Morgan's packages are installed", units(M, "heymorgan", ["package-lock.json"]), (["heymorgan", "heymorgan-speech"], True, False))
check("another copy's services are not this one's", units("/home/u/Documents/Scripts/heymorgan", "heymorgan", ["daemon.mjs"]), ([], False, False))
check("a package.json's scripts alone are not what is installed",
      tu.depends('{"scripts": {"test": "a"}, "dependencies": {"x": "1"}}') == tu.depends('{"scripts": {"test": "b"}, "dependencies": {"x": "1"}}'), True)
check("its dependencies are", tu.depends('{"dependencies": {"x": "1"}}') == tu.depends('{"dependencies": {"x": "2"}}'), False)
sys.exit(1 if failed else 0)
