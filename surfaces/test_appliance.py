# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Morgan Appliance Mode (appliance.py): the styles and colors it keeps are those its page draws, its defaults are among
them, it counts as in use, and a brain without the timer buttons is known for one. `python3 test_appliance.py`."""

import json
import re
from pathlib import Path

import appliance
from config import DEFAULTS
from power import Power

js = (Path(__file__).parent / "ui/appliance-pen.js").read_text()
assert tuple(json.loads(re.search(r"const STYLES = (\[.*?\]);", js).group(1))) == appliance.STYLES
drawn = re.search(r"const COLORS = \{(.*?)\n  \};", js, re.S).group(1)
assert tuple(re.findall(r"(\w+): \[", drawn)) == appliance.COLORS
assert DEFAULTS["appliance"]["style"] in appliance.STYLES and DEFAULTS["appliance"]["color"] in appliance.COLORS
assert DEFAULTS["appliance"]["start"] is False


class Kept:
    """Only what Power._active reads."""
    class desktop:  # noqa: N801
        config = {"power": {}}


assert Power._active(Kept, "appliance") and not Power._active(Kept, "listening")

said = {}
appliance.command = lambda line, timeout=20: json.dumps(said)
said.update(ok=False, error="that timer is no longer set")
assert appliance.timer_buttons()
said.update(error="unknown: reminders.move")
assert not appliance.timer_buttons()

s = appliance.story({"id": "a", "title": "T", "at": 1, "told": [{"outlet": "BBC"}] * 6, "place": None})
assert s["place"] is None and len(s["outlets"]) == 4
print("ok")
