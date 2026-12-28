"""Sea-level rise from monthly means: trend, acceleration, and an honest error bar.

Monthly mean sea level has three things in it: a slow rise, a seasonal cycle (warm water
expands, winds shift), and year-to-year wobble (El Niño, ocean currents). The wobble is
autocorrelated, so neighbouring months are not independent samples, and a plain
least-squares error bar is too small. NOAA handles this with an AR(1) noise model; here
the slope's standard error is inflated by the usual AR(1) factor √((1 + φ)/(1 − φ)), where
φ is the lag-one autocorrelation of the residuals.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from tides.linalg import solve_least_squares


@dataclass
class Trend:
    rate: float  # mm/yr
    rate_err: float  # mm/yr, one standard error, AR(1)-corrected
    accel: float  # mm/yr², twice the quadratic coefficient
    accel_err: float
    first_year: float
    last_year: float
    n_months: int
    phi: float  # lag-one autocorrelation of the residuals

    def to_dict(self) -> dict:
        return {k: (round(v, 4) if isinstance(v, float) else v) for k, v in self.__dict__.items()}


def decimal_years(rows: list[dict]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(time in decimal years at mid-month, month 1–12, MSL in metres) from monthly rows."""
    t = np.array([r["year"] + (r["month"] - 0.5) / 12 for r in rows])
    month = np.array([r["month"] for r in rows])
    msl = np.array([r["msl"] for r in rows], dtype=np.float64)
    return t, month, msl


def deseasonalize(month, msl) -> np.ndarray:
    """Subtract each calendar month's mean anomaly (the average seasonal cycle)."""
    out = np.asarray(msl, dtype=np.float64).copy()
    base = np.nanmean(out)
    for m in range(1, 13):
        sel = month == m
        if sel.any():
            out[sel] -= np.nanmean(out[sel]) - base
    return out


def _ar1_inflation(residual) -> tuple[float, float]:
    r = residual - residual.mean()
    phi = float(np.dot(r[1:], r[:-1]) / np.dot(r, r)) if len(r) > 2 else 0.0
    phi = min(max(phi, 0.0), 0.99)
    return phi, float(np.sqrt((1 + phi) / (1 - phi)))


def _ols(x, y):
    beta = solve_least_squares(x, y)
    resid = y - x @ beta
    dof = max(1, len(y) - x.shape[1])
    sigma2 = float(resid @ resid) / dof
    cov = sigma2 * np.linalg.inv(x.T @ x)
    return beta, resid, cov


def trend(rows: list[dict], min_years: float = 30.0) -> Trend | None:
    """Linear rate and quadratic acceleration of deseasonalized monthly mean sea level."""
    if len(rows) < 12 * min_years:
        return None
    t, month, msl = decimal_years(rows)
    if t[-1] - t[0] < min_years:
        return None
    y = deseasonalize(month, msl) * 1000.0  # mm
    tc = t - t.mean()

    x1 = np.column_stack([np.ones_like(tc), tc])
    b1, r1, c1 = _ols(x1, y)
    phi, k = _ar1_inflation(r1)

    x2 = np.column_stack([np.ones_like(tc), tc, tc**2])
    b2, r2, c2 = _ols(x2, y)
    _, k2 = _ar1_inflation(r2)

    return Trend(
        rate=float(b1[1]),
        rate_err=float(np.sqrt(c1[1, 1]) * k),
        accel=float(2 * b2[2]),
        accel_err=float(2 * np.sqrt(c2[2, 2]) * k2),
        first_year=float(t[0]),
        last_year=float(t[-1]),
        n_months=len(rows),
        phi=phi,
    )


def annual_means(rows: list[dict], min_months: int = 10) -> tuple[np.ndarray, np.ndarray]:
    """Calendar-year means of MSL (m) for years with at least ``min_months`` months."""
    by_year: dict[int, list[float]] = {}
    for r in rows:
        by_year.setdefault(r["year"], []).append(r["msl"])
    years = sorted(y for y, v in by_year.items() if len(v) >= min_months)
    return np.array(years, dtype=np.float64), np.array([np.mean(by_year[y]) for y in years])


def project(rows: list[dict], years, fit_from: float = 1970.0) -> dict:
    """Extrapolate annual MSL with a straight line and a parabola fitted since ``fit_from``.

    This is "if the recent trend continues", nothing more: no ice-sheet physics, no
    emissions scenario. The parabola captures acceleration seen so far, which is why it
    runs higher at most stations.
    """
    yr, msl = annual_means(rows)
    sel = yr >= fit_from
    yr, msl = yr[sel], msl[sel]
    years = np.asarray(years, dtype=np.float64)
    if len(yr) < 20:
        return {}
    centre = yr.mean()
    lin = np.polyfit(yr - centre, msl, 1)
    quad = np.polyfit(yr - centre, msl, 2)
    return {
        "years": years.tolist(),
        "linear": np.polyval(lin, years - centre).tolist(),
        "quadratic": np.polyval(quad, years - centre).tolist(),
        "fit_from": fit_from,
        "fit_to": float(yr[-1]),
    }
