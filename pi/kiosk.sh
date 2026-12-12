#!/bin/sh
# Opens the forecast full screen once the local server answers. Started at login by
# the labwc autostart file that install.sh edits.
PORT=${FORECAST_PORT:-8080}
BROWSER=$(command -v chromium || command -v chromium-browser)
until curl -sf -o /dev/null "http://127.0.0.1:$PORT/"; do sleep 1; done
exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
  --password-store=basic --ozone-platform=wayland "http://127.0.0.1:$PORT/"
