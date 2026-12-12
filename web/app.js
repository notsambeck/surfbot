const HOUR_MS = 3600000;
const DAYS_SHOWN = 3;
const MARK_HOURS = 3;
// The swell chart's height is scaled against at least this, so a small day looks small.
const SWELL_REFERENCE_FT = 10;
// Wind arrows grow from nothing at 1 mph to full length at WIND_FULL_MPH, on a curve
// that lengthens moderate winds. Faster wind runs past the row on purpose.
const WIND_FULL_MPH = 20;
const windScale = (mph) => Math.pow(Math.max(0, mph - 1) / (WIND_FULL_MPH - 1), 0.6);
// Color scales as [value, color] stops. Values in between are blended.
const PERIOD_COLORS = [[5, "#3b78d8"], [8, "#3aa757"], [11, "#e9c033"], [14, "#ef8a2a"], [20, "#d8392b"]];
const RAIN_COLORS = [[20, "#3aa757"], [50, "#e9c033"], [80, "#d8392b"]];
const WIND_COLORS = [[2, "#3b78d8"], [4, "#3aa757"], [6, "#e9c033"], [12, "#ef8a2a"], [20, "#d8392b"]];
// GeoColor satellite imagery from NASA GIBS, already projected onto a north-up web map.
// Public domain. GIBS runs an hour or two behind real time and has the odd missing frame.
// fetch.py picks the layer and framing from the config, and passes them in data.json.
const SATELLITE_WMS = "https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi";
const SATELLITE_OVERLAY = "Coastlines_15m";
// The loop covers this many hours, one frame per step. GIBS has a frame every 10 minutes.
const SATELLITE_HOURS = 8;
const SATELLITE_STEP_MIN = 20;
// How long each frame shows, and how long the newest is held before the loop starts over.
const SATELLITE_FRAME_MS = 200;
const SATELLITE_HOLD_MS = 1500;
// A time GIBS has no image for comes back as a blank image well under this size.
const SATELLITE_MIN_BYTES = 20000;
// GIBS also serves frames it hasn't finished, which are mostly black. Real frames, even at
// night, are under 5% pure black. A frame past this share is skipped.
const SATELLITE_MAX_BLACK = 0.25;
const SATELLITE_REFRESH_MS = 30 * 60000;
// How long each takes its turn over tomorrow and the day after.
const FORECAST_TURN_MS = 15000;
const SATELLITE_TURN_MS = 12500;
const SVG_NS = "http://www.w3.org/2000/svg";
const ROOT = document.documentElement;

const $ = (id) => document.getElementById(id);
const round = Math.round;

// Every timestamp is treated as wall-clock time at the site, stored as if UTC.
// The display stays correct even if the Pi's own timezone is wrong.
const parse = (text) => Date.parse(text + "Z");
const hourOf = (ms) => new Date(ms).getUTCHours();

function siteNow(timezone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date());
  const part = (type) => Number(parts.find((p) => p.type === type).value);
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
}

function clock(ms) {
  const date = new Date(ms);
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hours % 12 || 12}:${minutes}${hours < 12 ? "am" : "pm"}`;
}

function el(name, attributes, text) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function moonDisc(phase, cx, cy, r) {
  const waxing = phase <= 0.5;
  const age = waxing ? phase : 1 - phase;
  const rx = r * Math.abs(Math.cos(2 * Math.PI * age));
  const terminator = age < 0.25 ? 0 : 1;
  const group = el("g", { transform: `translate(${cx},${cy})` });
  group.append(el("circle", { r, fill: "var(--moon-dark)" }));
  group.append(el("path", {
    d: `M0,${-r} A${r},${r} 0 0 1 0,${r} A${rx},${r} 0 0 ${terminator} 0,${-r}Z`,
    fill: "var(--moon-lit)",
    transform: `scale(${waxing ? 1 : -1},1)`,
  }));
  return group;
}

function scaleColor(stops, value) {
  const [firstValue, firstColor] = stops[0];
  if (value <= firstValue) return firstColor;
  for (let i = 1; i < stops.length; i++) {
    const [fromValue, fromColor] = stops[i - 1];
    const [toValue, toColor] = stops[i];
    if (value <= toValue) {
      const mix = (value - fromValue) / (toValue - fromValue);
      const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16);
      const blended = [1, 3, 5].map((at) => round(channel(fromColor, at) + (channel(toColor, at) - channel(fromColor, at)) * mix));
      return `rgb(${blended.join(",")})`;
    }
  }
  return stops[stops.length - 1][1];
}

// An arrow pointing the way the wind is moving. Its tail sits on (cx, cy), a dot
// marks that pivot, the shaft is `length` long and the head is added past it.
function arrow(cx, cy, length, fromDegrees, rem, color) {
  const head = Math.min(length * 0.5, 0.75 * rem);
  const wing = head * 0.7;
  const tip = -(length + head);
  const group = el("g", { transform: `translate(${cx},${cy}) rotate(${(fromDegrees + 180) % 360})` });
  group.append(el("circle", { r: Math.max(1.5, 0.1 * rem), fill: "var(--water)" }));
  group.append(el("line", {
    x1: 0, y1: 0, x2: 0, y2: -length - head * 0.2,
    stroke: color, "stroke-width": Math.max(1, 0.07 * rem),
  }));
  group.append(el("path", { d: `M0,${tip} L${-wing},${tip + head} L${wing},${tip + head}Z`, fill: color }));
  return group;
}

// Times on every third hour of the clock across the window.
function marks(start, end) {
  const first = Math.ceil(start / (MARK_HOURS * HOUR_MS)) * MARK_HOURS * HOUR_MS;
  const times = [];
  for (let t = first; t < end; t += MARK_HOURS * HOUR_MS) times.push(t);
  return times;
}

function nearest(series, t) {
  return series.reduce((best, item) => (Math.abs(item.time - t) < Math.abs(best.time - t) ? item : best));
}

function render(data) {
  const now = siteNow(data.timezone);
  // Today, tomorrow and the day after, midnight to midnight.
  const todayDate = new Date(now).toISOString().slice(0, 10);
  const start = parse(`${todayDate}T00:00`);
  const end = start + DAYS_SHOWN * 24 * HOUR_MS;
  const days = data.weather.days;
  const today = days.find((day) => day.date === todayDate) ?? days[0];
  const sunUp = now >= parse(today.sunrise) && now < parse(today.sunset);
  ROOT.dataset.sun = sunUp ? "up" : "down";

  const minutesOld = round((Date.now() - Date.parse(data.updated)) / 60000);
  $("stale").textContent = minutesOld > 180 ? `Data ${round(minutesOld / 60)} hr old` : "";

  const scene = $("scene");
  const width = window.innerWidth;
  const height = window.innerHeight;
  const rem = parseFloat(getComputedStyle(ROOT).fontSize);
  const gutter = parseFloat(getComputedStyle(ROOT).getPropertyValue("--gutter")) * rem;
  const right = width - 1.2 * rem;
  const x = (t) => gutter + ((t - start) / (end - start)) * (right - gutter);
  const box = (id) => $(id).getBoundingClientRect();
  // The tide row is left out where no tide station is configured.
  $("board").dataset.tide = data.tide ? "on" : "off";
  const rows = { axis: box("axis"), tide: box("tide"), swell: box("swell"), wind: box("wind"), weather: box("weather") };
  // Skip a mark that would crowd the label column.
  const times = marks(start, end).filter((t) => x(t) - gutter >= 1.2 * rem);
  const spacing = x(start + MARK_HOURS * HOUR_MS) - x(start);

  scene.setAttribute("viewBox", `0 0 ${width} ${height}`);
  scene.replaceChildren();
  const defs = el("defs", {});
  const clip = el("clipPath", { id: "plot" });
  clip.append(el("rect", { x: gutter, y: 0, width: width - gutter, height }));
  defs.append(clip);
  scene.append(defs);
  const plot = el("g", { "clip-path": "url(#plot)" });
  scene.append(plot);

  const nights = [[start - 24 * HOUR_MS, parse(days[0].sunrise), days[0].moon_phase]];
  days.forEach((day, i) => {
    const sunrise = i + 1 < days.length ? parse(days[i + 1].sunrise) : end + 24 * HOUR_MS;
    nights.push([parse(day.sunset), sunrise, day.moon_phase]);
  });

  // Time axis: day names at noon, 6a and 6p, and a dotted divider at each midnight.
  for (let t = start; t < end; t += 6 * HOUR_MS) {
    const hour = hourOf(t);
    const y = rows.axis.top + rows.axis.height / 2 + 0.33 * rem;
    if (hour === 12) {
      const index = round((t - start) / (24 * HOUR_MS) - 0.5);
      const day = index === 0 ? "Today" : new Date(t).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
      plot.append(el("text", { x: x(t), y, "text-anchor": "middle", class: "axis-day" }, day));
    } else if (hour === 6 || hour === 18) {
      plot.append(el("text", { x: x(t), y, "text-anchor": "middle", class: "axis-text" }, hour === 6 ? "6a" : "6p"));
    } else if (t > start) {
      plot.append(el("line", {
        x1: x(t), x2: x(t), y1: rows.axis.bottom, y2: height,
        stroke: "var(--ink-soft)", "stroke-width": Math.max(1.5, 0.08 * rem),
        "stroke-dasharray": `${Math.max(2, 0.12 * rem)} ${Math.max(4, 0.3 * rem)}`,
      }));
    }
  }
  for (const day of days) {
    const sunrise = parse(day.sunrise);
    plot.append(el("rect", { x: x(sunrise), y: rows.axis.top, width: x(parse(day.sunset)) - x(sunrise), height, fill: "var(--day-band)" }));
  }

  for (const name of [...(data.tide ? ["tide"] : []), "swell", "wind", "weather"]) {
    scene.append(el("line", { x1: 0, x2: width, y1: rows[name].top, y2: rows[name].top, stroke: "var(--rule)", "stroke-width": 1 }));
  }

  if (data.tide) drawTide(plot, data.tide, rows.tide, { start, now, end, x, rem });

  const swell = data.swell.hourly.map((h) => ({ ...h, time: parse(h.t) }));
  drawSwell(plot, swell, rows.swell, times, { start, end, x, rem });

  const weather = data.weather.hourly.map((h) => ({ ...h, time: parse(h.t) }));
  drawArrows(plot, rows.wind, times, { x, rem, spacing }, (t) => {
    const h = nearest(weather, t);
    return {
      scale: windScale(h.wind), from: h.wind_dir, color: scaleColor(WIND_COLORS, h.wind),
      value: `${round(h.wind)}`, detail: `${round(h.gust)}`,
    };
  });

  drawWeather(plot, weather, rows.weather, times, { start, end, x, rem, spacing });

  // Night hours are shaded over the data, with each night's moon in the time axis.
  for (const [from, to, phase] of nights) {
    plot.append(el("rect", { x: x(from), y: rows.axis.top, width: x(to) - x(from), height, fill: "var(--night-shade)" }));
    const middle = (from + to) / 2;
    if (middle > start && middle < end) {
      plot.append(moonDisc(phase, x(middle), rows.axis.top + rows.axis.height / 2, 0.55 * rem));
    }
  }

  plot.append(el("line", {
    x1: x(now), x2: x(now), y1: rows.axis.top, y2: height,
    stroke: "var(--signal)", "stroke-width": Math.max(1, 0.06 * rem),
  }));

  // The satellite covers tomorrow onward, below the time axis, so the day names stay visible.
  const panel = $("satellite").style;
  const left = x(start + 24 * HOUR_MS);
  Object.assign(panel, { left: `${left}px`, top: `${rows.axis.bottom}px`, width: `${width - left}px`, height: `${height - rows.axis.bottom}px` });
  if (data.satellite) {
    $("satellite-mark").style.left = `${data.satellite.home_across * 100}%`;
    if (!satelliteFrames.length && !satelliteLoading) loadSatellite();
  }
}

// Web Mercator, in meters, as the GIBS map uses.
const EARTH_RADIUS = 6378137;
const mercatorX = (lon) => EARTH_RADIUS * lon * Math.PI / 180;
const mercatorY = (lat) => EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));

// The newest loop, oldest frame first, as { time, bitmap }.
let satelliteFrames = [];
let satelliteLoading = false;

// The share of a frame that is pure black, from a small copy of it.
function blackShare(bitmap) {
  const canvas = new OffscreenCanvas(96, 70);
  const context = canvas.getContext("2d");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let black = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 30) black++;
  }
  return black / (pixels.length / 4);
}

async function satelliteFrame(time, url) {
  try {
    const response = await fetch(`${url}&TIME=${new Date(time).toISOString().slice(0, 19)}Z`);
    const blob = await response.blob();
    if (!response.ok || blob.size < SATELLITE_MIN_BYTES) return null;
    const bitmap = await createImageBitmap(blob);
    if (blackShare(bitmap) > SATELLITE_MAX_BLACK) {
      bitmap.close();
      return null;
    }
    return { time, bitmap };
  } catch {
    return null;
  }
}

// Fetches a fresh loop sized to the panel, and swaps it in only once it is complete.
// If GIBS can't be reached the old loop stays, and with none at all the forecast stays up.
// The map is centered vertically on home, which sits home_across of the way from its
// west edge, so a west-facing coast can put the ocean on the left.
async function loadSatellite() {
  const settings = latest?.satellite;
  const box = $("satellite").getBoundingClientRect();
  if (!settings || !box.width || satelliteLoading) return;
  satelliteLoading = true;
  const { lat, lon } = latest.home;
  const width = round(box.width);
  const height = round(box.height);
  const left = mercatorX(lon - settings.home_across * settings.span_degrees);
  const right = mercatorX(lon + (1 - settings.home_across) * settings.span_degrees);
  const middle = mercatorY(lat);
  const half = ((right - left) * height) / width / 2;
  const url = `${SATELLITE_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${settings.layer},${SATELLITE_OVERLAY}&STYLES=`
    + `&CRS=EPSG:3857&BBOX=${[left, middle - half, right, middle + half].map(round).join(",")}`
    + `&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/jpeg`;

  // Step back from now to the newest frame GIBS has, giving up after six hours.
  const step = 10 * 60000;
  let newest = null;
  for (let time = Math.floor(Date.now() / step) * step; !newest && time > Date.now() - 6 * HOUR_MS; time -= step) {
    newest = await satelliteFrame(time, url);
  }
  if (newest) {
    const count = (SATELLITE_HOURS * 60) / SATELLITE_STEP_MIN;
    const older = await Promise.all(
      Array.from({ length: count }, (_, i) => satelliteFrame(newest.time - (count - i) * SATELLITE_STEP_MIN * 60000, url)),
    );
    const frames = [...older.filter(Boolean), newest];
    satelliteFrames.forEach((frame) => frame.bitmap.close());
    satelliteFrames = frames;
    const canvas = $("satellite-canvas");
    canvas.width = width;
    canvas.height = height;
    showSatelliteFrame(frames.length - 1);
  }
  satelliteLoading = false;
}

// A frame's time on the site's clock. The site's UTC offset is rounded to the minute,
// because siteNow drops milliseconds.
const satelliteClock = (time) => {
  const offset = siteNow(latest?.timezone ?? "UTC") - Date.now();
  return clock(time + Math.round(offset / 60000) * 60000);
};

function showSatelliteFrame(index) {
  const frame = satelliteFrames[index];
  if (!frame) return;
  const canvas = $("satellite-canvas");
  canvas.getContext("2d").drawImage(frame.bitmap, 0, 0, canvas.width, canvas.height);
  $("satellite-time").textContent = satelliteClock(frame.time);
}

// Plays the loop from its oldest frame, holding on the newest, for as long as the panel shows.
let satellitePlayer = null;

function playSatellite(index = 0) {
  showSatelliteFrame(index);
  const last = index >= satelliteFrames.length - 1;
  satellitePlayer = setTimeout(() => playSatellite(last ? 0 : index + 1), last ? SATELLITE_HOLD_MS : SATELLITE_FRAME_MS);
}

// Add #satellite to the address to keep the loop showing, for checking its layout.
function takeTurns(showSatellite) {
  const preview = location.hash === "#satellite";
  const show = satelliteFrames.length > 0 && (showSatellite || preview);
  const panel = $("satellite");
  if (show && !panel.classList.contains("showing")) playSatellite();
  if (!show) clearTimeout(satellitePlayer);
  panel.classList.toggle("showing", show);
  setTimeout(() => takeTurns(!show), preview ? 1000 : show ? SATELLITE_TURN_MS : FORECAST_TURN_MS);
}

// The tide scale is fixed across the days shown, so heights compare from day to day. It is
// the config's scale_ft if set, stretched only if a tide goes past it, or else the
// fetched range rounded out to whole feet.
function drawTide(plot, tide, row, { start, now, end, x, rem }) {
  const points = tide.curve.map((p) => ({ t: parse(p.t), v: p.v }));
  const visible = points.filter((p) => p.t >= start && p.t <= end + 3 * HOUR_MS).map((p) => p.v);
  const [scaleLow, scaleHigh] = tide.scale ?? [Math.floor(Math.min(...visible)), Math.ceil(Math.max(...visible)) + 1];
  const low = Math.min(scaleLow, ...visible);
  const high = Math.max(scaleHigh, ...visible);
  // The scale's low sits on the bottom edge. Labels go in the headroom under its high.
  const top = row.top + 0.3 * rem;
  const bottom = row.bottom;
  const y = (v) => bottom - ((v - low) / (high - low)) * (bottom - top);

  const line = points.map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" L");
  plot.append(el("path", {
    d: `M${x(points[0].t).toFixed(1)},${row.bottom} L${line} L${x(points[points.length - 1].t).toFixed(1)},${row.bottom}Z`,
    fill: "var(--water)",
  }));

  // Every high and low is labeled along the bottom of the row, under its crest or trough.
  for (const extreme of tide.extremes) {
    const t = parse(extreme.t);
    if (t < start || t > end) continue;
    const isHigh = extreme.type === "H";
    const first = row.bottom - 1.0 * rem;
    const side = isHigh ? "high" : "low";
    plot.append(el("text", { x: x(t), y: first, "text-anchor": "middle", class: `tide-time ${side}` }, clock(t)));
    plot.append(el("text", { x: x(t), y: first + 0.72 * rem, "text-anchor": "middle", class: `tide-label ${side}` }, `${extreme.v.toFixed(1)}'`));
  }

  const previous = [...points].reverse().find((p) => p.t <= now) ?? points[0];
  const following = points.find((p) => p.t > now) ?? points[points.length - 1];
  const fraction = following.t === previous.t ? 0 : (now - previous.t) / (following.t - previous.t);
  const level = previous.v + (following.v - previous.v) * fraction;
  $("tide-now").textContent = `${level.toFixed(1)}' now`;
}

// A gradient along x that colors each point by its swell period.
function periodGradient(plot, id, points, x) {
  const x1 = x(points[0].time);
  const x2 = x(points[points.length - 1].time);
  const gradient = el("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1, x2: Math.max(x2, x1 + 1), y1: 0, y2: 0 });
  for (const p of points) {
    gradient.append(el("stop", { offset: x2 > x1 ? (x(p.time) - x1) / (x2 - x1) : 0, "stop-color": scaleColor(PERIOD_COLORS, p.period) }));
  }
  plot.append(gradient);
  return `url(#${id})`;
}

// Data from before swell components were fetched has one swell per hour.
const swellsOf = (h) => h.swells ?? (h.height ? [{ height: h.height, period: h.period, direction: h.direction }] : []);

// The two strongest swell components, ranked by power (height² × period), each colored by
// its own period. The stronger is a filled area; the second is a line drawn over it.
function drawSwell(plot, swell, row, times, { start, end, x, rem }) {
  const inWindow = swell.filter((h) => h.time >= start && h.time <= end + 2 * HOUR_MS);
  const highest = Math.max(SWELL_REFERENCE_FT, ...inWindow.flatMap((h) => swellsOf(h).map((s) => s.height)));
  const top = row.top + 2.1 * rem;
  const bottom = row.bottom;
  const y = (v) => bottom - (v / highest) * (bottom - top);
  const ranked = (rank) => inWindow.filter((h) => swellsOf(h)[rank]).map((h) => ({ time: h.time, ...swellsOf(h)[rank] }));

  const first = ranked(0);
  if (first.length) {
    const fill = periodGradient(plot, "swell-first", first, x);
    const x1 = x(first[0].time).toFixed(1);
    const x2 = x(first[first.length - 1].time).toFixed(1);
    const line = first.map((p) => `${x(p.time).toFixed(1)},${y(p.height).toFixed(1)}`).join(" L");
    plot.append(el("path", { d: `M${x1},${bottom} L${line} L${x2},${bottom}Z`, fill }));
  }

  // The second line breaks wherever an hour has only one component.
  const second = ranked(1);
  if (second.length) {
    const stroke = periodGradient(plot, "swell-second", second, x);
    let d = "";
    second.forEach((p, i) => {
      const joined = i > 0 && p.time - second[i - 1].time <= HOUR_MS;
      d += `${joined ? "L" : "M"}${x(p.time).toFixed(1)},${y(p.height).toFixed(1)} `;
    });
    const width = Math.max(2, 0.16 * rem);
    const common = { d, fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" };
    plot.append(el("path", { ...common, stroke: "var(--sky)", "stroke-width": width * 2.2 }));
    plot.append(el("path", { ...common, stroke, "stroke-width": width }));
  }

  // Labels sit above whichever component is taller: the strongest in bold, the second under it.
  for (const t of times.filter((t) => hourOf(t) % 6 === 0)) {
    const [a, b] = swellsOf(nearest(swell, t));
    if (!a) continue;
    const peak = y(Math.max(a.height, b?.height ?? 0));
    const label = (s, y, rank) => {
      const text = el("text", { x: x(t), y, "text-anchor": "middle", class: `swell-label ${rank}` });
      text.append(el("tspan", { class: "height" }, `${round(s.height)}'`), el("tspan", { class: "period" }, ` ${round(s.period)}s`));
      plot.append(text);
    };
    // A second component that rounds to nothing isn't worth a label.
    const second = b && b.height >= 0.5 ? b : null;
    label(a, peak - (second ? 1.1 : 0.35) * rem, "first");
    if (second) label(second, peak - 0.35 * rem, "second");
  }
}

function drawArrows(plot, row, times, { x, rem, spacing }, sample) {
  const labelSpace = 2.1 * rem;
  const available = row.height - labelSpace - 0.4 * rem;
  const longest = Math.min(available, spacing * 0.95);
  const cy = row.top + 0.2 * rem + available / 2;
  for (const t of times) {
    const s = sample(t);
    const length = longest * s.scale;
    plot.append(arrow(x(t), cy, length, s.from, rem, s.color));
    const valueY = row.bottom - labelSpace + 0.95 * rem;
    plot.append(el("text", { x: x(t), y: valueY, "text-anchor": "middle", class: "value", style: `fill: ${s.color}` }, s.value));
    plot.append(el("text", { x: x(t), y: valueY + 0.85 * rem, "text-anchor": "middle", class: "detail" }, s.detail));
  }
}

// Temperature line on top, rain chance as bars underneath, each on its own baseline.
function drawWeather(plot, weather, row, times, { start, end, x, rem, spacing }) {
  const inWindow = weather.filter((h) => h.time >= start && h.time <= end + 2 * HOUR_MS);
  const temps = inWindow.map((h) => h.temp);
  const low = Math.min(...temps);
  const high = Math.max(...temps);
  const rainBottom = row.bottom - 0.3 * rem;
  const rainHeight = row.height * 0.4;
  const tempTop = row.top + 1.3 * rem;
  // Clear of the tallest possible rain bar and its label.
  const tempBottom = rainBottom - rainHeight - 1.1 * rem;
  const y = (v) => (high === low ? (tempTop + tempBottom) / 2 : tempBottom - ((v - low) / (high - low)) * (tempBottom - tempTop));

  plot.append(el("path", {
    d: "M" + inWindow.map((h) => `${x(h.time).toFixed(1)},${y(h.temp).toFixed(1)}`).join(" L"),
    fill: "none", stroke: "var(--ink)", "stroke-width": Math.max(1, 0.07 * rem), "stroke-linejoin": "round",
  }));
  for (const t of times.filter((t) => hourOf(t) % 6 === 0)) {
    const h = nearest(weather, t);
    plot.append(el("circle", { cx: x(t), cy: y(h.temp), r: 0.22 * rem, fill: "var(--ink)" }));
    plot.append(el("text", { x: x(t), y: y(h.temp) - 0.45 * rem, "text-anchor": "middle", class: "value" }, `${round(h.temp)}°`));
  }

  for (const t of times) {
    const block = weather.filter((h) => Math.abs(h.time - t) <= 1.5 * HOUR_MS);
    const chance = Math.max(0, ...block.map((h) => h.rain ?? 0));
    if (chance === 0) continue;
    const barHeight = Math.max(2, (chance / 100) * rainHeight);
    const barWidth = spacing - 2;
    plot.append(el("rect", {
      x: x(t) - barWidth / 2, y: rainBottom - barHeight, width: barWidth, height: barHeight,
      rx: Math.min(4, barWidth / 4), fill: scaleColor(RAIN_COLORS, chance),
    }));
    if (chance >= 10) {
      plot.append(el("text", { x: x(t), y: rainBottom - barHeight - 0.2 * rem, "text-anchor": "middle", class: "rain-text" }, `${chance}%`));
    }
  }
}

let latest = null;

function tick() {
  const now = new Date(siteNow(latest?.timezone ?? "UTC"));
  const hours = now.getUTCHours();
  const minutes = String(now.getUTCMinutes()).padStart(2, "0");
  $("clock").innerHTML = `${hours % 12 || 12}:${minutes}<span>${hours < 12 ? "am" : "pm"}</span>`;
  $("date").textContent = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

// Update the clock right as each minute turns over.
function scheduleTick() {
  tick();
  setTimeout(scheduleTick, 60000 - (Date.now() % 60000) + 50);
}

function draw() {
  if (latest) render(latest);
}

async function refresh() {
  const response = await fetch("data.json", { cache: "no-store" });
  $("empty").hidden = response.ok;
  $("board").hidden = !response.ok;
  if (!response.ok) return;
  latest = await response.json();
  // The clock runs on the location's timezone, which arrives with the data.
  tick();
  draw();
}

refresh();
setInterval(refresh, 60000);
setInterval(loadSatellite, SATELLITE_REFRESH_MS);
takeTurns(false);
scheduleTick();
window.addEventListener("resize", draw);
document.fonts.ready.then(draw);
