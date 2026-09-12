#!/usr/bin/env bash
#
# install-led-notify — fetch upstream led-notify and run its installer.
#
# The driver lives at https://github.com/rohaquinlop/led-notify (MIT). This
# wrapper keeps a checkout in the gitignored agent/var/ and runs the upstream
# installer, so this repo tracks no copy of the source.
#
# The mic-mute LED sysfs attributes are root-owned, so driving the LED needs
# root. Run as your normal user (the installer calls sudo itself).
#
set -euo pipefail

REPO="${LED_NOTIFY_REPO:-https://github.com/rohaquinlop/led-notify.git}"
DEST="${LED_NOTIFY_CHECKOUT:-$HOME/.pi/agent/var/led-notify}"

if [[ -d $DEST/.git ]]; then
	if ! git -C "$DEST" pull --ff-only --quiet; then
		echo "WARNING: could not update $DEST; using the existing checkout." >&2
	fi
else
	mkdir -p "$(dirname "$DEST")"
	git clone --quiet "$REPO" "$DEST"
fi

exec "$DEST/install.sh" "$@"
