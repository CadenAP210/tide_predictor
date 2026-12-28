import { PyRuntime, trackRuntime } from "./shared/runtime.js";
import { debounce, onThemeChange } from "./shared/ui.js";
import { drawOutlook, drawTide, formatHeight } from "./charts.js";
import { initNational, redrawNational, refreshPane, showStation, stationDetail } from "./national.js";
import { isBundled, loadRecent, loadStation, loadWeatherForecast } from "./stations.js";
import { formatters, localMidnight, msToHours, todayIn, zoneFor } from "./time.js";

const MODULES = [
  "__init__.py",
  "astro.py",
  "extrema.py",
  "flood.py",
  "harmonic.py",
  "linalg.py",
  "surge.py",
  "surge_ml.py",
  "timeutil.py",
  "weather.py",
];
const files = [
  ...MODULES.map((name) => ({ url: `../tides/${name}`, path: `tides/${name}` })),
  { url: "./bridge.py", path: "web/bridge.py" },
];

const $ = (id) => document.getElementById(id);
const status = $("runtime");
let onStatus = () => {};
const runtime = new PyRuntime({ files, entry: "web.bridge", onStatus: (text) => onStatus(text) });
onStatus = trackRuntime(runtime, status, "Python ready");
runtime.ready.catch(() => (status.textContent = "Python didn't load. Reload to try again."));

const DAYS_SHOWN = 3;
const OUTLOOK_HOURS = 72;
const KNOT = 0.514444; // m/s
const RECENT_MAX_AGE_MS = 10 * 60 * 1000;
const CALM = { speed: 0, direction: 0, pressure: 1013.25 };

const state = {
  station: null,
  detail: null,
  surgeKind: "rich",
  zone: "America/New_York",
  fmt: formatters("America/New_York"),
  units: "ft",
  date: null,
  fit: null,
  curve: null,
  nowCurve: null,
  hindcast: null,
  surge: null,
  outlook: null,
  recent: null,
  mode: "now",
  list: [],
  sort: "flood",
  pending: null,
};

const signed = (m, units) => {
  const text = formatHeight(m, units);
  return /^−?0(\.0+)? /.test(text) ? text.replace("−", "") : (m >= 0 ? "+" : "") + text;
};

/* ----- loading ----- */

function setLoad(text, error = false) {
  const el = $("load-status");
  el.textContent = text;
  el.dataset.state = error ? "error" : "";
}

function dms(value, pos, neg) {
  const a = Math.abs(Number(value));
  const d = Math.floor(a);
  const m = Math.round((a - d) * 60);
  return `${d}°${String(m).padStart(2, "0")}′ ${value >= 0 ? pos : neg}`;
}

async function selectStation(id) {
  setLoad(isBundled(id) ? "Loading…" : "Fetching from NOAA…");
  markCurrent(id);
  try {
    const bundle = await loadStation(id, (text) => setLoad(`${text}…`));
    setLoad("Fitting the tide…");
    await runtime.ready;
    const fit = await runtime.call("load", { bundle });
    state.station = bundle.station;
    state.zone = zoneFor(bundle.station);
    state.fmt = formatters(state.zone);
    state.date = todayIn(state.zone);
    state.recent = null;
    $("date").value = state.date;
    $("station-name").textContent = bundle.station.name;
    const where = bundle.station.lat ? `   ${dms(bundle.station.lat, "N", "S")}  ${dms(bundle.station.lng, "E", "W")}` : "";
    $("station-meta").textContent = `NOAA ${bundle.station.id}${where}`;
    state.detail = await stationDetail(bundle.station.id);
    showStation(bundle.station.id);
    await applyFit(fit);
    setLoad("");
  } catch (err) {
    showStation(id);
    const offline = /failed to fetch|networkerror|load failed/i.test(err.message);
    setLoad(offline ? "Couldn't download what this page needs. Check your connection and reload." : err.message, true);
  }
}

async function applyFit(fit) {
  state.fit = fit;
  [state.hindcast, state.surge] = await Promise.all([
    runtime.call("hindcast", { stride: 24 }),
    runtime.call("surge_info", {}),
  ]);
  await refreshCurve();
  renderScores();
  await refreshOutlook();
}

async function refreshCurve() {
  const start = localMidnight(state.date, state.zone);
  const now = msToHours(Date.now());
  [state.curve, state.nowCurve] = await Promise.all([
    runtime.call("curve", { start, hours: DAYS_SHOWN * 24, components: 0 }),
    runtime.call("curve", { start: now - 14, hours: 28, components: 0 }),
  ]);
  renderTides();
}

/* ----- the chart and tide table ----- */

function renderNowLine() {
  const c = state.nowCurve;
  const now = msToHours(Date.now());
  const next = c.extrema.find((e) => e.t > now);
  if (!next) {
    $("now-line").textContent = "";
    return;
  }
  const i = Math.round((now - c.start) / c.step);
  const here = c.height[Math.min(Math.max(i, 0), c.height.length - 1)];
  const { fmt, units } = state;
  const verb = next.type === "H" ? "Rising" : "Falling";
  const kind = next.type === "H" ? "High" : "Low";
  $("now-line").innerHTML =
    `Tide alone: ${verb.toLowerCase()}, <span class="num">${formatHeight(here, units)}</span> now, ` +
    `${kind.toLowerCase()} at ${fmt.time(next.t)}, <span class="num">${formatHeight(next.h, units)}</span>`;
}

function renderTides() {
  const { curve, fmt, units } = state;
  drawTide($("tide-chart"), curve, {
    units,
    fmt,
    zone: state.zone,
    now: msToHours(Date.now()),
    levels: state.surge?.flood_levels,
  });
  renderNowLine();

  const rows = [];
  let lastDay = "";
  for (const e of curve.extrema) {
    const day = fmt.day(e.t);
    const first = day !== lastDay;
    lastDay = day;
    rows.push(
      `<tr${first ? ' class="is-day-start"' : ""}><td class="day">${first ? day : ""}</td>` +
        `<td class="num">${fmt.time(e.t)}</td>` +
        `<td class="kind-${e.type}">${e.type === "H" ? "High" : "Low"}</td>` +
        `<td class="num height">${formatHeight(e.h, units)}</td></tr>`,
    );
  }
  $("tide-rows").innerHTML =
    rows.join("") || '<tr><td colspan="4" class="placeholder">No highs or lows in these days.</td></tr>';
  const minor = state.surge?.flood_levels?.minor;
  $("tides-note").textContent =
    `Heights above MLLW, times in ${fmt.zone(curve.start)}.` +
    (minor !== undefined ? ` Dashed line: flood stage, ${formatHeight(minor, units)}.` : "");
  const summary = curve.extrema.map((e) => `${e.type === "H" ? "high" : "low"} ${fmt.day(e.t)} ${fmt.time(e.t)}`);
  $("tide-chart").setAttribute("aria-label", `Predicted water level. ${summary.join(", ")}.`);
}

/* ----- will it flood? ----- */

const STAGE_TEXT = {
  none: "Below flood stage",
  near: "Close to flood stage",
  minor: "Minor flooding",
  moderate: "Moderate flooding",
  major: "Major flooding",
  unknown: "No flood stages",
};
const STAGE_RANK = { unknown: -1, none: 0, near: 1, minor: 2, moderate: 3, major: 4 };

const COMPASS_SHORT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

function compass(deg) {
  const names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  return names[Math.round(deg / 45) % 8];
}

function whatIfConditions() {
  const knots = Number($("wind-speed").value);
  const dir = Number($("wind-dir").value);
  const pressure = Number($("pressure").value);
  const running = Number($("anomaly").value) / 100;
  $("wind-speed-out").textContent = `${knots} kt`;
  $("wind-dir-out").textContent = `${COMPASS_SHORT[Math.round(dir / 45) % 8]} ${dir}°`;
  $("pressure-out").textContent = `${pressure} hPa`;
  $("anomaly-out").textContent = running === 0 ? "on the tide" : signed(running, state.units);
  const max = state.surge?.max_training_wind;
  const beyond = max && knots * KNOT > max;
  const note = $("whatif-note");
  note.classList.toggle("is-beyond", Boolean(beyond));
  note.textContent = beyond
    ? `Stronger than any wind this gauge has on record (${Math.round(max / KNOT)} kt), so treat this as a guess. Hurricane surge depends on the storm's track, which this can't see.`
    : "The wind starts now and keeps blowing. Water keeps piling up for about three days.";
  return { speed: knots * KNOT, direction: dir, pressure, anomaly: running };
}

async function getRecent() {
  const id = state.station.id;
  if (state.recent && state.recent.id === id && Date.now() - state.recent.at < RECENT_MAX_AGE_MS) return state.recent;
  try {
    const data = await loadRecent(id);
    state.recent = { id, at: Date.now(), ...data };
  } catch (err) {
    state.recent = { id, at: Date.now(), error: err.message };
  }
  return state.recent;
}

let nationalReady = Promise.resolve();

async function refreshOutlook() {
  if (!state.fit) return;
  await nationalReady;
  const start = Math.floor(msToHours(Date.now()));
  let call;
  let note = "";
  if (state.mode === "whatif") {
    call = { start, hours: OUTLOOK_HOURS, ...whatIfConditions(), use_recent: false };
  } else if (state.detail?.surge?.[`${state.surgeKind}_coefficients`]) {
    $("alert").dataset.level = "loading";
    $("alert-head").textContent = "Checking the gauge and the weather forecast…";
    const [recent, weather] = await Promise.all([
      getRecent(),
      loadWeatherForecast(state.station.lat, state.station.lng).catch((err) => ({ error: err.message })),
    ]);
    if (!recent.error && !weather.error) {
      state.outlook = await runtime.call("forecast_outlook", {
        start,
        hours: OUTLOOK_HOURS,
        weather,
        coefficients: state.detail.surge[`${state.surgeKind}_coefficients`],
        kind: state.surgeKind,
        gauge: recent.level,
      });
      const o = state.outlook;
      const { fmt, units } = state;
      const s = o.strongest;
      $("now-note").textContent =
        `Gauge read ${formatHeight(recent.level.heights.at(-1), units)} at ${fmt.time(recent.level.hours.at(-1))}, ` +
        `running ${signed(o.bias, units)} off the prediction over the last day. ` +
        (s
          ? `Strongest forecast wind ${Math.round(s.speed / KNOT)} kt from the ${compass(s.direction)}, ${fmt.weekday(s.t)} ${fmt.time(s.t)}. Lowest pressure ${o.lowest_pressure?.toFixed(0)} hPa. `
          : "") +
        "Weather from Open-Meteo.";
      renderOutlook();
      return;
    }
    note = `${recent.error ?? weather.error} Using today's conditions instead. `;
  }
  if (state.mode !== "whatif" && !call) {
    $("alert-head").textContent = "Checking the gauge…";
    const recent = await getRecent();
    if (recent.error) {
      call = { start, hours: OUTLOOK_HOURS, ...CALM, anomaly: 0, use_recent: false };
      note = `No live gauge reading (${recent.error}). Showing the tide with calm weather.`;
    } else {
      const now = await runtime.call("nowcast", {
        hours: recent.level.hours,
        heights: recent.level.heights,
        wind: state.surge?.available ? recent.weather : null,
      });
      const weather = now.speed !== undefined;
      call = {
        start,
        hours: OUTLOOK_HOURS,
        speed: weather ? now.speed : 0,
        direction: weather ? now.direction : 0,
        pressure: weather ? now.pressure : CALM.pressure,
        anomaly: now.anomaly,
        use_recent: weather,
      };
      const { fmt, units } = state;
      note +=
        `Gauge read ${formatHeight(now.latest.h, units)} at ${fmt.time(now.latest.t)}, ` +
        `running ${signed(now.anomaly, units)} off the prediction over the last day. ` +
        (weather
          ? `Wind ${Math.round(now.speed / KNOT)} kt from the ${compass(now.direction)}, ${now.pressure.toFixed(0)} hPa, assumed to hold.`
          : state.surge?.available
            ? "The wind sensor isn't reporting, so weather is left out."
            : "This gauge has no wind sensor, so weather is left out.");
    }
  }
  $("now-note").textContent = note;
  state.outlook = await runtime.call("outlook", call);
  renderOutlook();
}

function renderOutlook() {
  const o = state.outlook;
  if (!o) return;
  const { fmt, units } = state;
  drawOutlook($("outlook-chart"), o, { units, fmt, zone: state.zone });

  $("outlook-rows").innerHTML = o.highs
    .map((h) => {
      const cls = STAGE_RANK[h.level] >= STAGE_RANK.minor ? "is-flood" : h.level === "near" ? "is-near" : "";
      return (
        `<tr class="${cls}" title="${STAGE_TEXT[h.level]}"><td>${fmt.weekday(h.t)} <span class="num">${fmt.time(h.t)}</span></td>` +
        `<td class="num">${formatHeight(h.tide, units)}</td>` +
        `<td class="num">${signed(h.anomaly, units)}</td>` +
        `<td class="num">${signed(h.surge, units)}</td>` +
        `<td class="num total">${formatHeight(h.height, units)}</td></tr>`
      );
    })
    .join("");

  const alert = $("alert");
  if (!o.levels) {
    alert.dataset.level = "unknown";
    $("alert-head").textContent = "No flood stage for this gauge";
    $("alert-body").textContent = "NOAA doesn't publish one here. The chart still shows the expected water.";
    return;
  }
  const worst = o.highs.reduce((a, b) => (STAGE_RANK[b.level] > STAGE_RANK[a.level] ? b : a), o.highs[0]);
  const top = o.highs.reduce((a, b) => (b.height > a.height ? b : a), o.highs[0]);
  const flooding = STAGE_RANK[worst.level] >= STAGE_RANK.minor;
  const shown = top;
  alert.dataset.level = worst.level;
  const when = `${fmt.weekday(shown.t)} ${fmt.time(shown.t)}`;
  // Name the first high tide that reaches the worst stage; the details describe the highest one.
  $("alert-head").textContent = flooding
    ? `${STAGE_TEXT[worst.level]} ${fmt.weekday(worst.t)} ${fmt.time(worst.t)}`
    : worst.level === "near"
      ? `Close to flooding ${when}`
      : "No flooding expected";
  const gap = o.levels.minor - shown.height;
  $("alert-body").textContent =
    `Peak ${formatHeight(shown.height, units)} ${when}, ` +
    (gap > 0 ? `${formatHeight(gap, units)} below` : `${formatHeight(-gap, units)} above`) +
    ` flood stage (${formatHeight(o.levels.minor, units)}).`;
  $("outlook-chart").setAttribute(
    "aria-label",
    `Water level outlook for three days. ${$("alert-head").textContent} ${$("alert-body").textContent}`,
  );
}

const SCHEMES = [
  ["tide", "Tide alone"],
  ["weather", "Tide + weather"],
  ["anomaly", "Tide + recent offset"],
  ["anomaly_weather", "Tide + offset + weather"],
];

function renderScores() {
  const s = state.surge;
  const table = $("score-table");
  if (!s?.scores) {
    table.tBodies[0].innerHTML =
      '<tr><td colspan="4" class="placeholder">No flood stage here, so nothing to score.</td></tr>';
    $("physics").textContent = "";
    return;
  }
  const days = s.flood_days;
  const scale = Math.max(1, days);
  table.tBodies[0].innerHTML = SCHEMES.filter(([key]) => s.scores[key])
    .map(([key, label]) => {
      const r = s.scores[key];
      const bar = (n, cls) => `<span class="bar ${cls}" style="width:${(n / scale) * 90}px" aria-hidden="true"></span>`;
      return (
        `<tr${key === "anomaly_weather" ? ' class="is-best"' : ""}><th scope="row">${label}</th>` +
        `<td class="num">${bar(r.hits, "")}${r.hits} of ${days}</td>` +
        `<td class="num">${bar(r.misses, "bar--miss")}${r.misses}</td>` +
        `<td class="num">${bar(r.false_alarms, "bar--false")}${r.false_alarms}</td></tr>`
      );
    })
    .join("");
  const year = new Date(state.hindcast.start * 3_600_000).getUTCFullYear();
  $("score-title").textContent = `This gauge in ${year}`;
  $("physics").textContent = s.available
    ? `${days} flood days in ${year}, a year the model never saw. Wind and pressure explain ` +
      `${Math.round(s.test_explained * 100)}% of what the tide misses here ` +
      `(${(s.test_rms_before * 100).toFixed(1)} → ${(s.test_rms_after * 100).toFixed(1)} cm RMS). ` +
      `Pressure response ${s.inverse_barometer_cm_per_hpa.toFixed(2).replace("-", "−")} cm per hPa; physics says −0.99.`
    : `${days} flood days in ${year}. No wind or pressure record here, so only the tide and offset rows are scored.`;
}

/* ----- controls ----- */

function redrawAll() {
  if (!state.curve) return;
  renderTides();
  renderScores();
  renderOutlook();
}

/* ----- gauge list ----- */

function renderList() {
  const q = $("station-search").value.trim().toLowerCase();
  const rows = state.list
    .filter((s) => !q || `${s.name} ${s.state} ${s.id}`.toLowerCase().includes(q))
    .sort((a, b) =>
      state.sort === "name"
        ? a.name.localeCompare(b.name)
        : (b.flood_days_recent ?? -1) - (a.flood_days_recent ?? -1) || a.name.localeCompare(b.name),
    );
  const current = state.pending;
  $("station-list").innerHTML = rows.length
    ? rows
        .map((s) => {
          const fd = s.flood_days_recent;
          const st = s.state && s.state.length <= 3 ? s.state : "";
          const fdText = fd === undefined || fd === null ? "–" : fd.toFixed(fd < 10 ? 1 : 0);
          return (
            `<li><button type="button" data-id="${s.id}" aria-current="${s.id === current}">` +
            `<span class="nm">${s.name}</span><span class="st">${st}</span>` +
            `<span class="fd${fd >= 10 ? " is-high" : ""}">${fdText}</span></button></li>`
          );
        })
        .join("")
    : `<li class="empty">No gauge matches “${q}”. Try a NOAA ID below.</li>`;
}

function markCurrent(id) {
  state.pending = id;
  for (const b of $("station-list").querySelectorAll("button[aria-current]")) {
    b.setAttribute("aria-current", String(b.dataset.id === id));
  }
}

$("station-search").addEventListener("input", renderList);
$("station-list").addEventListener("click", (e) => {
  const id = e.target.closest("button[data-id]")?.dataset.id;
  if (id) selectStation(id);
});
for (const b of document.querySelectorAll(".sort")) {
  b.addEventListener("click", () => {
    state.sort = b.dataset.sort;
    for (const x of document.querySelectorAll(".sort")) x.setAttribute("aria-pressed", String(x === b));
    renderList();
  });
}
$("other").addEventListener("submit", (e) => {
  e.preventDefault();
  const id = $("other-id").value.trim();
  if (/^\d{7}$/.test(id)) selectStation(id);
  else setLoad("NOAA station IDs are seven digits, like 8443970.", true);
});

/* ----- tabs ----- */

const tabs = [...document.querySelectorAll('[role="tab"]')];
function showTab(tab) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !on;
  }
  const pane = tab.getAttribute("aria-controls");
  if (pane === "pane-tides") requestAnimationFrame(() => state.curve && renderTides());
  else refreshPane(pane);
}
for (const t of tabs) {
  t.addEventListener("click", () => showTab(t));
  t.addEventListener("keydown", (e) => {
    const i = tabs.indexOf(t);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    showTab(next);
  });
}

$("date").addEventListener("change", async (e) => {
  if (!e.target.value || !state.fit) return;
  state.date = e.target.value;
  await refreshCurve();
});

$("units").addEventListener("change", (e) => {
  state.units = e.target.value;
  if (state.mode === "whatif") whatIfConditions();
  redrawAll();
  redrawNational();
});

$("mode").addEventListener("change", (e) => {
  state.mode = e.target.value;
  $("whatif").hidden = state.mode !== "whatif";
  $("now-note").hidden = state.mode === "whatif";
  if (state.mode === "whatif") whatIfConditions();
  refreshOutlook();
});

const outlookSoon = debounce(refreshOutlook, 60);
$("whatif").addEventListener("input", () => {
  whatIfConditions();
  outlookSoon();
});

window.addEventListener("resize", debounce(redrawAll, 120));
onThemeChange(() => requestAnimationFrame(redrawAll));
// Fonts change text widths on the canvases; redraw once they arrive.
document.fonts?.ready.then(() => requestAnimationFrame(redrawAll));

nationalReady = initNational({ units: () => state.units, onPick: (id) => selectStation(id) }).then((data) => {
  if (!data) return;
  // The live forecast uses whichever weather model scored better one day ahead across the country.
  const f1 = data.surge?.forecast?.["1"];
  if (f1?.linear?.csi > f1?.rich?.csi) state.surgeKind = "linear";
  state.list = data.stations;
  renderList();
});

selectStation("8724580");
