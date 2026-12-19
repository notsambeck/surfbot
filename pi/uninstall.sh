#!/bin/sh
# Removes what install.sh added. Leaves this directory and config.json alone.
set -eu

APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
AUTOSTART="$HOME/.config/labwc/autostart"

for unit in forecast.service forecast-brightness.timer forecast-brightness.service; do
  systemctl --user disable --now "$unit" 2>/dev/null || true
  rm -f "$HOME/.config/systemd/user/$unit"
done
systemctl --user daemon-reload
if [ -f "$AUTOSTART" ]; then
  grep -vF "$APP_DIR/pi/kiosk.sh" "$AUTOSTART" >"$AUTOSTART.tmp" || true
  mv "$AUTOSTART.tmp" "$AUTOSTART"
fi

echo "Uninstalled. The kiosk stops opening at the next login."
