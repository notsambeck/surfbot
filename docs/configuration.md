# Configuration

Copy `config.example.json` to `config.json` and edit it. `config.json` is ignored by git, so your location stays out of the repository. Both `fetch.py` and `serve.py` take `--config PATH` to use another file.

```json
{
  "home": { "name": "San Francisco", "lat": 37.7749, "lon": -122.4194 },
  "surf": { "name": "Ocean Beach", "lat": 37.76, "lon": -122.55 },
  "tide": { "station": "9414290", "name": "San Francisco", "scale_ft": [-2, 8] },
  "satellite": { "layer": "auto", "span_degrees": 42, "home_across": 0.75 },
  "timezone": "auto",
  "refresh_minutes": 30
}
```

## Options

| Key | Required | What it does |
|---|---|---|
| `home` | yes | Where weather, sun and moon are forecast, and where the satellite map is centered. `name` is for your reference. |
| `surf` | no | The point swell is taken from. Defaults to `home`. |
| `tide` | no | A NOAA tide station. Leave it out to hide the tide row. |
| `tide.scale_ft` | no | `[lowest, highest]` in feet for the tide chart. See below. |
| `satellite` | no | Satellite loop settings. Set it to `null` to turn the loop off. |
| `satellite.layer` | no | `"auto"` (default), `"off"`, or a GIBS layer name such as `"GOES-East_ABI_GeoColor"`. |
| `satellite.span_degrees` | no | Width of the map in degrees of longitude. Default 42, about 3,000 km at mid latitudes. |
| `satellite.home_across` | no | How far across the map your location sits, from 0 (west edge) to 1 (east edge). Default 0.75, which puts the ocean to the west. Use about 0.25 on an east-facing coast. |
| `timezone` | no | `"auto"` (default) uses the location's zone. Or an IANA name like `"Europe/Lisbon"`. |
| `refresh_minutes` | no | How often `serve.py` fetches new data. Default 30. |
| `brightness` | no | Raspberry Pi only: `{ "day": 50, "night": 0 }` sets the monitor's backlight, 0 to 100, from sunrise and sunset. See [Night dimming](raspberry-pi.md#night-dimming). |

## Finding the surf point

Swell comes from the [Open-Meteo marine model](https://open-meteo.com/en/docs/marine-weather-api), which uses a grid of ocean cells. A point on the beach often lands in a land cell and returns no swell. If `fetch.py` reports no swell data, move the surf point a few kilometers offshore and try again.

The model value is offshore swell, not breaking surf. It doesn't know about headlands, reefs or bathymetry, so read it as "what's arriving", not "how big it'll be at your break".

## Finding a tide station

Tides come from NOAA CO-OPS, which covers the US and its territories. Find a station on the [NOAA Tides & Currents map](https://tidesandcurrents.noaa.gov/map/) and use its 7-digit id. Stations on the open coast suit surf better than ones inside estuaries and bays, where tides run late and small.

`scale_ft` fixes the tide chart's range, so the same height sits at the same place every day. Set it to just below your lowest low and above your highest high over a year. Without it, the chart scales to the tides being shown.

## Satellite

With `"layer": "auto"`, `fetch.py` picks GOES-West or GOES-East, whichever sits closer in longitude, and turns the loop off where neither can see your location well. That covers the Americas, the eastern Pacific and the western Atlantic. GIBS has other layers, such as Himawari for East Asia and Australia, but without GeoColor they go dark at night.

To check the framing, open the page with `#satellite` on the end of the address, for example http://127.0.0.1:8080/#satellite. The loop then stays up once it has loaded.

## Display timing

The forecast and satellite take turns over tomorrow and the day after, for 15 and 12.5 seconds. These and the loop's frame rate are constants near the top of `web/app.js`.
