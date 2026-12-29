#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
#
# A Chuwi MiniBook X (U300) told a tablet from a laptop: its second accelerometer set up at each start, and which is
# which said to the system. surfaces/fold.py reads the two.
#
#   sudo setup/fold/install.sh            put it in, and start it
#   sudo setup/fold/install.sh --remove   take it out
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
if [ "${1:-}" = "--remove" ]; then
  systemctl disable --now talaris-fold.service 2>/dev/null || true
  rm -f /etc/systemd/system/talaris-fold.service /usr/local/lib/talaris/talaris-fold-sensor /etc/udev/rules.d/61-talaris-fold.rules
  systemctl daemon-reload
  udevadm control --reload
  echo "Gone; the machine is taken for a laptop however it is folded."
  exit 0
fi
[ -e /sys/bus/acpi/devices/MDA6655:00 ] || { echo "Not a MiniBook X (no MDA6655 here); nothing done."; exit 1; }
install -D -m 0755 -o root -g root "$here/talaris-fold-sensor" /usr/local/lib/talaris/talaris-fold-sensor
install -D -m 0644 -o root -g root "$here/61-talaris-fold.rules" /etc/udev/rules.d/61-talaris-fold.rules
install -D -m 0644 -o root -g root "$here/talaris-fold.service" /etc/systemd/system/talaris-fold.service
systemctl daemon-reload
udevadm control --reload
systemctl enable talaris-fold.service
systemctl restart talaris-fold.service || { journalctl -u talaris-fold -n 5 --no-pager -o cat; exit 1; }
udevadm trigger --action=change --subsystem-match=iio
udevadm settle
systemctl restart iio-sensor-proxy.service
journalctl -u talaris-fold -n 2 --no-pager -o cat | grep sensor || true
for d in /sys/bus/iio/devices/iio:device*; do echo "$(basename "$d"): $(sed -n 's/^E:ACCEL_LOCATION=//p' "/run/udev/data/c$(cat "$d/dev")")"; done
echo "Done."
