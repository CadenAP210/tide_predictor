"""High-tide flood days, year by year, and what caused them.

A flood day is a UTC day whose highest hourly water level reaches NOAA/NWS minor flood
stage. Each day's peak splits into three parts:

    peak = astronomical tide + monthly mean sea level + weather

The tide comes from the harmonic model, including the 18.6-year nodal cycle, which swells
and shrinks the daily range by a few percent. Mean sea level comes from NOAA's monthly
means, so it carries both the long-term rise and seasonal/El Niño swings. Weather is
what's left. That separates days the sea reached on its own ("sunny-day" floods) from
days that needed a storm, and lets the rise be taken out to see how many flood days a
station would have had at an earlier sea level.
"""

from __future__ import annotations

import numpy as np

from tides.harmonic import TideModel
from tides.timeutil import EPOCH

MIN_DAYS = 300  # a year with fewer days of data isn't counted


def day_hours(dates: list[str]) -> np.ndarray:
    """Hours since the epoch at 00:00 UTC of each 'YYYY-MM-DD'."""
    d = np.array(dates, dtype="datetime64[D]").astype("datetime64[s]")
    return (d - EPOCH).astype(np.float64) / 3600.0


def daily_tide_peaks(model: TideModel, day_starts, nodal: str = "yearly", reference: float | None = None,
                     chunk: int = 2000) -> np.ndarray:
    """Highest predicted tide in each UTC day, sampled every 10 minutes.

    With ``nodal="fixed"`` the node factors stay at ``reference``, so the difference from the
    default is the 18.6-year nodal cycle's contribution to each day's high tide.
    """
    from tides.astro import equilibrium

    day_starts = np.asarray(day_starts, dtype=np.float64)
    offsets = np.arange(0, 24, 1 / 6)
    amp = np.array([model.amplitude[n] for n in model.names])
    kappa = np.array([model.phase[n] for n in model.names])
    out = np.empty(len(day_starts))
    for i in range(0, len(day_starts), chunk):
        block = day_starts[i : i + chunk]
        t = (block[:, None] + offsets[None, :]).ravel()
        vu, f = equilibrium(model.names, t, nodal=nodal, reference=reference)
        h = model.z0 + (f * amp * np.cos(np.radians(vu - kappa))).sum(axis=1)
        out[i : i + chunk] = h.reshape(len(block), -1).max(axis=1)
    return out


def monthly_msl_lookup(months: list[dict], msl_above_mllw: float):
    """A function from 'YYYY-MM-DD' to that month's mean sea level in metres above MLLW (NaN if missing)."""
    table = {(r["year"], r["month"]): r["msl"] + msl_above_mllw for r in months}

    def lookup(dates):
        return np.array([table.get((int(d[:4]), int(d[5:7])), np.nan) for d in dates])

    return lookup


def yearly_counts(dates: list[str], values, threshold: float) -> dict[int, dict]:
    """Per calendar year: days with data and days at or above the threshold."""
    values = np.asarray(values, dtype=np.float64)
    years = np.array([int(d[:4]) for d in dates])
    out = {}
    for y in np.unique(years):
        sel = (years == y) & np.isfinite(values)
        n = int(sel.sum())
        if n >= MIN_DAYS:
            out[int(y)] = {"days": n, "flood": int((values[sel] >= threshold).sum())}
    return out


def decompose(dates, peaks, tide_peaks, msl, threshold: float, rate_mm_yr: float, reference_year: int) -> dict:
    """Flood days per year, split by cause, plus the count at ``reference_year``'s sea level.

    sunny     the tide plus that month's mean sea level reached flood stage by itself
    weather   it took wind or low pressure on top
    no_rise   flood days if the long-term rise since ``reference_year`` had not happened
              (every peak lowered by rate × years since the reference)
    """
    dates = list(dates)
    peaks = np.asarray(peaks, dtype=np.float64)
    astro = np.asarray(tide_peaks, dtype=np.float64) + np.asarray(msl, dtype=np.float64)
    years = np.array([int(d[:4]) for d in dates])
    rise = np.maximum(years - reference_year, 0) * rate_mm_yr / 1000.0
    rows = []
    for y in np.unique(years):
        sel = (years == y) & np.isfinite(peaks)
        if sel.sum() < MIN_DAYS:
            continue
        flood = peaks[sel] >= threshold
        astro_ok = np.isfinite(astro[sel])
        sunny = flood & astro_ok & (astro[sel] >= threshold)
        rows.append(
            {
                "year": int(y),
                "days": int(sel.sum()),
                "flood": int(flood.sum()),
                "sunny": int(sunny.sum()),
                "weather": int((flood & astro_ok & ~(astro[sel] >= threshold)).sum()),
                "unknown": int((flood & ~astro_ok).sum()),
                "no_rise": int((peaks[sel] - rise[sel] >= threshold).sum()),
            }
        )
    return {"threshold": threshold, "reference_year": reference_year, "rate_mm_yr": rate_mm_yr, "years": rows}


def outlook(dates, peaks, threshold: float, projection: dict, base_years: tuple[int, int]) -> dict:
    """Expected flood days per year if recent weather and tides repeat on a higher sea.

    The last decade's daily peaks are a sample of tides and storms. Raising them all by the
    projected rise since the base period's mid-year and counting gives an expected count.
    """
    peaks = np.asarray(peaks, dtype=np.float64)
    years = np.array([int(d[:4]) for d in dates])
    sel = (years >= base_years[0]) & (years <= base_years[1]) & np.isfinite(peaks)
    sample = peaks[sel]
    if len(sample) < 3 * 365 or not projection:
        return {}
    n_years = len(sample) / 365.25
    mid = 0.5 * (base_years[0] + base_years[1])
    proj_years = np.array(projection["years"])
    out = {"years": projection["years"], "base_years": list(base_years)}
    for kind in ("linear", "quadratic"):
        level = np.array(projection[kind])
        level_mid = np.interp(mid, proj_years, level)
        out[kind] = [round(float((sample + (lv - level_mid) >= threshold).sum() / n_years), 1) for lv in level]
        out[f"{kind}_rise_cm"] = [round(float(lv - level_mid) * 100, 1) for lv in level]
    return out
