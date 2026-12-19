#!/bin/sh
# Installs the forecast as a kiosk on Raspberry Pi OS with Desktop (labwc, automatic login).
# Run from anywhere: sh pi/install.sh. Needs no sudo. See docs/raspberry-pi.md.
set -eu

APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
PORT=${FORECAST_PORT:-8080}
UNIT_DIR="$HOME/.config/systemd/user"
AUTOSTART="$HOME/.config/labwc/autostart"
KIOSK_LINE="FORECAST_PORT=$PORT $APP_DIR/pi/kiosk.sh &"

if [ ! -f "$APP_DIR/config.json" ]; then
  echo "No config.json. Copy config.example.json to config.json and set your location first." >&2
  exit 1
fi
python3 "$APP_DIR/fetch.py" --config "$APP_DIR/config.json"

mkdir -p "$UNIT_DIR"
for unit in forecast.service forecast-brightness.service forecast-brightness.timer; do
  sed -e "s|@APP_DIR@|$APP_DIR|g" -e "s|@PORT@|$PORT|g" "$APP_DIR/pi/$unit" >"$UNIT_DIR/$unit"
done
systemctl --user daemon-reload
systemctl --user enable forecast.service
systemctl --user restart forecast.service
# Does nothing unless config.json has a "brightness" section.
systemctl --user enable --now forecast-brightness.timer

# A user autostart file replaces the system one, so start from a copy of it.
chmod +x "$APP_DIR/pi/kiosk.sh"
mkdir -p "$(dirname "$AUTOSTART")"
[ -f "$AUTOSTART" ] || cp /etc/xdg/labwc/autostart "$AUTOSTART"
grep -qxF "$KIOSK_LINE" "$AUTOSTART" || echo "$KIOSK_LINE" >>"$AUTOSTART"

echo "Installed. The server is running on port $PORT, and the display opens at the next login or reboot."
