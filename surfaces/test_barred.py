# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""Morgan Appliance Mode kept to her (barred.py): the PIN, its waits, and the keys put aside and given back. `python3 test_barred.py`."""
import json
import os
import tempfile

import barred

d = tempfile.mkdtemp()
barred.STATE, barred.MARK = os.path.join(d, "state/pin.json"), os.path.join(d, "mark")
b = barred.Barred()
assert not b.on()
for bad in ("123", "123456789", "12a4", "١٢٣٤", " 1234", "1234\n"):
    assert b.choose(bad) and not b.on(), bad
assert b.choose("4821") == "" and b.on()
text = open(barred.STATE).read()
assert "4821" not in text and os.stat(barred.STATE).st_mode & 0o777 == 0o600
assert b.tried("4821", 0) == {"ok": True}
# Five wrong, and it waits, longer each time; the right one then is not looked at either.
for _ in range(4):
    assert b.tried("0000", 0) == {"ok": False}
assert b.tried("0000", 0) == {"ok": False, "wait": 30}
assert b.tried("4821", 10) == {"ok": False, "wait": 21}
for _ in range(4):
    assert b.tried("", 31) == {"ok": False}
assert b.tried("0000", 31) == {"ok": False, "wait": 60}
assert b.tried("4821", 92) == {"ok": True} and b.wrong == 0
# One that cannot be read lets nobody through.
open(barred.STATE, "w").write("{")
assert b.tried("4821", 200) == {"ok": False}
assert b.choose("") == "" and not b.on()

binds = [{"key": "Q", "modmask": 64, "dispatcher": "killactive", "arg": ""}, {"key": "XF86AudioMute", "modmask": 0, "locked": True, "dispatcher": "exec", "arg": "mute, now"},
         {"key": "K", "modmask": 65, "locked": True, "repeat": True, "dispatcher": "exec", "arg": "x"}]
assert barred.kept_keys(binds) == ["bindl , XF86AudioMute, exec, mute, now", "bindle SUPER SHIFT, K, exec, x"]
asked = []
barred.hypr.ask = lambda line: asked.append(line) or json.dumps(binds)
b.hold()
assert b.left_up() and b.held
assert asked[1] == "/keyword submap talaris-appliance" and asked[-2:] == ["/keyword submap reset", "/dispatch submap talaris-appliance"]
assert not any("killactive" in a for a in asked)
# Held again (a reload that kept them): not added twice.
binds.append({"key": "F12", "modmask": 77, "submap": "talaris-appliance", "dispatcher": "exec", "arg": "true"})
asked.clear()
b.hold()
assert asked == ["j/binds", "/dispatch submap talaris-appliance"]
asked.clear()
b.free()
assert asked == ["/dispatch submap reset"] and not b.left_up()
print("ok")
