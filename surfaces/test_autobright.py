# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""When the screen is looked at for its brightness (autobright.py, `Looks`): `python3 surfaces/test_autobright.py`, and by `pnpm test`."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from autobright import EVERY_MS, Looks  # noqa: E402

failed = 0


def check(name: str, got, want) -> None:
    global failed
    if got != want:
        failed += 1
    print(f"{'ok' if got == want else 'NOT OK'} - {name}" + ("" if got == want else f": {got!r}, not {want!r}"))


STEP = EVERY_MS / 1000


def run(looks: Looks, start: float, steps: int, each=lambda n: None, unsettled=lambda n: False) -> list[int]:
    """The steps it looked at, of `steps` of them."""
    out = []
    for n in range(steps):
        each(n)
        if looks.due(start + n * STEP, unsettled(n)):
            out.append(n)
    return out


a = Looks()
check("begun: looked at twice, then only now and then", run(a, 0, 23), [0, 1, 11, 21])
b = Looks()
run(b, 0, 2)
check("a window opened: at once, and once more to agree", run(b, 4, 8, lambda n: b.changed() if n == 3 else None), [3, 4])
c = Looks()
run(c, 0, 2)
check("unsettled: until it agrees", run(c, 4, 6, unsettled=lambda n: n < 3), [0, 1, 2])
d = Looks()
run(d, 0, 2)
check("a title turning all the while: held to its own pace", run(d, 4, 10, lambda n: d.titled()), [3, 7])

sys.exit(1 if failed else 0)
