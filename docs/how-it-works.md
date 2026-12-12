# How it works

## Layout of the code

```
fetch.py      Reads config.json, calls the APIs, writes web/data.json
serve.py      Serves web/ and runs fetch.py's update on a timer
web/          The display: one HTML page, one script, one stylesheet. No build step.
pi/           Optional Raspberry Pi kiosk layer
```

The page fetches `data.json` every minute and redraws from it. Everything is drawn into one SVG sized to the window, with sizes in `rem` so the board scales with the screen. The satellite loop is fetched by the browser straight from NASA GIBS.

`fetch.py` uses one source per data type and no fallbacks. If a request fails, it writes nothing, and the page keeps showing the last good data. After three hours without an update, the page says so in orange.

## Time

Every time in `data.json` is local wall-clock time at the configured location, and the page treats it that way regardless of the device's own timezone. A display in one place can show a forecast for another, and a Pi with a wrong timezone still shows the right hours.

## Swell

The marine model splits the sea into swell components and names the highest one "primary". Height alone misleads, because a wave's power grows with its period. Deep-water energy flux goes as height² × period, so 4 ft at 11 s carries more than 5 ft at 6 s.

`fetch.py` takes the two components the model provides and ranks them by height² × period. The page draws the stronger as a filled area and the weaker as a line, each colored by its own period. Where the two swap rank, the area and line swap too. That's correct, but it can look like a step.

## Satellite loop

GIBS serves GOES GeoColor already projected onto a web map, so the page can ask for a north-up image with exact bounds. The bounds put your location `home_across` of the way across and centered vertically, which is where the marker goes.

On load and every 30 minutes, the page:

1. Steps back from the current time in 10-minute steps until GIBS returns a usable frame. GIBS runs an hour or two behind.
2. Fetches 24 frames at 20-minute steps before that one, covering 8 hours.
3. Drops frames GIBS doesn't have (a small blank image) and frames it hasn't finished processing (mostly pure black). Real frames, even at night, are under 5% pure black.
4. Swaps the new loop in only once it is complete, and frees the old one.

When the satellite takes its turn, the loop plays from its oldest frame and holds on the newest.
