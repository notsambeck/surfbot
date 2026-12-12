# Raspberry Pi kiosk

The `pi/` directory turns a Raspberry Pi with a screen into a dedicated forecast display. It is a thin layer over the web app: a user service runs `serve.py`, and Chromium opens the page full screen at login.

## Requirements

- Raspberry Pi OS with Desktop (Bookworm or later), which uses the labwc compositor.
- Automatic login to the desktop. Set it with `sudo raspi-config`, under System Options, Boot / Auto Login.
- Chromium, which Raspberry Pi OS includes.

It runs comfortably on 1 GB of memory. The page holds about 25 MB of satellite frames.

## Install

On the Pi:

    git clone https://github.com/notsambeck/surfbot.git ~/surfbot
    cd ~/surfbot
    cp config.example.json config.json    # then set your location
    sh pi/install.sh

No sudo is needed. The script:

1. Fetches data once, to check the config.
2. Installs and starts `forecast.service`, a systemd user service that serves the page on 127.0.0.1:8080 and refreshes the data.
3. Adds `pi/kiosk.sh` to `~/.config/labwc/autostart`, so Chromium opens the page full screen at each login.

Reboot, or log out and back in, to start the display. To use a different port, run `FORECAST_PORT=8081 sh pi/install.sh`.

## Update

    cd ~/surfbot
    git pull
    systemctl --user restart forecast.service

The page keeps running in Chromium with its old code until it reloads. Reboot, or restart the browser over SSH:

    pkill -x chromium
    WAYLAND_DISPLAY=wayland-0 XDG_RUNTIME_DIR=/run/user/$(id -u) setsid -f ~/surfbot/pi/kiosk.sh >/dev/null 2>&1 </dev/null

The server marks every file `no-cache`, so the browser always picks up the new files.

## Uninstall

    sh pi/uninstall.sh

This stops the service and removes the autostart line. It leaves the directory and your config alone.

## Troubleshooting

- **Server logs:** `journalctl --user -u forecast.service -e`. Fetch errors appear here, and the last good data stays on screen.
- **"Data N hr old" in orange:** fetches have been failing for over three hours. Check the logs and the network.
- **Screenshot over SSH:** `WAYLAND_DISPLAY=wayland-0 XDG_RUNTIME_DIR=/run/user/$(id -u) grim /tmp/screen.png` (install `grim` if needed).
- **No satellite:** the loop needs to reach gibs.earthdata.nasa.gov from the Pi. Until it loads, the display stays on the forecast.
