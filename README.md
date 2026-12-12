# surfbot

A three-day surf and weather board for a spare screen. Tides, swell, wind, temperature and rain share one time axis, so you can see at a glance when they line up. A satellite loop takes turns with the forecast over the next two days.

It runs as a small local web app with no API keys and no dependencies beyond Python. A Raspberry Pi kiosk setup is included as an optional layer.

![The forecast board](docs/screenshot.jpg)

## Features

- **Tide** curve with every high and low labeled (NOAA, US stations).
- **Swell**: the two strongest components, ranked by wave power (height² × period) rather than height, each colored by period. A 4 ft 11 s groundswell under 5 ft 6 s windswell shows up as such.
- **Wind** arrows with speed and gusts, **temperature**, and **rain chance**.
- Day and night shading, moon phase, and a dark theme after sunset.
- **Satellite loop** (GOES GeoColor, north-up, your location marked) over tomorrow and the day after, alternating with the forecast.

![The satellite loop](docs/screenshot-satellite.jpg)

## Quick start

Needs Python 3.9 or newer and a current browser.

    git clone https://github.com/notsambeck/surfbot.git
    cd surfbot
    cp config.example.json config.json    # then set your location
    python3 serve.py

Open http://127.0.0.1:8080/. The server fetches fresh data at startup and every 30 minutes.

To fetch once without serving, run `python3 fetch.py`. It writes `web/data.json`, which any static file server can serve along with the rest of `web/`.

## Configuration

`config.json` holds everything specific to your location:

```json
{
  "home": { "name": "San Francisco", "lat": 37.7749, "lon": -122.4194 },
  "surf": { "name": "Ocean Beach", "lat": 37.76, "lon": -122.55 },
  "tide": { "station": "9414290", "name": "San Francisco" },
  "satellite": { "layer": "auto", "span_degrees": 42, "home_across": 0.75 }
}
```

Only `home` is required. Leave out `tide` to hide the tide row, and set `"satellite": null` to turn the satellite off. The timezone comes from the location. See [docs/configuration.md](docs/configuration.md) for every option and how to find a tide station and a surf point.

## Raspberry Pi

`pi/install.sh` sets up a Pi as a dedicated display: the server runs as a user service, and Chromium opens full screen at login. See [docs/raspberry-pi.md](docs/raspberry-pi.md).

## Data sources

| Data | Source | Coverage |
|---|---|---|
| Weather, sun, moon | [Open-Meteo](https://open-meteo.com/) forecast API | Worldwide |
| Swell | [Open-Meteo](https://open-meteo.com/) marine API | Worldwide oceans |
| Tides | [NOAA CO-OPS](https://tidesandcurrents.noaa.gov/) predictions | US stations |
| Satellite | [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api), GOES-West and GOES-East GeoColor | The Americas, eastern Pacific, western Atlantic |

None of these need a key. Open-Meteo's free API is for non-commercial use; see its [terms](https://open-meteo.com/en/terms). NOAA and NASA data are public domain.

## Limitations

- Units are imperial: feet, °F and mph.
- Swell is an offshore model value, not breaking wave size. Sheltered spots usually run smaller.
- Tides come only from NOAA, so outside the US the tide row is hidden.
- The satellite loop runs an hour or two behind real time, and only GOES has GeoColor imagery on GIBS. Elsewhere `auto` turns it off.

[docs/how-it-works.md](docs/how-it-works.md) covers the design: how swell is ranked, how the satellite loop is built, and how time zones are handled.

## License

MIT. See [LICENSE](LICENSE).
