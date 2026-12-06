# Updates

Talaris and Morgan kept up to date from GitHub, on each desktop and on the servers a desktop names. Two parts:

- **`bin/talaris-update`** does the work on one machine. Python's standard library only, one file, so a desktop
  sends it to a server over ssh (`ssh host python3 - status < bin/talaris-update`) and nothing is installed there.
- **`surfaces/updates.py`** asks it, here and on the machines in Settings, Updates, offers what it finds in a
  notification, and has it done on your word.

## What it does on a machine

`talaris-update status` fetches every copy it finds (`~/Documents/Scripts/talaris`, `~/Documents/Scripts/heymorgan`,
`~/heymorgan`) and says, as JSON, how far each is behind GitHub and what updating would do. `talaris-update apply`
does it:

1. **Pull**, fast-forward only. A copy with changes of its own, or commits GitHub has not (the machine code is
   written on), is left alone and said so. Then `sync`: a power cut just after a pull once left the changed files
   empty on the deck.
2. **Install** when the dependencies changed: `pnpm install --frozen-lockfile` (Talaris), `npm install` (Morgan).
3. **Build** when a built package changed: `pnpm -r build`. The web side runs from its sources.
4. **Restart** only the services running changed code. What runs a copy is found, not listed: every running
   service, the user's and the system's, whose command line names a file in it. Talaris by area:

   | changed | restarts |
   |---|---|
   | `packages/core/`, `packages/model/` | the service running `packages/core/…` (talaris-core) |
   | `packages/web/` | the one running `packages/web/…` (talaris-web) |
   | `surfaces/`, `packages/canvas/`, `packages/editor/` | the one running `surfaces/…` (talaris-surfaces) |
   | a `package.json` or the lockfile | all of them |

   Morgan: any code restarts every service running from that copy (the brain, a device, the speech service).
   Docs, tests and `pi/` restart nothing, anywhere.

`apply --hold a,b` leaves those services to the caller. `bin/test_update.py` holds the table above to account.

## System services

Morgan's brain (`heymorgan` on home-server) and speech service (`heymorgan-speech` on home-ai) are system
services. They are restarted with `sudo -n`, which works only once this is allowed. `talaris-update sudoers`
prints the line for the machine it runs on; installed once, by hand:

```bash
ssh -t home-server 'python3 - sudoers < /dev/null' # (or run bin/talaris-update sudoers there)
echo 'jpmoo ALL=(root) NOPASSWD: /usr/bin/systemctl restart heymorgan' | sudo tee /etc/sudoers.d/talaris-update
sudo chmod 440 /etc/sudoers.d/talaris-update && sudo visudo -c
```

It allows that one restart and nothing else. Without it, the update says what to run by hand.

## On a desktop

- **Checked** five minutes after Talaris starts, then every four hours (Settings, Updates, *Check for updates*), and
  by *Check now*. Each set of changes is offered once, in a notification: Update, or Later.
- **Other machines** are their ssh names, set on the one desktop that keeps them (the laptop: home-server, home-ai).
  Only servers: each desktop keeps itself, since a desktop's surfaces are restarted with care that ssh cannot take.
  Not synced between machines.
- **This machine's surfaces** are the process asking: held (`--hold talaris-surfaces`), then restarted from outside
  it, by `systemd-run`, a moment later. Not while listening (the core is held then too), and not while anything but
  Talaris's own helpers is in its service: then *Talaris restart waiting*, with Restart now, in a notification and in
  Settings.
