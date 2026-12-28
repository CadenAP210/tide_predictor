"""Hourly wind and pressure from Open-Meteo, for any point on the coast.

Two sources:

    archive        ERA5 reanalysis: the best estimate of what the weather actually was.
                   It covers every station, which NOAA's own weather sensors don't.
    previous runs  what the forecast said 1, 2, 3 … days ahead, archived. Scoring the
                   flood forecast with these is honest: the model sees only what a
                   forecaster would have had at the time.

Everything is UTC, wind in m/s (direction it blows from) and pressure at mean sea level in hPa.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

from tides.noaa import _context
from tides.timeutil import parse_noaa_times

ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive"
PREVIOUS_API = "https://previous-runs-api.open-meteo.com/v1/forecast"
FORECAST_API = "https://api.open-meteo.com/v1/forecast"
VARIABLES = ("wind_speed_10m", "wind_direction_10m", "pressure_msl")


def _fetch(url: str, cache: Path | None, retries: int = 6) -> dict:
    if cache is not None and cache.exists():
        return json.loads(cache.read_text())
    delay = 20.0
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(url, context=_context(), timeout=120) as response:
                payload = json.loads(response.read())
            break
        except urllib.error.HTTPError as err:
            if err.code in (429, 502, 503, 504) and attempt < retries - 1:  # rate limit or hiccup: wait it out
                time.sleep(delay)
                delay = min(delay * 2, 900)
                continue
            raise
        except (TimeoutError, urllib.error.URLError, ConnectionError):
            if attempt < retries - 1:
                time.sleep(delay)
                delay = min(delay * 2, 900)
                continue
            raise
    if cache is not None:
        cache.parent.mkdir(parents=True, exist_ok=True)
        part = cache.with_suffix(".part")
        part.write_text(json.dumps(payload))
        part.rename(cache)
    return payload


def _grid(payload: dict, names: list[str], start_year: int, end_year: int) -> dict[str, np.ndarray]:
    """Columns on the complete hourly grid from Jan 1 of start_year to Dec 31 of end_year."""
    start = parse_noaa_times([f"{start_year}-01-01 00:00"])[0]
    end = parse_noaa_times([f"{end_year + 1}-01-01 00:00"])[0]
    hours = np.arange(start, end, 1.0)
    out = {"hours": hours}
    hourly = payload.get("hourly", {})
    t = parse_noaa_times([s.replace("T", " ") for s in hourly.get("time", [])])
    index = np.round(t - start).astype(int)
    inside = (index >= 0) & (index < len(hours))
    for name in names:
        col = np.full(len(hours), np.nan)
        raw = np.array([np.nan if v is None else v for v in hourly.get(name, [np.nan] * len(t))], dtype=np.float64)
        col[index[inside]] = raw[inside]
        out[name] = col
    return out


def reanalysis(lat: float, lon: float, start_year: int, end_year: int, cache: Path | None = None) -> dict:
    """ERA5 wind speed, direction and pressure as {"hours", "speed", "direction", "pressure"}."""
    query = {
        "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}",
        "start_date": f"{start_year}-01-01", "end_date": f"{end_year}-12-31",
        "hourly": ",".join(VARIABLES), "wind_speed_unit": "ms", "timezone": "GMT",
    }
    g = _grid(_fetch(f"{ARCHIVE_API}?{urllib.parse.urlencode(query)}", cache), list(VARIABLES), start_year, end_year)
    return {"hours": g["hours"], "speed": g["wind_speed_10m"], "direction": g["wind_direction_10m"],
            "pressure": g["pressure_msl"]}


def archived_forecasts(lat: float, lon: float, year: int, leads: tuple[int, ...] = (1, 2, 3),
                       cache: Path | None = None) -> dict[int, dict]:
    """For each lead in days, the hourly forecast issued that many days before each hour."""
    names = [f"{v}_previous_day{d}" for d in leads for v in VARIABLES]
    query = {
        "latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}",
        "start_date": f"{year}-01-01", "end_date": f"{year}-12-31",
        "hourly": ",".join(names), "wind_speed_unit": "ms", "timezone": "GMT",
    }
    g = _grid(_fetch(f"{PREVIOUS_API}?{urllib.parse.urlencode(query)}", cache), names, year, year)
    return {
        d: {"hours": g["hours"], "speed": g[f"wind_speed_10m_previous_day{d}"],
            "direction": g[f"wind_direction_10m_previous_day{d}"], "pressure": g[f"pressure_msl_previous_day{d}"]}
        for d in leads
    }
