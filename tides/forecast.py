"""Scoring flood forecasts the way they would have been made.

For a lead of L days, the forecast for UTC day D is issued at 00:00 UTC on day D − L.
At that moment a forecaster knows:

    the tide            exactly, from the harmonic model
    the recent sea      how far the water has been running above or below the tide in the
                        24 hours before issue (slow anomalies persist for days)
    the weather ahead   the forecast issued around then, archived by Open-Meteo, never
                        what actually happened

The day is forecast to flood if its highest predicted hour reaches the threshold. Scores
are counted in days: hits, misses and false alarms, and the critical success index
CSI = hits / (hits + misses + false alarms), which ignores the easy non-flood days.
"""

from __future__ import annotations

import numpy as np


def issue_bias(hours, residual, lead_days: int, window: float = 24.0, model_surge=None) -> np.ndarray:
    """For every hour, the mean of (residual − model surge) over the window before its issue time."""
    hours = np.asarray(hours, dtype=np.float64)
    resid = np.asarray(residual, dtype=np.float64)
    if model_surge is not None:
        resid = resid - np.asarray(model_surge, dtype=np.float64)
    day = np.floor(hours / 24)
    issue = (day - lead_days) * 24
    out = np.full(len(hours), np.nan)
    start = hours[0]
    for t0 in np.unique(issue):
        i1 = int(round(t0 - start))
        i0 = int(round(t0 - window - start))
        if i0 < 0:
            continue
        past = resid[i0:i1]
        past = past[np.isfinite(past)]
        if len(past) >= window / 2:
            out[issue == t0] = past.mean()
    return out


def daily_max(hours, values) -> tuple[np.ndarray, np.ndarray]:
    hours = np.asarray(hours, dtype=np.float64)
    values = np.asarray(values, dtype=np.float64)
    day = np.floor(hours / 24).astype(np.int64)
    days = np.unique(day)
    out = np.full(len(days), np.nan)
    for i, d in enumerate(days):
        v = values[day == d]
        v = v[np.isfinite(v)]
        if len(v) >= 20:
            out[i] = v.max()
    return days, out


def score(observed_peaks, predicted_peaks, threshold: float) -> dict:
    ok = np.isfinite(observed_peaks) & np.isfinite(predicted_peaks)
    obs = observed_peaks[ok] >= threshold
    pred = predicted_peaks[ok] >= threshold
    hits = int((obs & pred).sum())
    misses = int((obs & ~pred).sum())
    false_alarms = int((~obs & pred).sum())
    denom = hits + misses + false_alarms
    return {
        "days": int(ok.sum()),
        "hits": hits,
        "misses": misses,
        "false_alarms": false_alarms,
        "csi": hits / denom if denom else None,
    }
