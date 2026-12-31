#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
#
# Scrolling screenshots, where Talaris "cannot scroll it here": sudo setup/scroll/install.sh  (--remove to undo)
set -e
here=$(cd "$(dirname "$0")" && pwd)
rule=/etc/udev/rules.d/70-talaris-scroll.rules
if [ "$1" = --remove ]; then rm -f "$rule"; else
  install -m 0644 -o root -g root "$here/70-talaris-scroll.rules" "$rule"
  modprobe uinput
fi
udevadm control --reload
udevadm trigger --action=change --sysname-match=uinput
udevadm settle
getfacl -p /dev/uinput 2>/dev/null | grep '^user:' || true
