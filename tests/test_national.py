import numpy as np

from tides import floodstats, forecast, sealevel, surge_ml
from tides.astro import equilibrium
from tides.harmonic import TideModel
from tides.timeutil import parse_noaa_times


def monthly_rows(rate_mm, years=60, accel=0.0, phi=0.6, noise=0.03, seed=1):
    rng = np.random.default_rng(seed)
    rows, e = [], 0.0
    for i in range(years * 12):
        t = i / 12
        e = phi * e + rng.normal(0, noise)
        season = 0.05 * np.cos(2 * np.pi * (i % 12) / 12)
        msl = rate_mm / 1000 * t + 0.5 * accel / 1000 * t**2 + season + e
        rows.append({"year": 1960 + i // 12, "month": i % 12 + 1, "msl": msl})
    return rows


def test_trend_recovers_rate_with_honest_error():
    rates = [sealevel.trend(monthly_rows(3.0, seed=s)) for s in range(20)]
    est = np.array([t.rate for t in rates])
    err = np.mean([t.rate_err for t in rates])
    assert abs(est.mean() - 3.0) < 0.3
    # AR(1)-inflated error should be in the same ballpark as the actual spread
    assert 0.5 < err / est.std() < 2.0


def test_trend_sees_acceleration():
    t = sealevel.trend(monthly_rows(2.0, accel=0.1, noise=0.01))
    assert abs(t.accel - 0.1) < 0.03


def test_fixed_nodal_matches_yearly_in_reference_year():
    names = ["M2", "K1", "O1"]
    ref = parse_noaa_times(["2006-07-02 12:00"])[0]
    hours = ref + np.arange(0, 48)
    a = equilibrium(names, hours)
    b = equilibrium(names, hours, nodal="fixed", reference=ref)
    assert np.allclose(a[1], b[1], atol=1e-3)
    far = parse_noaa_times(["2015-07-02 12:00"])[0] + np.arange(0, 48)
    assert not np.allclose(equilibrium(names, far)[1], equilibrium(names, far, nodal="fixed", reference=ref)[1], atol=1e-3)


def test_decompose_splits_sunny_and_weather_days():
    dates = [str(np.datetime64("2020-01-01") + i) for i in range(366)]
    tide = np.full(366, 0.5)
    msl = np.zeros(366)
    peaks = tide + 0.0
    tide[:5] = 1.2  # five days the tide alone floods
    peaks[:5] = 1.25
    peaks[10:13] = 1.3  # three storm days
    out = floodstats.decompose(dates, peaks, tide, msl, 1.0, 0.0, 1950)
    row = out["years"][0]
    assert (row["flood"], row["sunny"], row["weather"]) == (8, 5, 3)


def test_no_rise_counterfactual_lowers_count():
    dates = [str(np.datetime64("2020-01-01") + i) for i in range(366)]
    peaks = np.full(366, 0.9)
    peaks[:50] = 1.05
    out = floodstats.decompose(dates, peaks, np.zeros(366), np.zeros(366), 1.0, 2.0, 1950)  # 14 cm of rise by 2020
    assert out["years"][0]["no_rise"] == 0 and out["years"][0]["flood"] == 50


def test_tide_peaks_are_daily_highs():
    m = TideModel.from_constants(1.0, {"M2": (0.5, 0.0)})
    start = parse_noaa_times(["2024-03-01 00:00"])[0]
    peaks = floodstats.daily_tide_peaks(m, [start, start + 24])
    assert np.all(np.abs(peaks - 1.5) < 0.02)


def test_ridge_recovers_coefficients_without_penalty():
    rng = np.random.default_rng(0)
    x = np.column_stack([np.ones(500), rng.normal(size=(500, 3))])
    y = x @ np.array([0.2, 1.0, -0.5, 0.3])
    m = surge_ml.Ridge.fit(x, y, 0.0)
    assert np.allclose(m.raw_coefficients(), [0.2, 1.0, -0.5, 0.3], atol=1e-8)
    assert np.allclose(x @ m.raw_coefficients(), m.predict(x))


def test_rich_model_learns_onshore_only_setup():
    rng = np.random.default_rng(3)
    n = 24 * 365 * 2
    hours = np.arange(n, dtype=float)
    speed = np.abs(rng.normal(6, 3, n))
    direction = np.repeat(rng.uniform(0, 360, n // 24), 24)
    east, north = -speed * np.sin(np.radians(direction)), -speed * np.cos(np.radians(direction))
    stress_west = np.maximum(-np.hypot(east, north) * east, 0)  # only wind blowing toward the west piles water up
    resid = 0.004 * surge_ml.ewma(stress_west, 12.0) + rng.normal(0, 0.01, n)
    pressure = np.full(n, 1013.0)
    out = surge_ml.leave_one_year_out(hours, resid, (speed, direction, pressure), [1970, 1971])
    assert np.mean(out["rich"]) < 0.8 * np.mean(out["linear"])


def test_issue_bias_uses_only_the_past():
    hours = np.arange(24 * 10, dtype=float)
    resid = np.zeros(len(hours))
    resid[24 * 5 :] = 1.0  # the sea jumps at the start of day 5
    b1 = forecast.issue_bias(hours, resid, 1)
    assert np.all(b1[24 * 5 : 24 * 6] == 0.0)  # day 5 forecast issued at start of day 4
    assert np.all(b1[24 * 6 : 24 * 7] == 0.0)  # day 6 issued at start of day 5: saw days 4 only
    assert np.all(b1[24 * 7 : 24 * 8] == 1.0)


def test_score_counts_days():
    obs = np.array([1.1, 0.9, 1.2, 0.8])
    pred = np.array([1.05, 1.01, 0.9, 0.7])
    s = forecast.score(obs, pred, 1.0)
    assert (s["hits"], s["misses"], s["false_alarms"]) == (1, 1, 1)
    assert abs(s["csi"] - 1 / 3) < 1e-12
