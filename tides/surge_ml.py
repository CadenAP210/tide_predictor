"""A richer surge model, and the honest way to compare it with the simple one.

The simple model (tides.weather.SurgeModel) is linear in east/north wind stress and
pressure, each passed through a few exponential filters. Three things it can't do:

    direction    a coast responds to onshore wind far more than offshore wind; a linear
                 term in east/north stress treats them as mirror images
    season       warm water and seasonal winds lift summer and autumn sea level by
                 tens of centimetres at many stations, independent of the day's weather
    timescales   shelves have slow responses (days to a week) as well as fast ones

The rich model adds rectified stress along eight compass directions, which makes it
piecewise linear in direction, annual and semiannual harmonics, and more filter time
constants. It has many more coefficients, so it is fitted by ridge regression with the
penalty chosen by cross-validation, and every comparison holds out a full calendar year
so each storm is predicted by a model that never saw it.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from tides.linalg import solve_least_squares
from tides.weather import REFERENCE_PRESSURE, SurgeModel, ewma, wind_components

STRESS_TAUS = (3.0, 12.0, 36.0, 96.0, 240.0)
PRESSURE_TAUS = (0.0, 12.0, 48.0)
DIRECTION_TAUS = (12.0, 48.0)
DIRECTIONS = np.arange(0, 360, 45)  # degrees the stress points toward
LAMBDAS = (0.1, 1.0, 10.0, 100.0, 1000.0)
HOURS_PER_YEAR = 365.2422 * 24


def rich_features(hours, speed, direction, pressure) -> np.ndarray:
    hours = np.asarray(hours, dtype=np.float64)
    east, north = wind_components(speed, direction)
    mag = np.hypot(east, north)
    te, tn = mag * east, mag * north
    dp = np.asarray(pressure, dtype=np.float64) - REFERENCE_PRESSURE
    phase = 2 * np.pi * hours / HOURS_PER_YEAR
    cols = [np.ones(len(hours)), np.cos(phase), np.sin(phase), np.cos(2 * phase), np.sin(2 * phase)]
    cols += [ewma(dp, t) for t in PRESSURE_TAUS]
    for t in STRESS_TAUS:
        cols += [ewma(te, t), ewma(tn, t)]
    for d in np.radians(DIRECTIONS):
        along = te * np.sin(d) + tn * np.cos(d)
        rect = np.where(np.isfinite(along), np.maximum(along, 0.0), np.nan)
        cols += [ewma(rect, t) for t in DIRECTION_TAUS]
    x = np.column_stack(cols)
    x[~(np.isfinite(dp) & np.isfinite(east))] = np.nan
    return x


def linear_features(hours, speed, direction, pressure) -> np.ndarray:
    return SurgeModel(coefficients=None).features(speed, direction, pressure)


@dataclass
class Ridge:
    beta: np.ndarray
    mean: np.ndarray
    scale: np.ndarray
    lam: float

    @classmethod
    def fit(cls, x, y, lam: float) -> Ridge:
        ok = np.isfinite(y) & np.isfinite(x).all(axis=1)
        x, y = x[ok], y[ok]
        mean = x.mean(axis=0)
        scale = x.std(axis=0)
        mean[0], scale[0] = 0.0, 1.0  # leave the intercept alone
        scale[scale == 0] = 1.0
        z = (x - mean) / scale
        k = z.shape[1]
        penalty = np.sqrt(max(lam, 1e-6)) * np.eye(k)  # a whisker of penalty keeps constant columns solvable
        penalty[0, 0] = 0.0  # never shrink the intercept
        beta = solve_least_squares(np.vstack([z, penalty]), np.concatenate([y, np.zeros(k)]))
        return cls(beta=beta, mean=mean, scale=scale, lam=lam)

    def predict(self, x) -> np.ndarray:
        return ((x - self.mean) / self.scale) @ self.beta

    def raw_coefficients(self) -> np.ndarray:
        """Coefficients on the unscaled features, so a browser can apply them directly."""
        b = self.beta / self.scale
        b[0] = self.beta[0] - float(np.sum(self.beta[1:] * self.mean[1:] / self.scale[1:]))
        return b


def calendar_year(hours) -> np.ndarray:
    from tides.timeutil import to_datetime64

    return to_datetime64(hours).astype("datetime64[Y]").astype(int) + 1970


def _rms(x) -> float:
    x = x[np.isfinite(x)]
    return float(np.sqrt(np.mean(x**2))) if len(x) else float("nan")


def choose_lambda(x, y, groups, lambdas=LAMBDAS) -> float:
    """Ridge penalty by leave-one-group-out over the training years."""
    labels = [g for g in np.unique(groups) if np.isfinite(y[groups == g]).sum() > 24 * 60]
    if len(labels) < 2:
        return 10.0
    best, best_err = lambdas[0], np.inf
    for lam in lambdas:
        err = []
        for g in labels:
            train, test = groups != g, groups == g
            m = Ridge.fit(x[train], y[train], lam)
            err.append(_rms(y[test] - m.predict(x[test])))
        if np.mean(err) < best_err:
            best, best_err = lam, float(np.mean(err))
    return best


def fit_rich(x, y, groups) -> Ridge:
    return Ridge.fit(x, y, choose_lambda(x, y, groups))


def fit_linear(x, y) -> Ridge:
    return Ridge.fit(x, y, 0.0)


def leave_one_year_out(hours, residual, wx_by_hour, years) -> dict:
    """Held-out hourly RMS of the residual for no model, the linear model and the rich model."""
    hours = np.asarray(hours, dtype=np.float64)
    residual = np.asarray(residual, dtype=np.float64)
    year = calendar_year(hours)
    xl = linear_features(hours, *wx_by_hour)
    xr = rich_features(hours, *wx_by_hour)
    out = {"years": [], "none": [], "linear": [], "rich": []}
    for y in years:
        test, train = year == y, (year != y) & np.isin(year, years)
        if np.isfinite(residual[test]).sum() < 24 * 200:
            continue
        lin = fit_linear(xl[train], residual[train])
        rich = fit_rich(xr[train], residual[train], year[train])
        r = residual[test]
        out["years"].append(int(y))
        out["none"].append(_rms(r - np.nanmean(residual[train])))
        out["linear"].append(_rms(r - lin.predict(xl[test])))
        out["rich"].append(_rms(r - rich.predict(xr[test])))
    return out
