#!/usr/bin/env python3
"""Set the monitor's brightness for day or night, over DDC/CI on the HDMI cable.

    python3 pi/brightness.py            apply the day or night level from config.json
    python3 pi/brightness.py --get      print the current level
    python3 pi/brightness.py --set 30   set a level once

Night runs from sunset to sunrise, read from web/data.json, the same rule the page uses
for its dark theme. Does nothing unless config.json has a "brightness" section.
Many monitors support DDC/CI and some don't. See docs/raspberry-pi.md.
"""
import argparse
import fcntl
import glob
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
DDC_ADDRESS = 0x37
I2C_SLAVE = 0x0703
HOST_ADDRESS = 0x51
BRIGHTNESS = 0x10  # MCCS VCP code for luminance


def ddc_bus():
    """The I2C device for the connected HDMI monitor's DDC channel."""
    for connector in sorted(glob.glob("/sys/class/drm/card*-HDMI-A-*")):
        try:
            connected = Path(connector, "status").read_text().strip() == "connected"
        except OSError:
            continue
        if connected and os.path.exists(f"{connector}/ddc"):
            return "/dev/" + os.path.basename(os.path.realpath(f"{connector}/ddc"))
    raise RuntimeError("No connected HDMI monitor with a DDC channel found")


def transfer(bus, payload, reply_length=0):
    message = [HOST_ADDRESS, 0x80 | len(payload), *payload]
    checksum = DDC_ADDRESS << 1
    for byte in message:
        checksum ^= byte
    fd = os.open(bus, os.O_RDWR)
    try:
        fcntl.ioctl(fd, I2C_SLAVE, DDC_ADDRESS)
        os.write(fd, bytes(message + [checksum]))
        # DDC/CI asks hosts to wait between a request and its reply, and between commands.
        time.sleep(0.05)
        return os.read(fd, reply_length) if reply_length else None
    finally:
        os.close(fd)


def get_brightness(bus):
    reply = transfer(bus, [0x01, BRIGHTNESS], reply_length=11)
    # Source, length, "VCP reply", result, code, type, max (2 bytes), current (2 bytes), checksum.
    if reply[2] != 0x02 or reply[3] != 0x00 or reply[4] != BRIGHTNESS:
        raise RuntimeError(f"The monitor gave an unexpected DDC/CI reply: {reply.hex()}")
    return reply[8] << 8 | reply[9]


def set_brightness(bus, level):
    transfer(bus, [0x03, BRIGHTNESS, level >> 8, level & 0xFF])
    time.sleep(0.05)


def level(value, name):
    if not isinstance(value, int) or not 0 <= value <= 100:
        sys.exit(f'Config error: "brightness.{name}" must be a whole number from 0 to 100')
    return value


def scheduled_level(config_path, data_path):
    """The level for right now, or None to leave the monitor alone."""
    settings = json.loads(Path(config_path).read_text()).get("brightness")
    if settings is None:
        return None
    day, night = level(settings.get("day", 100), "day"), level(settings.get("night", 0), "night")
    try:
        data = json.loads(Path(data_path).read_text())
    except (OSError, ValueError):
        print(f"No forecast data at {data_path} yet, so no sunrise and sunset. Leaving brightness alone.")
        return None
    now = datetime.now(ZoneInfo(data["timezone"])).replace(tzinfo=None)
    today = next((d for d in data["weather"]["days"] if d["date"] == now.date().isoformat()), None)
    if today is None:
        print("The forecast data doesn't cover today. Leaving brightness alone.")
        return None
    sun_up = datetime.fromisoformat(today["sunrise"]) <= now < datetime.fromisoformat(today["sunset"])
    return day if sun_up else night


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=ROOT / "config.json")
    parser.add_argument("--data", default=ROOT / "web" / "data.json")
    parser.add_argument("--get", action="store_true", help="print the current level")
    parser.add_argument("--set", type=int, metavar="LEVEL", help="set a level from 0 to 100 once")
    args = parser.parse_args()

    target = level(args.set, "set") if args.set is not None else None
    if target is None and not args.get:
        target = scheduled_level(args.config, args.data)
        if target is None:
            return

    try:
        bus = ddc_bus()
        current = get_brightness(bus)
        if args.get:
            print(current)
        elif current != target:
            set_brightness(bus, target)
            print(f"Brightness {current} -> {get_brightness(bus)}")
    except (OSError, RuntimeError) as error:
        sys.exit(f"Couldn't reach the monitor over DDC/CI: {error}")


if __name__ == "__main__":
    main()
