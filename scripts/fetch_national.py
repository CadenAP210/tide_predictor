"""Download everything the national analysis needs into data/national (cached, resumable).

    python3 scripts/fetch_national.py noaa      # water levels, predictions, datums, flood levels, sea level
    python3 scripts/fetch_national.py weather   # ERA5 and archived forecasts for the flood stations

NOAA has no published rate limit, so it is fetched with a few threads. Open-Meteo's free tier
allows 5,000 weighted calls an hour; a multi-year request weighs about one call per two weeks,
so the weather phase paces itself.
"""

from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tides import meteo, noaa  # noqa: E402

DATA = ROOT / "data" / "national"
HARMONIC_YEARS = (2022, 2023, 2024, 2025)
TEST_YEAR = 2025
WEATHER_YEARS = (2023, 2025)  # inclusive span of ERA5
CALLS_PER_HOUR = 4000  # stay under the 5,000 limit


def noaa_station(s: dict) -> str:
    sid = s["id"]
    for y in HARMONIC_YEARS:
        noaa.hourly_heights(sid, y, DATA)
    noaa.predictions(sid, TEST_YEAR, DATA)
    for fn in (noaa.datums, noaa.flood_levels):
        try:
            fn(sid, DATA)
        except Exception as err:  # some stations publish neither
            (DATA / f"{sid}_{fn.__name__}.missing").write_text(str(err))
    months = noaa.monthly_means(sid, DATA)
    if months:
        first = min(m["year"] for m in months)
        for decade in range(first - first % 10, 2030, 10):
            noaa.daily_max(sid, decade, DATA)
    return sid


def fetch_noaa() -> None:
    stations = noaa.water_level_stations(DATA)
    noaa.sea_level_trends(DATA)
    done = 0
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = {pool.submit(noaa_station, s): s["id"] for s in stations}
        for f in as_completed(futures):
            done += 1
            try:
                f.result()
            except Exception as err:
                print(f"  {futures[f]}: {err}", flush=True)
            if done % 20 == 0:
                print(f"noaa {done}/{len(stations)}", flush=True)
    print("noaa done", flush=True)


def flood_stations() -> list[dict]:
    """Stations the weather phase covers, chosen by scripts/national.py (they flood often enough to score)."""
    path = DATA / "weather_stations.json"
    if not path.exists():
        sys.exit("Run scripts/national.py first; it picks the stations that need weather.")
    # The first pick is kept once weather has started downloading: 90 stations of ERA5 plus forecasts
    # is about 9,400 weighted calls, just under Open-Meteo's free 10,000 a day.
    first = DATA / "weather_stations_first.json"
    return json.loads((first if first.exists() else path).read_text())


def fetch_weather() -> None:
    stations = flood_stations()
    lo, hi = WEATHER_YEARS
    weight = (hi - lo + 1) * 365 / 14 + 365 / 14
    pause = 3600 * weight / CALLS_PER_HOUR
    for i, s in enumerate(stations):
        era = DATA / f"{s['id']}_era5_{lo}_{hi}.json"
        fc = DATA / f"{s['id']}_forecasts_{TEST_YEAR}.json"
        if era.exists() and fc.exists():
            continue
        t0 = time.time()
        try:
            meteo.reanalysis(s["lat"], s["lng"], lo, hi, era)
            meteo.archived_forecasts(s["lat"], s["lng"], TEST_YEAR, cache=fc)
        except Exception as err:  # one station's failure shouldn't stop the rest
            print(f"weather {s['id']} failed: {err}", flush=True)
        print(f"weather {i + 1}/{len(stations)} {s['id']} {s['name']}", flush=True)
        time.sleep(max(0.0, pause - (time.time() - t0)))
    print("weather done", flush=True)


if __name__ == "__main__":
    {"noaa": fetch_noaa, "weather": fetch_weather}[sys.argv[1]]()
