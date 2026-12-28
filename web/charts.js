/* Canvas charts for the console. x values are hours since 1970 UTC;
 * y values are metres, converted to the display unit at draw time. */

import { cssColor, fitCanvas, hexToRgb } from "./shared/ui.js";
import { midnightsBetween } from "./time.js";

export const UNITS = {
  ft: { scale: 3.28084, digits: 1, label: "ft", band: 1 / 3.28084 },
  cm: { scale: 100, digits: 0, label: "cm", band: 0.25 },
};

export function formatHeight(metres, units) {
  const u = UNITS[units];
  return `${(metres * u.scale).toFixed(u.digits).replace("-", "−")} ${u.label}`;
}

const FLOOD_LABELS = { minor: "Flood stage", moderate: "Moderate", major: "Major" };

function rgba(token, alpha) {
  const [r, g, b] = hexToRgb(cssColor(token));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const textFont = (size = 12, weight = 400) => `${weight} ${size}px ${MONO}`;
const soundingFont = (size = 13) => `600 ${size}px ${MONO}`;

function niceStep(span, target) {
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const unit = [1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10;
  return unit * mag;
}

function extent(arrays, pad = 0.08, extra = []) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const values of [...arrays, extra]) {
    for (const v of values) {
      if (v === null || v === undefined || Number.isNaN(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo)) return [0, 1];
  const span = hi - lo || 1;
  return [lo - span * pad, hi + span * pad];
}

function frame(canvas, { x0, x1, y0, y1, units, fmt, zone, gutter = 46, bottom = 26, top = 22, days = true }) {
  const { ctx, width, height } = fitCanvas(canvas);
  const u = UNITS[units];
  const left = gutter;
  const right = width - 10;
  const plotBottom = height - bottom;
  const X = (h) => left + ((h - x0) / (x1 - x0)) * (right - left);
  const Y = (m) => plotBottom - ((m - y0) / (y1 - y0)) * (plotBottom - top);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = cssColor("--surface");
  ctx.fillRect(0, 0, width, height);
  const rule = cssColor("--rule");
  const soft = cssColor("--ink-soft");

  ctx.font = textFont(11);
  ctx.textBaseline = "middle";
  const step = niceStep((y1 - y0) * u.scale, height > 200 ? 5 : 3);
  for (let v = Math.ceil((y0 * u.scale) / step) * step; v <= y1 * u.scale + 1e-9; v += step) {
    const y = Math.round(Y(v / u.scale)) + 0.5;
    ctx.strokeStyle = rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = soft;
    ctx.textAlign = "right";
    ctx.fillText(`${Number(v.toFixed(2))}`.replace("-", "−"), left - 8, y);
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(u.label, 4, 2);

  if (days) {
    const marks = midnightsBetween(x0, x1, zone);
    const every = Math.max(1, Math.ceil(marks.length / Math.max(1, (right - left) / 80)));
    const narrow = ((right - left) / Math.max(1, x1 - x0)) * 24 * every < 120;
    marks.forEach((h, i) => {
      const x = Math.round(X(h)) + 0.5;
      ctx.strokeStyle = rule;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, plotBottom);
      ctx.stroke();
      if (i % every === 0 && x < right - 40) {
        ctx.fillStyle = soft;
        ctx.fillText(narrow ? fmt.weekday(h) : fmt.day(h), x + 4, plotBottom + 7);
      }
    });
  }
  return { ctx, X, Y, left, right, top, bottom: plotBottom, width, height };
}

function trace(ctx, start, step, values, X, Y) {
  ctx.beginPath();
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    const x = X(start + i * step);
    const y = Y(v);
    if (pen) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    pen = true;
  });
}

/** Flood stages as magenta lines with chart-note labels. */
function floodLines(f, levels, units, which = ["minor", "moderate", "major"]) {
  if (!levels) return;
  const { ctx, Y, left, right, top, bottom } = f;
  ctx.font = textFont(11, 600);
  for (const name of which) {
    const y = Y(levels[name]);
    if (y < top || y > bottom) continue;
    ctx.strokeStyle = cssColor("--official");
    ctx.lineWidth = name === "minor" ? 1.5 : 1;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(left, Math.round(y) + 0.5);
    ctx.lineTo(right, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = cssColor("--official");
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(`${FLOOD_LABELS[name]} ${formatHeight(levels[name], units)}`, right - 4, y - 3);
  }
}

/** Water under a curve: a flat tint fading toward the baseline. */
function bandedWater(f, start, step, values) {
  const { ctx, X, Y, bottom, top } = f;
  if (!values.some((v) => v !== null)) return;
  const x1 = start + (values.length - 1) * step;
  ctx.save();
  trace(ctx, start, step, values, X, Y);
  ctx.lineTo(X(x1), bottom);
  ctx.lineTo(X(start), bottom);
  ctx.closePath();
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, rgba("--sea", 0.22));
  g.addColorStop(1, rgba("--sea", 0.03));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}

/** The tide chart, with each high and low labelled. */
export function drawTide(canvas, curve, { units, fmt, zone, now, levels }) {
  const x0 = curve.start;
  const x1 = curve.start + (curve.height.length - 1) * curve.step;
  const extra = levels ? [levels.minor] : [];
  const [y0, y1] = extent([curve.height], 0.2, extra);
  const f = frame(canvas, { x0, x1, y0, y1, units, fmt, zone });
  const { ctx, X, Y } = f;

  bandedWater(f, curve.start, curve.step, curve.height, units);
  trace(ctx, curve.start, curve.step, curve.height, X, Y);
  ctx.strokeStyle = cssColor("--sea");
  ctx.lineWidth = 2.5;
  ctx.stroke();
  floodLines(f, levels, units, ["minor"]);

  if (now >= x0 && now <= x1) {
    const x = Math.round(X(now)) + 0.5;
    ctx.strokeStyle = cssColor("--ink");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, f.top);
    ctx.lineTo(x, f.bottom);
    ctx.stroke();
    ctx.font = textFont(11, 700);
    ctx.fillStyle = cssColor("--ink");
    ctx.textBaseline = "top";
    const flip = x > f.right - 40;
    ctx.textAlign = flip ? "right" : "left";
    ctx.fillText("Now", x + (flip ? -5 : 5), f.top + 2);
  }

  const lastRight = { H: -Infinity, L: -Infinity }; // highs label above, lows below: separate rows
  for (const e of curve.extrema) {
    const x = X(e.t);
    const y = Y(e.h);
    ctx.fillStyle = cssColor(e.type === "H" ? "--sea" : "--ink");
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    const height = (e.h * UNITS[units].scale).toFixed(UNITS[units].digits).replace("-", "−");
    const time = fmt.time(e.t);
    ctx.font = soundingFont(15);
    const wh = ctx.measureText(height).width;
    ctx.font = textFont(11);
    const w = Math.max(wh, ctx.measureText(time).width);
    if (x - w / 2 < lastRight[e.type] + 8) continue;
    const cx = Math.min(Math.max(x, f.left + w / 2 + 2), f.right - w / 2 - 2);
    ctx.textAlign = "center";
    if (e.type === "H") {
      ctx.textBaseline = "bottom";
      ctx.font = soundingFont(15);
      ctx.fillStyle = cssColor("--sea");
      ctx.fillText(height, cx, y - 20);
      ctx.font = textFont(11);
      ctx.fillStyle = cssColor("--ink-soft");
      ctx.fillText(time, cx, y - 7);
    } else {
      ctx.textBaseline = "top";
      ctx.font = textFont(11);
      ctx.fillStyle = cssColor("--ink-soft");
      ctx.fillText(time, cx, y + 7);
      ctx.font = soundingFont(15);
      ctx.fillStyle = cssColor("--ink");
      ctx.fillText(height, cx, y + 21);
    }
    lastRight[e.type] = cx + w / 2;
  }
}

/** The flood outlook: tide alone, the forecast total, and the flood stages it is measured against. */
export function drawOutlook(canvas, outlook, { units, fmt, zone }) {
  const x0 = outlook.start;
  const x1 = outlook.start + (outlook.total.length - 1) * outlook.step;
  const lv = outlook.levels;
  const extra = lv ? [lv.minor + 0.05] : [];
  const [y0, y1] = extent([outlook.total, outlook.tide], 0.12, extra);
  const f = frame(canvas, { x0, x1, y0, y1, units, fmt, zone });
  const { ctx, X, Y } = f;

  if (lv) {
    const y = Math.max(f.top, Y(lv.minor));
    ctx.fillStyle = rgba("--official", 0.07);
    ctx.fillRect(f.left, f.top, f.right - f.left, y - f.top);
  }
  bandedWater(f, outlook.start, outlook.step, outlook.total, units);
  trace(ctx, outlook.start, outlook.step, outlook.tide, X, Y);
  ctx.strokeStyle = cssColor("--ink-soft");
  ctx.lineWidth = 1.25;
  ctx.setLineDash([3, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
  trace(ctx, outlook.start, outlook.step, outlook.total, X, Y);
  ctx.strokeStyle = cssColor("--sea");
  ctx.lineWidth = 2.5;
  ctx.stroke();
  floodLines(f, lv, units);

  for (const h of outlook.highs) {
    const over = h.level === "minor" || h.level === "moderate" || h.level === "major";
    ctx.fillStyle = cssColor(over ? "--official" : "--sea");
    ctx.beginPath();
    ctx.arc(X(h.t), Y(h.height), over ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  // Legend above the plot at the left, beside the unit (flood labels sit at the right).
  ctx.font = `400 11px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const ly = 9;
  ctx.strokeStyle = cssColor("--ink-soft");
  ctx.lineWidth = 1.25;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(f.left + 4, ly);
  ctx.lineTo(f.left + 24, ly);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = cssColor("--ink-soft");
  ctx.fillText("Tide only", f.left + 30, ly);
}
