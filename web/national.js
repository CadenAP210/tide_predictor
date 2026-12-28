/* The national view: a map of every analysed gauge, a sortable table, and the per-station
 * sea-level, flood-day and forecast-skill panels. All numbers come from scripts/national.py
 * (web/data/national.json and web/data/stations/<id>.json); nothing here is computed live. */

const GEO = "https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm";
const TOPO = "https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm";
const ATLAS = "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json";
const SVGNS = "http://www.w3.org/2000/svg";

const $ = (id) => document.getElementById(id);
const nat = { data: null, byId: new Map(), metric: "flood", selected: null, sort: { key: "flood_days_recent", dir: -1 } };
let opts = { units: () => "ft", onPick: () => {} };
const detailCache = new Map();

/* ---------- formatting ---------- */

const minus = (s) => s.replace("-", "−");
const fmtNum = (v, d = 1) => (v === null || v === undefined ? "–" : minus(Number(v).toFixed(d)));
function lenUnits() {
  return opts.units() === "ft" ? { scale: 3.28084, label: "ft", d: 2, small: { scale: 39.3701, label: "in", d: 1 } } : { scale: 100, label: "cm", d: 0, small: { scale: 1000, label: "mm", d: 1 } };
}
function fmtLen(m, digits) {
  if (m === null || m === undefined) return "–";
  const u = lenUnits();
  return `${minus((m * u.scale).toFixed(digits ?? u.d))} ${u.label}`;
}
function fmtRate(mmYr) {
  if (mmYr === null || mmYr === undefined) return "–";
  if (opts.units() === "ft") return `${minus((mmYr * 0.393701).toFixed(2))} in/decade`;
  return `${minus(mmYr.toFixed(1))} mm/yr`;
}
function fmtRateShort(mmYr) {
  if (mmYr === null || mmYr === undefined) return "–";
  return opts.units() === "ft" ? minus((mmYr * 0.393701).toFixed(2)) : minus(mmYr.toFixed(1));
}
const rateUnit = () => (opts.units() === "ft" ? "in/decade" : "mm/yr");
const place = (s) => `${s.name}${s.state && s.state.length <= 3 ? `, ${s.state}` : ""}`;
const median = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : 0.5 * (v[m - 1] + v[m]);
};

/* ---------- colour ---------- */

// Sequential: one blue hue, dark (little) to light (much) on the dark page.
const SEQ = ["#17324a", "#1d4f77", "#2f74a6", "#5a9fd1", "#94c8ef", "#d4ecfd"];
// Diverging for the trend: falling sea in teal, rising in amber, grey at zero.
const DIV = ["#2a9d8f", "#6dbfb3", "#5b6470", "#e7b25a", "#f08a3c", "#e4572e"];

function ramp(colors, t) {
  const x = Math.min(Math.max(t, 0), 1) * (colors.length - 1);
  const i = Math.min(Math.floor(x), colors.length - 2);
  const f = x - i;
  const a = colors[i].match(/\w\w/g).map((h) => parseInt(h, 16));
  const b = colors[i + 1].match(/\w\w/g).map((h) => parseInt(h, 16));
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(",")})`;
}

const METRICS = {
  flood: {
    label: "Flood days a year, 2016–2025",
    value: (s) => s.flood_days_recent,
    color: (v) => ramp(SEQ, Math.log1p(v) / Math.log1p(60)),
    ticks: [0, 2, 10, 30, 60],
    pos: (v) => Math.log1p(v) / Math.log1p(60),
    colors: SEQ,
    text: (v) => `${fmtNum(v, 1)} days a year`,
  },
  outlook: {
    label: "Flood days a year in 2050 if the rise keeps speeding up",
    value: (s) => s.outlook_2050_quadratic,
    color: (v) => ramp(SEQ, Math.log1p(v) / Math.log1p(250)),
    ticks: [0, 5, 25, 100, 250],
    pos: (v) => Math.log1p(v) / Math.log1p(250),
    colors: SEQ,
    text: (v) => `${fmtNum(v, 0)} days a year in 2050`,
  },
  trend: {
    label: () => `Sea-level trend (${rateUnit()})`,
    value: (s) => s.trend_mm_yr,
    color: (v) => ramp(DIV, (v + 10) / 20),
    ticks: [-10, -5, 0, 5, 10],
    pos: (v) => (v + 10) / 20,
    colors: DIV,
    tickText: (v) => fmtRateShort(v),
    text: (v) => fmtRate(v),
  },
  fit: {
    label: () => `Tide prediction error in 2025 (${lenUnits().label === "ft" ? "in" : "cm"} RMS)`,
    value: (s) => s.test_rms,
    color: (v) => ramp(SEQ, Math.sqrt(v / 0.3)),
    ticks: [0.02, 0.05, 0.1, 0.2, 0.3],
    pos: (v) => Math.sqrt(v / 0.3),
    colors: SEQ,
    tickText: (v) => (opts.units() === "ft" ? (v * 39.37).toFixed(1) : (v * 100).toFixed(0)),
    text: (v) => `${fmtLen(v, opts.units() === "ft" ? 2 : 1)} RMS`,
  },
  surge: {
    label: "Share of the tide's error the weather model removes",
    value: (s) => (s.surge_rich_rms && s.surge_none_rms ? 1 - s.surge_rich_rms / s.surge_none_rms : null),
    color: (v) => ramp(SEQ, v / 0.6),
    ticks: [0, 0.15, 0.3, 0.45, 0.6],
    pos: (v) => v / 0.6,
    colors: SEQ,
    tickText: (v) => `${Math.round(v * 100)}%`,
    text: (v) => `${Math.round(v * 100)}% of the error removed`,
  },
};
const metricLabel = (m) => (typeof m.label === "function" ? m.label() : m.label);

/* ---------- map ---------- */

let geo = null;

async function loadGeo() {
  const [d3, topo, atlas] = await Promise.all([import(GEO), import(TOPO), fetch(ATLAS).then((r) => r.json())]);
  const states = topo.feature(atlas, atlas.objects.states);
  return { d3, states };
}

function projectionFor(width, height) {
  const { d3, states } = geo;
  const lower = { type: "FeatureCollection", features: states.features.filter((f) => !["72", "78"].includes(f.id)) };
  const main = d3.geoAlbersUsa().fitExtent([[4, 4], [width - 4, height - 4]], lower);
  // Puerto Rico and the US Virgin Islands in an inset at the lower right.
  const box = { type: "Feature", geometry: { type: "Polygon", coordinates: [[[-67.4, 17.6], [-64.4, 17.6], [-64.4, 18.7], [-67.4, 18.7], [-67.4, 17.6]]] } };
  const iw = width * 0.13;
  const ih = iw * 0.42;
  const iy = height - ih - 8; // the bottom-right corner, east of the Florida Keys
  const inset = d3.geoMercator().fitExtent([[width - iw - 8, iy], [width - 8, iy + ih]], box);
  const project = ([lng, lat]) => {
    if (lat > 17 && lat < 19.2 && lng > -68 && lng < -64) return inset([lng, lat]);
    return main([lng, lat]);
  };
  return { main, inset, project, insetBox: [width - iw - 8, iy, iw, ih] };
}

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

function drawMap() {
  const host = $("map");
  if (!geo || !nat.data) return;
  const width = host.clientWidth || 800;
  const height = Math.round(width * 0.6);
  const { d3, states } = geo;
  const proj = projectionFor(width, height);
  const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, width, height, class: "map-svg" });
  const path = d3.geoPath(proj.main);
  const land = el("g", { class: "land" }, svg);
  for (const f of states.features) {
    if (["72", "78"].includes(f.id)) continue;
    const d = path(f);
    if (d) el("path", { d }, land);
  }
  const ipath = d3.geoPath(proj.inset);
  for (const f of states.features.filter((x) => ["72", "78"].includes(x.id))) el("path", { d: ipath(f) }, land);
  const [bx, by, bw, bh] = proj.insetBox;
  el("rect", { x: bx, y: by, width: bw, height: bh, class: "inset-frame" }, svg);

  const metric = METRICS[nat.metric];
  const dots = el("g", { class: "dots" }, svg);
  const offMap = [];
  const placed = [];
  for (const s of nat.data.stations) {
    const xy = proj.project([s.lng, s.lat]);
    if (!xy) {
      offMap.push(s);
      continue;
    }
    placed.push([s, xy]);
  }
  // Draw low values first so the stations that matter sit on top.
  placed.sort((a, b) => (metric.value(a[0]) ?? -Infinity) - (metric.value(b[0]) ?? -Infinity));
  for (const [s, [x, y]] of placed) {
    const v = metric.value(s);
    const c = el("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 5, class: v === null || v === undefined ? "dot dot--none" : "dot" }, dots);
    if (v !== null && v !== undefined) c.setAttribute("fill", metric.color(v));
    c.dataset.id = s.id;
    if (s.id === nat.selected) c.classList.add("is-selected");
  }
  host.replaceChildren(svg);
  host.setAttribute("aria-label", `Map of ${placed.length} NOAA tide gauges coloured by ${metricLabel(metric).toLowerCase()}. The table below lists every gauge.`);
  const sel = dots.querySelector(".is-selected");
  if (sel) dots.appendChild(sel);

  const tip = $("map-tip");
  const show = (evt) => {
    const id = evt.target?.dataset?.id;
    if (!id) {
      tip.hidden = true;
      return;
    }
    const s = nat.byId.get(id);
    const v = metric.value(s);
    tip.innerHTML = `<strong>${place(s)}</strong><span>${v === null || v === undefined ? "No value for this measure" : metric.text(v)}</span>`;
    tip.hidden = false;
    const box = host.getBoundingClientRect();
    const x = evt.clientX - box.left;
    const y = evt.clientY - box.top;
    tip.style.left = `${Math.min(x + 14, box.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${Math.max(y - tip.offsetHeight - 10, 4)}px`;
  };
  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerleave", () => (tip.hidden = true));
  svg.addEventListener("click", (evt) => {
    const id = evt.target?.dataset?.id;
    if (id) pick(id, true);
  });

  drawLegend(metric);
  const away = offMap.map(place);
  $("map-note").textContent = away.length
    ? `Grey: no data for this measure. Off the map (listed below): ${away.join(", ")}.`
    : "Grey: no data for this measure.";
}

function drawLegend(metric) {
  const host = $("map-legend");
  const stops = metric.colors.map((c, i) => `${c} ${(i / (metric.colors.length - 1)) * 100}%`).join(", ");
  const ticks = metric.ticks
    .map((v) => `<span style="left:${(metric.pos(v) * 100).toFixed(1)}%">${metric.tickText ? metric.tickText(v) : v}</span>`)
    .join("");
  host.innerHTML = `<span class="legend-title">${metricLabel(metric)}</span><span class="legend-ramp" style="background:linear-gradient(90deg, ${stops})"></span><span class="legend-ticks">${ticks}</span>`;
}

/* ---------- national summary ---------- */

function renderLede() {
  const st = nat.data.stations;
  const recent = median(st.map((s) => s.flood_days_recent));
  const early = median(st.filter((s) => s.flood_days_recent !== undefined).map((s) => s.flood_days_1950s_60s));
  $("national-lede").textContent =
    `${st.length} gauges. The typical one floods ${fmtNum(recent, 0)} days a year now, up from ${fmtNum(early, 0)} in the 1950s and '60s.`;
}

/* ---------- table ---------- */

const COLUMNS = [
  { key: "name", label: "Gauge", text: (s) => place(s), sort: (s) => s.name },
  { key: "test_rms", label: "Tide error", num: true, text: (s) => fmtLen(s.test_rms, opts.units() === "ft" ? 2 : 1) },
  { key: "noaa_rms", label: "NOAA error", num: true, text: (s) => fmtLen(s.noaa_rms, opts.units() === "ft" ? 2 : 1) },
  { key: "trend_mm_yr", label: "Sea level", num: true, text: (s) => fmtRate(s.trend_mm_yr) },
  { key: "flood_days_recent", label: "Flood days/yr", num: true, text: (s) => fmtNum(s.flood_days_recent, 1) },
  { key: "outlook_2050_quadratic", label: "In 2050", num: true, text: (s) => fmtNum(s.outlook_2050_quadratic, 0) },
];

function renderTable() {
  const table = $("national-table");
  const { key, dir } = nat.sort;
  const col = COLUMNS.find((c) => c.key === key);
  const val = col.sort ?? ((s) => s[key]);
  const rows = nat.data.stations
    .slice()
    .sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x === undefined || x === null) return 1;
      if (y === undefined || y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  table.tHead.innerHTML =
    "<tr>" +
    COLUMNS.map((c) => {
      const aria = c.key === key ? (dir > 0 ? "ascending" : "descending") : "none";
      return `<th scope="col" class="${c.num ? "num" : ""}" aria-sort="${aria}"><button type="button" data-key="${c.key}">${c.label}</button></th>`;
    }).join("") +
    "</tr>";
  table.tBodies[0].innerHTML = rows
    .map(
      (s) =>
        `<tr data-id="${s.id}" class="${s.id === nat.selected ? "is-selected" : ""}"><td><button type="button" class="link" data-id="${s.id}">${place(s)}</button></td>` +
        COLUMNS.slice(1).map((c) => `<td class="num">${c.text(s)}</td>`).join("") +
        "</tr>",
    )
    .join("");
}

/* ---------- the picked station ---------- */

function renderPick(s) {
  const rows = [
    ["Flood days a year", s.flood_days_recent !== undefined ? `${fmtNum(s.flood_days_recent, 1)} (2016–25)` : "–"],
    ["In 2050", s.outlook_2050_quadratic !== undefined ? `${fmtNum(s.outlook_2050_linear, 0)}–${fmtNum(s.outlook_2050_quadratic, 0)} a year` : "–"],
    ["Sea level", s.trend_mm_yr !== undefined ? `${fmtRate(s.trend_mm_yr)} since ${s.record_from}` : "Record too short"],
    ["Flood stage", s.minor !== undefined ? `${fmtLen(s.minor, 2)} above MLLW` : "None published"],
    ["Tide error 2025", s.noaa_rms ? `${fmtLen(s.test_rms, 2)} (NOAA ${fmtLen(s.noaa_rms, 2)})` : fmtLen(s.test_rms, 2)],
  ];
  $("pick").innerHTML =
    `<h3>${place(s)}</h3>` +
    `<dl class="pick-list">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` +
    `<button type="button" class="button" data-open>Show forecast</button>`;
  $("pick").querySelector("[data-open]").addEventListener("click", () => {
    $("main").scrollTo({ top: 0, behavior: "smooth" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

async function detail(id) {
  if (!detailCache.has(id)) {
    detailCache.set(
      id,
      fetch(`./data/stations/${id}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    );
  }
  return detailCache.get(id);
}

export async function stationDetail(id) {
  return detail(id);
}

function pick(id, fromMap = false) {
  if (!nat.byId.has(id)) return;
  nat.selected = id;
  renderPick(nat.byId.get(id));
  for (const c of document.querySelectorAll("#map .dot.is-selected")) c.classList.remove("is-selected");
  const dot = document.querySelector(`#map .dot[data-id="${id}"]`);
  if (dot) {
    dot.classList.add("is-selected");
    dot.parentNode.appendChild(dot);
  }
  for (const r of document.querySelectorAll("#national-table tr.is-selected")) r.classList.remove("is-selected");
  document.querySelector(`#national-table tr[data-id="${id}"]`)?.classList.add("is-selected");
  if (fromMap) opts.onPick(id);
}

/** Called by main.js whenever a station loads, however it was chosen. */
export async function showStation(id) {
  if (nat.byId.has(id) && nat.selected !== id) pick(id);
  const d = await detail(id);
  renderHistory(d, nat.byId.get(id));
  renderSkill(d);
}

/* ---------- small SVG chart kit ---------- */

function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function chart(host, { height = 260, x0, x1, y0, y1, yTicks, yFmt, xTicks, xFmt = (v) => v, left = 52 }) {
  const width = Math.max(host.clientWidth, 280);
  const m = { l: left, r: 14, t: 12, b: 28 };
  const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, width, height, class: "hchart" });
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (width - m.l - m.r);
  const Y = (v) => height - m.b - ((v - y0) / (y1 - y0)) * (height - m.t - m.b);
  const grid = el("g", { class: "grid" }, svg);
  for (const v of yTicks ?? niceTicks(y0, y1)) {
    el("line", { x1: m.l, x2: width - m.r, y1: Y(v), y2: Y(v) }, grid);
    const t = el("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end" }, grid);
    t.textContent = yFmt ? yFmt(v) : v;
  }
  for (const v of xTicks ?? niceTicks(x0, x1, 6)) {
    const t = el("text", { x: X(v), y: height - 8, "text-anchor": "middle" }, grid);
    t.textContent = xFmt(v);
  }
  el("line", { x1: m.l, x2: width - m.r, y1: height - m.b, y2: height - m.b, class: "axis" }, svg);
  return { svg, X, Y, width, height, m };
}

function linePath(xs, ys, X, Y) {
  let d = "";
  let pen = false;
  xs.forEach((x, i) => {
    const y = ys[i];
    if (y === null || y === undefined || !Number.isFinite(y)) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${X(x).toFixed(1)},${Y(y).toFixed(1)}`;
    pen = true;
  });
  return d;
}

function addTip(host, svg, X, xs, describe, x0, x1) {
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.hidden = true;
  host.appendChild(tip);
  const guide = el("line", { class: "crosshair", y1: 8, y2: svg.viewBox.baseVal.height - 28 }, svg);
  guide.style.display = "none";
  svg.addEventListener("pointermove", (evt) => {
    const box = svg.getBoundingClientRect();
    const px = ((evt.clientX - box.left) / box.width) * svg.viewBox.baseVal.width;
    let best = 0;
    let gap = Infinity;
    xs.forEach((x, i) => {
      const g = Math.abs(X(x) - px);
      if (g < gap) {
        gap = g;
        best = i;
      }
    });
    const html = describe(best);
    if (!html) return;
    guide.style.display = "";
    guide.setAttribute("x1", X(xs[best]));
    guide.setAttribute("x2", X(xs[best]));
    tip.innerHTML = html;
    tip.hidden = false;
    const hb = host.getBoundingClientRect();
    const left = X(xs[best]) * (box.width / svg.viewBox.baseVal.width) + (box.left - hb.left);
    tip.style.left = `${Math.min(Math.max(left + 12, 0), hb.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${box.top - hb.top + 6}px`;
  });
  svg.addEventListener("pointerleave", () => {
    tip.hidden = true;
    guide.style.display = "none";
  });
}

function legendRow(items) {
  return `<div class="legend">${items.map(([cls, text]) => `<span class="key ${cls}">${text}</span>`).join("")}</div>`;
}

/* ---------- sea level and flood history ---------- */

function renderHistory(d, s) {
  const host = $("history");
  if (!d || !d.summary) {
    host.innerHTML = `<p class="placeholder">No long record for this gauge. It isn't in the national analysis.</p>`;
    return;
  }
  const parts = [];
  const sum = d.summary;
  const panel = (title, body, extra = "", small = false) =>
    `<section class="panel${small ? " panel--small" : ""}"><header class="panel-head"><h3>${title}</h3></header>${body}${extra}</section>`;
  if (d.annual_msl) {
    const t = d.trend;
    const noaa = sum.noaa_trend_mm_yr ?? s?.noaa_trend_mm_yr;
    const accel = t.accel > 2 * t.accel_err ? "speeding up" : t.accel < -2 * t.accel_err ? "slowing" : "steady";
    parts.push(
      panel(
        "Sea level",
        `<p>${t.rate >= 0 ? "Rising" : "Falling"} <span class="stat">${fmtRate(Math.abs(t.rate))}</span> ± ${fmtRate(t.rate_err).replace(/ .*/, "")} since ${Math.floor(t.first_year)}, ${accel}.` +
          (noaa !== undefined && noaa !== null ? ` NOAA: ${fmtRate(noaa)}.` : "") +
          (sum.trend_note ? ` Fitted from ${Math.floor(t.first_year)} because of a break in the record.` : "") +
          `</p>`,
        legendRow([["key--msl", "Yearly mean"], ["key--lin", "Trend"], ["key--quad", "Speeding up"]]) + `<div class="hchart-host" id="msl-chart"></div>`,
      ),
    );
  } else {
    parts.push(panel("Sea level", `<p>Under 30 years of record, too short for a trend.</p>`));
  }
  if (d.decomposition) {
    const rows = d.decomposition.years;
    const recent = rows.filter((r) => r.year >= 2016);
    const sum10 = (k) => recent.reduce((a, r) => a + r[k], 0);
    const share = sum10("flood") ? Math.round((100 * sum10("sunny")) / sum10("flood")) : 0;
    parts.push(
      panel(
        "Flood days",
        `<p>` +
          (sum10("flood")
            ? `<span class="stat">${sum10("flood")}</span> since 2016, ${share}% on calm days. At ${d.decomposition.reference_year} sea level: <span class="stat">${sum10("no_rise")}</span>.`
            : "No floods since 2016.") +
          ` Flood stage ${fmtLen(d.decomposition.threshold, 2)}.</p>`,
        legendRow([["key--sunny", "Calm day"], ["key--storm", "Storm"], ["key--norise", `At ${d.decomposition.reference_year} sea level`]]) +
          `<div class="hchart-host" id="flood-chart"></div>`,
      ),
    );
  }
  if (d.outlook?.years) {
    const i = d.outlook.years.indexOf(2050);
    parts.push(
      panel(
        "Flood days ahead",
        `<p>In 2050: <span class="stat">${fmtNum(d.outlook.linear[i], 0)}</span> a year on the trend, <span class="stat">${fmtNum(d.outlook.quadratic[i], 0)}</span> if the rise keeps speeding up. Not a climate projection, just the fit carried forward.</p>`,
        legendRow([["key--lin", "Trend"], ["key--quad", "Speeding up"]]) + `<div class="hchart-host" id="outlook-days-chart"></div>`,
      ),
    );
  }
  if (d.nodal) {
    const now = new Date().getUTCFullYear();
    const i = d.nodal.years.indexOf(now);
    const max = Math.max(...d.nodal.cm.map(Math.abs));
    parts.push(
      panel(
        "18.6-year tide cycle",
        `<p>The moon's wobble moves high tides here by up to ${fmtLen(max / 100, opts.units() === "ft" ? 2 : 1)}. This year it's ${d.nodal.cm[i] >= 0 ? "adding" : "taking off"} <span class="stat">${fmtLen(Math.abs(d.nodal.cm[i]) / 100, opts.units() === "ft" ? 2 : 1)}</span>.</p>`,
        `<div class="hchart-host" id="nodal-chart"></div>`,
        true,
      ),
    );
  }
  host.innerHTML = parts.join("");
  drawHistory(d);
}

function drawHistory(d) {
  const u = lenUnits();
  if (d.annual_msl && $("msl-chart")) {
    const host = $("msl-chart");
    const years = d.annual_msl.years;
    const p = d.projection ?? {};
    const all = [...d.annual_msl.m, ...(p.quadratic ?? []), ...(p.linear ?? [])].filter(Number.isFinite);
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    const pad = (hi - lo) * 0.08;
    const c = chart(host, {
      x0: years[0] - 1, x1: Math.max(2061, years.at(-1) + 1), y0: lo - pad, y1: hi + pad,
      yTicks: niceTicks((lo - pad) * u.scale, (hi + pad) * u.scale).map((v) => v / u.scale),
      yFmt: (v) => minus((v * u.scale).toFixed(u.label === "ft" ? 1 : 0)) + ` ${u.label}`,
    });
    const t = d.trend;
    const lineYears = [Math.floor(t.first_year), Math.floor(t.last_year)];
    // trend line through the annual means' centre
    const ym = years.reduce((a, b) => a + b, 0) / years.length;
    const mm = d.annual_msl.m.reduce((a, b) => a + b, 0) / years.length;
    el("path", { d: linePath(lineYears, lineYears.map((y) => mm + (t.rate / 1000) * (y - ym)), c.X, c.Y), class: "ln ln--trend" }, c.svg);
    if (p.years) {
      el("path", { d: linePath(p.years, p.linear, c.X, c.Y), class: "ln ln--lin" }, c.svg);
      el("path", { d: linePath(p.years, p.quadratic, c.X, c.Y), class: "ln ln--quad" }, c.svg);
    }
    const g = el("g", { class: "pts" }, c.svg);
    years.forEach((y, i) => el("circle", { cx: c.X(y), cy: c.Y(d.annual_msl.m[i]), r: 2.6 }, g));
    const xs = [...years, ...(p.years ?? []).filter((y) => y > years.at(-1))];
    addTip(host, c.svg, c.X, xs, (i) => {
      const y = xs[i];
      const k = years.indexOf(y);
      if (k >= 0) return `<strong>${y}</strong><span>${fmtLen(d.annual_msl.m[k], u.label === "ft" ? 2 : 1)}</span>`;
      const j = p.years.indexOf(y);
      return `<strong>${y}</strong><span>Trend ${fmtLen(p.linear[j], 2)}</span><span>Speeding up ${fmtLen(p.quadratic[j], 2)}</span>`;
    });
    host.prepend(c.svg);
  }
  if (d.decomposition && $("flood-chart")) {
    const host = $("flood-chart");
    const rows = d.decomposition.years;
    const ymax = Math.max(4, ...rows.map((r) => r.flood), ...rows.map((r) => r.no_rise));
    const c = chart(host, { x0: rows[0].year - 0.7, x1: rows.at(-1).year + 0.7, y0: 0, y1: ymax * 1.08, yFmt: (v) => v });
    const bw = Math.max(1.5, (c.X(1) - c.X(0)) - 1.5);
    const g = el("g", {}, c.svg);
    for (const r of rows) {
      const x = c.X(r.year) - bw / 2;
      let base = 0;
      for (const [k, cls] of [["sunny", "bar--sunny"], ["weather", "bar--storm"], ["unknown", "bar--unknown"]]) {
        if (!r[k]) continue;
        const y0 = c.Y(base);
        const y1 = c.Y(base + r[k]);
        el("rect", { x, y: y1, width: bw, height: Math.max(0, y0 - y1 - (base ? 0 : 0)), class: `bar ${cls}` }, g);
        base += r[k];
      }
    }
    // the no-rise counterfactual as a step line
    let dd = "";
    rows.forEach((r, i) => {
      const xa = c.X(r.year) - bw / 2 - 0.75;
      const xb = c.X(r.year) + bw / 2 + 0.75;
      dd += `${i ? "L" : "M"}${xa.toFixed(1)},${c.Y(r.no_rise).toFixed(1)}L${xb.toFixed(1)},${c.Y(r.no_rise).toFixed(1)}`;
    });
    el("path", { d: dd, class: "ln ln--norise" }, c.svg);
    addTip(host, c.svg, c.X, rows.map((r) => r.year), (i) => {
      const r = rows[i];
      return `<strong>${r.year}</strong><span>${r.flood} flood days</span><span>${r.sunny} calm, ${r.weather} storm</span><span>${r.no_rise} at ${d.decomposition.reference_year} sea level</span>`;
    });
    host.prepend(c.svg);
  }
  if (d.outlook?.years && $("outlook-days-chart")) {
    const host = $("outlook-days-chart");
    const o = d.outlook;
    const ymax = Math.max(5, ...o.quadratic, ...o.linear);
    const c = chart(host, { x0: o.years[0], x1: o.years.at(-1), y0: 0, y1: ymax * 1.08, yFmt: (v) => v, height: 220 });
    el("path", { d: linePath(o.years, o.linear, c.X, c.Y), class: "ln ln--lin" }, c.svg);
    el("path", { d: linePath(o.years, o.quadratic, c.X, c.Y), class: "ln ln--quad" }, c.svg);
    addTip(host, c.svg, c.X, o.years, (i) => `<strong>${o.years[i]}</strong><span>Trend ${o.linear[i]} days</span><span>Speeding up ${o.quadratic[i]} days</span>`);
    host.prepend(c.svg);
  }
  if (d.nodal && $("nodal-chart")) {
    const host = $("nodal-chart");
    const n = d.nodal;
    const lim = Math.max(1, ...n.cm.map(Math.abs)) * 1.15;
    const small = u.small;
    const c = chart(host, {
      x0: n.years[0], x1: n.years.at(-1), y0: -lim, y1: lim, height: 170,
      yTicks: niceTicks((-lim * small.scale) / 100, (lim * small.scale) / 100, 4).map((v) => (v * 100) / small.scale),
      yFmt: (v) => `${minus(((v * small.scale) / 100).toFixed(0))} ${small.label === "mm" ? "mm" : "in"}`,
    });
    el("line", { x1: c.X(n.years[0]), x2: c.X(n.years.at(-1)), y1: c.Y(0), y2: c.Y(0), class: "zero" }, c.svg);
    el("path", { d: linePath(n.years, n.cm, c.X, c.Y), class: "ln ln--nodal" }, c.svg);
    const now = new Date().getUTCFullYear();
    el("line", { x1: c.X(now), x2: c.X(now), y1: c.Y(lim), y2: c.Y(-lim), class: "now" }, c.svg);
    addTip(host, c.svg, c.X, n.years, (i) => `<strong>${n.years[i]}</strong><span>${minus((n.cm[i] * small.scale / 100).toFixed(1))} ${small.label}</span>`);
    host.prepend(c.svg);
  }
}

/* ---------- forecast skill ---------- */

const KINDS = [
  ["tide", "Tide alone"],
  ["persist", "Tide + recent offset"],
  ["linear", "Simple weather model"],
  ["rich", "Detailed weather model"],
  ["rich_perfect", "Detailed, with perfect weather"],
];

function skillTable(byLead, caption) {
  const leads = Object.keys(byLead);
  const csi = (v) => (v?.csi === null || v?.csi === undefined ? "–" : v.csi.toFixed(2));
  return (
    `<div class="table-scroll"><table class="data skill-table"><caption class="visually-hidden">${caption}</caption><thead><tr><th scope="col">Forecast</th>` +
    leads.map((l) => `<th scope="col" class="num">${l} day${l === "1" ? "" : "s"}</th>`).join("") +
    `<th scope="col" class="num">Caught / missed / false, 1 day</th></tr></thead><tbody>` +
    KINDS.map(([k, label]) => {
      const one = byLead[leads[0]][k];
      return `<tr class="${k === "rich_perfect" ? "is-ref" : ""}"><th scope="row">${label}</th>${leads.map((l) => `<td class="num">${csi(byLead[l][k])}</td>`).join("")}<td class="num">${one ? `${one.hits} / ${one.misses} / ${one.false_alarms}` : "–"}</td></tr>`;
    }).join("") +
    `</tbody></table></div>`
  );
}

function renderSkill(d) {
  const body = $("skill-body");
  const sg = nat.data?.surge;
  if (!sg?.forecast) {
    body.innerHTML = `<p class="placeholder">Forecast scores aren't available yet.</p>`;
    return;
  }
  const card = (title, inner, note = "") =>
    `<section class="panel"><header class="panel-head"><h3>${title}</h3></header>${inner}${note ? `<p class="fine">${note}</p>` : ""}</section>`;
  let html = "";
  const st = d?.surge;
  if (st?.forecast) {
    html += card(
      `Real forecasts at ${place(d.summary)}, 2025`,
      skillTable(st.forecast, "Forecast skill at this gauge"),
      `${st.flood_days_test} flood days. Score is hits ÷ (hits + misses + false alarms); 1 is perfect.`,
    );
  }
  let note = `Forecasts issued at midnight UTC, using only what was known then. Score is hits ÷ (hits + misses + false alarms).`;
  if (sg.mean_rms) {
    const u = opts.units() === "ft" ? { s: 39.3701, l: "in", d: 1 } : { s: 100, l: "cm", d: 1 };
    const f = (v) => `${(v * u.s).toFixed(u.d)} ${u.l}`;
    note += ` Hourly error after the tide: ${f(sg.mean_rms.none)} with no weather, ${f(sg.mean_rms.linear)} simple, ${f(sg.mean_rms.rich)} detailed, each year predicted from the others.`;
  }
  html += card(`All ${sg.stations} scored gauges, 2025`, skillTable(sg.forecast, "Forecast skill over every scored gauge"), note);
  if (!st?.forecast && d?.summary) {
    html += `<p class="fine">No real-forecast scores for ${place(d.summary)} yet. Gauges are scored when they flood often and their archived weather has been downloaded.</p>`;
  }
  body.innerHTML = html;
}

/* ---------- start ---------- */

export async function initNational(options) {
  opts = { ...opts, ...options };
  try {
    const res = await fetch("./data/national.json");
    nat.data = await res.json();
  } catch {
    $("national-lede").textContent = "The gauge list didn't load. Key West still works, and any NOAA ID can be loaded by number.";
    return null;
  }
  for (const s of nat.data.stations) nat.byId.set(s.id, s);
  renderLede();
  renderTable();
  $("national-table").addEventListener("click", (evt) => {
    const sortKey = evt.target.closest("button[data-key]")?.dataset.key;
    if (sortKey) {
      nat.sort = { key: sortKey, dir: nat.sort.key === sortKey ? -nat.sort.dir : sortKey === "name" ? 1 : -1 };
      renderTable();
      return;
    }
    const id = evt.target.closest("button[data-id]")?.dataset.id;
    if (id) pick(id, true);
  });
  $("metric").addEventListener("change", (e) => {
    nat.metric = e.target.value;
    drawMap();
  });
  renderSkill(null);
  loadGeo()
    .then((g) => {
      geo = g;
      drawMap();
      new ResizeObserver(() => drawMap()).observe($("map"));
    })
    .catch(() => {
      $("map").textContent = "The map didn't load (it comes from a CDN). Every gauge is in the table below.";
    });
  return nat.data;
}

export function redrawNational() {
  if (!nat.data) return;
  renderLede();
  renderTable();
  drawMap();
  if (nat.selected) {
    renderPick(nat.byId.get(nat.selected));
    detail(nat.selected).then((d) => {
      renderHistory(d, nat.byId.get(nat.selected));
      renderSkill(d);
    });
  }
}

/** Redraw whatever a tab shows, once it is visible and has a size. */
export function refreshPane(pane) {
  if (!nat.data) return;
  requestAnimationFrame(() => {
    if (pane === "pane-map") drawMap();
    if (pane === "pane-history" && nat.selected) detail(nat.selected).then((d) => renderHistory(d, nat.byId.get(nat.selected)));
  });
}
