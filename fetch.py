#!/usr/bin/env python3
"""Fetch weather, moon, swell and tides for the configured location, and write web/data.json.

    python3 fetch.py [--config config.json] [--output web/data.json]

One source per data type and no fallbacks. If any request fails, the script exits
non-zero and leaves the previous data.json in place. See docs/configuration.md.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
DEFAULT_CONFIG = ROOT / "config.json"
DEFAULT_OUTPUT = ROOT / "web" / "data.json"

# The display shows three calendar days. A fourth lets the charts run off the right edge.
FORECAST_DAYS = 4
USER_AGENT = "surfbot"

# GeoColor satellite layers on NASA GIBS, with the longitude each satellite sits over.
# "auto" picks the nearest one that can see the location.
SATELLITES = {
    "GOES-West_ABI_GeoColor": -137.0,
    "GOES-East_ABI_GeoColor": -75.2,
}
# Past this many degrees of longitude from the satellite, the view is too oblique to be useful.
SATELLITE_REACH_DEGREES = 70

# The model splits swell into components. It names the highest one "primary",
# which can be short-period swell while a longer, more powerful one sits under it.
SWELL_COMPONENTS = ("swell_wave", "secondary_swell_wave")


class ConfigError(Exception):
    pass


def place(config, key, required=True):
    value = config.get(key)
    if value is None:
        if required:
            raise ConfigError(f'"{key}" is missing')
        return None
    try:
        lat, lon = float(value["lat"]), float(value["lon"])
    except (KeyError, TypeError, ValueError):
        raise ConfigError(f'"{key}" needs numeric "lat" and "lon"')
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ConfigError(f'"{key}" has an out-of-range lat or lon')
    return {"name": str(value.get("name", "")), "lat": lat, "lon": lon}


def load_config(path):
    """Read and check the config, filling in defaults."""
    try:
        raw = json.loads(Path(path).read_text())
    except FileNotFoundError:
        raise ConfigError(f"{path} not found. Copy config.example.json to config.json and edit it.")
    except json.JSONDecodeError as error:
        raise ConfigError(f"{path} is not valid JSON: {error}")

    home = place(raw, "home")
    # Swell comes from the nearest ocean cell to the surf spot, which defaults to home.
    surf = place(raw, "surf", required=False) or home

    tide = raw.get("tide")
    if tide is not None:
        if not str(tide.get("station", "")).strip():
            raise ConfigError('"tide" needs a "station" id, or remove "tide" to hide the tide row')
        scale = tide.get("scale_ft")
        if scale is not None and (len(scale) != 2 or not all(isinstance(v, (int, float)) for v in scale)):
            raise ConfigError('"tide.scale_ft" must be [lowest, highest] in feet')
        tide = {"station": str(tide["station"]).strip(), "name": str(tide.get("name", "")), "scale_ft": scale}

    satellite = raw.get("satellite", {})
    if satellite is not None:
        satellite = {
            "layer": satellite.get("layer", "auto"),
            "span_degrees": float(satellite.get("span_degrees", 42)),
            "home_across": float(satellite.get("home_across", 0.75)),
        }
        if not 0 <= satellite["home_across"] <= 1:
            raise ConfigError('"satellite.home_across" must be between 0 and 1')

    return {
        "home": home,
        "surf": surf,
        "tide": tide,
        "satellite": satellite,
        "timezone": raw.get("timezone", "auto"),
        "refresh_minutes": float(raw.get("refresh_minutes", 30)),
    }


def satellite_settings(config):
    """The satellite layer and map framing for the display, or None to leave it off."""
    satellite = config["satellite"]
    if satellite is None or satellite["layer"] in (None, "", "off"):
        return None
    layer = satellite["layer"]
    if layer == "auto":
        lon = config["home"]["lon"]
        distance = lambda name: abs((lon - SATELLITES[name] + 180) % 360 - 180)
        layer = min(SATELLITES, key=distance)
        if distance(layer) > SATELLITE_REACH_DEGREES:
            return None
    return {"layer": layer, "span_degrees": satellite["span_degrees"], "home_across": satellite["home_across"]}


def get_json(base, **params):
    url = f"{base}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        # The APIs explain a rejected request in the body, such as an unknown tide station.
        detail = error.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"{base} returned HTTP {error.code}: {detail}") from None


def fetch_weather(home, timezone_name):
    data = get_json(
        "https://api.open-meteo.com/v1/forecast",
        latitude=home["lat"],
        longitude=home["lon"],
        timezone=timezone_name,
        forecast_days=FORECAST_DAYS,
        temperature_unit="fahrenheit",
        wind_speed_unit="mph",
        hourly=(
            "temperature_2m,precipitation_probability,"
            "wind_speed_10m,wind_direction_10m,wind_gusts_10m"
        ),
        daily="sunrise,sunset,moon_phase",
    )
    hourly = data["hourly"]
    daily = data["daily"]
    weather = {
        "hourly": [
            {
                "t": time,
                "temp": hourly["temperature_2m"][i],
                "rain": hourly["precipitation_probability"][i],
                "wind": hourly["wind_speed_10m"][i],
                "wind_dir": hourly["wind_direction_10m"][i],
                "gust": hourly["wind_gusts_10m"][i],
            }
            for i, time in enumerate(hourly["time"])
        ],
        "days": [
            {
                "date": date,
                "sunrise": daily["sunrise"][i],
                "sunset": daily["sunset"][i],
                "moon_phase": daily["moon_phase"][i],
            }
            for i, date in enumerate(daily["time"])
        ],
    }
    # With timezone "auto", Open-Meteo names the zone it used, and everything else follows it.
    return weather, data["timezone"]


def swell_power(component):
    """Relative wave energy flux. Deep-water power goes as height squared times period."""
    return component["height"] ** 2 * component["period"]


def fetch_swell(surf, timezone_name):
    data = get_json(
        "https://marine-api.open-meteo.com/v1/marine",
        latitude=surf["lat"],
        longitude=surf["lon"],
        timezone=timezone_name,
        forecast_days=FORECAST_DAYS,
        length_unit="imperial",
        hourly=",".join(
            f"{prefix}_{field}"
            for prefix in SWELL_COMPONENTS
            for field in ("height", "period", "direction")
        ),
    )
    hourly = data["hourly"]
    rows = []
    for i, time in enumerate(hourly["time"]):
        components = []
        for prefix in SWELL_COMPONENTS:
            component = {
                "height": hourly[f"{prefix}_height"][i],
                "period": hourly[f"{prefix}_period"][i],
                "direction": hourly[f"{prefix}_direction"][i],
            }
            if component["height"] and component["period"]:
                components.append(component)
        # Strongest first, by power rather than height.
        components.sort(key=swell_power, reverse=True)
        rows.append({"t": time, "swells": components})
    if not any(row["swells"] for row in rows):
        raise RuntimeError(
            f"No swell data at {surf['lat']}, {surf['lon']}. Move the surf spot offshore "
            "until it lands in an ocean cell of the marine model."
        )
    return {"spot": surf["name"], "hourly": rows}


def fetch_tides(tide, timezone_name):
    today = datetime.now(ZoneInfo(timezone_name)).date()
    params = {
        "product": "predictions",
        "application": "surfbot",
        "begin_date": today.strftime("%Y%m%d"),
        "end_date": (today + timedelta(days=FORECAST_DAYS - 1)).strftime("%Y%m%d"),
        "datum": "MLLW",
        "station": tide["station"],
        "time_zone": "lst_ldt",
        "units": "english",
        "format": "json",
    }
    base = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
    curve = get_json(base, interval="30", **params)
    extremes = get_json(base, interval="hilo", **params)
    for response in (curve, extremes):
        if "error" in response:
            raise RuntimeError(f"NOAA tide station {tide['station']}: {response['error'].get('message')}")
    return {
        "station": tide["name"],
        "scale": tide["scale_ft"],
        "curve": [{"t": p["t"].replace(" ", "T"), "v": float(p["v"])} for p in curve["predictions"]],
        "extremes": [
            {"t": p["t"].replace(" ", "T"), "v": float(p["v"]), "type": p["type"]}
            for p in extremes["predictions"]
        ],
    }


def build(config):
    weather, timezone_name = fetch_weather(config["home"], config["timezone"])
    return {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "timezone": timezone_name,
        "home": config["home"],
        "satellite": satellite_settings(config),
        "weather": weather,
        "swell": fetch_swell(config["surf"], timezone_name),
        "tide": fetch_tides(config["tide"], timezone_name) if config["tide"] else None,
    }


def write(data, output):
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(data))
    os.replace(temporary, output)


def update(config_path=DEFAULT_CONFIG, output=DEFAULT_OUTPUT):
    write(build(load_config(config_path)), output)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=DEFAULT_CONFIG, help="config file (default: config.json)")
    parser.add_argument("--output", default=DEFAULT_OUTPUT, help="where to write (default: web/data.json)")
    args = parser.parse_args()
    try:
        update(args.config, args.output)
    except ConfigError as error:
        sys.exit(f"Config error: {error}")


if __name__ == "__main__":
    main()
