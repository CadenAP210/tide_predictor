"""The national analysis: every NOAA coastal gauge, from data/national (see fetch_national.py).

    python3 scripts/national.py tides    harmonic fit and 2025 test, sea-level trend, flood-day
                                         history and causes, outlook; picks the weather stations
    python3 scripts/national.py surge    linear vs rich surge model (leave one year out) and the
                                         2025 flood forecast at 1–3 day lead, for the weather stations

Writes results/national.json (everything), web/data/national.json (the map's summary) and
web/data/stations/<id>.json (one station's detail, loaded when it's picked).
"""

from __future__ import annotations

import json
import math
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tides import floodstats, forecast, noaa, sealevel, surge_ml  # noqa: E402
from tides.harmonic import fit_auto  # noqa: E402
from tides.timeutil import parse_noaa_times  # noqa: E402

DATA = ROOT / "data" / "national"
RESULTS = ROOT / "results"
WEB = ROOT / "web" / "data"
TRAIN_YEARS = (2022, 2023, 2024)
TEST_YEAR = 2025
HISTORY_FROM = 1950
REFERENCE_YEAR = 1950
OUTLOOK_YEARS = list(range(2025, 2061))
OUTLOOK_BASE = (2016, 2025)
WEATHER_YEARS = (2023, 2024, 2025)
LEADS = (1, 2, 3)
MIN_COVERAGE = 0.6


def r(x, n=4):
    if x is None or (isinstance(x, float) and not math.isfinite(x)):
        return None
    return round(float(x), n)


def rms(x) -> float:
    x = np.asarray(x, dtype=np.float64)
    x = x[np.isfinite(x)]
    return float(np.sqrt(np.mean(x**2))) if len(x) else float("nan")


def load_hourly(sid: str, years) -> tuple[np.ndarray, np.ndarray]:
    parts = [noaa.hourly_heights(sid, y, DATA) for y in years]
    return np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts])


def thresholds(sid: str) -> dict | None:
    try:
        d = noaa.datums(sid, DATA)
        f = noaa.flood_levels(sid, DATA)
    except Exception:
        return None
    if "MLLW" not in d:
        return None
    stnd = d.get("STND", 0.0)
    out = {"mllw_above_stnd": d["MLLW"] - stnd}
    for key in ("MSL", "MHHW"):
        if key in d:
            out[key.lower()] = d[key] - d["MLLW"]
    for src in ("nws", "nos"):
        v = f.get(f"{src}_minor")
        if v is not None:
            out[f"{src}_minor"] = v - out["mllw_above_stnd"]  # flood levels are metres above STND
    out["minor"] = out.get("nws_minor")
    out["minor_source"] = "NWS" if out.get("nws_minor") is not None else None
    return out


def form_factor(model) -> float | None:
    a = model.amplitude
    semi = a.get("M2", 0) + a.get("S2", 0)
    return (a.get("K1", 0) + a.get("O1", 0)) / semi if semi > 0 else None


def tide_type(F) -> str:
    if F is None:
        return "unknown"
    if F < 0.25:
        return "semidiurnal"
    if F < 1.5:
        return "mixed, mainly semidiurnal"
    if F < 3.0:
        return "mixed, mainly diurnal"
    return "diurnal"


def history(sid, model, months, th, trend):
    """Daily peaks since 1950 → flood-day decomposition, outlook and nodal curve."""
    peaks: dict[str, float] = {}
    for path in sorted(DATA.glob(f"{sid}_dailymax_*.json")):
        decade = int(path.stem.rsplit("_", 1)[1])
        if decade + 9 < HISTORY_FROM:
            continue
        peaks.update(noaa.daily_max(sid, decade, DATA))
    dates = sorted(d for d in peaks if int(d[:4]) >= HISTORY_FROM)
    if len(dates) < 365 * 10 or th.get("minor") is None or "msl" not in th:
        return None
    values = np.array([peaks[d] for d in dates])
    starts = floodstats.day_hours(dates)
    tide = floodstats.daily_tide_peaks(model, starts) - model.z0  # oscillation about the mean
    msl = floodstats.monthly_msl_lookup(months, th["msl"])(dates)
    rate = trend.rate if trend else 0.0
    out = {"decomposition": floodstats.decompose(dates, values, tide, msl, th["minor"], rate, REFERENCE_YEAR)}
    if trend:
        proj = sealevel.project(months, OUTLOOK_YEARS)
        out["outlook"] = floodstats.outlook(dates, values, th["minor"], proj, OUTLOOK_BASE)
    # Nodal cycle: how much higher each year's biggest high tides run than they would with the
    # node factors at their 18.6-year average (f = 1, u = 0). The two predictions are paired day
    # by day, so spring-neap and seasonal sampling noise cancels in the difference.
    years = np.arange(1950, 2061)
    per = 122
    sample = np.concatenate([parse_noaa_times([f"{y}-01-01 00:00"])[0] + 24 * np.arange(0, 3 * per, 3) for y in years])
    with_nodal = floodstats.daily_tide_peaks(model, sample).reshape(len(years), per)
    average = floodstats.daily_tide_peaks(model, sample, nodal="none").reshape(len(years), per)
    top = average >= np.percentile(average, 90, axis=1, keepdims=True)
    gain = np.array([(w[k] - a[k]).mean() for w, a, k in zip(with_nodal, average, top)])
    out["nodal"] = {"years": years.tolist(), "cm": [r(g * 100, 2) for g in gain]}
    return out


def analyze_tides(station: dict) -> dict | None:
    sid = station["id"]
    t_train, h_train = load_hourly(sid, TRAIN_YEARS)
    t_test, h_test = load_hourly(sid, (TEST_YEAR,))
    if np.isfinite(h_train).mean() < MIN_COVERAGE or np.isfinite(h_test).mean() < MIN_COVERAGE:
        return None
    model = fit_auto(t_train, h_train)
    ours = model.predict(t_test)
    _, h_noaa = noaa.predictions(sid, TEST_YEAR, DATA)
    have_noaa = np.isfinite(h_noaa).mean() > 0.9
    err = h_test - ours
    summary = {
        **station,
        "constituents": len(model.names),
        "form_factor": r(form_factor(model), 3),
        "tide_type": tide_type(form_factor(model)),
        "m2_amplitude": r(model.amplitude.get("M2")),
        "test_rms": r(rms(err - np.nanmean(err))),
        "test_bias": r(np.nanmean(err)),
        "noaa_rms": r(rms((h_test - h_noaa) - np.nanmean(h_test - h_noaa))) if have_noaa else None,
        "noaa_bias": r(np.nanmean(h_test - h_noaa)) if have_noaa else None,
        "vs_noaa_rms": r(rms((ours - h_noaa) - np.nanmean(ours - h_noaa))) if have_noaa else None,
        "residual_std": r(np.nanstd(err)),
    }
    detail = {"summary": summary, "constants": {n: [r(model.amplitude[n], 5), r(model.phase[n], 2)] for n in model.names},
              "z0": r(model.z0, 5)}

    th = thresholds(sid)
    if th:
        summary["minor"] = r(th.get("minor"))
        summary["minor_source"] = th.get("minor_source")
        summary["mhhw"] = r(th.get("mhhw"))
        detail["datums"] = {k: r(v) for k, v in th.items() if isinstance(v, float)}
        if th.get("minor") is not None:
            t3, h3 = load_hourly(sid, WEATHER_YEARS)
            _, peaks = forecast.daily_max(t3, h3)
            summary["flood_days_2023_2025"] = int(np.nansum(peaks >= th["minor"]))

    months = noaa.monthly_means(sid, DATA)
    # An earthquake moves the land, and the gauge with it, in a day; a datum shift or bad stretch of
    # data does the same on paper. NOAA then fits only part of the record, so this does too.
    pub = noaa.sea_level_trends(DATA).get(sid)
    quake = None  # (year, month) the fit starts from
    if pub and pub.get("events") and pub.get("start"):
        mo, _, yr = pub["start"].split("/")
        quake = (int(yr), int(mo))
        months = [m for m in months if (m["year"], m["month"]) >= quake]
    trend = sealevel.trend(months) if months else None
    if trend:
        summary["trend_mm_yr"] = r(trend.rate, 2)
        summary["trend_err"] = r(trend.rate_err, 2)
        summary["accel_mm_yr2"] = r(trend.accel, 3)
        summary["accel_err"] = r(trend.accel_err, 3)
        summary["record_from"] = int(trend.first_year)
        if quake:
            what = {"Earthquake": "an earthquake", "Datum Shift": "a datum shift"}.get(pub["events"][0], "questionable data")
            summary["trend_note"] = f"fitted from {quake[0]}, where NOAA starts, because of {what} in the record"
        detail["trend"] = trend.to_dict()
        yr, msl = sealevel.annual_means(months)
        detail["annual_msl"] = {"years": yr.astype(int).tolist(), "m": [r(v) for v in msl]}
        detail["projection"] = {k: ([r(x) for x in v] if isinstance(v, list) and k != "years" else v)
                                for k, v in sealevel.project(months, OUTLOOK_YEARS).items()}
    if th:
        hist = history(sid, model, months, th, trend)
        if hist:
            detail.update(hist)
            rows = hist["decomposition"]["years"]
            recent = [x for x in rows if x["year"] >= 2016]
            early = [x for x in rows if 1950 <= x["year"] < 1970]
            if recent:
                summary["flood_days_recent"] = r(np.mean([x["flood"] for x in recent]), 1)
                summary["sunny_share_recent"] = r(sum(x["sunny"] for x in recent) / max(1, sum(x["flood"] for x in recent)), 3)
                summary["no_rise_recent"] = r(np.mean([x["no_rise"] for x in recent]), 1)
            if early:
                summary["flood_days_1950s_60s"] = r(np.mean([x["flood"] for x in early]), 1)
            if hist.get("outlook"):
                o = hist["outlook"]
                i = o["years"].index(2050)
                summary["outlook_2050_linear"] = o["linear"][i]
                summary["outlook_2050_quadratic"] = o["quadratic"][i]
    return detail


def write_station(detail: dict) -> None:
    (WEB / "stations").mkdir(parents=True, exist_ok=True)
    sid = detail["summary"]["id"]
    path = WEB / "stations" / f"{sid}.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    old.update(detail)
    path.write_text(json.dumps(old, separators=(",", ":")))


def downloaded(s: dict) -> bool:
    sid = s["id"]
    return (DATA / f"{sid}_predictions_{TEST_YEAR}.json").exists() and (
        (DATA / f"{sid}_floodlevels.json").exists() or (DATA / f"{sid}_flood_levels.missing").exists())


def run_tides(partial: bool = False) -> None:
    stations = noaa.water_level_stations(DATA)
    if partial:  # only what's already downloaded, for checking the page mid-download
        stations = [s for s in stations if downloaded(s)]
    published = noaa.sea_level_trends(DATA)
    t0 = time.time()
    with ProcessPoolExecutor(max_workers=6) as pool:
        details = [d for d in pool.map(analyze_tides, stations) if d]
    print(f"{len(details)} of {len(stations)} stations analysed in {time.time() - t0:.0f} s")
    for d in details:
        s = d["summary"]
        if s["id"] in published:
            s["noaa_trend_mm_yr"] = r(published[s["id"]]["trend_mm_yr"], 2)
        write_station(d)
    summaries = [d["summary"] for d in details]
    (RESULTS).mkdir(exist_ok=True)
    nat = {"generated": time.strftime("%Y-%m-%d"), "train_years": list(TRAIN_YEARS), "test_year": TEST_YEAR,
           "stations": summaries}
    old = json.loads((RESULTS / "national.json").read_text()) if (RESULTS / "national.json").exists() else {}
    if "surge" in old:
        nat["surge"] = old["surge"]
    (RESULTS / "national.json").write_text(json.dumps(nat, indent=1))
    write_web_summary(nat)

    flooders = [s for s in summaries if (s.get("flood_days_2023_2025") or 0) >= 3]
    flooders.sort(key=lambda s: -s["flood_days_2023_2025"])
    pick = [{k: s[k] for k in ("id", "name", "state", "lat", "lng")} for s in flooders[:90]]
    (DATA / "weather_stations.json").write_text(json.dumps(pick, indent=1))
    print(f"{len(flooders)} stations flooded on 3+ days in 2023–2025; {len(pick)} picked for weather")


def write_web_summary(nat: dict) -> None:
    keep = ("id", "name", "state", "lat", "lng", "tide_type", "m2_amplitude", "test_rms", "noaa_rms", "test_bias", "noaa_bias", "vs_noaa_rms",
            "minor", "flood_days_2023_2025", "trend_mm_yr", "trend_err", "accel_mm_yr2", "accel_err", "noaa_trend_mm_yr",
            "record_from", "trend_note", "flood_days_recent", "flood_days_1950s_60s", "sunny_share_recent", "no_rise_recent",
            "outlook_2050_linear", "outlook_2050_quadratic", "surge_linear_rms", "surge_rich_rms", "surge_none_rms",
            "csi_tide", "csi_persist", "csi_linear", "csi_rich", "csi_rich_lead", "residual_std", "utc_offset")
    out = {"generated": nat["generated"], "test_year": nat["test_year"], "train_years": nat["train_years"],
           "surge": nat.get("surge"), "stations": [{k: s[k] for k in keep if s.get(k) is not None} for s in nat["stations"]]}
    WEB.mkdir(parents=True, exist_ok=True)
    (WEB / "national.json").write_text(json.dumps(out, separators=(",", ":")))


# ---------------------------------------------------------------- surge and forecast


def weather_series(sid: str, lat, lng):
    era = DATA / f"{sid}_era5_{WEATHER_YEARS[0]}_{WEATHER_YEARS[-1]}.json"
    fc = DATA / f"{sid}_forecasts_{TEST_YEAR}.json"
    if not (era.exists() and fc.exists()):
        return None
    from tides import meteo

    analysis = meteo.reanalysis(lat, lng, WEATHER_YEARS[0], WEATHER_YEARS[-1], era)
    forecasts = meteo.archived_forecasts(lat, lng, TEST_YEAR, LEADS, fc)
    return analysis, forecasts


def analyze_surge(station: dict) -> dict | None:
    sid = station["id"]
    path = WEB / "stations" / f"{sid}.json"
    if not path.exists():
        return None
    detail = json.loads(path.read_text())
    wx = weather_series(sid, station["lat"], station["lng"])
    minor = detail["summary"].get("minor")
    if wx is None or minor is None:
        return None
    analysis, forecasts = wx
    from tides.harmonic import TideModel

    model = TideModel.from_constants(detail["z0"], {n: tuple(v) for n, v in detail["constants"].items()})
    hours, obs = load_hourly(sid, WEATHER_YEARS)
    assert len(hours) == len(analysis["hours"]) and hours[0] == analysis["hours"][0]
    tide = model.predict(hours)
    resid = obs - tide
    inputs = (analysis["speed"], analysis["direction"], analysis["pressure"])
    loyo = surge_ml.leave_one_year_out(hours, resid, inputs, list(WEATHER_YEARS))

    # Forecast test: models trained on 2023–2024 only.
    year = surge_ml.calendar_year(hours)
    train = year < TEST_YEAR
    xl_a = surge_ml.linear_features(hours, *inputs)
    xr_a = surge_ml.rich_features(hours, *inputs)
    lin = surge_ml.fit_linear(xl_a[train], resid[train])
    rich = surge_ml.fit_rich(xr_a[train], resid[train], year[train])
    surge_lin_a = lin.predict(xl_a)
    surge_rich_a = rich.predict(xr_a)

    test = year == TEST_YEAR
    th = hours[test]
    _, obs_peak = forecast.daily_max(th, obs[test])
    scores = {}
    for lead in LEADS:
        f = forecasts[lead]
        # The forecast for the test year; earlier hours (filter spin-up) come from the analysis.
        def blended(key):
            col = np.array(inputs[("speed", "direction", "pressure").index(key)], dtype=np.float64)
            col[test] = f[key]
            return col
        fin = (blended("speed"), blended("direction"), blended("pressure"))
        sl = lin.predict(surge_ml.linear_features(hours, *fin))
        sr = rich.predict(surge_ml.rich_features(hours, *fin))
        persist = forecast.issue_bias(hours, resid, lead)
        bias_l = forecast.issue_bias(hours, resid, lead, model_surge=surge_lin_a)
        bias_r = forecast.issue_bias(hours, resid, lead, model_surge=surge_rich_a)
        candidates = {
            "tide": tide,
            "persist": tide + persist,
            "linear": tide + sl + bias_l,
            "rich": tide + sr + bias_r,
            "rich_perfect": tide + surge_rich_a + bias_r,  # if the weather forecast were perfect
        }
        scores[lead] = {k: forecast.score(obs_peak, forecast.daily_max(th, v[test])[1], minor) for k, v in candidates.items()}

    full = surge_ml.fit_rich(xr_a, resid, year)  # all three years, for live use
    full_lin = surge_ml.fit_linear(xl_a, resid)
    return {
        "id": sid,
        "surge": {
            "loyo": {k: ([r(x) for x in v] if k != "years" else v) for k, v in loyo.items()},
            "forecast": {str(k): v for k, v in scores.items()},
            "rich_coefficients": [r(c, 7) for c in full.raw_coefficients()],
            "rich_lambda": full.lam,
            "linear_coefficients": [r(c, 7) for c in full_lin.raw_coefficients()],
            "flood_days_test": int(np.nansum(obs_peak >= minor)),
        },
    }


def run_surge() -> None:
    # Every gauge that floods often enough to score and whose weather has been downloaded.
    nat = json.loads((RESULTS / "national.json").read_text())
    picks = [s for s in nat["stations"] if (s.get("flood_days_2023_2025") or 0) >= 3
             and (DATA / f"{s['id']}_forecasts_{TEST_YEAR}.json").exists()]
    with ProcessPoolExecutor(max_workers=6) as pool:
        results = [x for x in pool.map(analyze_surge, picks) if x]
    print(f"surge/forecast for {len(results)} stations")
    nat = json.loads((RESULTS / "national.json").read_text())
    by_id = {s["id"]: s for s in nat["stations"]}
    totals = {lead: {} for lead in map(str, LEADS)}
    loyo_all = {"none": [], "linear": [], "rich": []}
    for res in results:
        s = by_id[res["id"]]
        sg = res["surge"]
        for k in loyo_all:
            vals = [v for v in sg["loyo"][k] if v is not None]
            if vals:
                s[f"surge_{k}_rms"] = r(np.mean(vals))
                loyo_all[k].append(np.mean(vals))
        for lead, sc in sg["forecast"].items():
            for kind, v in sc.items():
                acc = totals[lead].setdefault(kind, {"hits": 0, "misses": 0, "false_alarms": 0})
                for key in acc:
                    acc[key] += v[key]
        one = sg["forecast"]["1"]
        for kind in ("tide", "persist", "linear", "rich"):
            s[f"csi_{kind}"] = r(one[kind]["csi"], 3)
        write_station({"summary": s, "surge": sg})
    for lead in totals:
        for kind, acc in totals[lead].items():
            d = acc["hits"] + acc["misses"] + acc["false_alarms"]
            acc["csi"] = r(acc["hits"] / d, 3) if d else None
    nat["surge"] = {
        "stations": len(results),
        "years": list(WEATHER_YEARS),
        "mean_rms": {k: r(np.mean(v)) for k, v in loyo_all.items() if v},
        "median_improvement": r(np.median(1 - np.array(loyo_all["rich"]) / np.array(loyo_all["linear"])), 3)
        if loyo_all["rich"] else None,
        "forecast": totals,
    }
    (RESULTS / "national.json").write_text(json.dumps(nat, indent=1))
    write_web_summary(nat)
    print(json.dumps(nat["surge"], indent=1))


if __name__ == "__main__":
    {"tides": run_tides, "partial": lambda: run_tides(True), "surge": run_surge}[sys.argv[1]]()
