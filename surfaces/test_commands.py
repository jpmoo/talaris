# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""The control socket's verbs: what main() will send (COMMANDS) is what the Desktop answers (_commands), and no verb
is both a command and a panel's name. Read from the source, since a Desktop needs a screen. `python3 test_commands.py`."""

import ast
from pathlib import Path

tree = ast.parse((Path(__file__).parent / "surfaces.py").read_text())
commands = panels = answered = None
for node in ast.walk(tree):
    if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name):
        if node.targets[0].id == "COMMANDS":
            commands = set(ast.literal_eval(node.value))
        elif node.targets[0].id == "PANELS":
            panels = set(ast.literal_eval(node.value))
    if isinstance(node, ast.FunctionDef) and node.name == "_commands":
        for ret in ast.walk(node):
            if isinstance(ret, ast.Return) and isinstance(ret.value, ast.Dict):
                answered = {k.value for k in ret.value.keys}

assert commands and panels and answered, "COMMANDS, PANELS and Desktop._commands are all found"
assert commands == answered, f"sent but not answered: {commands - answered}; answered but never sent: {answered - commands}"
assert not commands & panels, f"both a command and a panel: {commands & panels}"
print("ok")
