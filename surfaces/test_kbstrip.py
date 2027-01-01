# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""What the on-screen keyboard's strip types (kbstrip.py): what stands in place of what, and where a space goes."""

from kbstrip import chosen, joined, line_of, unsaid

# As the keyboard hears it (setup/keyboard, talk.h), and as it says it: one line, whatever is in it.
assert line_of(3, "Charles ") == b"C 3 Charles \n"
assert line_of(0, "a\\b\nc") == b"C 0 a\\\\b\\nc\n"
assert line_of(999, "") == b"C 200 \n"
assert unsaid("a\\\\b\\nc") == "a\\b\nc"
assert unsaid(line_of(0, "x\\n\n")[4:-1].decode()) == "x\\n\n"

# Words written go after what is there with a space, but where none belongs.
assert joined("Talk to", "Cha") == " Cha"
assert joined("Talk to ", "Cha") == "Cha"
assert joined("", "Cha") == "Cha"
assert joined("line\n", "Cha") == "Cha"
assert joined("Yes", ", now") == ", now"
assert joined("(", "now") == "now"
assert joined("Yes", "") == ""

# One tapped: in place of what the program has; of what is written and not typed yet; of some of each.
assert chosen("Talk to Cha", "", 3, "Charles Sampson") == (3, "Charles Sampson")
assert chosen("Talk to", "Cha", 3, "Charles Sampson") == (0, " Charles Sampson")
assert chosen("Talk", "to Cha", 3, "Charles Sampson") == (0, " to Charles Sampson")
assert chosen("with Charles", "Sam", 11, "Charles Sampson") == (8, "Charles Sampson")
assert chosen("the ", "", 0, "next") == (0, "next")
print("kbstrip: ok")
